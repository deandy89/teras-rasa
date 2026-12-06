import crypto from "crypto";

export const LISTENER_TIMESTAMP_TOLERANCE_SECONDS = 300;
export const LISTENER_RATE_LIMIT_MAX_REQUESTS = 120;
export const LISTENER_RATE_LIMIT_WINDOW_MS = 60_000;
export const ANDROID_QRIS_PROVIDER = "ANDROID_QRIS_LISTENER";

export interface TimestampValidationResult {
  valid: boolean;
  timestampMs: number | null;
  skewSeconds: number | null;
  reason?: string;
}

export interface VerifyListenerSignatureParams {
  secretKey: string;
  deviceId: string;
  rawTimestamp: string;
  rawBody: string;
  providedSignature: string | null | undefined;
}

export interface ParsedQrisSignalPayload {
  deviceIdFromBody?: string;
  notificationHash: string;
  sourcePackage: string;
  sourceAppName: string | null;
  title: string | null;
  rawText: string;
  parsedAmount: number;
  notifiedAt: Date | null;
  orderId: string | null;
  gatewayRefId: string | null;
}

/**
 * Validates X-Timestamp (Unix seconds, Unix milliseconds, or ISO-8601)
 * against the server clock within +/- 300 seconds.
 */
export function parseListenerTimestamp(
  rawTimestamp: string | null | undefined,
  nowMs: number = Date.now(),
  toleranceSeconds: number = LISTENER_TIMESTAMP_TOLERANCE_SECONDS
): TimestampValidationResult {
  const trimmed = rawTimestamp?.trim();
  if (!trimmed) {
    return {
      valid: false,
      timestampMs: null,
      skewSeconds: null,
      reason: "Header X-Timestamp wajib diisi",
    };
  }

  let timestampMs: number;
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    const numericValue = Number(trimmed);
    if (!Number.isFinite(numericValue) || numericValue <= 0) {
      return {
        valid: false,
        timestampMs: null,
        skewSeconds: null,
        reason: "Format X-Timestamp numerik tidak valid",
      };
    }
    // Unix seconds (< 1e12) vs Unix milliseconds (>= 1e12)
    timestampMs =
      numericValue < 1_000_000_000_000
        ? Math.round(numericValue * 1000)
        : Math.round(numericValue);
  } else {
    const parsedIso = Date.parse(trimmed);
    if (!Number.isFinite(parsedIso)) {
      return {
        valid: false,
        timestampMs: null,
        skewSeconds: null,
        reason: "Format X-Timestamp harus Unix epoch atau ISO-8601",
      };
    }
    timestampMs = parsedIso;
  }

  const diffMs = Math.abs(nowMs - timestampMs);
  const skewSeconds = Math.round((nowMs - timestampMs) / 1000);
  if (diffMs > toleranceSeconds * 1000) {
    return {
      valid: false,
      timestampMs,
      skewSeconds,
      reason: `X-Timestamp kedaluwarsa atau melebihi toleransi ±${toleranceSeconds} detik`,
    };
  }

  return {
    valid: true,
    timestampMs,
    skewSeconds,
  };
}

function timingSafeEqualUtf8(expected: string, actual: string): boolean {
  const expectedBuf = Buffer.from(expected, "utf8");
  const actualBuf = Buffer.from(actual, "utf8");
  if (expectedBuf.length === 0 || expectedBuf.length !== actualBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}

/**
 * Generates canonical HMAC-SHA256 hex signature over `${rawTimestamp}.${rawBody}`.
 */
export function computeListenerSignature(
  secretKey: string,
  rawTimestamp: string,
  rawBody: string
): string {
  return crypto
    .createHmac("sha256", secretKey)
    .update(`${rawTimestamp}.${rawBody}`, "utf8")
    .digest("hex");
}

/**
 * Verifies X-Signature via HMAC-SHA256 using crypto.timingSafeEqual.
 * Primary signed string is `${rawTimestamp}.${rawBody}`; also accepts
 * `${rawTimestamp}:${rawBody}`, `${deviceId}:${rawTimestamp}:${rawBody}`,
 * `${deviceId}.${rawTimestamp}.${rawBody}`, and rawBody (all hex or base64).
 */
export function verifyListenerDeviceSignature(
  params: VerifyListenerSignatureParams
): boolean {
  const secretKey = params.secretKey;
  const providedRaw = params.providedSignature?.trim();
  if (!secretKey || !providedRaw) {
    return false;
  }

  const stripped = providedRaw.replace(/^(sha256|hmac-sha256)=/i, "").trim();
  if (!stripped) {
    return false;
  }

  const isHex = /^[0-9a-fA-F]{64}$/.test(stripped);
  const normalizedHex = stripped.toLowerCase();

  const signedMessages = [
    `${params.rawTimestamp}.${params.rawBody}`,
    `${params.rawTimestamp}:${params.rawBody}`,
    `${params.deviceId}:${params.rawTimestamp}:${params.rawBody}`,
    `${params.deviceId}.${params.rawTimestamp}.${params.rawBody}`,
    params.rawBody,
  ];

  let matched = false;
  for (const message of signedMessages) {
    const hmac = crypto.createHmac("sha256", secretKey).update(message, "utf8");
    const expectedHex = hmac.digest("hex");
    if (isHex && timingSafeEqualUtf8(expectedHex, normalizedHex)) {
      matched = true;
    }

    const expectedBase64 = crypto
      .createHmac("sha256", secretKey)
      .update(message, "utf8")
      .digest("base64");
    if (timingSafeEqualUtf8(expectedBase64, stripped)) {
      matched = true;
    }
  }

  return matched;
}

export function extractOrderNumberHint(text: string): string | null {
  const match = text.match(/\b(TR-\d+)\b/i);
  return match ? match[1].toUpperCase() : null;
}

export function parseNotifiedAt(value: unknown): Date | null {
  if (value === null || value === undefined || value === "") {
    return null;
  }
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    const ms = value < 1_000_000_000_000 ? Math.round(value * 1000) : Math.round(value);
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (/^\d+$/.test(trimmed)) {
      const n = Number(trimmed);
      if (Number.isFinite(n) && n > 0) {
        const ms = n < 1_000_000_000_000 ? Math.round(n * 1000) : Math.round(n);
        const d = new Date(ms);
        return Number.isNaN(d.getTime()) ? null : d;
      }
    }
    const ms = Date.parse(trimmed);
    if (Number.isFinite(ms)) {
      return new Date(ms);
    }
  }
  return null;
}

