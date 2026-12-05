import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { eq, or, sql } from "drizzle-orm";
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

export async function POST(req: Request) {
  await ensureDbReady();
  const db = getDb();

  try {
    const body = (await req.json()) as {
      identifier: string; // username or email
      password: string;
      expectedRole?: "MANAGER" | "OWNER";
      deviceLabel?: string;
    };

    const identifier = body.identifier?.trim().toLowerCase();
    const password = body.password ?? "";

    if (!identifier || !password) {
      return NextResponse.json(
        { error: "Username/email dan password wajib diisi." },
        { status: 400 }
      );
    }

    const [user] = await db
      .select()
      .from(users)
      .where(or(eq(users.username, identifier), eq(users.email, identifier)))
      .limit(1);

    if (!user || !user.isActive) {
      await recordAccessAudit({
        actorRole: body.expectedRole ?? "MANAGER",
        action: "LOGIN_FAILED",
        targetResource: "/api/auth/login",
        metadata: { identifier, reason: "USER_NOT_FOUND_OR_INACTIVE" },
      });
      return NextResponse.json(
        { error: "Kredensial tidak valid atau akun dinonaktifkan." },
        { status: 401 }
      );
    }

    if (body.expectedRole && user.role !== body.expectedRole) {
      return NextResponse.json(
        {
          error: `Akun ${user.name} berperan sebagai ${user.role}, bukan ${body.expectedRole}.`,
        },
        { status: 403 }
      );
    }

    const passwordValid = user.passwordHash
      ? await bcrypt.compare(password, user.passwordHash)
      : false;

    if (!passwordValid) {
      await recordAccessAudit({
        actorUserId: user.id,
        actorRole: user.role,
        action: "LOGIN_FAILED",
        targetResource: "/api/auth/login",
        metadata: { identifier, reason: "INVALID_PASSWORD" },
      });
      return NextResponse.json(
        { error: "Username/email atau password salah." },
        { status: 401 }
      );
    }

    const ttlMs = 12 * 60 * 60 * 1000;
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
        deviceLabel: body.deviceLabel?.trim() || "Desktop Admin",
        expiresAt,
      })
      .returning();

    await db
      .update(users)
      .set({
        lastLoginAt: sql`NOW()`,
        updatedAt: sql`NOW()`,
      })
      .where(eq(users.id, user.id));

    await recordAccessAudit({
      actorUserId: user.id,
      actorRole: staffRole,
      action: "LOGIN_SUCCESS",
      targetResource: "/api/auth/login",
      metadata: { method: "PASSWORD", sessionId: createdSession.id },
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
      { error: err instanceof Error ? err.message : "Gagal login." },
      { status: 500 }
    );
  }
}
