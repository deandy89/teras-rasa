import crypto from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { and, eq, gt, isNull } from "drizzle-orm";
import { getDb } from "@/db";
import { ensureDbReady } from "@/db/bootstrap";
import { accessAuditLogs, staffSessions, users } from "@/db/schema";
import {
  STAFF_COOKIE_NAME,
  TABLE_COOKIE_NAME,
  type StaffCookiePayload,
  type TableCookiePayload,
  verifyCookieToken,
} from "@/lib/auth-edge";
import {
  hasPermission,
  TERAS_RASA_ROLE_MATRIX,
  type ModulePermission,
  type StaffRole,
  type VerifiedStaffSession,
  type VerifiedTableGuestSession,
} from "@/types/rbac";

export function hashTokenSha256(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export async function recordAccessAudit(params: {
  actorUserId?: string | null;
  actorRole: string;
  action: string;
  targetResource?: string | null;
  metadata?: Record<string, unknown> | null;
}) {
  try {
    await ensureDbReady();
    const db = getDb();
    await db.insert(accessAuditLogs).values({
      actorUserId: params.actorUserId ?? null,
      actorRole: params.actorRole,
      action: params.action,
      targetResource: params.targetResource ?? null,
      metadata: params.metadata ?? null,
    });
  } catch {
    // Do not break primary flow if audit logging hits transient issue
  }
}

/**
 * Verifies the staff HttpOnly session cookie against BOTH HMAC signature and live PostgreSQL staff_sessions + users tables.
 * Ensures disabled users or revoked sessions are rejected immediately (Instant Offboarding).
 */
export async function getVerifiedStaffSession(): Promise<VerifiedStaffSession | null> {
  const cookieStore = await cookies();
  const rawCookie = cookieStore.get(STAFF_COOKIE_NAME)?.value;
  const parsed = await verifyCookieToken<StaffCookiePayload>(rawCookie);
  if (!parsed) return null;

  await ensureDbReady();
  const db = getDb();
  const tokenHash = hashTokenSha256(parsed.rawToken);

  const rows = await db
    .select({
      sessionId: staffSessions.id,
      sessionRole: staffSessions.role,
      expiresAt: staffSessions.expiresAt,
      userId: users.id,
      name: users.name,
      username: users.username,
      userRole: users.role,
      isActive: users.isActive,
    })
    .from(staffSessions)
    .innerJoin(users, eq(staffSessions.userId, users.id))
    .where(
      and(
        eq(staffSessions.tokenHash, tokenHash),
        isNull(staffSessions.revokedAt),
        gt(staffSessions.expiresAt, new Date())
      )
    )
    .limit(1);

  const row = rows[0];
  if (!row || !row.isActive || row.userRole !== row.sessionRole) {
    return null;
  }

  const role = row.userRole as StaffRole;
  return {
    sessionId: row.sessionId,
    userId: row.userId,
    name: row.name,
    username: row.username,
    role,
    permissions: TERAS_RASA_ROLE_MATRIX[role].permissions,
    expiresAt: row.expiresAt.toISOString(),
  };
}

export async function getVerifiedTableGuestSession(): Promise<VerifiedTableGuestSession | null> {
  const cookieStore = await cookies();
  const rawCookie = cookieStore.get(TABLE_COOKIE_NAME)?.value;
  const parsed = await verifyCookieToken<TableCookiePayload>(rawCookie);
  if (!parsed) return null;

  return {
    tableCode: parsed.payload.tc,
    tableLabel: parsed.payload.tl,
    expiresAt: new Date(parsed.payload.exp).toISOString(),
  };
}

export async function assertStaffPermission(
  permission: ModulePermission,
  targetResource?: string
): Promise<
  | { ok: true; session: VerifiedStaffSession }
  | { ok: false; response: NextResponse }
> {
  const session = await getVerifiedStaffSession();
  if (!session) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Sesi staf tidak valid atau telah berakhir. Silakan masuk melalui Role Gate." },
        { status: 401 }
      ),
    };
  }

  if (!hasPermission(session.role, permission)) {
    await recordAccessAudit({
      actorUserId: session.userId,
      actorRole: session.role,
      action: "FORBIDDEN_ACCESS",
      targetResource: targetResource ?? permission,
      metadata: { requiredPermission: permission },
    });
    return {
      ok: false,
      response: NextResponse.json(
        {
          error: `Akses ditolak. Peran ${session.role} tidak memiliki izin ${permission}.`,
        },
        { status: 403 }
      ),
    };
  }

  return { ok: true, session };
}

export async function assertAnyStaffPermission(
  permissions: ModulePermission[],
  targetResource?: string
): Promise<
  | { ok: true; session: VerifiedStaffSession }
  | { ok: false; response: NextResponse }
> {
  const session = await getVerifiedStaffSession();
  if (!session) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Sesi staf tidak valid atau telah berakhir." },
        { status: 401 }
      ),
    };
  }

  const allowed = permissions.some((p) => hasPermission(session.role, p));
  if (!allowed) {
    await recordAccessAudit({
      actorUserId: session.userId,
      actorRole: session.role,
      action: "FORBIDDEN_ACCESS",
      targetResource: targetResource ?? permissions.join("|"),
      metadata: { requiredAnyPermission: permissions },
    });
    return {
      ok: false,
      response: NextResponse.json(
        {
          error: `Akses ditolak untuk peran ${session.role}.`,
        },
        { status: 403 }
      ),
    };
  }

  return { ok: true, session };
}
