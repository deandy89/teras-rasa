import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { eq, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { ensureDbReady } from "@/db/bootstrap";
import { staffSessions } from "@/db/schema";
import {
  getVerifiedStaffSession,
  hashTokenSha256,
  recordAccessAudit,
} from "@/lib/auth";
import {
  STAFF_COOKIE_NAME,
  type StaffCookiePayload,
  verifyCookieToken,
} from "@/lib/auth-edge";

export async function POST() {
  await ensureDbReady();
  const db = getDb();

  const session = await getVerifiedStaffSession();
  const cookieStore = await cookies();
  const rawCookie = cookieStore.get(STAFF_COOKIE_NAME)?.value;
  const parsed = await verifyCookieToken<StaffCookiePayload>(rawCookie);

  if (parsed) {
    const tokenHash = hashTokenSha256(parsed.rawToken);
    await db
      .update(staffSessions)
      .set({ revokedAt: sql`NOW()` })
      .where(eq(staffSessions.tokenHash, tokenHash));
  }

  if (session) {
    await recordAccessAudit({
      actorUserId: session.userId,
      actorRole: session.role,
      action: "LOGOUT",
      targetResource: "/api/auth/logout",
    });
  }

  const response = NextResponse.json({ ok: true });
  response.cookies.set(STAFF_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
  return response;
}
