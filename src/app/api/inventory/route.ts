import { NextResponse } from "next/server";
import { asc, desc, eq, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { ensureDbReady } from "@/db/bootstrap";
import { ingredients, stockMovements } from "@/db/schema";
import { publishEvent } from "@/lib/events";
import { assertAnyStaffPermission, assertStaffPermission } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function GET() {
  const guard = await assertAnyStaffPermission(
    ["INVENTORY_AND_RESTOCK", "POS_CASHIER"],
    "/api/inventory"
  );
  if (!guard.ok) return guard.response;

  await ensureDbReady();
  const db = getDb();

  const [ingredientRows, movementRows] = await Promise.all([
    db.select().from(ingredients).orderBy(asc(ingredients.name)),
    db
      .select()
      .from(stockMovements)
      .orderBy(desc(stockMovements.createdAt))
      .limit(50),
  ]);

  const ingMap = new Map(ingredientRows.map((i) => [i.id, i]));

  return NextResponse.json({
    ingredients: ingredientRows.map((ing) => ({
      ...ing,
      status:
        ing.currentStock <= 0
          ? "HABIS"
          : ing.currentStock <= ing.minStock
            ? "HAMPIR HABIS"
            : "AMAN",
    })),
    movements: movementRows.map((m) => ({
      ...m,
      ingredientName: ingMap.get(m.ingredientId)?.name ?? "Bahan",
      unit: ingMap.get(m.ingredientId)?.unit ?? "",
    })),
  });
}

export async function POST(req: Request) {
  const guard = await assertStaffPermission(
    "INVENTORY_AND_RESTOCK",
    "/api/inventory"
  );
  if (!guard.ok) return guard.response;

  await ensureDbReady();
  const db = getDb();

  try {
    const body = (await req.json()) as {
      action: "CREATE" | "RESTOCK" | "ADJUSTMENT";
      ingredientId?: string;
      name?: string;
      unit?: string;
      currentStock?: number;
      minStock?: number;
      costPerUnit?: number;
      delta?: number;
      notes?: string;
    };

    if (body.action === "CREATE") {
      if (!body.name?.trim() || !body.unit?.trim()) {
        return NextResponse.json(
          { error: "Nama bahan dan satuan wajib diisi." },
          { status: 400 }
        );
      }

      const initialStock = Math.max(0, Math.round(body.currentStock ?? 0));
      const [created] = await db
        .insert(ingredients)
        .values({
          name: body.name.trim(),
          unit: body.unit.trim(),
          currentStock: initialStock,
          minStock: Math.max(0, Math.round(body.minStock ?? 20)),
          costPerUnit: Math.max(0, Math.round(body.costPerUnit ?? 0)),
        })
        .returning();

      if (initialStock > 0) {
        await db.insert(stockMovements).values({
          ingredientId: created.id,
          movementType: "RESTOCK",
          delta: initialStock,
          balanceAfter: initialStock,
          notes: body.notes?.trim() || "Stok awal bahan baru",
        });
      }

      publishEvent({ type: "STOCK_UPDATED" });
      return NextResponse.json({ ingredient: created }, { status: 201 });
    }

    if (!body.ingredientId || body.delta === undefined) {
      return NextResponse.json(
        { error: "ID bahan dan jumlah perubahan wajib diisi." },
        { status: 400 }
      );
    }

    const deltaVal = Math.round(body.delta);
    const [ing] = await db
      .select()
      .from(ingredients)
      .where(eq(ingredients.id, body.ingredientId))
      .limit(1);

    if (!ing) {
      return NextResponse.json(
        { error: "Bahan baku tidak ditemukan." },
        { status: 404 }
      );
    }

    const newStock = Math.max(0, ing.currentStock + deltaVal);
    const [updated] = await db
      .update(ingredients)
      .set({
        currentStock: newStock,
        minStock:
          body.minStock !== undefined
            ? Math.max(0, Math.round(body.minStock))
            : ing.minStock,
        updatedAt: sql`NOW()`,
      })
      .where(eq(ingredients.id, ing.id))
      .returning();

    await db.insert(stockMovements).values({
      ingredientId: ing.id,
      movementType: body.action,
      delta: deltaVal,
      balanceAfter: newStock,
      notes:
        body.notes?.trim() ||
        (body.action === "RESTOCK" ? "Restock masuk" : "Penyesuaian stok"),
    });

    publishEvent({ type: "STOCK_UPDATED" });
    return NextResponse.json({ ingredient: updated });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Gagal memperbarui stok." },
      { status: 500 }
    );
  }
}
