import { spawn } from "node:child_process";
import crypto from "node:crypto";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const PORT = Number(process.env.CI_TEST_PORT || 3010);
const BASE = `http://127.0.0.1:${PORT}`;

function extractCookie(setCookieHeaders, name) {
  for (const h of setCookieHeaders) {
    const part = h.split(";")[0];
    if (part.startsWith(`${name}=`)) return part;
  }
  return null;
}

function signListener(secret, tsStr, bodyStr) {
  return crypto
    .createHmac("sha256", secret)
    .update(`${tsStr}.${bodyStr}`, "utf8")
    .digest("hex");
}

async function waitForServer(timeoutMs = 25000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return await res.json();
    } catch {
      // Wait for Next.js boot
    }
    await new Promise((r) => setTimeout(r, 350));
  }
  throw new Error("Server did not become healthy in time");
}

async function runSuite() {
  // 1. Health, Version v0.1, Legacy Gateway Removal & Fail-Closed Guards
  const healthRes = await fetch(`${BASE}/api/health`);
  assert.equal(healthRes.status, 200);
  const health = await healthRes.json();
  assert.equal(health.ok, true);
  assert.equal(health.version, "0.1.0");
  assert.equal(health.qrisChannel, "ANDROID_QRIS_LISTENER");

  for (const removedRoute of [
    "/api/webhooks/qris",
    "/api/sandbox/gateway-callback",
  ]) {
    const res = await fetch(`${BASE}${removedRoute}`, { method: "POST" });
    assert.equal(res.status, 404, `Expected legacy ${removedRoute} to be removed (404)`);
  }

  for (const route of ["/pos", "/kds", "/admin", "/admin/users-pin"]) {
    const res = await fetch(`${BASE}${route}`, { redirect: "manual" });
    assert.equal(res.status, 307, `Expected 307 redirect for ${route}`);
    assert.ok(res.headers.get("location")?.includes("/gate"));
  }
  for (const api of [
    "/api/users",
    "/api/audit/qris",
    "/api/admin/dashboard",
    "/api/admin/listener-devices",
    "/api/admin/listener-devices/pairing",
    "/api/categories",
    "/api/pos/qris-signals",
    "/api/shifts",
    "/api/orders",
  ]) {
    const res = await fetch(`${BASE}${api}`);
    assert.equal(res.status, 401, `Expected 401 for unauthenticated ${api}`);
  }
  console.log("PASS [1/7]: Health v0.1, legacy gateway removed & fail-closed guards");

  // 2. Customer Self-Order & Table Isolation
  const orderPage = await fetch(`${BASE}/order/meja-12`);
  assert.equal(orderPage.status, 200);
  const tableCookie = extractCookie(
    orderPage.headers.getSetCookie(),
    "teras_table_session"
  );
  assert.ok(tableCookie, "Expected teras_table_session HttpOnly cookie");

  const menuRes = await fetch(`${BASE}/api/menu`);
  assert.equal(menuRes.status, 200);
  const menuJson = await menuRes.json();
  const kopi = menuJson.menuItems.find((m) => m.name === "Kopi Tubruk Gayo");
  assert.ok(kopi);

  const spoofRes = await fetch(`${BASE}/api/orders`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: tableCookie },
    body: JSON.stringify({
      tableNumber: "Meja 5",
      orderSource: "QR_SELF_ORDER",
      paymentMethod: "QRIS",
      items: [{ menuItemId: kopi.id, quantity: 1 }],
    }),
  });
  assert.equal(spoofRes.status, 403);

  const validQrOrderRes = await fetch(`${BASE}/api/orders`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: tableCookie },
    body: JSON.stringify({
      tableNumber: "Meja 12",
      customerName: "CI Tamu",
      orderSource: "QR_SELF_ORDER",
      paymentMethod: "QRIS",
      items: [{ menuItemId: kopi.id, quantity: 1, notes: "Tanpa gula" }],
    }),
  });
  assert.equal(validQrOrderRes.status, 201);
  const qrOrder = await validQrOrderRes.json();
  assert.equal(qrOrder.order.paymentStatus, "PENDING_QRIS");
  assert.equal(qrOrder.payment.gatewayProvider, "ANDROID_QRIS_LISTENER");
  console.log("PASS [2/7]: Customer QR instant session, table isolation & PENDING_QRIS");

  // 3. OWNER Device Setup + QRIS Listener HMAC-SHA256, Timestamp & Idempotent Settlement
  const ownerLogin = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ identifier: "owner", password: "owner123", expectedRole: "OWNER" }),
  });
  assert.equal(ownerLogin.status, 200);
  const ownerCookie = extractCookie(
    ownerLogin.headers.getSetCookie(),
    "teras_staff_session"
  );

  const regDeviceRes = await fetch(`${BASE}/api/admin/listener-devices`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: ownerCookie },
    body: JSON.stringify({
      deviceId: "owner-qr-dudi",
      deviceName: "HP Owner Teras",
      merchantCode: "ID2026TERASRASA",
    }),
  });
  assert.equal(regDeviceRes.status, 201);
  const listenerSecret = (await regDeviceRes.json()).device.secretKey;
  assert.ok(listenerSecret && listenerSecret.length >= 32);

  const nowTs = String(Math.floor(Date.now() / 1000));
  const expiredTs = String(Math.floor(Date.now() / 1000) - 450);

  const mismatchBody = JSON.stringify({
    device_id: "owner-qr-dudi",
    notification_hash: "notif-ci-mismatch-001",
    source_package: "com.gojek.partner",
    source_app_name: "GoPay Merchant",
    title: "QRIS Masuk",
    raw_text: `QRIS masuk Rp ${qrOrder.order.totalAmount - 10000}`,
    parsed_amount: qrOrder.order.totalAmount - 10000,
    order_id: qrOrder.order.id,
    notified_at: new Date().toISOString(),
  });

  // 3a. Expired timestamp -> 401
  assert.equal(
    (
      await fetch(`${BASE}/api/payments/qris-signal`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Device-ID": "owner-qr-dudi",
          "X-Timestamp": expiredTs,
          "X-Signature": signListener(listenerSecret, expiredTs, mismatchBody),
        },
        body: mismatchBody,
      })
    ).status,
    401
  );

  // 3b. Unknown device -> 401
  assert.equal(
    (
      await fetch(`${BASE}/api/payments/qris-signal`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Device-ID": "unknown-device",
          "X-Timestamp": nowTs,
          "X-Signature": signListener(listenerSecret, nowTs, mismatchBody),
        },
        body: mismatchBody,
      })
    ).status,
    401
  );

  // 3c. Invalid HMAC signature -> 401
  assert.equal(
    (
      await fetch(`${BASE}/api/payments/qris-signal`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Device-ID": "owner-qr-dudi",
          "X-Timestamp": nowTs,
          "X-Signature": "0".repeat(64),
        },
        body: mismatchBody,
      })
    ).status,
    401
  );

  // 3d. Amount mismatch logged cleanly without settling
  const mismatchRes = await fetch(`${BASE}/api/payments/qris-signal`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Device-ID": "owner-qr-dudi",
      "X-Timestamp": nowTs,
      "X-Signature": signListener(listenerSecret, nowTs, mismatchBody),
    },
    body: mismatchBody,
  });
  assert.equal(mismatchRes.status, 200);
  const mismatchJson = await mismatchRes.json();
  assert.equal(mismatchJson.matched, false);
  assert.equal(mismatchJson.matchStatus, "AMOUNT_MISMATCH");

  // 3e. Exact-amount PENDING_QRIS auto-matching settles order & deducts stock
  const settlePayloadObj = {
    device_id: "owner-qr-dudi",
    notification_hash: "notif-ci-match-001",
    source_package: "com.gojek.partner",
    source_app_name: "GoPay Merchant",
    title: "Pembayaran QRIS Masuk",
    raw_text: `QRIS masuk Rp ${qrOrder.order.totalAmount}`,
    parsed_amount: qrOrder.order.totalAmount,
    notified_at: new Date().toISOString(),
    gateway_ref_id: "BRI-RRN-20261213-001",
  };
  const settleRawBody = JSON.stringify(settlePayloadObj);

  const settleRes = await fetch(`${BASE}/api/payments/qris-signal`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Device-ID": "owner-qr-dudi",
      "X-Timestamp": nowTs,
      "X-Signature": signListener(listenerSecret, nowTs, settleRawBody),
    },
    body: settleRawBody,
  });
  assert.equal(settleRes.status, 200);
  const settleJson = await settleRes.json();
  assert.equal(settleJson.ok, true);
  assert.equal(settleJson.deduplicated, false);
  assert.equal(settleJson.matched, true);
  assert.equal(settleJson.matchStatus, "MATCHED");
  assert.equal(settleJson.orderId, qrOrder.order.id);
  assert.ok(settleJson.paymentId);

  // 3f. Duplicate notification_hash -> 200 deduplicated
  const dupHashRes = await fetch(`${BASE}/api/payments/qris-signal`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Device-ID": "owner-qr-dudi",
      "X-Timestamp": nowTs,
      "X-Signature": signListener(listenerSecret, nowTs, settleRawBody),
    },
    body: settleRawBody,
  });
  assert.equal(dupHashRes.status, 200);
  assert.equal((await dupHashRes.json()).deduplicated, true);

  // 3g. Duplicate gateway_ref_id with new hash -> 200 deduplicated
  const dupGwBody = JSON.stringify({
    ...settlePayloadObj,
    notification_hash: "notif-ci-match-002",
  });
  const dupGwRes = await fetch(`${BASE}/api/payments/qris-signal`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Device-ID": "owner-qr-dudi",
      "X-Timestamp": nowTs,
      "X-Signature": signListener(listenerSecret, nowTs, dupGwBody),
    },
    body: dupGwBody,
  });
  assert.equal(dupGwRes.status, 200);
  assert.equal((await dupGwRes.json()).deduplicated, true);

  // 3h. Unmatched amount logged cleanly as UNMATCHED
  const unmatchedBody = JSON.stringify({
    ...settlePayloadObj,
    notification_hash: "notif-ci-unmatched-003",
    gateway_ref_id: "BRI-RRN-UNMATCHED-003",
    parsed_amount: 77777,
    raw_text: "QRIS masuk Rp 77777",
  });
  const unmatchedRes = await fetch(`${BASE}/api/payments/qris-signal`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Device-ID": "owner-qr-dudi",
      "X-Timestamp": nowTs,
      "X-Signature": signListener(listenerSecret, nowTs, unmatchedBody),
    },
    body: unmatchedBody,
  });
  assert.equal(unmatchedRes.status, 200);
  assert.equal((await unmatchedRes.json()).matchStatus, "UNMATCHED");
  console.log("PASS [3/7]: QRIS Listener HMAC-SHA256, exact matching, UNMATCHED log & idempotency");

  // 4. PIN Lockout & CASHIER RBAC (+ POS signal log read, Admin config blocked)
  for (let i = 1; i <= 5; i++) {
    const fail = await fetch(`${BASE}/api/auth/pin-login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "kasir2", pin: "0000", expectedRole: "CASHIER" }),
    });
    assert.equal(fail.status, i === 5 ? 429 : 401);
  }

  const cashierLogin = await fetch(`${BASE}/api/auth/pin-login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "syahrievl", pin: "1234", expectedRole: "CASHIER" }),
  });
  assert.equal(cashierLogin.status, 200);
  const cashierCookie = extractCookie(
    cashierLogin.headers.getSetCookie(),
    "teras_staff_session"
  );
  assert.equal((await fetch(`${BASE}/pos`, { headers: { Cookie: cashierCookie } })).status, 200);
  for (const blockedCashierRoute of ["/kds", "/admin", "/admin/users-pin"]) {
    const res = await fetch(`${BASE}${blockedCashierRoute}`, {
      headers: { Cookie: cashierCookie },
      redirect: "manual",
    });
    assert.equal(res.status, 307, `Expected redirect for CASHIER on ${blockedCashierRoute}`);
    assert.ok(res.headers.get("location")?.includes("/pos?forbidden=1"));
  }
  assert.equal((await fetch(`${BASE}/api/users`, { headers: { Cookie: cashierCookie } })).status, 403);
  assert.equal(
    (await fetch(`${BASE}/api/admin/listener-devices`, { headers: { Cookie: cashierCookie } })).status,
    403
  );
  assert.equal(
    (
      await fetch(`${BASE}/api/admin/listener-devices/pairing`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cashierCookie },
        body: JSON.stringify({ deviceId: "owner-qr-dudi" }),
      })
    ).status,
    403
  );
  const posSignalsRes = await fetch(`${BASE}/api/pos/qris-signals`, {
    headers: { Cookie: cashierCookie },
  });
  assert.equal(posSignalsRes.status, 200);
  const posSignalsJson = await posSignalsRes.json();
  assert.ok(posSignalsJson.signals.some((s) => s.matchStatus === "MATCHED"));
  assert.ok(posSignalsJson.signals.some((s) => s.matchStatus === "UNMATCHED"));

  const posUnpaidRes = await fetch(`${BASE}/api/orders?view=pos_unpaid`, {
    headers: { Cookie: cashierCookie },
  });
  assert.equal(posUnpaidRes.status, 200);
  const posUnpaidJson = await posUnpaidRes.json();
  assert.equal(
    posUnpaidJson.orders.some((o) => o.id === qrOrder.order.id),
    false,
    "Settled QRIS order must no longer remain in pos_unpaid"
  );
  assert.equal(
    posUnpaidJson.orders.some((o) => o.orderNumber === "TR-1025"),
    false,
    "Production DB must not seed dummy unpaid order TR-1025"
  );
  assert.equal(
    (
      await fetch(`${BASE}/api/categories`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cashierCookie },
        body: JSON.stringify({ name: "Kategori Kasir" }),
      })
    ).status,
    403
  );
  console.log("PASS [4/7]: PIN lockout, CASHIER RBAC & POS listener signal feed");

  // 5. KITCHEN PIN & KDS Workflow
  const kitchenLogin = await fetch(`${BASE}/api/auth/pin-login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "dapur1", pin: "1122", expectedRole: "KITCHEN" }),
  });
  assert.equal(kitchenLogin.status, 200);
  const kitchenCookie = extractCookie(
    kitchenLogin.headers.getSetCookie(),
    "teras_staff_session"
  );
  assert.equal((await fetch(`${BASE}/kds`, { headers: { Cookie: kitchenCookie } })).status, 200);
  const kdsRes = await fetch(`${BASE}/api/orders?view=kds`, {
    headers: { Cookie: kitchenCookie },
  });
  assert.equal(kdsRes.status, 200);
  const kdsJson = await kdsRes.json();
  const settledKdsOrder = kdsJson.orders.find((o) => o.id === qrOrder.order.id);
  assert.ok(settledKdsOrder, "Settled QRIS order must appear in KDS");
  assert.equal(settledKdsOrder.paymentStatus, "PAID");
  assert.equal(
    kdsJson.orders.some((o) => o.orderNumber === "TR-1022"),
    false,
    "Production DB must not seed dummy KDS orders"
  );
  const adv = await fetch(`${BASE}/api/orders/${qrOrder.order.id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Cookie: kitchenCookie },
    body: JSON.stringify({ orderStatus: "DIPROSES" }),
  });
  assert.equal(adv.status, 200);
  const voidAttempt = await fetch(`${BASE}/api/orders/${qrOrder.order.id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Cookie: kitchenCookie },
    body: JSON.stringify({ orderStatus: "BATAL" }),
  });
  assert.equal(voidAttempt.status, 403);

  // Kitchen inventory access: stock deduction unit conversion check (1.8 kg - 18 gram = 1.782 kg)
  const kitchenInvRes = await fetch(`${BASE}/api/inventory`, {
    headers: { Cookie: kitchenCookie },
  });
  assert.equal(kitchenInvRes.status, 200);
  const kitchenInv = await kitchenInvRes.json();
  const arabikaIng = kitchenInv.ingredients.find(
    (i) => i.name === "Kopi Arabika Gayo"
  );
  assert.ok(arabikaIng);
  assert.equal(arabikaIng.unit, "kg");
  assert.equal(arabikaIng.currentStock, 1.782);

  // Kitchen can create solid (kg) & liquid (liter) ingredients and restock in gram/ml
  const createSolidRes = await fetch(`${BASE}/api/inventory`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: kitchenCookie },
    body: JSON.stringify({
      action: "CREATE",
      name: "Gula Pasir CI",
      unit: "kg",
      currentStock: 2.5,
      minStock: 0.5,
    }),
  });
  assert.equal(createSolidRes.status, 201);
  const gulaCi = (await createSolidRes.json()).ingredient;
  assert.equal(gulaCi.unit, "kg");

  const createLiquidRes = await fetch(`${BASE}/api/inventory`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: kitchenCookie },
    body: JSON.stringify({
      action: "CREATE",
      name: "Sirup Pandan CI",
      unit: "liter",
      currentStock: 1,
      minStock: 0.25,
    }),
  });
  assert.equal(createLiquidRes.status, 201);
  const sirupCi = (await createLiquidRes.json()).ingredient;
  assert.equal(sirupCi.unit, "liter");

  // Kitchen restocks Gula Pasir CI with 500 gram -> becomes 3 kg
  const restockGramRes = await fetch(`${BASE}/api/inventory`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: kitchenCookie },
    body: JSON.stringify({
      action: "RESTOCK",
      ingredientId: gulaCi.id,
      delta: 500,
      inputUnit: "gram",
      notes: "Isi ulang dapur 500g",
    }),
  });
  assert.equal(restockGramRes.status, 200);
  assert.equal((await restockGramRes.json()).ingredient.currentStock, 3);

  // Kitchen strict isolation from POS & Admin routes
  for (const forbiddenRoute of ["/pos", "/admin", "/admin/users-pin"]) {
    const res = await fetch(`${BASE}${forbiddenRoute}`, {
      headers: { Cookie: kitchenCookie },
      redirect: "manual",
    });
    assert.equal(res.status, 307, `Expected redirect for KITCHEN on ${forbiddenRoute}`);
    assert.ok(res.headers.get("location")?.includes("/kds?forbidden=1"));
  }

  // Kitchen CANNOT create/delete menus (403), CAN full CRUD ingredients (Edit + Delete) and CRUD recipes
  const kitchenPatchIng = await fetch(`${BASE}/api/inventory/${gulaCi.id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Cookie: kitchenCookie },
    body: JSON.stringify({
      name: "Gula Pasir Kitchen",
      currentStock: 3.5,
      minStock: 0.75,
      costPerUnit: 999999,
    }),
  });
  assert.equal(kitchenPatchIng.status, 200);
  const patchedKitchenIng = (await kitchenPatchIng.json()).ingredient;
  assert.equal(patchedKitchenIng.name, "Gula Pasir Kitchen");
  assert.equal(patchedKitchenIng.currentStock, 3.5);
  assert.equal(
    patchedKitchenIng.costPerUnit,
    0,
    "Kitchen must not alter Owner financial costPerUnit"
  );

  // Kitchen can create & delete an unused ingredient
  const kitchenTempIngRes = await fetch(`${BASE}/api/inventory`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: kitchenCookie },
    body: JSON.stringify({
      action: "CREATE",
      name: "Daun Pandan Temp CI",
      unit: "pcs",
      currentStock: 20,
      minStock: 5,
    }),
  });
  assert.equal(kitchenTempIngRes.status, 201);
  const kitchenTempIng = (await kitchenTempIngRes.json()).ingredient;
  assert.equal(
    (
      await fetch(`${BASE}/api/inventory/${kitchenTempIng.id}`, {
        method: "DELETE",
        headers: { Cookie: kitchenCookie },
      })
    ).status,
    200
  );

  assert.equal(
    (
      await fetch(`${BASE}/api/menu`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: kitchenCookie },
        body: JSON.stringify({
          categoryId: menuJson.categories[0].id,
          name: "Menu Kitchen",
          price: 10000,
        }),
      })
    ).status,
    403
  );

  // Incompatible recipe unit rejected (liter on solid kg ingredient -> 400)
  assert.equal(
    (
      await fetch(`${BASE}/api/menu/${kopi.id}/recipes`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Cookie: kitchenCookie },
        body: JSON.stringify({
          recipes: [
            { ingredientId: gulaCi.id, quantityNeeded: 10, usageUnit: "liter" },
          ],
        }),
      })
    ).status,
    400
  );

  // Kitchen CAN create/update recipes using gram (solid) and ml (liquid), and delete recipes
  const kitchenRecipeRes = await fetch(`${BASE}/api/menu/${kopi.id}/recipes`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", Cookie: kitchenCookie },
    body: JSON.stringify({
      recipes: [
        { ingredientId: arabikaIng.id, quantityNeeded: 18, usageUnit: "gram" },
        { ingredientId: gulaCi.id, quantityNeeded: 20, usageUnit: "gram" },
        { ingredientId: sirupCi.id, quantityNeeded: 15, usageUnit: "ml" },
      ],
    }),
  });
  assert.equal(kitchenRecipeRes.status, 200);

  // Verify GET /api/menu returns usageUnit in gram/ml cleanly
  const updatedMenuAfterKitchen = await (await fetch(`${BASE}/api/menu`)).json();
  const updatedKopi = updatedMenuAfterKitchen.menuItems.find((m) => m.id === kopi.id);
  assert.equal(
    updatedKopi.recipes.find((r) => r.ingredientId === sirupCi.id)?.usageUnit,
    "ml"
  );

  // Kitchen can DELETE recipe from menu item cleanly, then restore
  assert.equal(
    (
      await fetch(`${BASE}/api/menu/${kopi.id}/recipes`, {
        method: "DELETE",
        headers: { Cookie: kitchenCookie },
      })
    ).status,
    200
  );
  const afterDelRecipeMenu = await (await fetch(`${BASE}/api/menu`)).json();
  assert.equal(
    afterDelRecipeMenu.menuItems.find((m) => m.id === kopi.id)?.recipes.length,
    0
  );

  // Restore original recipe on kopi
  assert.equal(
    (
      await fetch(`${BASE}/api/menu/${kopi.id}/recipes`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Cookie: kitchenCookie },
        body: JSON.stringify({
          recipes: [
            { ingredientId: arabikaIng.id, quantityNeeded: 18, usageUnit: "gram" },
          ],
        }),
      })
    ).status,
    200
  );
  console.log("PASS [5/7]: KITCHEN KDS flow, full CRUD Bahan (kg/L <-> g/ml) & CRUD Resep");

  // 6. MANAGER Restriction
  const managerLogin = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ identifier: "manager", password: "manager123", expectedRole: "MANAGER" }),
  });
  assert.equal(managerLogin.status, 200);
  const managerCookie = extractCookie(
    managerLogin.headers.getSetCookie(),
    "teras_staff_session"
  );
  for (const forbiddenMgrRoute of ["/pos", "/kds", "/admin/users-pin"]) {
    const res = await fetch(`${BASE}${forbiddenMgrRoute}`, {
      headers: { Cookie: managerCookie },
      redirect: "manual",
    });
    assert.equal(res.status, 307, `Expected redirect for MANAGER on ${forbiddenMgrRoute}`);
    assert.ok(res.headers.get("location")?.includes("/admin?forbidden=1"));
  }
  assert.equal((await fetch(`${BASE}/admin`, { headers: { Cookie: managerCookie } })).status, 200);
  const mgrDash = await (
    await fetch(`${BASE}/api/admin/dashboard`, { headers: { Cookie: managerCookie } })
  ).json();
  assert.equal(mgrDash.ownerAuditRestricted, true);
  assert.equal(
    (await fetch(`${BASE}/api/admin/listener-devices`, { headers: { Cookie: managerCookie } })).status,
    403
  );
  assert.equal(
    (
      await fetch(`${BASE}/api/admin/listener-devices/pairing`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: managerCookie },
        body: JSON.stringify({ deviceId: "owner-qr-dudi" }),
      })
    ).status,
    403
  );

  // Manager & Owner Category CRUD + safe reassign delete
  const createCatRes = await fetch(`${BASE}/api/categories`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: managerCookie },
    body: JSON.stringify({ name: "Minuman Segar" }),
  });
  assert.equal(createCatRes.status, 201);
  const createdCat = (await createCatRes.json()).category;
  assert.equal(createdCat.slug, "minuman-segar");

  const dupCatRes = await fetch(`${BASE}/api/categories`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: managerCookie },
    body: JSON.stringify({ name: "Minuman Segar" }),
  });
  assert.equal(dupCatRes.status, 409);

  const patchCatRes = await fetch(`${BASE}/api/categories/${createdCat.id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Cookie: managerCookie },
    body: JSON.stringify({ name: "Mocktail & Mojito", sortOrder: 2 }),
  });
  assert.equal(patchCatRes.status, 200);
  const patchedCat = (await patchCatRes.json()).category;
  assert.equal(patchedCat.name, "Mocktail & Mojito");
  assert.equal(patchedCat.slug, "mocktail-mojito");

  const samplePngDataUrl =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  const tempMenuRes = await fetch(`${BASE}/api/menu`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: managerCookie },
    body: JSON.stringify({
      categoryId: createdCat.id,
      name: "Blackcurrant Mojito CI",
      price: 15000,
      imageUrl: samplePngDataUrl,
    }),
  });
  assert.equal(tempMenuRes.status, 201);
  const tempMenu = (await tempMenuRes.json()).menuItem;
  assert.equal(tempMenu.imageUrl, samplePngDataUrl);

  // XSS / SVG data-URL image must be rejected cleanly (400)
  assert.equal(
    (
      await fetch(`${BASE}/api/menu/${tempMenu.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Cookie: managerCookie },
        body: JSON.stringify({
          imageUrl: "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=",
        }),
      })
    ).status,
    400
  );

  // Deleting category with items without reassign must be blocked (400)
  assert.equal(
    (
      await fetch(`${BASE}/api/categories/${createdCat.id}`, {
        method: "DELETE",
        headers: { Cookie: managerCookie },
      })
    ).status,
    400
  );

  // Deleting with reassign target moves menu cleanly and removes category
  const fallbackCatId = menuJson.categories[0].id;
  const delCatRes = await fetch(`${BASE}/api/categories/${createdCat.id}`, {
    method: "DELETE",
    headers: { "Content-Type": "application/json", Cookie: managerCookie },
    body: JSON.stringify({ reassignToCategoryId: fallbackCatId }),
  });
  assert.equal(delCatRes.status, 200);
  assert.equal((await delCatRes.json()).movedMenuCount, 1);

  const afterDelMenu = await (await fetch(`${BASE}/api/menu`)).json();
  const movedItem = afterDelMenu.menuItems.find((m) => m.id === tempMenu.id);
  assert.equal(movedItem.categoryId, fallbackCatId);
  assert.equal(
    (
      await fetch(`${BASE}/api/menu/${tempMenu.id}`, {
        method: "DELETE",
        headers: { Cookie: managerCookie },
      })
    ).status,
    200
  );
  console.log("PASS [6/7]: MANAGER report access, Category CRUD & Owner-only guard");

  // 7. OWNER Audit, Device Diagnostics, Device Disable (403) & Instant Offboarding
  assert.equal(
    (await fetch(`${BASE}/api/admin/gateway`, { headers: { Cookie: ownerCookie } })).status,
    404
  );
  assert.equal((await fetch(`${BASE}/admin/users-pin`, { headers: { Cookie: ownerCookie } })).status, 200);

  const ownerDashJson = await (
    await fetch(`${BASE}/api/admin/dashboard`, { headers: { Cookie: ownerCookie } })
  ).json();
  assert.equal(
    ownerDashJson.kpis.totalTransactions,
    1,
    "Expected strictly 1 real settled transaction without dummy data"
  );

  const devicesState = await (
    await fetch(`${BASE}/api/admin/listener-devices`, { headers: { Cookie: ownerCookie } })
  ).json();
  assert.equal(devicesState.systemConfig.appVersion, "0.1.0");
  const registeredDev = devicesState.devices.find((d) => d.deviceId === "owner-qr-dudi");
  assert.ok(registeredDev?.lastSeenAt, "Expected lastSeenAt to be populated");
  assert.ok(
    devicesState.signals.some(
      (s) => s.orderId === qrOrder.order.id && s.matchStatus === "MATCHED"
    )
  );
  assert.ok(devicesState.signals.some((s) => s.matchStatus === "UNMATCHED"));

  const auditRes = await (
    await fetch(`${BASE}/api/audit/qris`, { headers: { Cookie: ownerCookie } })
  ).json();
  const auditRows = Object.values(auditRes).find((v) => Array.isArray(v));
  assert.ok(Array.isArray(auditRows));
  const settledAuditRow = auditRows.find(
    (r) =>
      (r.orderId === qrOrder.order.id ||
        r.orderNumber === qrOrder.order.orderNumber) &&
      r.status === "SETTLED"
  );
  assert.ok(settledAuditRow, "Expected settled QRIS payment in /api/audit/qris");
  assert.equal(settledAuditRow.paymentMethod, "QRIS");
  assert.equal(settledAuditRow.gatewayProvider, "ANDROID_QRIS_LISTENER");

  // Owner QR Pairing endpoint returns exact JSON payload with no-store & audits without secretKey
  const pairingRes = await fetch(`${BASE}/api/admin/listener-devices/pairing`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: ownerCookie },
    body: JSON.stringify({ deviceId: "owner-qr-dudi" }),
  });
  assert.equal(pairingRes.status, 200);
  assert.ok(pairingRes.headers.get("cache-control")?.includes("no-store"));
  const pairingJson = await pairingRes.json();
  assert.equal(pairingJson.pairingPayload.app, "terasrasa-qris-listener");
  assert.equal(pairingJson.pairingPayload.v, 1);
  assert.equal(pairingJson.pairingPayload.deviceId, "owner-qr-dudi");
  assert.equal(pairingJson.pairingPayload.secretKey, listenerSecret);
  assert.ok(pairingJson.pairingPayload.baseUrl.startsWith("http"));

  const postPairingAudit = await (
    await fetch(`${BASE}/api/audit/qris`, { headers: { Cookie: ownerCookie } })
  ).json();
  const pairingAccessLog = postPairingAudit.accessAuditLogs.find(
    (l) => l.action === "QRIS_LISTENER_PAIRING_OPENED"
  );
  assert.ok(pairingAccessLog, "Expected access audit entry for QR pairing");
  assert.equal(
    JSON.stringify(pairingAccessLog).includes(listenerSecret),
    false,
    "Secret key must never be logged into access_audit_logs"
  );

  // Owner-only Real Merchant QRIS Configuration + Checkout Propagation
  assert.equal(
    (await fetch(`${BASE}/api/admin/qris-config`, { headers: { Cookie: managerCookie } }))
      .status,
    403
  );
  assert.equal(
    (
      await fetch(`${BASE}/api/admin/qris-config`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Cookie: ownerCookie },
        body: JSON.stringify({
          merchantName: "TERAS RASA NUSANTARA",
          staticPayload: "INVALID-NON-EMVCO",
        }),
      })
    ).status,
    400
  );

  const sampleEmvcoPayload =
    "00020101021126590014COM.GO-JEK.WWW01189360091430000012340210G1234567890303UME51440014ID.CO.QRIS.WWW0215ID10240000000010303UME5204581253033605802ID5910TERAS RASA6007BANDUNG6105401156304ABCD";
  const saveQrisCfgRes = await fetch(`${BASE}/api/admin/qris-config`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", Cookie: ownerCookie },
    body: JSON.stringify({
      merchantName: "TERAS RASA NUSANTARA",
      nmid: "ID1024000000001",
      staticPayload: sampleEmvcoPayload,
      imageUrl: "",
    }),
  });
  assert.equal(saveQrisCfgRes.status, 200);
  const savedQrisCfg = (await saveQrisCfgRes.json()).config;
  assert.equal(savedQrisCfg.mode, "EMVCO_QRIS_ACTIVE");
  assert.equal(savedQrisCfg.hasConfiguredQris, true);

  const healthAfterQris = await (await fetch(`${BASE}/api/health`)).json();
  assert.equal(healthAfterQris.qrisMode, "EMVCO_QRIS_ACTIVE");
  assert.equal(healthAfterQris.hasConfiguredQris, true);

  const menuAfterQris = await (await fetch(`${BASE}/api/menu`)).json();
  assert.equal(menuAfterQris.qrisMeta.hasConfiguredQris, true);
  assert.equal(menuAfterQris.qrisMeta.merchantName, "TERAS RASA NUSANTARA");
  assert.equal(menuAfterQris.qrisMeta.nmid, "ID1024000000001");

  const realQrOrderRes = await fetch(`${BASE}/api/orders`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: tableCookie },
    body: JSON.stringify({
      tableNumber: "Meja 12",
      customerName: "CI Real QRIS",
      orderSource: "QR_SELF_ORDER",
      paymentMethod: "QRIS",
      items: [{ menuItemId: kopi.id, quantity: 1 }],
    }),
  });
  assert.equal(realQrOrderRes.status, 201);
  const realQrOrder = await realQrOrderRes.json();
  assert.equal(realQrOrder.payment.qrisString, sampleEmvcoPayload);
  assert.equal(realQrOrder.payment.merchantName, "TERAS RASA NUSANTARA");

  // Disabled device is rejected with 403
  await fetch(`${BASE}/api/admin/listener-devices`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Cookie: ownerCookie },
    body: JSON.stringify({ deviceId: "owner-qr-dudi", isActive: false }),
  });
  assert.equal(
    (
      await fetch(`${BASE}/api/payments/qris-signal`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Device-ID": "owner-qr-dudi",
          "X-Timestamp": nowTs,
          "X-Signature": signListener(listenerSecret, nowTs, settleRawBody),
        },
        body: settleRawBody,
      })
    ).status,
    403
  );

  // Owner is strictly scoped to /admin (no access to POS & KDS operational views)
  for (const blockedOwnerRoute of ["/pos", "/kds"]) {
    const res = await fetch(`${BASE}${blockedOwnerRoute}`, {
      headers: { Cookie: ownerCookie },
      redirect: "manual",
    });
    assert.equal(res.status, 307, `Expected redirect for OWNER on ${blockedOwnerRoute}`);
    assert.ok(res.headers.get("location")?.includes("/admin?forbidden=1"));
  }
  assert.equal(
    (await fetch(`${BASE}/api/orders?view=kds`, { headers: { Cookie: ownerCookie } })).status,
    403
  );
  assert.equal(
    (await fetch(`${BASE}/api/pos/qris-signals`, { headers: { Cookie: ownerCookie } })).status,
    403
  );
  assert.equal(
    (
      await fetch(`${BASE}/api/pos/sync`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: ownerCookie },
        body: JSON.stringify({ transactions: [] }),
      })
    ).status,
    403
  );

  // Owner-only Edit & Delete Ingredients (Manager blocked 403)
  assert.equal(
    (
      await fetch(`${BASE}/api/inventory/${gulaCi.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Cookie: managerCookie },
        body: JSON.stringify({ name: "Gula Manager" }),
      })
    ).status,
    403
  );
  const ownerEditIngRes = await fetch(`${BASE}/api/inventory/${gulaCi.id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Cookie: ownerCookie },
    body: JSON.stringify({
      name: "Gula Pasir Premium CI",
      unit: "kg",
      currentStock: 4.5,
      minStock: 1.25,
      costPerUnit: 18000,
    }),
  });
  assert.equal(ownerEditIngRes.status, 200);
  const editedGula = (await ownerEditIngRes.json()).ingredient;
  assert.equal(editedGula.name, "Gula Pasir Premium CI");
  assert.equal(editedGula.currentStock, 4.5);

  // Deleting an ingredient linked to a menu recipe must fail cleanly (400)
  assert.equal(
    (
      await fetch(`${BASE}/api/inventory/${arabikaIng.id}`, {
        method: "DELETE",
        headers: { Cookie: ownerCookie },
      })
    ).status,
    400
  );

  // Clean up unlinked CI test ingredients
  assert.equal(
    (
      await fetch(`${BASE}/api/inventory/${gulaCi.id}`, {
        method: "DELETE",
        headers: { Cookie: ownerCookie },
      })
    ).status,
    200
  );
  assert.equal(
    (
      await fetch(`${BASE}/api/inventory/${sirupCi.id}`, {
        method: "DELETE",
        headers: { Cookie: ownerCookie },
      })
    ).status,
    200
  );

  // Instant offboarding test
  const createdUser = await (
    await fetch(`${BASE}/api/users`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: ownerCookie },
      body: JSON.stringify({ name: "CI Staff", username: "ci_staff", role: "CASHIER", pin: "5566" }),
    })
  ).json();
  const ciLogin = await fetch(`${BASE}/api/auth/pin-login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "ci_staff", pin: "5566", expectedRole: "CASHIER" }),
  });
  const ciCookie = extractCookie(ciLogin.headers.getSetCookie(), "teras_staff_session");
  assert.equal((await fetch(`${BASE}/api/auth/me`, { headers: { Cookie: ciCookie } })).status, 200);

  await fetch(`${BASE}/api/users/${createdUser.user.id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Cookie: ownerCookie },
    body: JSON.stringify({ isActive: false }),
  });
  assert.equal((await fetch(`${BASE}/api/auth/me`, { headers: { Cookie: ciCookie } })).status, 401);
  console.log("PASS [7/7]: OWNER Audit, QRIS Listener toggle & instant offboarding");
}

