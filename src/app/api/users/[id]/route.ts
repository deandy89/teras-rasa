import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { and, eq, isNull, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { ensureDbReady } from "@/db/bootstrap";
import { staffSessions, users } from "@/db/schema";
import { assertStaffPermission, recordAccessAudit } from "@/lib/auth";
import type { StaffRole } from "@/types/rbac";

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const guard = await assertStaffPermission(
    "USER_AND_PIN_MANAGEMENT",
    "/api/users/[id]"
  );
  if (!guard.ok) return guard.response;

  await ensureDbReady();
  const db = getDb();
  const { id } = await context.params;

  try {
    const body = (await req.json()) as {
      name?: string;
      role?: StaffRole;
      isActive?: boolean;
      newPin?: string;
      newPassword?: string;
      unlockPin?: boolean;
    };

    const [existing] = await db
      .select()
      .from(users)
      .where(eq(users.id, id))
      .limit(1);

    if (!existing) {
      return NextResponse.json(
        { error: "Akun staf tidak ditemukan." },
        { status: 404 }
      );
    }

    // Prevent Owner from accidentally disabling themselves
    if (existing.id === guard.session.userId && body.isActive === false) {
      return NextResponse.json(
        { error: "Owner tidak dapat menonaktifkan akunnya sendiri saat sedang masuk." },
        { status: 400 }
      );
    }

    const updates: Partial<typeof users.$inferInsert> = {
      updatedAt: new Date(),
    };
    let shouldRevokeSessions = false;
    let auditAction = "USER_UPDATED";

    if (body.name !== undefined && body.name.trim()) {
      updates.name = body.name.trim();
    }
    if (body.role !== undefined && ["CASHIER", "KITCHEN", "MANAGER", "OWNER"].includes(body.role)) {
      if (body.role !== existing.role) {
        updates.role = body.role;
        shouldRevokeSessions = true;
      }
    }
    if (body.isActive !== undefined) {
      updates.isActive = body.isActive;
      if (!body.isActive) {
        shouldRevokeSessions = true;
        auditAction = "USER_DISABLED";
      }
    }
    if (body.newPin !== undefined && body.newPin.trim() !== "") {
      if (!/^\d{4,6}$/.test(body.newPin.trim())) {
        return NextResponse.json(
          { error: "PIN baru harus berupa 4–6 digit angka." },
          { status: 400 }
        );
      }
      updates.pinHash = await bcrypt.hash(body.newPin.trim(), 10);
      updates.failedPinAttempts = 0;
      updates.lockedUntil = null;
      shouldRevokeSessions = true;
      auditAction = "CREDENTIALS_RESET";
    }
    if (body.newPassword !== undefined && body.newPassword !== "") {
      if (body.newPassword.length < 6) {
        return NextResponse.json(
          { error: "Password baru minimal 6 karakter." },
          { status: 400 }
        );
      }
      updates.passwordHash = await bcrypt.hash(body.newPassword, 10);
      shouldRevokeSessions = true;
      auditAction = "CREDENTIALS_RESET";
    }
    if (body.unlockPin) {
      updates.failedPinAttempts = 0;
      updates.lockedUntil = null;
    }

    const [updated] = await db
      .update(users)
      .set(updates)
      .where(eq(users.id, id))
      .returning({
        id: users.id,
        name: users.name,
        username: users.username,
        email: users.email,
        role: users.role,
        isActive: users.isActive,
        failedPinAttempts: users.failedPinAttempts,
        lockedUntil: users.lockedUntil,
      });

    // Instant Offboarding: revoke all active sessions immediately when disabled/role changed/reset
    if (shouldRevokeSessions) {
      await db
        .update(staffSessions)
        .set({ revokedAt: sql`NOW()` })
        .where(
          and(eq(staffSessions.userId, id), isNull(staffSessions.revokedAt))
        );
    }

    await recordAccessAudit({
      actorUserId: guard.session.userId,
      actorRole: guard.session.role,
      action: auditAction,
      targetResource: `user:${updated.username}`,
      metadata: {
        targetUserId: id,
        revokedActiveSessions: shouldRevokeSessions,
        isActive: updated.isActive,
        role: updated.role,
      },
    });

    return NextResponse.json({ user: updated });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Gagal memperbarui staf." },
      { status: 400 }
    );
  }
}
