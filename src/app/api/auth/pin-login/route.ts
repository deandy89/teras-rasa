import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { eq, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { ensureDbReady } from "@/db/bootstrap";
import { staffSessions, users } from "@/db/schema";
import { hashTokenSha256, recordAccessAudit } from "@/lib/auth";
import {
  generateRandomHex,
  signCookieToken,
  STAFF_COOKIE_NAME,
  type StaffCookiePayload,
} from "@/lib/auth-edge";
import { TERAS_RASA_ROLE_MATRIX, type StaffRole } from "@/types/rbac";

const MAX_PIN_ATTEMPTS = 5;
const LOCK_DURATION_MS = 5 * 60 * 1000;

export async function POST(req: Request) {
  await ensureDbReady();
  const db = getDb();

  try {
    const body = (await req.json()) as {
      username: string;
      pin: string;
      expectedRole?: "CASHIER" | "KITCHEN";
      deviceLabel?: string;
    };

    const username = body.username?.trim().toLowerCase();
    const pin = body.pin?.trim();

    if (!username || !pin || !/^\d{4,6}$/.test(pin)) {
      return NextResponse.json(
        { error: "Username staf dan PIN 4–6 digit wajib diisi." },
        { status: 400 }
      );
    }

    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.username, username))
      .limit(1);

    if (!user || !user.isActive) {
      await recordAccessAudit({
        actorRole: body.expectedRole ?? "CASHIER",
        action: "LOGIN_FAILED",
        targetResource: `/api/auth/pin-login`,
        metadata: { username, reason: "USER_NOT_FOUND_OR_INACTIVE" },
      });
      return NextResponse.json(
        { error: "Akun staf tidak ditemukan atau telah dinonaktifkan." },
        { status: 401 }
      );
    }

    if (user.role !== "CASHIER" && user.role !== "KITCHEN") {
      await recordAccessAudit({
        actorUserId: user.id,
        actorRole: user.role,
        action: "FORBIDDEN_ACCESS",
        targetResource: "/api/auth/pin-login",
        metadata: { reason: "PIN_LOGIN_RESTRICTED_TO_CASHIER_KITCHEN" },
      });
      return NextResponse.json(
        { error: "Akun Manager/Owner harus masuk menggunakan Username & Password." },
        { status: 403 }
      );
    }

    if (body.expectedRole && user.role !== body.expectedRole) {
      return NextResponse.json(
        {
          error: `Akun ${user.name} terdaftar sebagai ${user.role}, bukan ${body.expectedRole}.`,
        },
        { status: 403 }
      );
    }

    if (user.lockedUntil && user.lockedUntil.getTime() > Date.now()) {
      const waitSecs = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 1000);
      return NextResponse.json(
        {
          error: `PIN terkunci sementara akibat terlalu banyak percobaan. Coba lagi dalam ${waitSecs} detik.`,
          lockedUntil: user.lockedUntil.toISOString(),
        },
        { status: 429 }
      );
    }

    const pinValid = user.pinHash ? await bcrypt.compare(pin, user.pinHash) : false;
    if (!pinValid) {
      const nextAttempts = user.failedPinAttempts + 1;
      const shouldLock = nextAttempts >= MAX_PIN_ATTEMPTS;
      const lockedUntil = shouldLock
        ? new Date(Date.now() + LOCK_DURATION_MS)
        : null;

      await db
        .update(users)
        .set({
          failedPinAttempts: shouldLock ? 0 : nextAttempts,
          lockedUntil,
          updatedAt: sql`NOW()`,
        })
        .where(eq(users.id, user.id));

      await recordAccessAudit({
        actorUserId: user.id,
        actorRole: user.role,
        action: shouldLock ? "PIN_LOCKED" : "LOGIN_FAILED",
        targetResource: "/api/auth/pin-login",
        metadata: { username: user.username, attempts: nextAttempts },
      });

      return NextResponse.json(
        {
          error: shouldLock
            ? "PIN salah 5 kali. Akun dikunci selama 5 menit demi keamanan."
            : `PIN salah. Sisa percobaan: ${MAX_PIN_ATTEMPTS - nextAttempts}.`,
        },
        { status: shouldLock ? 429 : 401 }
      );
    }

    // Success: reset attempts, create staff session, set HttpOnly cookie
    const ttlMs = 12 * 60 * 60 * 1000; // 12-hour shift session
    const expiresAt = new Date(Date.now() + ttlMs);
    const rawToken = generateRandomHex(32);
    const tokenHash = hashTokenSha256(rawToken);
    const staffRole = user.role as StaffRole;

    const [createdSession] = await db
      .insert(staffSessions)
      .values({
        userId: user.id,
        tokenHash,
        role: staffRole,
        deviceLabel: body.deviceLabel?.trim() || "Tablet Operasional",
        expiresAt,
      })
      .returning();

    await db
      .update(users)
      .set({
        failedPinAttempts: 0,
        lockedUntil: null,
        lastLoginAt: sql`NOW()`,
        updatedAt: sql`NOW()`,
      })
      .where(eq(users.id, user.id));

    await recordAccessAudit({
      actorUserId: user.id,
      actorRole: staffRole,
      action: "LOGIN_SUCCESS",
      targetResource: "/api/auth/pin-login",
      metadata: { method: "PIN", sessionId: createdSession.id },
    });

    const signedCookie = await signCookieToken<StaffCookiePayload>(rawToken, {
      sid: createdSession.id,
      uid: user.id,
      role: staffRole,
      exp: expiresAt.getTime(),
    });

    const redirectTo = TERAS_RASA_ROLE_MATRIX[staffRole].primaryRoute;
    const response = NextResponse.json({
      user: {
        id: user.id,
        name: user.name,
        username: user.username,
        role: staffRole,
      },
      redirectTo,
    });

    response.cookies.set(STAFF_COOKIE_NAME, signedCookie, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: Math.floor(ttlMs / 1000),
    });

    return response;
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Gagal memproses login PIN." },
      { status: 500 }
    );
  }
}
