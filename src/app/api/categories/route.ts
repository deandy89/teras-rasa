import { NextResponse } from "next/server";
import { asc } from "drizzle-orm";
import { getDb } from "@/db";
import { ensureDbReady } from "@/db/bootstrap";
import { categories, menuItems } from "@/db/schema";
import { assertStaffPermission, recordAccessAudit } from "@/lib/auth";
import { slugifyCategoryName } from "@/lib/categories";
import { publishEvent } from "@/lib/events";

export const dynamic = "force-dynamic";

export async function GET() {
  const guard = await assertStaffPermission("MENU_AND_RECIPES", "/api/categories");
  if (!guard.ok) return guard.response;

  await ensureDbReady();
  const db = getDb();

  const [catRows, menuRows] = await Promise.all([
    db
      .select()
      .from(categories)
      .orderBy(asc(categories.sortOrder), asc(categories.name)),
    db.select({ categoryId: menuItems.categoryId }).from(menuItems),
  ]);

  const countByCat = new Map<string, number>();
  for (const item of menuRows) {
    countByCat.set(item.categoryId, (countByCat.get(item.categoryId) ?? 0) + 1);
  }

  return NextResponse.json({
    categories: catRows.map((c) => ({
      ...c,
      menuCount: countByCat.get(c.id) ?? 0,
    })),
  });
}

export async function POST(req: Request) {
  const guard = await assertStaffPermission("MENU_AND_RECIPES", "/api/categories");
  if (!guard.ok) return guard.response;

  await ensureDbReady();
  const db = getDb();

  try {
    const body = (await req.json()) as {
      name?: string;
      slug?: string;
      sortOrder?: number;
    };

    const name = body.name?.trim() ?? "";
    if (!name || name.length > 80) {
      return NextResponse.json(
        { error: "Nama kategori wajib diisi (maks 80 karakter)." },
        { status: 400 }
      );
    }

    const slug = slugifyCategoryName(body.slug?.trim() ? body.slug : name);
    const existing = await db.select().from(categories);

    const duplicate = existing.find(
      (c) =>
        c.slug.toLowerCase() === slug.toLowerCase() ||
        c.name.trim().toLowerCase() === name.toLowerCase()
    );
    if (duplicate) {
      return NextResponse.json(
        { error: `Kategori "${duplicate.name}" (${duplicate.slug}) sudah ada.` },
        { status: 409 }
      );
    }

    const maxSort = existing.reduce(
      (max, c) => (c.sortOrder > max ? c.sortOrder : max),
      0
    );
    const sortOrder =
      typeof body.sortOrder === "number" && Number.isFinite(body.sortOrder)
        ? Math.max(0, Math.round(body.sortOrder))
        : maxSort + 1;

    const [created] = await db
      .insert(categories)
      .values({
        name,
        slug,
        sortOrder,
      })
      .returning();

    await recordAccessAudit({
      actorUserId: guard.session.userId,
      actorRole: guard.session.role,
      action: "CATEGORY_CREATED",
      targetResource: `category:${created.slug}`,
      metadata: { categoryId: created.id, name: created.name, sortOrder },
    });

    publishEvent({
      type: "MENU_UPDATED",
      payload: { categoryId: created.id, action: "CATEGORY_CREATED" },
    });

    return NextResponse.json(
      { category: { ...created, menuCount: 0 } },
      { status: 201 }
    );
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Gagal menambahkan kategori.",
      },
      { status: 400 }
    );
  }
}
