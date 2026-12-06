import { spawn } from "node:child_process";
import crypto from "node:crypto";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const PORT = Number(process.env.CI_TEST_PORT || 3010);
const BASE = `http://127.0.0.1:${PORT}`;
const SECRET =
  process.env.QRIS_WEBHOOK_SECRET || "teras-rasa-heritage-webhook-secret-2026";

function extractCookie(setCookieHeaders, name) {
  for (const h of setCookieHeaders) {
    const part = h.split(";")[0];
    if (part.startsWith(`${name}=`)) return part;
  }
  return null;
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
  // 1. Health & Unauthenticated Protection
  const healthRes = await fetch(`${BASE}/api/health`);
  assert.equal(healthRes.status, 200);
  const health = await healthRes.json();
  assert.equal(health.ok, true);

  for (const route of ["/pos", "/kds", "/admin", "/admin/users-pin"]) {
    const res = await fetch(`${BASE}${route}`, { redirect: "manual" });
    assert.equal(res.status, 307, `Expected 307 redirect for ${route}`);
    assert.ok(res.headers.get("location")?.includes("/gate"));
  }
  for (const api of [
    "/api/users",
    "/api/audit/qris",
    "/api/admin/dashboard",
    "/api/admin/gateway",
    "/api/admin/listener-devices",
    "/api/shifts",
    "/api/orders",
  ]) {
    const res = await fetch(`${BASE}${api}`);
    assert.equal(res.status, 401, `Expected 401 for unauthenticated ${api}`);
  }
  console.log("PASS [1/8]: Health check & unauthenticated fail-closed guards");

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
  console.log("PASS [2/7]: Customer QR instant session & table isolation");

  // 3. QRIS Webhook Cryptographic Verification, Amount Tampering Guard & Idempotency
  const badSigRes = await fetch(`${BASE}/api/webhooks/qris`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      order_id: qrOrder.order.orderNumber,
      status_code: "200",
      gross_amount: String(qrOrder.order.totalAmount),
      transaction_status: "settlement",
      signature_key: "invalid-forged-key",
    }),
  });
  assert.equal(badSigRes.status, 401);

  const tamperedAmount = qrOrder.order.totalAmount - 10000;
  const tamperedSig = crypto
    .createHash("sha512")
    .update(`${qrOrder.order.orderNumber}200${tamperedAmount}${SECRET}`)
    .digest("hex");
  const mismatchRes = await fetch(`${BASE}/api/webhooks/qris`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      order_id: qrOrder.order.orderNumber,
      status_code: "200",
      gross_amount: String(tamperedAmount),
      transaction_status: "settlement",
      signature_key: tamperedSig,
    }),
  });
  assert.equal(mismatchRes.status, 400, "Amount mismatch must be rejected");

  const validSig = crypto
    .createHash("sha512")
    .update(`${qrOrder.order.orderNumber}200${qrOrder.order.totalAmount}${SECRET}`)
    .digest("hex");
  const settleRes = await fetch(`${BASE}/api/webhooks/qris`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      order_id: qrOrder.order.orderNumber,
      status_code: "200",
      gross_amount: String(qrOrder.order.totalAmount),
      transaction_status: "settlement",
      transaction_id: qrOrder.payment.gatewayRefId,
      signature_key: validSig,
    }),
  });
  assert.equal(settleRes.status, 200);
  assert.equal((await settleRes.json()).paymentStatus, "PAID");

  const dupRes = await fetch(`${BASE}/api/webhooks/qris`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      order_id: qrOrder.order.orderNumber,
      status_code: "200",
      gross_amount: String(qrOrder.order.totalAmount),
      transaction_status: "settlement",
      transaction_id: qrOrder.payment.gatewayRefId,
      signature_key: validSig,
    }),
  });
  assert.equal(dupRes.status, 200);
  assert.equal((await dupRes.json()).idempotent, true);
  console.log("PASS [3/7]: QRIS SHA-512 webhook, amount match & idempotency");

  // 4. PIN Lockout & CASHIER RBAC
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
  assert.equal((await fetch(`${BASE}/api/users`, { headers: { Cookie: cashierCookie } })).status, 403);
  console.log("PASS [4/7]: PIN rate-limit lockout & CASHIER RBAC enforcement");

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
  console.log("PASS [5/7]: KITCHEN KDS flow & void restriction");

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
  const mgrDash = await (
    await fetch(`${BASE}/api/admin/dashboard`, { headers: { Cookie: managerCookie } })
  ).json();
  assert.equal(mgrDash.ownerAuditRestricted, true);
  assert.equal((await fetch(`${BASE}/api/admin/gateway`, { headers: { Cookie: managerCookie } })).status, 403);
  console.log("PASS [6/7]: MANAGER report access & Owner-only secret guard");

  // 7. OWNER Full Access, Gateway Diagnostics & Instant Offboarding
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
  assert.equal((await fetch(`${BASE}/api/admin/gateway`, { headers: { Cookie: ownerCookie } })).status, 200);
  assert.equal((await fetch(`${BASE}/admin/users-pin`, { headers: { Cookie: ownerCookie } })).status, 200);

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
  console.log("PASS [7/8]: OWNER Gateway diagnostics & instant offboarding");

  // 8. Android QRIS Listener Device Auth, HMAC-SHA256, Idempotency & Settlement
  assert.equal(
    (await fetch(`${BASE}/api/admin/listener-devices`, { headers: { Cookie: managerCookie } })).status,
    403
  );

  const regDeviceRes = await fetch(`${BASE}/api/admin/listener-devices`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: ownerCookie },
    body: JSON.stringify({
      deviceId: "android-bridge-ci-01",
      deviceName: "HP Kasir Teras 1",
      merchantCode: "ID2026TERASRASA",
    }),
  });
  assert.equal(regDeviceRes.status, 201);
  const regDeviceJson = await regDeviceRes.json();
  const listenerSecret = regDeviceJson.device.secretKey;
  assert.ok(listenerSecret && listenerSecret.length >= 32);

  const qrisBridgeOrderRes = await fetch(`${BASE}/api/orders`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: tableCookie },
    body: JSON.stringify({
      tableNumber: "Meja 12",
      customerName: "Listener Test",
      orderSource: "QR_SELF_ORDER",
      paymentMethod: "QRIS",
      items: [{ menuItemId: kopi.id, quantity: 2 }],
    }),
  });
  assert.equal(qrisBridgeOrderRes.status, 201);
  const qrisBridgeOrder = await qrisBridgeOrderRes.json();

  const signalPayloadObj = {
    device_id: "android-bridge-ci-01",
    notification_hash: "notif-hash-ci-unique-0001",
    source_package: "com.gojek.partner",
    source_app_name: "GoPay Merchant",
    title: "Pembayaran QRIS Masuk",
    raw_text: `Pembayaran QRIS diterima sebesar Rp ${qrisBridgeOrder.order.totalAmount}`,
    parsed_amount: qrisBridgeOrder.order.totalAmount,
    notified_at: new Date().toISOString(),
    gateway_ref_id: "BRI-RRN-20261206-001",
  };
  const signalRawBody = JSON.stringify(signalPayloadObj);

  const signListener = (tsStr, bodyStr, secret = listenerSecret) =>
    crypto
      .createHmac("sha256", secret)
      .update(`${tsStr}.${bodyStr}`, "utf8")
      .digest("hex");

  // 8a. Reject expired timestamp (> 300s)
  const expiredTs = String(Math.floor(Date.now() / 1000) - 450);
  assert.equal(
    (
      await fetch(`${BASE}/api/payments/qris-signal`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Device-ID": "android-bridge-ci-01",
          "X-Timestamp": expiredTs,
          "X-Signature": signListener(expiredTs, signalRawBody),
        },
        body: signalRawBody,
      })
    ).status,
    401
  );

  // 8b. Reject unknown device & invalid HMAC
  const nowTs = String(Math.floor(Date.now() / 1000));
  assert.equal(
    (
      await fetch(`${BASE}/api/payments/qris-signal`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Device-ID": "unknown-device",
          "X-Timestamp": nowTs,
          "X-Signature": signListener(nowTs, signalRawBody),
        },
        body: signalRawBody,
      })
    ).status,
    401
  );
  assert.equal(
    (
      await fetch(`${BASE}/api/payments/qris-signal`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Device-ID": "android-bridge-ci-01",
          "X-Timestamp": nowTs,
          "X-Signature": "0".repeat(64),
        },
        body: signalRawBody,
      })
    ).status,
    401
  );

  // 8c. Valid signed signal settles PENDING_QRIS order
  const validSignalRes = await fetch(`${BASE}/api/payments/qris-signal`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Device-ID": "android-bridge-ci-01",
      "X-Timestamp": nowTs,
      "X-Signature": signListener(nowTs, signalRawBody),
    },
    body: signalRawBody,
  });
  assert.equal(validSignalRes.status, 200);
  const validSignalJson = await validSignalRes.json();
  assert.equal(validSignalJson.ok, true);
  assert.equal(validSignalJson.deduplicated, false);
  assert.equal(validSignalJson.matched, true);
  assert.equal(validSignalJson.matchStatus, "MATCHED");
  assert.equal(validSignalJson.orderId, qrisBridgeOrder.order.id);
  assert.ok(validSignalJson.paymentId);

  // 8d. Replay with same notification_hash -> 200 deduplicated
  const dupHashRes = await fetch(`${BASE}/api/payments/qris-signal`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Device-ID": "android-bridge-ci-01",
      "X-Timestamp": nowTs,
      "X-Signature": signListener(nowTs, signalRawBody),
    },
    body: signalRawBody,
  });
  assert.equal(dupHashRes.status, 200);
  const dupHashJson = await dupHashRes.json();
  assert.equal(dupHashJson.deduplicated, true);

  // 8e. Replay with new notification_hash but same gateway_ref_id -> 200 deduplicated
  const dupGatewayBody = JSON.stringify({
    ...signalPayloadObj,
    notification_hash: "notif-hash-ci-unique-0002",
  });
  const dupGwRes = await fetch(`${BASE}/api/payments/qris-signal`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Device-ID": "android-bridge-ci-01",
      "X-Timestamp": nowTs,
      "X-Signature": signListener(nowTs, dupGatewayBody),
    },
    body: dupGatewayBody,
  });
  assert.equal(dupGwRes.status, 200);
  const dupGwJson = await dupGwRes.json();
  assert.equal(dupGwJson.deduplicated, true);

  // 8f. Unmatched amount logs UNMATCHED without touching payments
  const unmatchedBody = JSON.stringify({
    ...signalPayloadObj,
    notification_hash: "notif-hash-ci-unique-0003",
    gateway_ref_id: "BRI-RRN-UNMATCHED-999",
    parsed_amount: 77777,
    raw_text: "QRIS diterima Rp 77777",
  });
  const unmatchedRes = await fetch(`${BASE}/api/payments/qris-signal`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Device-ID": "android-bridge-ci-01",
      "X-Timestamp": nowTs,
      "X-Signature": signListener(nowTs, unmatchedBody),
    },
    body: unmatchedBody,
  });
  assert.equal(unmatchedRes.status, 200);
  const unmatchedJson = await unmatchedRes.json();
  assert.equal(unmatchedJson.matched, false);
  assert.equal(unmatchedJson.matchStatus, "UNMATCHED");

  // 8g. Verify last_seen_at updated and QRIS audit record uses QRIS + ANDROID_QRIS_LISTENER
  const devicesState = await (
    await fetch(`${BASE}/api/admin/listener-devices`, { headers: { Cookie: ownerCookie } })
  ).json();
  const ciDevice = devicesState.devices.find((d) => d.deviceId === "android-bridge-ci-01");
  assert.ok(ciDevice?.lastSeenAt, "Expected lastSeenAt to be populated");
  assert.ok(
    devicesState.signals.some(
      (s) => s.orderId === qrisBridgeOrder.order.id && s.matchStatus === "MATCHED"
    ),
    "Expected MATCHED entry in qris_signal_logs"
  );
  assert.ok(
    devicesState.signals.some((s) => s.matchStatus === "UNMATCHED"),
    "Expected UNMATCHED entry in qris_signal_logs"
  );

  const auditRes = await (
    await fetch(`${BASE}/api/audit/qris`, { headers: { Cookie: ownerCookie } })
  ).json();
  const auditRows = Object.values(auditRes).find((v) => Array.isArray(v));
  assert.ok(
    Array.isArray(auditRows),
    `Expected array in /api/audit/qris response, got keys: ${Object.keys(auditRes).join(",")}`
  );
  const settledAuditRow = auditRows.find(
    (r) =>
      (r.orderId === qrisBridgeOrder.order.id ||
        r.orderNumber === qrisBridgeOrder.order.orderNumber) &&
      r.status === "SETTLED"
  );
  assert.ok(settledAuditRow, "Expected settled QRIS payment in /api/audit/qris");
  assert.equal(settledAuditRow.paymentMethod, "QRIS");
  assert.equal(settledAuditRow.gatewayProvider, "ANDROID_QRIS_LISTENER");

  // 8h. Disabled device is rejected with 403
  await fetch(`${BASE}/api/admin/listener-devices`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Cookie: ownerCookie },
    body: JSON.stringify({ deviceId: "android-bridge-ci-01", isActive: false }),
  });
  assert.equal(
    (
      await fetch(`${BASE}/api/payments/qris-signal`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Device-ID": "android-bridge-ci-01",
          "X-Timestamp": nowTs,
          "X-Signature": signListener(nowTs, signalRawBody),
        },
        body: signalRawBody,
      })
    ).status,
    403
  );
  console.log("PASS [8/8]: Android QRIS Listener HMAC, idempotency, settlement & device toggle");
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
        QRIS_PROVIDER: "LOCAL_SIMULATOR",
        IPAYMU_VA: "",
        IPAYMU_API_KEY: "",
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
