export const QRIS_MDR_RATE = 0.007; // 0.7% standard Indonesian QRIS MDR

export function calculateMdrFee(grossAmount: number): number {
  return Math.round(grossAmount * QRIS_MDR_RATE);
}

/**
 * Returns the cafe's official merchant static QRIS payload string if configured
 * in QRIS_STATIC_PAYLOAD (e.g. from merchant QRIS standee / sticker), or null
 * when customers scan the physical QRIS display at the cashier/table.
 */
export function getStaticMerchantQrisPayload(): string | null {
  const configured = process.env.QRIS_STATIC_PAYLOAD?.trim();
  return configured ? configured : null;
}

export interface PendingQrisPaymentIntent {
  provider: "ANDROID_QRIS_LISTENER";
  gatewayRefId: string;
  qrisString: string | null;
  expiresAt: Date;
}

/**
 * Creates a pending QRIS payment intent to be settled automatically when
 * Teras Rasa QRIS Listener receives a matching payment notification.
 */
export function createPendingQrisPaymentIntent(params: {
  orderNumber: string;
}): PendingQrisPaymentIntent {
  const expiresAt = new Date(Date.now() + 15 * 60_000);
  return {
    provider: "ANDROID_QRIS_LISTENER",
    gatewayRefId: `QRIS-${params.orderNumber}-${Date.now()}`,
    qrisString: getStaticMerchantQrisPayload(),
    expiresAt,
  };
}
