import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { asc, desc } from "drizzle-orm";
import { getDb } from "@/db";
import { ensureDbReady } from "@/db/bootstrap";
import { accessAuditLogs, users } from "@/db/schema";
import { assertStaffPermission, recordAccessAudit } from "@/lib/auth";
import type { StaffRole } from "@/types/rbac";

export const dynamic = "force-dynamic";

export async function GET() {
  const guard = await assertStaffPermission(
    "USER_AND_PIN_MANAGEMENT",
    "/api/users"
  );
  if (!guard.ok) return guard.response;

  await ensureDbReady();
  const db = getDb();

  const [staffRows, accessLogs] = await Promise.all([
    db
      .select({
        id: users.id,
        name: users.name,
        username: users.username,
        email: users.email,
        role: users.role,
        failedPinAttempts: users.failedPinAttempts,
        lockedUntil: users.lockedUntil,
        isActive: users.isActive,
        lastLoginAt: users.lastLoginAt,
        createdAt: users.createdAt,
        hasPin: users.pinHash,
        hasPassword: users.passwordHash,
      })
      .from(users)
      .orderBy(asc(users.role), asc(users.name)),
    db
      .select()
      .from(accessAuditLogs)
      .orderBy(desc(accessAuditLogs.createdAt))
      .limit(50),
  ]);

  return NextResponse.json({
    users: staffRows.map((u) => ({
      id: u.id,
      name: u.name,
      username: u.username,
      email: u.email,
      role: u.role,
      failedPinAttempts: u.failedPinAttempts,
      lockedUntil: u.lockedUntil,
      isActive: u.isActive,
      lastLoginAt: u.lastLoginAt,
      createdAt: u.createdAt,
      hasPin: Boolean(u.hasPin),
      hasPassword: Boolean(u.hasPassword),
    })),
    accessLogs,
  });
}

export async function POST(req: Request) {
  const guard = await assertStaffPermission(
    "USER_AND_PIN_MANAGEMENT",
    "/api/users"
  );
  if (!guard.ok) return guard.response;

  await ensureDbReady();
  const db = getDb();

  try {
    const body = (await req.json()) as {
      name: string;
      username: string;
      email?: string;
      role: StaffRole;
      pin?: string;
      password?: string;
    };

    const name = body.name?.trim();
    const username = body.username?.trim().toLowerCase();
    const role = body.role;

    if (!name || !username || !["CASHIER", "KITCHEN", "MANAGER", "OWNER"].includes(role)) {
      return NextResponse.json(
        { error: "Nama, username, dan peran staf valid wajib diisi." },
        { status: 400 }
      );
    }

    if ((role === "CASHIER" || role === "KITCHEN") && !/^\d{4,6}$/.test(body.pin ?? "")) {
      return NextResponse.json(
        { error: "Staf Kasir dan Dapur wajib memiliki PIN 4–6 digit." },
        { status: 400 }
      );
    }

    if ((role === "MANAGER" || role === "OWNER") && (!body.password || body.password.length < 6)) {
      return NextResponse.json(
        { error: "Manager dan Owner wajib memiliki password minimal 6 karakter." },
        { status: 400 }
      );
    }

    const pinHash = body.pin?.trim() ? await bcrypt.hash(body.pin.trim(), 10) : null;
    const passwordHash = body.password ? await bcrypt.hash(body.password, 10) : null;

    const [created] = await db
      .insert(users)
      .values({
        name,
        username,
        email: body.email?.trim().toLowerCase() || null,
        role,
        pinHash,
        passwordHash,
        isActive: true,
      })
      .returning({
        id: users.id,
        name: users.name,
        username: users.username,
        email: users.email,
        role: users.role,
        isActive: users.isActive,
        createdAt: users.createdAt,
      });

    await recordAccessAudit({
      actorUserId: guard.session.userId,
      actorRole: guard.session.role,
      action: "USER_CREATED",
      targetResource: `user:${created.username}`,
      metadata: { createdUserId: created.id, role: created.role },
    });

    return NextResponse.json({ user: created }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Gagal membuat akun staf (username/email mungkin sudah terpakai).",
      },
      { status: 400 }
    );
  }
}
