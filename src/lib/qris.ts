import crypto from "node:crypto";

export const QRIS_MDR_RATE = 0.007; // 0.7% standard Indonesian QRIS MDR

export function calculateMdrFee(grossAmount: number): number {
  return Math.round(grossAmount * QRIS_MDR_RATE);
}

/**
 * Generates an EMVCo-style locked exact-amount dynamic QRIS payload for local sandbox testing.
 */
export function buildDynamicQrisString(params: {
  orderNumber: string;
  gatewayRefId: string;
  amount: number;
  expiresAt: Date;
}): string {
  const amountStr = String(params.amount);
  const amountTag = `54${String(amountStr.length).padStart(2, "0")}${amountStr}`;
  const refTag = `62${String(params.gatewayRefId.length + 4).padStart(2, "0")}01${String(
    params.gatewayRefId.length
  ).padStart(2, "0")}${params.gatewayRefId}`;
  const expUnix = Math.floor(params.expiresAt.getTime() / 1000);
  const body = `00020101021226590014ID.TERASRASA.QRIS0118936009140000010240212${params.orderNumber}520458125303360${amountTag}5802ID5910TERAS RASA6010NUSANTARA${refTag}9910${expUnix}6304`;
  const crc = crypto
    .createHash("sha256")
    .update(body)
    .digest("hex")
    .slice(0, 4)
    .toUpperCase();
  return `${body}${crc}`;
}

export function getWebhookSecret(): string {
  return (
    process.env.QRIS_WEBHOOK_SECRET ||
    "teras-rasa-heritage-webhook-secret-2026"
  );
}

/**
 * Local simulator SHA-512 signature helper (used when QRIS_PROVIDER=LOCAL_SIMULATOR).
 */
export function computeMidtransSha512(params: {
  orderId: string;
  statusCode: string;
  grossAmount: string;
  secret?: string;
}): string {
  const key = params.secret ?? getWebhookSecret();
  return crypto
    .createHash("sha512")
    .update(`${params.orderId}${params.statusCode}${params.grossAmount}${key}`)
    .digest("hex");
}

/**
 * iPaymu API v2 Outbound Request Signature:
 * StringToSign = METHOD + ":" + VA + ":" + SHA256(jsonBody).toLowerCase() + ":" + API_KEY
 * Signature = HMAC-SHA256(StringToSign, API_KEY).hex()
 */
export function computeIpaymuSignature(params: {
  method: string;
  va: string;
  apiKey: string;
  jsonBody: string;
}): string {
  const bodyHash = crypto
    .createHash("sha256")
    .update(params.jsonBody)
    .digest("hex")
    .toLowerCase();
  const stringToSign = `${params.method.toUpperCase()}:${params.va}:${bodyHash}:${params.apiKey}`;
  return crypto
    .createHmac("sha256", params.apiKey)
    .update(stringToSign)
    .digest("hex");
}

/**
 * Formats timestamp as YYYYMMDDHHmmss (14 digits) in Asia/Jakarta time for iPaymu API v2.
 */
export function formatIpaymuTimestamp(date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(date);

  const map = new Map(parts.map((p) => [p.type, p.value]));
  return `${map.get("year")}${map.get("month")}${map.get("day")}${map.get("hour")}${map.get("minute")}${map.get("second")}`;
}

/**
 * Verifies iPaymu callback HMAC-SHA256 X-Signature header computed over raw body using VA as secret.
 */
export function verifyIpaymuCallbackSignature(params: {
  rawBody: string;
  headerSignature: string | null;
  va: string;
}): boolean {
  if (!params.headerSignature || !params.va) return false;
  const expected = crypto
    .createHmac("sha256", params.va)
    .update(params.rawBody)
    .digest("hex");

  const a = Buffer.from(params.headerSignature.trim().toLowerCase());
  const b = Buffer.from(expected.toLowerCase());
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function verifyLocalSimulatorSignature(params: {
  orderId: string;
  statusCode: string;
  grossAmount: string;
  signatureKey?: string | null;
}): boolean {
  if (!params.signatureKey) return false;
  const expected = computeMidtransSha512({
    orderId: params.orderId,
    statusCode: params.statusCode,
    grossAmount: params.grossAmount,
  });
  const a = Buffer.from(params.signatureKey.toLowerCase());
  const b = Buffer.from(expected.toLowerCase());
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
