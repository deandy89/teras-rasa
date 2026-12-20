import { NextResponse } from "next/server";
import { and, eq, isNull, ne, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { ensureDbReady } from "@/db/bootstrap";
import {
  ingredients,
  menuItems,
  menuRecipes,
  stockMovements,
} from "@/db/schema";
import { assertStaffPermission, recordAccessAudit } from "@/lib/auth";
import { UUID_PATTERN } from "@/lib/categories";
import { publishEvent } from "@/lib/events";
import {
  areUnitsCompatible,
  isValidStockUnit,
  normalizeUnit,
  roundQty,
} from "@/lib/units";

export const dynamic = "force-dynamic";

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const guard = await assertStaffPermission(
    "EDIT_INGREDIENTS",
    "/api/inventory/[id]"
  );
  if (!guard.ok) return guard.response;

  await ensureDbReady();
  const db = getDb();
  const { id } = await context.params;

  if (!UUID_PATTERN.test(id)) {
    return NextResponse.json(
      { error: "ID bahan baku tidak valid." },
      { status: 400 }
    );
  }

  try {
    const body = (await req.json()) as {
      name?: string;
      unit?: string;
      currentStock?: number;
      minStock?: number;
      costPerUnit?: number;
      adjustmentNote?: string;
    };

    const [existing] = await db
      .select()
      .from(ingredients)
      .where(eq(ingredients.id, id))
      .limit(1);

    if (!existing) {
      return NextResponse.json(
        { error: "Bahan baku tidak ditemukan." },
        { status: 404 }
      );
    }

    const nextName =
      body.name !== undefined ? body.name.trim() : existing.name;
    if (!nextName) {
      return NextResponse.json(
        { error: "Nama bahan baku wajib diisi." },
        { status: 400 }
      );
    }

    if (nextName.toLowerCase() !== existing.name.toLowerCase()) {
      const others = await db
        .select({ id: ingredients.id, name: ingredients.name })
        .from(ingredients)
        .where(ne(ingredients.id, id));
      if (
        others.some((o) => o.name.toLowerCase() === nextName.toLowerCase())
      ) {
        return NextResponse.json(
          { error: `Bahan "${nextName}" sudah terdaftar.` },
          { status: 409 }
        );
      }
    }

    const nextUnit =
      body.unit !== undefined
        ? normalizeUnit(body.unit)
        : normalizeUnit(existing.unit);
    if (!isValidStockUnit(nextUnit)) {
      return NextResponse.json(
        { error: "Satuan bahan baku tidak valid." },
        { status: 400 }
      );
    }

    if (!areUnitsCompatible(nextUnit, existing.unit)) {
      const linkedRecipes = await db
        .select({ menuName: menuItems.name })
        .from(menuRecipes)
        .innerJoin(menuItems, eq(menuRecipes.menuItemId, menuItems.id))
        .where(eq(menuRecipes.ingredientId, id));
      if (linkedRecipes.length > 0) {
        const names = linkedRecipes
          .slice(0, 3)
          .map((r) => r.menuName)
          .join(", ");
        return NextResponse.json(
          {
            error: `Satuan tidak dapat diubah ke "${nextUnit}" karena bahan ini dipakai pada resep (${names}).`,
          },
          { status: 400 }
        );
      }
    }

    const nextStock =
      body.currentStock !== undefined
        ? roundQty(Math.max(0, Number(body.currentStock)))
        : existing.currentStock;
    const nextMinStock =
      body.minStock !== undefined
        ? roundQty(Math.max(0, Number(body.minStock)))
        : existing.minStock;
    const nextCostPerUnit =
      guard.session.role === "OWNER" && body.costPerUnit !== undefined
        ? Math.max(0, Math.round(Number(body.costPerUnit)))
        : existing.costPerUnit;

    if (!Number.isFinite(nextStock) || !Number.isFinite(nextMinStock)) {
      return NextResponse.json(
        { error: "Nilai stok dan batas minimum harus berupa angka valid." },
        { status: 400 }
      );
    }

    const stockDelta = roundQty(nextStock - existing.currentStock);

    const updated = await db.transaction(async (tx) => {
      // Preserve explicit usageUnit on any legacy recipe rows before updating stock unit
      if (nextUnit !== existing.unit) {
        await tx
          .update(menuRecipes)
          .set({ usageUnit: existing.unit })
          .where(
            and(
              eq(menuRecipes.ingredientId, id),
              isNull(menuRecipes.usageUnit)
            )
          );
      }

      const [row] = await tx
        .update(ingredients)
        .set({
          name: nextName,
          unit: nextUnit,
          currentStock: nextStock,
          minStock: nextMinStock,
          costPerUnit: nextCostPerUnit,
          updatedAt: sql`NOW()`,
        })
        .where(eq(ingredients.id, id))
        .returning();

      if (Math.abs(stockDelta) > 1e-6 || nextUnit !== existing.unit) {
        await tx.insert(stockMovements).values({
          ingredientId: id,
          movementType: "ADJUSTMENT",
          delta: stockDelta,
          balanceAfter: nextStock,
          notes:
            body.adjustmentNote?.trim() ||
            `Edit bahan oleh ${guard.session.name}${nextUnit !== existing.unit ? ` (satuan ${existing.unit} → ${nextUnit})` : ""}`,
        });
      }

      return row;
    });

    await recordAccessAudit({
      actorUserId: guard.session.userId,
      actorRole: guard.session.role,
      action: "INGREDIENT_UPDATED",
      targetResource: `/api/inventory/${id}`,
      metadata: {
        name: nextName,
        previousUnit: existing.unit,
        nextUnit,
        previousStock: existing.currentStock,
        nextStock,
      },
    });

    publishEvent({ type: "STOCK_UPDATED" });
    publishEvent({ type: "MENU_UPDATED" });
    return NextResponse.json({ ingredient: updated });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Gagal memperbarui bahan baku.",
      },
      { status: 500 }
    );
  }
}

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const guard = await assertStaffPermission(
    "EDIT_INGREDIENTS",
    "/api/inventory/[id]"
  );
  if (!guard.ok) return guard.response;

  await ensureDbReady();
  const db = getDb();
  const { id } = await context.params;

  if (!UUID_PATTERN.test(id)) {
    return NextResponse.json(
      { error: "ID bahan baku tidak valid." },
      { status: 400 }
    );
  }

  const [existing] = await db
    .select()
    .from(ingredients)
    .where(eq(ingredients.id, id))
    .limit(1);

  if (!existing) {
    return NextResponse.json(
      { error: "Bahan baku tidak ditemukan." },
      { status: 404 }
    );
  }

  const linkedRecipes = await db
    .select({ menuName: menuItems.name })
    .from(menuRecipes)
    .innerJoin(menuItems, eq(menuRecipes.menuItemId, menuItems.id))
    .where(eq(menuRecipes.ingredientId, id));

  if (linkedRecipes.length > 0) {
    const names = linkedRecipes
      .slice(0, 4)
      .map((r) => r.menuName)
      .join(", ");
    return NextResponse.json(
      {
        error: `Bahan "${existing.name}" tidak dapat dihapus karena masih digunakan pada resep (${names}).`,
      },
      { status: 400 }
    );
  }

  await db.delete(ingredients).where(eq(ingredients.id, id));

  await recordAccessAudit({
    actorUserId: guard.session.userId,
    actorRole: guard.session.role,
    action: "INGREDIENT_DELETED",
    targetResource: `/api/inventory/${id}`,
    metadata: { name: existing.name, unit: existing.unit },
  });

  publishEvent({ type: "STOCK_UPDATED" });
  return NextResponse.json({ ok: true });
}
