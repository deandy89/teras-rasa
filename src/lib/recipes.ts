import { inArray } from "drizzle-orm";
import type { AppDatabase } from "@/db";
import { ingredients } from "@/db/schema";
import { UUID_PATTERN } from "@/lib/categories";
import {
  areUnitsCompatible,
  normalizeUnit,
  roundQty,
} from "@/lib/units";

export interface RecipeInputItem {
  ingredientId: string;
  quantityNeeded: number;
  usageUnit?: string;
}

export interface ValidatedRecipeRow {
  ingredientId: string;
  quantityNeeded: number;
  usageUnit: string;
}

export async function validateAndNormalizeRecipes(
  db: AppDatabase,
  rawRecipes: RecipeInputItem[]
): Promise<
  | { ok: true; rows: ValidatedRecipeRow[] }
  | { ok: false; error: string }
> {
  const nonEmpty = rawRecipes.filter(
    (r) => r.ingredientId && Number(r.quantityNeeded) > 0
  );
  if (nonEmpty.length === 0) {
    return { ok: true, rows: [] };
  }

  for (const r of nonEmpty) {
    if (!UUID_PATTERN.test(r.ingredientId)) {
      return { ok: false, error: "ID bahan pada resep tidak valid." };
    }
    const qty = Number(r.quantityNeeded);
    if (!Number.isFinite(qty) || qty <= 0) {
      return {
        ok: false,
        error: "Takaran bahan resep harus berupa angka lebih besar dari 0.",
      };
    }
  }

  const ids = Array.from(new Set(nonEmpty.map((r) => r.ingredientId)));
  const ingRows = await db
    .select()
    .from(ingredients)
    .where(inArray(ingredients.id, ids));
  const ingMap = new Map(ingRows.map((i) => [i.id, i]));

  const deduped = new Map<string, ValidatedRecipeRow>();
  for (const r of nonEmpty) {
    const ing = ingMap.get(r.ingredientId);
    if (!ing) {
      return {
        ok: false,
        error: "Salah satu bahan baku pada resep tidak ditemukan.",
      };
    }
    const targetUsageUnit = r.usageUnit?.trim()
      ? normalizeUnit(r.usageUnit)
      : normalizeUnit(ing.unit);

    if (!areUnitsCompatible(targetUsageUnit, ing.unit)) {
      return {
        ok: false,
        error: `Satuan resep "${targetUsageUnit}" tidak cocok dengan stok "${ing.name}" (${ing.unit}).`,
      };
    }

    const existing = deduped.get(r.ingredientId);
    if (existing) {
      deduped.set(r.ingredientId, {
        ingredientId: r.ingredientId,
        quantityNeeded: roundQty(existing.quantityNeeded + Number(r.quantityNeeded)),
        usageUnit: existing.usageUnit,
      });
    } else {
      deduped.set(r.ingredientId, {
        ingredientId: r.ingredientId,
        quantityNeeded: roundQty(Number(r.quantityNeeded)),
        usageUnit: targetUsageUnit,
      });
    }
  }

  return { ok: true, rows: Array.from(deduped.values()) };
}
