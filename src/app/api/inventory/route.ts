import { NextResponse } from "next/server";
import { asc, desc, eq, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { ensureDbReady } from "@/db/bootstrap";
import { ingredients, stockMovements } from "@/db/schema";
import { publishEvent } from "@/lib/events";
import { assertAnyStaffPermission, assertStaffPermission } from "@/lib/auth";
import { UUID_PATTERN } from "@/lib/categories";
import {
  areUnitsCompatible,
  convertQuantity,
  formatQty,
  isValidStockUnit,
  normalizeUnit,
  roundQty,
} from "@/lib/units";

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
      inputUnit?: string;
      notes?: string;
    };

    if (body.action === "CREATE") {
      if (!body.name?.trim() || !body.unit?.trim()) {
        return NextResponse.json(
          { error: "Nama bahan dan satuan wajib diisi." },
          { status: 400 }
        );
      }

      const normalizedUnit = normalizeUnit(body.unit);
      if (!isValidStockUnit(normalizedUnit)) {
        return NextResponse.json(
          {
            error:
              "Satuan bahan tidak valid. Gunakan kg (padat), liter (cair), atau satuan hitung standar.",
          },
          { status: 400 }
        );
      }

      const trimmedName = body.name.trim();
      const allIngs = await db
        .select({ id: ingredients.id, name: ingredients.name })
        .from(ingredients);
      if (
        allIngs.some(
          (i) => i.name.toLowerCase() === trimmedName.toLowerCase()
        )
      ) {
        return NextResponse.json(
          { error: `Bahan "${trimmedName}" sudah terdaftar.` },
          { status: 409 }
        );
      }

      const initialStock = roundQty(Math.max(0, Number(body.currentStock ?? 0)));
      const minStockVal = roundQty(Math.max(0, Number(body.minStock ?? 1)));
      const costVal = Math.max(0, Math.round(Number(body.costPerUnit ?? 0)));

      const [created] = await db
        .insert(ingredients)
        .values({
          name: trimmedName,
          unit: normalizedUnit,
          currentStock: initialStock,
          minStock: minStockVal,
          costPerUnit: costVal,
        })
        .returning();

      if (initialStock > 0) {
        await db.insert(stockMovements).values({
          ingredientId: created.id,
          movementType: "RESTOCK",
          delta: initialStock,
          balanceAfter: initialStock,
          notes:
            body.notes?.trim() ||
            `Stok awal bahan baru (${guard.session.role}: ${guard.session.name})`,
        });
      }

      publishEvent({ type: "STOCK_UPDATED" });
      return NextResponse.json({ ingredient: created }, { status: 201 });
    }

    if (body.action === "ADJUSTMENT") {
      const editGuard = await assertStaffPermission(
        "EDIT_INGREDIENTS",
        "/api/inventory"
      );
      if (!editGuard.ok) return editGuard.response;
    }

    if (!body.ingredientId || body.delta === undefined) {
      return NextResponse.json(
        { error: "ID bahan dan jumlah perubahan wajib diisi." },
        { status: 400 }
      );
    }

    if (!UUID_PATTERN.test(body.ingredientId)) {
      return NextResponse.json(
        { error: "ID bahan tidak valid." },
        { status: 400 }
      );
    }

    const rawDelta = Number(body.delta);
    if (!Number.isFinite(rawDelta) || rawDelta === 0) {
      return NextResponse.json(
        { error: "Jumlah perubahan stok harus berupa angka valid dan bukan 0." },
        { status: 400 }
      );
    }
    if (body.action === "RESTOCK" && rawDelta < 0) {
      return NextResponse.json(
        { error: "Jumlah restock masuk harus lebih besar dari 0." },
        { status: 400 }
      );
    }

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

    const inputUnitNorm = body.inputUnit?.trim()
      ? normalizeUnit(body.inputUnit)
      : ing.unit;
    if (!areUnitsCompatible(inputUnitNorm, ing.unit)) {
      return NextResponse.json(
        {
          error: `Satuan input "${inputUnitNorm}" tidak sesuai dengan stok "${ing.name}" (${ing.unit}).`,
        },
        { status: 400 }
      );
    }

    const deltaInStockUnit = convertQuantity(rawDelta, inputUnitNorm, ing.unit);
    const newStock = Math.max(0, roundQty(ing.currentStock + deltaInStockUnit));
    const [updated] = await db
      .update(ingredients)
      .set({
        currentStock: newStock,
        minStock:
          body.minStock !== undefined
            ? roundQty(Math.max(0, Number(body.minStock)))
            : ing.minStock,
        updatedAt: sql`NOW()`,
      })
      .where(eq(ingredients.id, ing.id))
      .returning();

    const unitSuffix =
      inputUnitNorm !== ing.unit
        ? ` (${formatQty(rawDelta)} ${inputUnitNorm} = ${formatQty(deltaInStockUnit)} ${ing.unit})`
        : "";
    await db.insert(stockMovements).values({
      ingredientId: ing.id,
      movementType: body.action,
      delta: deltaInStockUnit,
      balanceAfter: newStock,
      notes: `${
        body.notes?.trim() ||
        (body.action === "RESTOCK"
          ? `Restock masuk (${guard.session.name})`
          : `Penyesuaian stok (${guard.session.name})`)
      }${unitSuffix}`,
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
