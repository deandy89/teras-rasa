import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { ensureDbReady } from "@/db/bootstrap";
import { cafeTables, tableGuestSessions } from "@/db/schema";
import { hashTokenSha256 } from "@/lib/auth";
import {
  generateRandomHex,
  normalizeTableIdentity,
  signCookieToken,
  TABLE_COOKIE_NAME,
  type TableCookiePayload,
} from "@/lib/auth-edge";

export async function POST(req: Request) {
  await ensureDbReady();
  const db = getDb();

  try {
    const body = (await req.json()) as { tableCode: string };
    const { code, label } = normalizeTableIdentity(body.tableCode || "meja-12");

    const [tableRow] = await db
      .select()
      .from(cafeTables)
      .where(eq(cafeTables.code, code))
      .limit(1);

    const resolvedLabel = tableRow?.label ?? label;
    const ttlMs = 8 * 60 * 60 * 1000;
    const expiresAt = new Date(Date.now() + ttlMs);
    const rawToken = generateRandomHex(24);
    const sessionTokenHash = hashTokenSha256(rawToken);

    await db.insert(tableGuestSessions).values({
      tableCode: code,
      sessionTokenHash,
      expiresAt,
    });

    const signed = await signCookieToken<TableCookiePayload>(rawToken, {
      tc: code,
      tl: resolvedLabel,
      exp: expiresAt.getTime(),
    });

    const response = NextResponse.json({
      tableCode: code,
      tableLabel: resolvedLabel,
      expiresAt: expiresAt.toISOString(),
    });

    response.cookies.set(TABLE_COOKIE_NAME, signed, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: Math.floor(ttlMs / 1000),
    });

    return response;
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Gagal membuat sesi meja." },
      { status: 400 }
    );
  }
}