function readOptionalTrimmedString(
  obj: Record<string, unknown>,
  key: string,
  maxLength: number
): string | null {
  const raw = obj[key];
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, maxLength);
}

export function validateQrisSignalPayload(
  body: unknown
): { ok: true; data: ParsedQrisSignalPayload } | { ok: false; error: string } {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, error: "Payload JSON harus berupa object" };
  }

  const record = body as Record<string, unknown>;
  const deviceIdFromBody = readOptionalTrimmedString(record, "device_id", 100) ?? undefined;

  const notificationHash = readOptionalTrimmedString(record, "notification_hash", 128);
  if (!notificationHash) {
    return { ok: false, error: "Field notification_hash wajib diisi" };
  }

  const sourcePackage = readOptionalTrimmedString(record, "source_package", 160);
  if (!sourcePackage) {
    return { ok: false, error: "Field source_package wajib diisi" };
  }

  const rawTextRaw = typeof record.raw_text === "string" ? record.raw_text.trim() : "";
  if (!rawTextRaw) {
    return { ok: false, error: "Field raw_text wajib diisi" };
  }
  const rawText = rawTextRaw.slice(0, 4000);

  const rawAmount = record.parsed_amount;
  const parsedAmount =
    typeof rawAmount === "number"
      ? rawAmount
      : typeof rawAmount === "string" && rawAmount.trim() !== ""
        ? Number(rawAmount)
        : NaN;

  if (!Number.isInteger(parsedAmount) || parsedAmount <= 0 || parsedAmount > 1_000_000_000) {
    return {
      ok: false,
      error: "Field parsed_amount harus berupa bilangan bulat positif (nominal Rupiah)",
    };
  }

  return {
    ok: true,
    data: {
      deviceIdFromBody,
      notificationHash,
      sourcePackage,
      sourceAppName: readOptionalTrimmedString(record, "source_app_name", 120),
      title: readOptionalTrimmedString(record, "title", 500),
      rawText,
      parsedAmount,
      notifiedAt: parseNotifiedAt(record.notified_at),
      orderId: readOptionalTrimmedString(record, "order_id", 100),
      gatewayRefId: readOptionalTrimmedString(record, "gateway_ref_id", 120),
    },
  };
}

interface RateLimitBucket {
  count: number;
  resetAtMs: number;
}

const globalForRateLimit = globalThis as typeof globalThis & {
  __terasQrisListenerRateLimit?: Map<string, RateLimitBucket>;
};

export function checkListenerDeviceRateLimit(
  deviceId: string,
  nowMs: number = Date.now()
): { allowed: boolean; remaining: number; resetAtMs: number } {
  const store =
    globalForRateLimit.__terasQrisListenerRateLimit ??
    (globalForRateLimit.__terasQrisListenerRateLimit = new Map<string, RateLimitBucket>());

  const existing = store.get(deviceId);
  if (!existing || nowMs >= existing.resetAtMs) {
    const next: RateLimitBucket = {
      count: 1,
      resetAtMs: nowMs + LISTENER_RATE_LIMIT_WINDOW_MS,
    };
    store.set(deviceId, next);
    return {
      allowed: true,
      remaining: LISTENER_RATE_LIMIT_MAX_REQUESTS - 1,
      resetAtMs: next.resetAtMs,
    };
  }

  if (existing.count >= LISTENER_RATE_LIMIT_MAX_REQUESTS) {
    return {
      allowed: false,
      remaining: 0,
      resetAtMs: existing.resetAtMs,
    };
  }

  existing.count += 1;
  return {
    allowed: true,
    remaining: Math.max(0, LISTENER_RATE_LIMIT_MAX_REQUESTS - existing.count),
    resetAtMs: existing.resetAtMs,
  };
}
