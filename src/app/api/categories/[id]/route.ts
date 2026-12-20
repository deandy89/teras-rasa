import { NextResponse } from "next/server";
import { and, eq, ne } from "drizzle-orm";
import { getDb } from "@/db";
import { ensureDbReady } from "@/db/bootstrap";
import { categories, menuItems } from "@/db/schema";
import { assertStaffPermission, recordAccessAudit } from "@/lib/auth";
import { slugifyCategoryName, UUID_PATTERN } from "@/lib/categories";
import { publishEvent } from "@/lib/events";

export const dynamic = "force-dynamic";

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const guard = await assertStaffPermission(
    "MENU_AND_RECIPES",
    `/api/categories/${id}`
  );
  if (!guard.ok) return guard.response;

  if (!UUID_PATTERN.test(id)) {
    return NextResponse.json(
      { error: "ID kategori tidak valid." },
      { status: 400 }
    );
  }

  await ensureDbReady();
  const db = getDb();

  try {
    const [existing] = await db
      .select()
      .from(categories)
      .where(eq(categories.id, id))
      .limit(1);

    if (!existing) {
      return NextResponse.json(
        { error: "Kategori tidak ditemukan." },
        { status: 404 }
      );
    }

    const body = (await req.json()) as {
      name?: string;
      slug?: string;
      sortOrder?: number;
    };

    const nextName =
      body.name !== undefined ? body.name.trim() : existing.name;
    if (!nextName || nextName.length > 80) {
      return NextResponse.json(
        { error: "Nama kategori wajib diisi (maks 80 karakter)." },
        { status: 400 }
      );
    }

    const nextSlug =
      body.slug !== undefined
        ? slugifyCategoryName(body.slug)
        : body.name !== undefined
          ? slugifyCategoryName(nextName)
          : existing.slug;

    const nextSortOrder =
      typeof body.sortOrder === "number" && Number.isFinite(body.sortOrder)
        ? Math.max(0, Math.round(body.sortOrder))
        : existing.sortOrder;

    const others = await db
      .select()
      .from(categories)
      .where(ne(categories.id, id));

    const conflict = others.find(
      (c) =>
        c.slug.toLowerCase() === nextSlug.toLowerCase() ||
        c.name.trim().toLowerCase() === nextName.toLowerCase()
    );
    if (conflict) {
      return NextResponse.json(
        { error: `Kategori "${conflict.name}" (${conflict.slug}) sudah ada.` },
        { status: 409 }
      );
    }

    const [updated] = await db
      .update(categories)
      .set({
        name: nextName,
        slug: nextSlug,
        sortOrder: nextSortOrder,
      })
      .where(eq(categories.id, id))
      .returning();

    await recordAccessAudit({
      actorUserId: guard.session.userId,
      actorRole: guard.session.role,
      action: "CATEGORY_UPDATED",
      targetResource: `category:${updated.slug}`,
      metadata: {
        categoryId: updated.id,
        name: updated.name,
        sortOrder: updated.sortOrder,
      },
    });

    publishEvent({
      type: "MENU_UPDATED",
      payload: { categoryId: updated.id, action: "CATEGORY_UPDATED" },
    });

    return NextResponse.json({ category: updated });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Gagal memperbarui kategori.",
      },
      { status: 400 }
    );
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const guard = await assertStaffPermission(
    "MENU_AND_RECIPES",
    `/api/categories/${id}`
  );
  if (!guard.ok) return guard.response;

  if (!UUID_PATTERN.test(id)) {
    return NextResponse.json(
      { error: "ID kategori tidak valid." },
      { status: 400 }
    );
  }

  await ensureDbReady();
  const db = getDb();

  try {
    const url = new URL(req.url);
    let reassignToCategoryId =
      url.searchParams.get("reassignToCategoryId")?.trim() || undefined;

    if (!reassignToCategoryId) {
      try {
        const text = await req.text();
        if (text.trim()) {
          const parsed = JSON.parse(text) as { reassignToCategoryId?: string };
          reassignToCategoryId = parsed.reassignToCategoryId?.trim() || undefined;
        }
      } catch {
        // Ignore empty or non-JSON delete body
      }
    }

    const [existing] = await db
      .select()
      .from(categories)
      .where(eq(categories.id, id))
      .limit(1);

    if (!existing) {
      return NextResponse.json(
        { error: "Kategori tidak ditemukan." },
        { status: 404 }
      );
    }

    const linkedMenus = await db
      .select({ id: menuItems.id })
      .from(menuItems)
      .where(eq(menuItems.categoryId, id));

    const menuCount = linkedMenus.length;

    if (menuCount > 0) {
      if (!reassignToCategoryId) {
        return NextResponse.json(
          {
            error: `Kategori "${existing.name}" masih digunakan oleh ${menuCount} menu. Pindahkan menu ke kategori lain terlebih dahulu.`,
            menuCount,
          },
          { status: 400 }
        );
      }

      if (reassignToCategoryId === id || !UUID_PATTERN.test(reassignToCategoryId)) {
        return NextResponse.json(
          { error: "Kategori tujuan pemindahan tidak valid." },
          { status: 400 }
        );
      }

      const [targetCat] = await db
        .select()
        .from(categories)
        .where(and(eq(categories.id, reassignToCategoryId), ne(categories.id, id)))
        .limit(1);

      if (!targetCat) {
        return NextResponse.json(
          { error: "Kategori tujuan pemindahan tidak ditemukan." },
          { status: 404 }
        );
      }

      await db.transaction(async (tx) => {
        await tx
          .update(menuItems)
          .set({ categoryId: targetCat.id })
          .where(eq(menuItems.categoryId, id));
        await tx.delete(categories).where(eq(categories.id, id));
      });
    } else {
      await db.delete(categories).where(eq(categories.id, id));
    }

    await recordAccessAudit({
      actorUserId: guard.session.userId,
      actorRole: guard.session.role,
      action: "CATEGORY_DELETED",
      targetResource: `category:${existing.slug}`,
      metadata: {
        categoryId: id,
        name: existing.name,
        movedMenuCount: menuCount,
        reassignToCategoryId: reassignToCategoryId ?? null,
      },
    });

    publishEvent({
      type: "MENU_UPDATED",
      payload: { categoryId: id, action: "CATEGORY_DELETED" },
    });

    return NextResponse.json({ ok: true, movedMenuCount: menuCount });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Gagal menghapus kategori.",
      },
      { status: 400 }
    );
  }
}
