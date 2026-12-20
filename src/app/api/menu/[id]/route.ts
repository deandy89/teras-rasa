import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { ensureDbReady } from "@/db/bootstrap";
import { categories, menuItems, menuRecipes } from "@/db/schema";
import { publishEvent } from "@/lib/events";
import { assertStaffPermission } from "@/lib/auth";
import { UUID_PATTERN } from "@/lib/categories";
import { validateProductImageUrl } from "@/lib/images";
import { validateAndNormalizeRecipes, type RecipeInputItem } from "@/lib/recipes";

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const guard = await assertStaffPermission("MENU_AND_RECIPES", "/api/menu/[id]");
  if (!guard.ok) return guard.response;

  await ensureDbReady();
  const db = getDb();
  const { id } = await context.params;

  try {
    const body = (await req.json()) as {
      categoryId?: string;
      name?: string;
      description?: string;
      price?: number;
      imageUrl?: string;
      prepStation?: "BAR" | "KITCHEN";
      isAvailable?: boolean;
      isFavorite?: boolean;
      recipes?: RecipeInputItem[];
    };

    const updates: Partial<typeof menuItems.$inferInsert> = {};
    if (body.categoryId !== undefined) {
      if (!UUID_PATTERN.test(body.categoryId)) {
        return NextResponse.json(
          { error: "ID kategori tidak valid." },
          { status: 400 }
        );
      }
      const [catExists] = await db
        .select({ id: categories.id })
        .from(categories)
        .where(eq(categories.id, body.categoryId))
        .limit(1);
      if (!catExists) {
        return NextResponse.json(
          { error: "Kategori yang dipilih tidak ditemukan." },
          { status: 400 }
        );
      }
      updates.categoryId = body.categoryId;
    }
    if (body.name !== undefined) updates.name = body.name.trim();
    if (body.description !== undefined) updates.description = body.description;
    if (body.price !== undefined) updates.price = Math.round(body.price);
    if (body.imageUrl !== undefined) {
      const check = validateProductImageUrl(body.imageUrl);
      if (!check.ok) {
        return NextResponse.json({ error: check.error }, { status: 400 });
      }
      updates.imageUrl = check.value;
    }
    if (body.prepStation !== undefined) updates.prepStation = body.prepStation;
    if (body.isAvailable !== undefined) updates.isAvailable = body.isAvailable;
    if (body.isFavorite !== undefined) updates.isFavorite = body.isFavorite;

    let validatedRecipes:
      | Array<{
          ingredientId: string;
          quantityNeeded: number;
          usageUnit: string;
        }>
      | undefined;

    if (body.recipes !== undefined) {
      const check = await validateAndNormalizeRecipes(db, body.recipes);
      if (!check.ok) {
        return NextResponse.json({ error: check.error }, { status: 400 });
      }
      validatedRecipes = check.rows;
    }

    const [updated] =
      Object.keys(updates).length > 0
        ? await db
            .update(menuItems)
            .set(updates)
            .where(eq(menuItems.id, id))
            .returning()
        : await db.select().from(menuItems).where(eq(menuItems.id, id)).limit(1);

    if (!updated) {
      return NextResponse.json({ error: "Menu tidak ditemukan." }, { status: 404 });
    }

    if (validatedRecipes !== undefined) {
      await db.delete(menuRecipes).where(eq(menuRecipes.menuItemId, id));
      if (validatedRecipes.length > 0) {
        await db.insert(menuRecipes).values(
          validatedRecipes.map((r) => ({
            menuItemId: id,
            ingredientId: r.ingredientId,
            quantityNeeded: r.quantityNeeded,
            usageUnit: r.usageUnit,
          }))
        );
      }
    }

    publishEvent({ type: "MENU_UPDATED", payload: { menuItemId: id } });
    return NextResponse.json({ menuItem: updated });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Gagal memperbarui menu." },
      { status: 500 }
    );
  }
}

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const guard = await assertStaffPermission("MENU_AND_RECIPES", "/api/menu/[id]");
  if (!guard.ok) return guard.response;

  await ensureDbReady();
  const db = getDb();
  const { id } = await context.params;

  const [deleted] = await db
    .delete(menuItems)
    .where(eq(menuItems.id, id))
    .returning();

  if (!deleted) {
    return NextResponse.json({ error: "Menu tidak ditemukan." }, { status: 404 });
  }

  publishEvent({ type: "MENU_UPDATED", payload: { menuItemId: id } });
  return NextResponse.json({ ok: true });
}
