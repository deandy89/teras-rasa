import { NextResponse } from "next/server";
import { asc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { ensureDbReady } from "@/db/bootstrap";
import { cafeTables } from "@/db/schema";
import { assertStaffPermission } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function GET() {
  await ensureDbReady();
  const db = getDb();
  const tables = await db
    .select()
    .from(cafeTables)
    .orderBy(asc(cafeTables.label));
  return NextResponse.json({ tables });
}

export async function POST(req: Request) {
  const guard = await assertStaffPermission(
    "TABLES_AND_QR_MANAGEMENT",
    "/api/tables"
  );
  if (!guard.ok) return guard.response;

  await ensureDbReady();
  const db = getDb();
  try {
    const body = (await req.json()) as {
      action?: "CREATE" | "TOGGLE";
      id?: string;
      code?: string;
      label?: string;
      area?: string;
      capacity?: number;
      isActive?: boolean;
    };

    if (body.action === "TOGGLE" && body.id) {
      const [updated] = await db
        .update(cafeTables)
        .set({ isActive: body.isActive ?? true })
        .where(eq(cafeTables.id, body.id))
        .returning();
      return NextResponse.json({ table: updated });
    }

    if (!body.label?.trim()) {
      return NextResponse.json(
        { error: "Label meja wajib diisi." },
        { status: 400 }
      );
    }

    const cleanCode = (
      body.code?.trim() ||
      body.label.trim().toLowerCase().replace(/\s+/g, "-")
    ).replace(/[^a-z0-9-]/g, "");

    const [created] = await db
      .insert(cafeTables)
      .values({
        code: cleanCode,
        label: body.label.trim(),
        area: body.area?.trim() || "Teras Utama",
        capacity: Math.max(1, Math.round(body.capacity ?? 4)),
        isActive: true,
      })
      .returning();

    return NextResponse.json({ table: created }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Gagal mengelola meja." },
      { status: 400 }
    );
  }
}
