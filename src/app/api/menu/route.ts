import { NextResponse } from "next/server";
import { asc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { ensureDbReady } from "@/db/bootstrap";
import {
  cafeTables,
  categories,
  ingredients,
  menuItems,
  menuRecipes,
} from "@/db/schema";
import { publishEvent } from "@/lib/events";
import { assertStaffPermission } from "@/lib/auth";
import { UUID_PATTERN } from "@/lib/categories";
import { validateProductImageUrl } from "@/lib/images";
import { getMerchantQrisConfig } from "@/lib/qris";

export const dynamic = "force-dynamic";

export async function GET() {
  await ensureDbReady();
  const db = getDb();

  const [catRows, menuRows, tableRows, recipeRows, ingredientRows, qrisConfig] =
    await Promise.all([
      db
        .select()
        .from(categories)
        .orderBy(asc(categories.sortOrder), asc(categories.name)),
      db.select().from(menuItems).orderBy(asc(menuItems.name)),
      db.select().from(cafeTables).orderBy(asc(cafeTables.label)),
      db.select().from(menuRecipes),
      db.select().from(ingredients),
      getMerchantQrisConfig(),
    ]);

  const menuCountByCategory = new Map<string, number>();
  for (const m of menuRows) {
    menuCountByCategory.set(
      m.categoryId,
      (menuCountByCategory.get(m.categoryId) ?? 0) + 1
    );
  }

  const catMap = new Map(catRows.map((c) => [c.id, c]));
  const ingMap = new Map(ingredientRows.map((i) => [i.id, i]));

  const recipesByMenu = new Map<
    string,
    Array<{
      ingredientId: string;
      ingredientName: string;
      unit: string;
      quantityNeeded: number;
      currentStock: number;
    }>
  >();

  for (const r of recipeRows) {
    const ing = ingMap.get(r.ingredientId);
    if (!ing) continue;
    const list = recipesByMenu.get(r.menuItemId) ?? [];
    list.push({
      ingredientId: r.ingredientId,
      ingredientName: ing.name,
      unit: ing.unit,
      quantityNeeded: r.quantityNeeded,
      currentStock: ing.currentStock,
    });
    recipesByMenu.set(r.menuItemId, list);
  }

  const enrichedMenus = menuRows.map((m) => {
    const cat = catMap.get(m.categoryId);
    return {
      ...m,
      categoryName: cat?.name ?? "Lainnya",
      categorySlug: cat?.slug ?? "lainnya",
      recipes: recipesByMenu.get(m.id) ?? [],
    };
  });

  return NextResponse.json({
    categories: catRows.map((c) => ({
      ...c,
      menuCount: menuCountByCategory.get(c.id) ?? 0,
    })),
    menuItems: enrichedMenus,
    tables: tableRows,
    qrisMeta: {
      merchantName: qrisConfig.merchantName,
      nmid: qrisConfig.nmid,
      hasConfiguredQris: qrisConfig.hasConfiguredQris,
      mode: qrisConfig.mode,
    },
  });
}

export async function POST(req: Request) {
  const guard = await assertStaffPermission("MENU_AND_RECIPES", "/api/menu");
  if (!guard.ok) return guard.response;

  await ensureDbReady();
  const db = getDb();

  try {
    const body = (await req.json()) as {
      categoryId: string;
      name: string;
      description?: string;
      price: number;
      imageUrl?: string;
      prepStation?: "BAR" | "KITCHEN";
      isAvailable?: boolean;
      isFavorite?: boolean;
      recipes?: Array<{ ingredientId: string; quantityNeeded: number }>;
    };

    if (!body.name?.trim() || !body.categoryId || !body.price) {
      return NextResponse.json(
        { error: "Nama menu, kategori, dan harga wajib diisi." },
        { status: 400 }
      );
    }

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

    let safeImageUrl = "/menu/kopi-tubruk.svg";
    if (body.imageUrl?.trim()) {
      const check = validateProductImageUrl(body.imageUrl);
      if (!check.ok) {
        return NextResponse.json({ error: check.error }, { status: 400 });
      }
      safeImageUrl = check.value;
    }

    const [created] = await db
      .insert(menuItems)
      .values({
        categoryId: body.categoryId,
        name: body.name.trim(),
        description: body.description?.trim() || "",
        price: Math.max(1000, Math.round(body.price)),
        imageUrl: safeImageUrl,
        prepStation: body.prepStation ?? "BAR",
        isAvailable: body.isAvailable ?? true,
        isFavorite: body.isFavorite ?? false,
      })
      .returning();

    if (body.recipes && body.recipes.length > 0) {
      await db.insert(menuRecipes).values(
        body.recipes
          .filter((r) => r.ingredientId && r.quantityNeeded > 0)
          .map((r) => ({
            menuItemId: created.id,
            ingredientId: r.ingredientId,
            quantityNeeded: Math.round(r.quantityNeeded),
          }))
      );
    }

    publishEvent({ type: "MENU_UPDATED", payload: { menuItemId: created.id } });
    return NextResponse.json({ menuItem: created }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Gagal membuat menu." },
      { status: 500 }
    );
  }
}
