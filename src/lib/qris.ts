import { inArray } from "drizzle-orm";
import { getDb } from "@/db";
import { ensureDbReady } from "@/db/bootstrap";
import { storeSettings } from "@/db/schema";

export const QRIS_MDR_RATE = 0.007; // 0.7% standard Indonesian QRIS MDR

export function calculateMdrFee(grossAmount: number): number {
  return Math.round(grossAmount * QRIS_MDR_RATE);
}

export const QRIS_SETTING_KEYS = {
  MERCHANT_NAME: "qris_merchant_name",
  NMID: "qris_nmid",
  STATIC_PAYLOAD: "qris_static_payload",
  IMAGE_URL: "qris_image_url",
} as const;

export interface MerchantQrisConfig {
  merchantName: string;
  nmid: string;
  staticPayload: string;
  imageUrl: string;
  activeQrValue: string | null;
  hasConfiguredQris: boolean;
  mode: "EMVCO_QRIS_ACTIVE" | "IMAGE_QRIS_ACTIVE" | "COUNTER_QRIS_LISTENER";
}

/**
 * Returns optional env fallback static QRIS payload.
 */
export function getStaticMerchantQrisPayload(): string | null {
  const configured = process.env.QRIS_STATIC_PAYLOAD?.trim();
  return configured ? configured : null;
}

/**
 * Reads configured real merchant QRIS from PostgreSQL store_settings (with env fallback).
 */
export async function getMerchantQrisConfig(): Promise<MerchantQrisConfig> {
  await ensureDbReady();
  const db = getDb();

  const keys = Object.values(QRIS_SETTING_KEYS);
  const rows = await db
    .select()
    .from(storeSettings)
    .where(inArray(storeSettings.key, keys));

  const map = new Map(rows.map((r) => [r.key, r.value]));
  const merchantName =
    map.get(QRIS_SETTING_KEYS.MERCHANT_NAME)?.trim() || "Teras Rasa";
  const nmid = map.get(QRIS_SETTING_KEYS.NMID)?.trim() || "";
  const staticPayload =
    map.get(QRIS_SETTING_KEYS.STATIC_PAYLOAD)?.trim() ||
    getStaticMerchantQrisPayload() ||
    "";
  const imageUrl = map.get(QRIS_SETTING_KEYS.IMAGE_URL)?.trim() || "";

  const activeQrValue = staticPayload || imageUrl || null;
  const mode: MerchantQrisConfig["mode"] = staticPayload
    ? "EMVCO_QRIS_ACTIVE"
    : imageUrl
      ? "IMAGE_QRIS_ACTIVE"
      : "COUNTER_QRIS_LISTENER";

  return {
    merchantName,
    nmid,
    staticPayload,
    imageUrl,
    activeQrValue,
    hasConfiguredQris: Boolean(activeQrValue),
    mode,
  };
}

export interface PendingQrisPaymentIntent {
  provider: "ANDROID_QRIS_LISTENER";
  gatewayRefId: string;
  qrisString: string | null;
  merchantName: string;
  nmid: string;
  expiresAt: Date;
}

/**
 * Creates a pending QRIS payment intent using the cafe's real configured QRIS
 * to be settled when Teras Rasa QRIS Listener receives a matching signal.
 */
export async function createPendingQrisPaymentIntent(params: {
  orderNumber: string;
}): Promise<PendingQrisPaymentIntent> {
  const config = await getMerchantQrisConfig();
  const expiresAt = new Date(Date.now() + 15 * 60_000);
  return {
    provider: "ANDROID_QRIS_LISTENER",
    gatewayRefId: `QRIS-${params.orderNumber}-${Date.now()}`,
    qrisString: config.activeQrValue,
    merchantName: config.merchantName,
    nmid: config.nmid,
    expiresAt,
  };
}
