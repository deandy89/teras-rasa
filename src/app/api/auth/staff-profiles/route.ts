import { NextResponse } from "next/server";
import { and, asc, eq, inArray } from "drizzle-orm";
import { getDb } from "@/db";
import { ensureDbReady } from "@/db/bootstrap";
import { users } from "@/db/schema";

export const dynamic = "force-dynamic";

/**
 * Returns non-sensitive active CASHIER and KITCHEN profiles for the tablet PIN Pad selector.
 */
export async function GET(req: Request) {
  await ensureDbReady();
  const db = getDb();

  const { searchParams } = new URL(req.url);
  const roleParam = searchParams.get("role");

  const allowedRoles =
    roleParam === "CASHIER" || roleParam === "KITCHEN"
      ? [roleParam]
      : ["CASHIER", "KITCHEN"];

  const rows = await db
    .select({
      id: users.id,
      name: users.name,
      username: users.username,
      role: users.role,
      lockedUntil: users.lockedUntil,
    })
    .from(users)
    .where(and(eq(users.isActive, true), inArray(users.role, allowedRoles)))
    .orderBy(asc(users.name));

  const now = Date.now();
  return NextResponse.json({
    profiles: rows.map((r) => ({
      id: r.id,
      name: r.name,
      username: r.username,
      role: r.role,
      isLocked: r.lockedUntil ? r.lockedUntil.getTime() > now : false,
      lockedUntil: r.lockedUntil ? r.lockedUntil.toISOString() : null,
    })),
  });
}
