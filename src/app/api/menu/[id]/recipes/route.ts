import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { ensureDbReady } from "@/db/bootstrap";
import { menuItems, menuRecipes } from "@/db/schema";
import { assertAnyStaffPermission, recordAccessAudit } from "@/lib/auth";
import { UUID_PATTERN } from "@/lib/categories";
import { publishEvent } from "@/lib/events";
import { validateAndNormalizeRecipes, type RecipeInputItem } from "@/lib/recipes";

export const dynamic = "force-dynamic";

export async function PUT(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const guard = await assertAnyStaffPermission(
    ["EDIT_RECIPES", "MENU_AND_RECIPES"],
    "/api/menu/[id]/recipes"
  );
  if (!guard.ok) return guard.response;

  await ensureDbReady();
  const db = getDb();
  const { id } = await context.params;

  if (!UUID_PATTERN.test(id)) {
    return NextResponse.json({ error: "ID menu tidak valid." }, { status: 400 });
  }

  try {
    const [menu] = await db
      .select()
      .from(menuItems)
      .where(eq(menuItems.id, id))
      .limit(1);

    if (!menu) {
      return NextResponse.json(
        { error: "Menu tidak ditemukan." },
        { status: 404 }
      );
    }

    const body = (await req.json()) as {
      recipes?: RecipeInputItem[];
    };

    if (!Array.isArray(body.recipes)) {
      return NextResponse.json(
        { error: "Daftar komposisi bahan resep wajib dikirim." },
        { status: 400 }
      );
    }

    const check = await validateAndNormalizeRecipes(db, body.recipes);
    if (!check.ok) {
      return NextResponse.json({ error: check.error }, { status: 400 });
    }

    await db.transaction(async (tx) => {
      await tx.delete(menuRecipes).where(eq(menuRecipes.menuItemId, id));
      if (check.rows.length > 0) {
        await tx.insert(menuRecipes).values(
          check.rows.map((r) => ({
            menuItemId: id,
            ingredientId: r.ingredientId,
            quantityNeeded: r.quantityNeeded,
            usageUnit: r.usageUnit,
          }))
        );
      }
    });

    await recordAccessAudit({
      actorUserId: guard.session.userId,
      actorRole: guard.session.role,
      action: "MENU_RECIPES_UPDATED",
      targetResource: `/api/menu/${id}/recipes`,
      metadata: {
        menuName: menu.name,
        ingredientCount: check.rows.length,
      },
    });

    publishEvent({ type: "MENU_UPDATED", payload: { menuItemId: id } });
    return NextResponse.json({ ok: true, recipes: check.rows });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Gagal memperbarui komposisi resep.",
      },
      { status: 500 }
    );
  }
}

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const guard = await assertAnyStaffPermission(
    ["EDIT_RECIPES", "MENU_AND_RECIPES"],
    "/api/menu/[id]/recipes"
  );
  if (!guard.ok) return guard.response;

  await ensureDbReady();
  const db = getDb();
  const { id } = await context.params;

  if (!UUID_PATTERN.test(id)) {
    return NextResponse.json({ error: "ID menu tidak valid." }, { status: 400 });
  }

  const [menu] = await db
    .select()
    .from(menuItems)
    .where(eq(menuItems.id, id))
    .limit(1);

  if (!menu) {
    return NextResponse.json(
      { error: "Menu tidak ditemukan." },
      { status: 404 }
    );
  }

  await db.delete(menuRecipes).where(eq(menuRecipes.menuItemId, id));

  await recordAccessAudit({
    actorUserId: guard.session.userId,
    actorRole: guard.session.role,
    action: "MENU_RECIPES_DELETED",
    targetResource: `/api/menu/${id}/recipes`,
    metadata: {
      menuName: menu.name,
    },
  });

  publishEvent({ type: "MENU_UPDATED", payload: { menuItemId: id } });
  return NextResponse.json({ ok: true });
}