async function main() {
  const tempDbDir = fs.mkdtempSync(path.join(os.tmpdir(), "teras-rasa-e2e-"));

  const isWin = process.platform === "win32";
  const server = spawn(
    isWin ? "cmd.exe" : "npx",
    isWin
      ? ["/c", "npx", "next", "start", "-p", String(PORT)]
      : ["next", "start", "-p", String(PORT)],
    {
      cwd: process.cwd(),
      stdio: "pipe",
      env: {
        ...process.env,
        PORT: String(PORT),
        USE_EMBEDDED_TEST_DB: "1",
        PGLITE_DATA_DIR: tempDbDir,
      },
    }
  );

  let logs = "";
  server.stdout.on("data", (d) => {
    logs += d.toString();
  });
  server.stderr.on("data", (d) => {
    logs += d.toString();
  });

  try {
    await waitForServer();
    await runSuite();
    console.log("CI_E2E_SUITE_PASSED");
  } catch (err) {
    console.error("CI_E2E_SUITE_FAILED:", err);
    console.error("SERVER_LOGS:", logs);
    process.exitCode = 1;
  } finally {
    if (isWin && server.pid) {
      spawn("taskkill", ["/pid", String(server.pid), "/T", "/F"]);
    } else {
      server.kill("SIGTERM");
    }
    setTimeout(() => {
      fs.rmSync(tempDbDir, { recursive: true, force: true });
    }, 800);
  }
}

main();
