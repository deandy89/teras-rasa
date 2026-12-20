export type UnitFamily = "SOLID" | "LIQUID" | "COUNT";

export interface StockUnitOption {
  value: string;
  label: string;
  shortLabel: string;
  family: UnitFamily;
  isPrimary?: boolean;
}

export const STOCK_UNIT_OPTIONS: StockUnitOption[] = [
  {
    value: "kg",
    label: "Kilogram (kg) · Bahan Padat",
    shortLabel: "kg",
    family: "SOLID",
    isPrimary: true,
  },
  {
    value: "gram",
    label: "Gram (g) · Bahan Padat Ringan",
    shortLabel: "gram",
    family: "SOLID",
  },
  {
    value: "liter",
    label: "Liter (L) · Bahan Cair",
    shortLabel: "liter",
    family: "LIQUID",
    isPrimary: true,
  },
  {
    value: "ml",
    label: "Mililiter (ml) · Bahan Cair Ringan",
    shortLabel: "ml",
    family: "LIQUID",
  },
  { value: "pcs", label: "Pcs · Satuan Item", shortLabel: "pcs", family: "COUNT" },
  { value: "porsi", label: "Porsi", shortLabel: "porsi", family: "COUNT" },
  { value: "shot", label: "Shot", shortLabel: "shot", family: "COUNT" },
  { value: "butir", label: "Butir", shortLabel: "butir", family: "COUNT" },
  { value: "kantong", label: "Kantong", shortLabel: "kantong", family: "COUNT" },
  { value: "sisir", label: "Sisir", shortLabel: "sisir", family: "COUNT" },
  { value: "lapis", label: "Lapis", shortLabel: "lapis", family: "COUNT" },
  { value: "pack", label: "Pack / Bungkus", shortLabel: "pack", family: "COUNT" },
];

export const ALLOWED_STOCK_UNITS = new Set(
  STOCK_UNIT_OPTIONS.map((opt) => opt.value)
);

const UNIT_ALIASES: Record<string, string> = {
  kg: "kg",
  kilogram: "kg",
  kilo: "kg",
  g: "gram",
  gr: "gram",
  gram: "gram",
  l: "liter",
  lt: "liter",
  ltr: "liter",
  liter: "liter",
  ml: "ml",
  mili: "ml",
  mililiter: "ml",
  milliliter: "ml",
};

export function normalizeUnit(raw: string): string {
  const cleaned = raw.trim().toLowerCase();
  return UNIT_ALIASES[cleaned] ?? cleaned;
}

export function isValidStockUnit(raw: string): boolean {
  const norm = normalizeUnit(raw);
  return ALLOWED_STOCK_UNITS.has(norm);
}

export function getUnitFamily(raw: string): UnitFamily {
  const norm = normalizeUnit(raw);
  if (norm === "kg" || norm === "gram") return "SOLID";
  if (norm === "liter" || norm === "ml") return "LIQUID";
  return "COUNT";
}

export function getUnitFamilyLabel(family: UnitFamily): string {
  if (family === "SOLID") return "Bahan Padat (kg / gram)";
  if (family === "LIQUID") return "Bahan Cair (liter / ml)";
  return "Satuan Hitungan / Porsi";
}

export function getPrimaryStockUnitForFamily(family: UnitFamily): string {
  if (family === "SOLID") return "kg";
  if (family === "LIQUID") return "liter";
  return "pcs";
}

/**
 * Default smart recipe usage unit:
 * - Solid ingredient (`kg` or `gram`) -> defaults to `gram`
 * - Liquid ingredient (`liter` or `ml`) -> defaults to `ml`
 * - Countable unit -> matches stock unit
 */
export function getDefaultRecipeUnit(ingredientStockUnit: string): string {
  const norm = normalizeUnit(ingredientStockUnit);
  const family = getUnitFamily(norm);
  if (family === "SOLID") return "gram";
  if (family === "LIQUID") return "ml";
  return norm || "pcs";
}

export function getCompatibleUsageUnits(
  ingredientStockUnit: string
): Array<{ value: string; label: string }> {
  const norm = normalizeUnit(ingredientStockUnit);
  const family = getUnitFamily(norm);
  if (family === "SOLID") {
    return [
      { value: "gram", label: "gram (g)" },
      { value: "kg", label: "kg" },
    ];
  }
  if (family === "LIQUID") {
    return [
      { value: "ml", label: "ml (mili)" },
      { value: "liter", label: "liter (L)" },
    ];
  }
  return [{ value: norm || "pcs", label: norm || "pcs" }];
}

export function areUnitsCompatible(unitA: string, unitB: string): boolean {
  const normA = normalizeUnit(unitA);
  const normB = normalizeUnit(unitB);
  if (normA === normB) return true;
  const famA = getUnitFamily(normA);
  const famB = getUnitFamily(normB);
  if (famA === "COUNT" || famB === "COUNT") {
    return normA === normB;
  }
  return famA === famB;
}

export function roundQty(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 1_000_000) / 1_000_000;
}

export function convertQuantity(
  amount: number,
  fromUnit: string,
  toUnit: string
): number {
  const from = normalizeUnit(fromUnit);
  const to = normalizeUnit(toUnit);
  if (from === to) return roundQty(amount);

  if (from === "gram" && to === "kg") return roundQty(amount / 1000);
  if (from === "kg" && to === "gram") return roundQty(amount * 1000);
  if (from === "ml" && to === "liter") return roundQty(amount / 1000);
  if (from === "liter" && to === "ml") return roundQty(amount * 1000);

  throw new Error(
    `Satuan "${fromUnit}" tidak kompatibel dengan satuan stok "${toUnit}".`
  );
}

export function formatQty(value: number): string {
  const rounded = roundQty(value);
  if (Math.abs(rounded) < 1e-6) return "0";
  return Number(rounded.toFixed(4)).toString();
}

export function formatStockEquivalent(
  amount: number,
  stockUnit: string
): string | null {
  const norm = normalizeUnit(stockUnit);
  if (norm === "kg") {
    return `${formatQty(amount * 1000)} gram`;
  }
  if (norm === "liter") {
    return `${formatQty(amount * 1000)} ml`;
  }
  return null;
}
