"use client";

import { Plus, X } from "lucide-react";
import {
  convertQuantity,
  formatQty,
  getCompatibleUsageUnits,
  getDefaultRecipeUnit,
  normalizeUnit,
} from "@/lib/units";

export interface RecipeDraftItem {
  ingredientId: string;
  quantityNeeded: number;
  usageUnit: string;
}

export interface RecipeIngredientOption {
  id: string;
  name: string;
  unit: string;
  currentStock: number;
}

export function RecipeBuilderFields({
  recipes,
  ingredients,
  onChange,
  compact = false,
}: {
  recipes: RecipeDraftItem[];
  ingredients: RecipeIngredientOption[];
  onChange: (next: RecipeDraftItem[]) => void;
  compact?: boolean;
}) {
  const ingMap = new Map(ingredients.map((i) => [i.id, i]));

  const handleAddRow = () => {
    const usedIds = new Set(recipes.map((r) => r.ingredientId));
    const preferred =
      ingredients.find((i) => !usedIds.has(i.id)) ?? ingredients[0];
    if (!preferred) return;
    const defaultUnit = getDefaultRecipeUnit(preferred.unit);
    const defaultQty =
      defaultUnit === "gram" ? 15 : defaultUnit === "ml" ? 100 : 1;
    onChange([
      ...recipes,
      {
        ingredientId: preferred.id,
        quantityNeeded: defaultQty,
        usageUnit: defaultUnit,
      },
    ]);
  };

  return (
    <div className="rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] p-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <span className="text-xs font-bold text-[#3B281E]">
            Komposisi Bahan Resep
          </span>
          <p className="text-[10px] text-[#6C5547]">
            Bahan padat (kg) otomatis pakai <strong>gram</strong> · bahan cair
            (liter) otomatis pakai <strong>ml (mili)</strong>.
          </p>
        </div>
        <button
          type="button"
          disabled={ingredients.length === 0}
          onClick={handleAddRow}
          className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#3B281E] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#2a1c14] disabled:opacity-45"
        >
          <Plus className="h-3 w-3" />
          Bahan
        </button>
      </div>

      {recipes.length === 0 ? (
        <p className="mt-2 text-[11px] italic text-[#6C5547]">
          Belum ada bahan tertaut ke resep ini. Klik + Bahan untuk menambahkan.
        </p>
      ) : (
        <div className="mt-2.5 space-y-2">
          {recipes.map((r, idx) => {
            const ing = ingMap.get(r.ingredientId);
            const stockUnit = normalizeUnit(ing?.unit ?? "pcs");
            const unitOptions = getCompatibleUsageUnits(stockUnit);
            const normalizedUsage = normalizeUnit(r.usageUnit || "");
            const activeUsageUnit = unitOptions.some(
              (u) => u.value === normalizedUsage
            )
              ? normalizedUsage
              : getDefaultRecipeUnit(stockUnit);

            let convertedStock = 0;
            try {
              convertedStock =
                ing && r.quantityNeeded > 0
                  ? convertQuantity(
                      r.quantityNeeded,
                      activeUsageUnit,
                      stockUnit
                    )
                  : 0;
            } catch {
              convertedStock = 0;
            }

            return (
              <div
                key={`${r.ingredientId}-${idx}`}
                className="rounded-lg border border-[#E5D9C7] bg-white p-2"
              >
                <div
                  className={`flex items-center gap-1.5 ${compact ? "flex-wrap sm:flex-nowrap" : ""}`}
                >
                  <select
                    value={r.ingredientId}
                    onChange={(e) => {
                      const next = [...recipes];
                      const nextIng = ingMap.get(e.target.value);
                      const nextUnit = nextIng
                        ? getDefaultRecipeUnit(nextIng.unit)
                        : "pcs";
                      next[idx] = {
                        ...next[idx],
                        ingredientId: e.target.value,
                        usageUnit: nextUnit,
                      };
                      onChange(next);
                    }}
                    className="min-w-[140px] flex-1 rounded-lg border border-[#E5D9C7] bg-[#FAF6F0] px-2 py-1.5 text-xs font-medium text-[#3B281E]"
                  >
                    {ingredients.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.name} (stok: {formatQty(opt.currentStock)}{" "}
                        {opt.unit})
                      </option>
                    ))}
                  </select>

                  <input
                    type="number"
                    step="any"
                    min="0.001"
                    value={r.quantityNeeded || ""}
                    onChange={(e) => {
                      const next = [...recipes];
                      const val = parseFloat(e.target.value);
                      next[idx] = {
                        ...next[idx],
                        quantityNeeded: Number.isFinite(val) ? val : 0,
                      };
                      onChange(next);
                    }}
                    placeholder="Takaran"
                    className="tabular-nums w-20 rounded-lg border border-[#E5D9C7] bg-[#FAF6F0] px-2 py-1.5 text-right text-xs font-bold text-[#3B281E]"
                  />

                  <select
                    aria-label="Satuan penggunaan resep"
                    value={activeUsageUnit}
                    onChange={(e) => {
                      const next = [...recipes];
                      next[idx] = {
                        ...next[idx],
                        usageUnit: e.target.value,
                      };
                      onChange(next);
                    }}
                    className="w-24 rounded-lg border border-[#B0894C]/60 bg-[#FAF6F0] px-2 py-1.5 text-xs font-semibold text-[#3B281E]"
                  >
                    {unitOptions.map((u) => (
                      <option key={u.value} value={u.value}>
                        {u.label}
                      </option>
                    ))}
                  </select>

                  <button
                    type="button"
                    onClick={() =>
                      onChange(recipes.filter((_, i) => i !== idx))
                    }
                    className="rounded-lg p-1 text-[#B83A2D] hover:bg-[#B83A2D]/10"
                    aria-label="Hapus bahan dari resep"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                {ing && r.quantityNeeded > 0 && activeUsageUnit !== stockUnit ? (
                  <div className="mt-1 text-[10px] font-medium text-[#6C5547]">
                    Pemotongan stok otomatis:{" "}
                    <strong className="tabular-nums text-[#2E6F40]">
                      {formatQty(convertedStock)} {stockUnit}
                    </strong>{" "}
                    per porsi (sisa stok:{" "}
                    <span className="tabular-nums">
                      {formatQty(ing.currentStock)} {stockUnit}
                    </span>
                    )
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
