import crypto from "node:crypto";

export const QRIS_MDR_RATE = 0.007; // 0.7% standard Indonesian QRIS MDR

export function calculateMdrFee(grossAmount: number): number {
  return Math.round(grossAmount * QRIS_MDR_RATE);
}

/**
 * Generates an EMVCo-style locked exact-amount dynamic QRIS payload.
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
    process.env.MIDTRANS_SERVER_KEY ||
    "teras-rasa-heritage-webhook-secret-2026"
  );
}

/**
 * Midtrans-compatible SHA-512 signature:
 * SHA512(order_id + status_code + gross_amount + server_key)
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

export function verifyWebhookSignature(params: {
  orderId: string;
  statusCode: string;
  grossAmount: string;
  signatureKey?: string | null;
  xCallbackToken?: string | null;
}): { valid: boolean; provider: string } {
  const xenditToken = process.env.XENDIT_CALLBACK_TOKEN;
  if (params.xCallbackToken && xenditToken) {
    const a = Buffer.from(params.xCallbackToken);
    const b = Buffer.from(xenditToken);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      return { valid: true, provider: "XENDIT" };
    }
    return { valid: false, provider: "XENDIT" };
  }

  if (params.signatureKey) {
    const expected = computeMidtransSha512({
      orderId: params.orderId,
      statusCode: params.statusCode,
      grossAmount: params.grossAmount,
    });
    const a = Buffer.from(params.signatureKey.toLowerCase());
    const b = Buffer.from(expected.toLowerCase());
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      return {
        valid: true,
        provider: process.env.MIDTRANS_SERVER_KEY ? "MIDTRANS" : "LOCAL_SIMULATOR",
      };
    }
  }

  return { valid: false, provider: "UNKNOWN" };
}
