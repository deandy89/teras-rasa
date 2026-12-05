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
    "/api/shifts",
    "/api/orders",
  ]) {
    const res = await fetch(`${BASE}${api}`);
    assert.equal(res.status, 401, `Expected 401 for unauthenticated ${api}`);
  }
  console.log("PASS [1/7]: Health check & unauthenticated fail-closed guards");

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
  console.log("PASS [7/7]: OWNER Gateway diagnostics & instant offboarding");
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
