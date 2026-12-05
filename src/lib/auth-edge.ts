import type { StaffRole } from "@/types/rbac";

export const STAFF_COOKIE_NAME = "teras_staff_session";
export const TABLE_COOKIE_NAME = "teras_table_session";

export interface StaffCookiePayload {
  sid: string;
  uid: string;
  role: StaffRole;
  exp: number; // unix ms
}

export interface TableCookiePayload {
  tc: string; // normalized table code e.g. 'meja-12'
  tl: string; // display label e.g. 'Meja 12'
  exp: number; // unix ms
}

function getSessionSecret(): string {
  return (
    process.env.AUTH_SESSION_SECRET ||
    "teras-rasa-warisan-nusantara-session-secret-2026"
  );
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(str: string): Uint8Array {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((str.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function toHex(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

async function signHmacHex(message: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(getSessionSecret()),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(message));
  return toHex(sig);
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export function generateRandomHex(byteLen = 24): string {
  const bytes = new Uint8Array(byteLen);
  crypto.getRandomValues(bytes);
  return toHex(bytes.buffer);
}

export async function signCookieToken<T extends object>(
  rawToken: string,
  payload: T
): Promise<string> {
  const encoded = toBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const dataToSign = `${rawToken}.${encoded}`;
  const sig = await signHmacHex(dataToSign);
  return `${dataToSign}.${sig}`;
}

export async function verifyCookieToken<T extends { exp: number }>(
  cookieValue: string | undefined | null
): Promise<{ rawToken: string; payload: T } | null> {
  if (!cookieValue) return null;
  const parts = cookieValue.split(".");
  if (parts.length !== 3) return null;
  const [rawToken, encoded, sig] = parts;
  if (!rawToken || !encoded || !sig) return null;

  const expectedSig = await signHmacHex(`${rawToken}.${encoded}`);
  if (!constantTimeEqual(sig, expectedSig)) return null;

  try {
    const jsonText = new TextDecoder().decode(fromBase64Url(encoded));
    const payload = JSON.parse(jsonText) as T;
    if (!payload.exp || Date.now() > payload.exp) {
      return null;
    }
    return { rawToken, payload };
  } catch {
    return null;
  }
}

export function normalizeTableIdentity(input: string): {
  code: string;
  label: string;
} {
  const trimmed = decodeURIComponent(input).trim();
  const match = trimmed.match(/(\d+)/);
  if (match) {
    const num = match[1];
    return {
      code: `meja-${num}`,
      label: `Meja ${num}`,
    };
  }
  const cleanCode = trimmed.toLowerCase().replace(/\s+/g, "-");
  return {
    code: cleanCode || "takeaway",
    label: trimmed || "Takeaway",
  };
}
