"use client";

import { useState } from "react";
import { Pencil, Plus, Trash2, X } from "lucide-react";
import { formatRupiah } from "@/lib/format";
import {
  areUnitsCompatible,
  convertQuantity,
  formatQty,
  formatStockEquivalent,
  getCompatibleUsageUnits,
  getPrimaryStockUnitForFamily,
  getUnitFamily,
  normalizeUnit,
  STOCK_UNIT_OPTIONS,
  type UnitFamily,
} from "@/lib/units";

export interface IngredientItem {
  id: string;
  name: string;
  unit: string;
  currentStock: number;
  minStock: number;
  costPerUnit: number;
  status: string;
}

export interface StockMovementItem {
  id: string;
  ingredientId: string;
  ingredientName: string;
  unit: string;
  movementType: string;
  delta: number;
  balanceAfter: number;
  notes: string | null;
  createdAt: string;
}

const FAMILY_TABS: Array<{
  family: UnitFamily;
  title: string;
  subtitle: string;
}> = [
  { family: "SOLID", title: "Bahan Padat", subtitle: "Satuan kg / gram" },
  { family: "LIQUID", title: "Bahan Cair", subtitle: "Satuan liter / ml" },
  { family: "COUNT", title: "Hitungan", subtitle: "pcs / porsi / shot" },
];

export function CreateIngredientModal({
  open,
  onClose,
  onCreated,
  showCostField = true,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: () => Promise<void> | void;
  showCostField?: boolean;
}) {
  const [name, setName] = useState("");
  const [unit, setUnit] = useState("kg");
  const [currentStock, setCurrentStock] = useState("1");
  const [minStock, setMinStock] = useState("0.5");
  const [costPerUnit, setCostPerUnit] = useState("0");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const activeFamily = getUnitFamily(unit);
  const unitOptions = STOCK_UNIT_OPTIONS.filter(
    (o) => o.family === activeFamily
  );

  const handleSelectFamily = (fam: UnitFamily) => {
    const nextUnit = getPrimaryStockUnitForFamily(fam);
    setUnit(nextUnit);
    if (fam === "SOLID") {
      setCurrentStock("5");
      setMinStock("1");
    } else if (fam === "LIQUID") {
      setCurrentStock("5");
      setMinStock("1");
    } else {
      setCurrentStock("50");
      setMinStock("15");
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!name.trim()) {
      setError("Nama bahan baku wajib diisi.");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/inventory", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "CREATE",
          name: name.trim(),
          unit,
          currentStock: Number(currentStock || 0),
          minStock: Number(minStock || 0),
          costPerUnit: Number(costPerUnit || 0),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error ?? "Gagal menambah bahan baku.");
        return;
      }
      setName("");
      setUnit("kg");
      setCurrentStock("1");
      setMinStock("0.5");
      setCostPerUnit("0");
      await onCreated();
      onClose();
    } catch {
      setError("Gangguan jaringan saat menyimpan bahan baku.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#3B281E]/60 p-4">
      <div className="card-heritage relative max-h-[90vh] w-full max-w-md overflow-y-auto p-5 text-[#3B281E]">
        <button
          type="button"
          onClick={onClose}
          className="absolute top-3.5 right-3.5 rounded-lg p-1 hover:bg-[#E5D9C7]/50"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="flex items-center gap-2">
          <Plus className="h-5 w-5 text-[#B0894C]" />
          <h3 className="font-editorial text-xl font-bold">
            Tambah Bahan Baku Baru
          </h3>
        </div>

        <form onSubmit={handleSubmit} className="mt-3 space-y-3 text-xs">
          <div>
            <label className="font-semibold">Nama Bahan Baku</label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Contoh: Susu Full Cream / Gula Aren / Kopi Gayo"
              className="mt-1 w-full rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] px-3 py-2 text-sm text-[#3B281E]"
            />
          </div>

          <div>
            <label className="font-semibold">
              Jenis Bahan (Menentukan Satuan Pintar)
            </label>
            <div className="mt-1 grid grid-cols-3 gap-1.5">
              {FAMILY_TABS.map((t) => {
                const active = activeFamily === t.family;
                return (
                  <button
                    key={t.family}
                    type="button"
                    onClick={() => handleSelectFamily(t.family)}
                    className={`rounded-xl border px-2 py-2 text-left transition ${
                      active
                        ? "border-[#B0894C] bg-[#3B281E] text-[#FAF6F0]"
                        : "border-[#E5D9C7] bg-[#F5EFE6] text-[#3B281E] hover:border-[#B0894C]"
                    }`}
                  >
                    <div className="text-[11px] font-bold">{t.title}</div>
                    <div
                      className={`text-[10px] ${
                        active ? "text-[#D9C096]" : "text-[#6C5547]"
                      }`}
                    >
                      {t.subtitle}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="font-semibold">Satuan Stok Gudang</label>
            <select
              value={unit}
              onChange={(e) => setUnit(e.target.value)}
              className="mt-1 w-full rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] px-3 py-2 text-sm font-semibold text-[#3B281E]"
            >
              {unitOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            <p className="mt-1 text-[10px] text-[#6C5547]">
              {activeFamily === "SOLID"
                ? "Otomatis terhubung ke input takaran gram (atau kg) saat menyusun resep."
                : activeFamily === "LIQUID"
                  ? "Otomatis terhubung ke input takaran ml / mili (atau liter) saat menyusun resep."
                  : "Dipakai langsung sesuai satuan hitungan pada resep."}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="font-semibold">Stok Awal ({unit})</label>
              <input
                type="number"
                step="any"
                min="0"
                value={currentStock}
                onChange={(e) => setCurrentStock(e.target.value)}
                className="tabular-nums mt-1 w-full rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] px-3 py-2 text-sm font-bold"
              />
            </div>
            <div>
              <label className="font-semibold">Batas Minimum ({unit})</label>
              <input
                type="number"
                step="any"
                min="0"
                value={minStock}
                onChange={(e) => setMinStock(e.target.value)}
                className="tabular-nums mt-1 w-full rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] px-3 py-2 text-sm"
              />
            </div>
          </div>

          {showCostField ? (
            <div>
              <label className="font-semibold">
                Harga Modal per {unit} (Rp, opsional)
              </label>
              <input
                type="number"
                min="0"
                value={costPerUnit}
                onChange={(e) => setCostPerUnit(e.target.value)}
                className="tabular-nums mt-1 w-full rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] px-3 py-2 text-sm"
              />
            </div>
          ) : null}

          {error ? (
            <div className="rounded-xl border border-[#B83A2D]/35 bg-[#B83A2D]/10 px-3 py-2 font-semibold text-[#B83A2D]">
              {error}
            </div>
          ) : null}

          <button
            type="submit"
            disabled={busy}
            className="w-full rounded-xl bg-[#B0894C] py-2.5 text-xs font-bold text-[#FAF6F0] uppercase hover:bg-[#936F37] disabled:opacity-50"
          >
            {busy ? "Menyimpan..." : "Simpan Bahan Baku"}
          </button>
        </form>
      </div>
    </div>
  );
}

export function EditIngredientModal({
  ingredient,
  onClose,
  onSaved,
  showCostField = true,
}: {
  ingredient: IngredientItem | null;
  onClose: () => void;
  onSaved: () => Promise<void> | void;
  showCostField?: boolean;
}) {
  if (!ingredient) return null;
  return (
    <EditIngredientFormBody
      key={ingredient.id}
      ingredient={ingredient}
      onClose={onClose}
      onSaved={onSaved}
      showCostField={showCostField}
    />
  );
}

function EditIngredientFormBody({
  ingredient,
  onClose,
  onSaved,
  showCostField,
}: {
  ingredient: IngredientItem;
  onClose: () => void;
  onSaved: () => Promise<void> | void;
  showCostField: boolean;
}) {
  const [name, setName] = useState(ingredient.name);
  const [unit, setUnit] = useState(normalizeUnit(ingredient.unit));
  const [currentStock, setCurrentStock] = useState(
    String(ingredient.currentStock)
  );
  const [minStock, setMinStock] = useState(String(ingredient.minStock));
  const [costPerUnit, setCostPerUnit] = useState(
    String(ingredient.costPerUnit)
  );
  const [adjustmentNote, setAdjustmentNote] = useState("");
  const [autoConvertOnUnitChange, setAutoConvertOnUnitChange] = useState(true);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const activeFamily = getUnitFamily(unit);
  const unitOptions = STOCK_UNIT_OPTIONS.filter(
    (o) => o.family === activeFamily
  );

  const switchUnit = (nextUnit: string) => {
    if (
      autoConvertOnUnitChange &&
      nextUnit !== unit &&
      areUnitsCompatible(unit, nextUnit)
    ) {
      const curNum = Number(currentStock || 0);
      const minNum = Number(minStock || 0);
      const costNum = Number(costPerUnit || 0);
      try {
        setCurrentStock(
          String(convertQuantity(curNum, unit, nextUnit))
        );
        setMinStock(String(convertQuantity(minNum, unit, nextUnit)));
        const factor = convertQuantity(1, nextUnit, unit);
        if (factor > 0) {
          setCostPerUnit(String(Math.round(costNum * factor)));
        }
      } catch {
        // Ignore non-convertible values
      }
    }
    setUnit(nextUnit);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!name.trim()) {
      setError("Nama bahan baku wajib diisi.");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch(`/api/inventory/${ingredient.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          unit,
          currentStock: Number(currentStock || 0),
          minStock: Number(minStock || 0),
          costPerUnit: Number(costPerUnit || 0),
          adjustmentNote: adjustmentNote.trim() || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error ?? "Gagal memperbarui bahan baku.");
        return;
      }
      await onSaved();
      onClose();
    } catch {
      setError("Gangguan jaringan saat menyimpan perubahan bahan.");
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    setError(null);
    setBusy(true);
    try {
      const res = await fetch(`/api/inventory/${ingredient.id}`, {
        method: "DELETE",
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error ?? "Gagal menghapus bahan baku.");
        setConfirmDelete(false);
        return;
      }
      await onSaved();
      onClose();
    } catch {
      setError("Gangguan jaringan saat menghapus bahan.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#3B281E]/60 p-4">
      <div className="card-heritage-brass relative max-h-[90vh] w-full max-w-md overflow-y-auto p-5 text-[#3B281E]">
        <button
          type="button"
          onClick={onClose}
          className="absolute top-3.5 right-3.5 rounded-lg p-1 hover:bg-[#E5D9C7]/50"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="flex items-center gap-2">
          <Pencil className="h-4 w-4 text-[#B0894C]" />
          <h3 className="font-editorial text-xl font-bold">
            {showCostField ? "Edit Bahan Baku (Owner)" : "Edit Bahan Baku"}
          </h3>
        </div>
        <p className="mt-0.5 text-[11px] text-[#6C5547]">
          Ubah nama, satuan standar (`kg` / `liter` / hitungan), stok aktual, atau batas minimum.
        </p>

        <form onSubmit={handleSave} className="mt-3 space-y-3 text-xs">
          <div>
            <label className="font-semibold">Nama Bahan Baku</label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="mt-1 w-full rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] px-3 py-2 text-sm font-semibold text-[#3B281E]"
            />
          </div>

          <div>
            <label className="font-semibold">Kategori Bahan</label>
            <div className="mt-1 grid grid-cols-3 gap-1.5">
              {FAMILY_TABS.map((t) => {
                const active = activeFamily === t.family;
                return (
                  <button
                    key={t.family}
                    type="button"
                    onClick={() =>
                      switchUnit(getPrimaryStockUnitForFamily(t.family))
                    }
                    className={`rounded-xl border px-2 py-1.5 text-left transition ${
                      active
                        ? "border-[#B0894C] bg-[#3B281E] text-[#FAF6F0]"
                        : "border-[#E5D9C7] bg-[#F5EFE6] text-[#3B281E] hover:border-[#B0894C]"
                    }`}
                  >
                    <div className="text-[11px] font-bold">{t.title}</div>
                    <div
                      className={`text-[10px] ${
                        active ? "text-[#D9C096]" : "text-[#6C5547]"
                      }`}
                    >
                      {t.subtitle}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="font-semibold">Satuan Stok</label>
            <select
              value={unit}
              onChange={(e) => switchUnit(e.target.value)}
              className="w-full rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] px-3 py-2 text-sm font-semibold text-[#3B281E]"
            >
              {unitOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-[#6C5547]">
              <input
                type="checkbox"
                checked={autoConvertOnUnitChange}
                onChange={(e) => setAutoConvertOnUnitChange(e.target.checked)}
                className="accent-[#B0894C]"
              />
              Konversi otomatis angka stok &amp; harga saat pindah gram ↔ kg /
              ml ↔ liter
            </label>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="font-semibold">Stok Saat Ini ({unit})</label>
              <input
                type="number"
                step="any"
                min="0"
                value={currentStock}
                onChange={(e) => setCurrentStock(e.target.value)}
                className="tabular-nums mt-1 w-full rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] px-3 py-2 text-sm font-bold"
              />
            </div>
            <div>
              <label className="font-semibold">Batas Minimum ({unit})</label>
              <input
                type="number"
                step="any"
                min="0"
                value={minStock}
                onChange={(e) => setMinStock(e.target.value)}
                className="tabular-nums mt-1 w-full rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] px-3 py-2 text-sm"
              />
            </div>
          </div>

          {showCostField ? (
            <div>
              <label className="font-semibold">
                Harga Modal per {unit} ({formatRupiah(Number(costPerUnit || 0))})
              </label>
              <input
                type="number"
                min="0"
                value={costPerUnit}
                onChange={(e) => setCostPerUnit(e.target.value)}
                className="tabular-nums mt-1 w-full rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] px-3 py-2 text-sm"
              />
            </div>
          ) : null}

          <div>
            <label className="font-semibold">Catatan Perubahan (Opsional)</label>
            <input
              type="text"
              value={adjustmentNote}
              onChange={(e) => setAdjustmentNote(e.target.value)}
              placeholder="Contoh: Stock opname mingguan / ubah satuan ke kg"
              className="mt-1 w-full rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] px-3 py-2 text-xs"
            />
          </div>

          {error ? (
            <div className="rounded-xl border border-[#B83A2D]/35 bg-[#B83A2D]/10 px-3 py-2 font-semibold text-[#B83A2D]">
              {error}
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            {confirmDelete ? (
              <div className="flex w-full items-center justify-between gap-2 rounded-xl border border-[#B83A2D]/40 bg-[#B83A2D]/10 p-2.5">
                <span className="text-[11px] font-bold text-[#B83A2D]">
                  Hapus permanen bahan ini?
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    className="rounded-lg border border-[#D8CBB8] bg-white px-2.5 py-1 text-[11px] font-semibold"
                  >
                    Batal
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleDelete}
                    className="rounded-lg bg-[#B83A2D] px-3 py-1 text-[11px] font-bold text-white disabled:opacity-50"
                  >
                    Ya, Hapus
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="inline-flex items-center gap-1 rounded-xl border border-[#B83A2D]/45 bg-[#FAF6F0] px-3 py-2 text-xs font-bold text-[#B83A2D] hover:bg-[#B83A2D]/10"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Hapus
              </button>
            )}
            <button
              type="submit"
              disabled={busy}
              className="flex-1 rounded-xl bg-[#3B281E] py-2.5 text-xs font-bold text-[#FAF6F0] uppercase hover:bg-[#2a1c14] disabled:opacity-50"
            >
              {busy ? "Menyimpan..." : "Simpan Perubahan"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function RestockIngredientModal({
  target,
  onClose,
  onSaved,
}: {
  target: IngredientItem | null;
  onClose: () => void;
  onSaved: () => Promise<void> | void;
}) {
  if (!target) return null;
  return (
    <RestockFormBody
      key={target.id}
      target={target}
      onClose={onClose}
      onSaved={onSaved}
    />
  );
}

function RestockFormBody({
  target,
  onClose,
  onSaved,
}: {
  target: IngredientItem;
  onClose: () => void;
  onSaved: () => Promise<void> | void;
}) {
  const normalizedTargetUnit = normalizeUnit(target.unit);
  const compatible = getCompatibleUsageUnits(normalizedTargetUnit);
  // Put the ingredient's primary stock unit first (e.g. kg or liter first for restocking)
  const orderedUnits = [...compatible].sort((a, b) =>
    a.value === normalizedTargetUnit
      ? -1
      : b.value === normalizedTargetUnit
        ? 1
        : 0
  );

  const [inputUnit, setInputUnit] = useState(normalizedTargetUnit);
  const [deltaInput, setDeltaInput] = useState(
    target.unit === "kg" || target.unit === "liter" ? "1" : "25"
  );
  const [notes, setNotes] = useState("Restock masuk dapur / supplier");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const rawDelta = Number(deltaInput || 0);
  let convertedDelta = 0;
  try {
    convertedDelta =
      rawDelta > 0 ? convertQuantity(rawDelta, inputUnit, target.unit) : 0;
  } catch {
    convertedDelta = 0;
  }
  const equiv = formatStockEquivalent(target.currentStock, target.unit);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!Number.isFinite(rawDelta) || rawDelta <= 0) {
      setError("Masukkan jumlah restock lebih dari 0.");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/inventory", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "RESTOCK",
          ingredientId: target.id,
          delta: rawDelta,
          inputUnit,
          notes: notes.trim() || "Restock masuk",
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error ?? "Gagal menyimpan restock.");
        return;
      }
      await onSaved();
      onClose();
    } catch {
      setError("Gangguan jaringan saat menyimpan restock.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#3B281E]/60 p-4">
      <div className="card-heritage relative w-full max-w-sm p-5 text-[#3B281E]">
        <button
          type="button"
          onClick={onClose}
          className="absolute top-3.5 right-3.5 rounded-lg p-1 hover:bg-[#E5D9C7]/50"
        >
          <X className="h-4 w-4" />
        </button>

        <h3 className="font-editorial text-xl font-bold">
          Isi Stok {target.name}
        </h3>
        <p className="text-xs text-[#6C5547]">
          Stok saat ini:{" "}
          <strong className="tabular-nums text-[#3B281E]">
            {formatQty(target.currentStock)} {target.unit}
          </strong>
          {equiv ? ` (${equiv})` : ""}
        </p>

        <form onSubmit={handleSubmit} className="mt-3 space-y-3 text-xs">
          <div>
            <label className="font-semibold">Jumlah Masuk</label>
            <div className="mt-1 flex gap-2">
              <input
                type="number"
                step="any"
                min="0.001"
                required
                value={deltaInput}
                onChange={(e) => setDeltaInput(e.target.value)}
                className="tabular-nums flex-1 rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] px-3 py-2 text-sm font-bold"
              />
              {orderedUnits.length > 1 ? (
                <select
                  value={inputUnit}
                  onChange={(e) => setInputUnit(e.target.value)}
                  className="rounded-xl border border-[#B0894C]/60 bg-[#FAF6F0] px-2.5 py-2 text-xs font-bold"
                >
                  {orderedUnits.map((u) => (
                    <option key={u.value} value={u.value}>
                      {u.label}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="flex items-center rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] px-3 text-xs font-bold">
                  {target.unit}
                </span>
              )}
            </div>
            {convertedDelta > 0 ? (
              <div className="mt-1.5 rounded-lg bg-[#2E6F40]/10 px-2.5 py-1 text-[11px] font-medium text-[#2E6F40]">
                +{formatQty(convertedDelta)} {target.unit} → Stok baru:{" "}
                <strong className="tabular-nums">
                  {formatQty(target.currentStock + convertedDelta)} {target.unit}
                </strong>
              </div>
            ) : null}
          </div>

          <div>
            <label className="font-semibold">Catatan</label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="mt-1 w-full rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] px-3 py-2 text-xs"
            />
          </div>

          {error ? (
            <div className="rounded-xl border border-[#B83A2D]/35 bg-[#B83A2D]/10 px-3 py-2 font-semibold text-[#B83A2D]">
              {error}
            </div>
          ) : null}

          <button
            type="submit"
            disabled={busy}
            className="w-full rounded-xl bg-[#3B281E] py-2.5 text-xs font-bold text-[#FAF6F0] uppercase hover:bg-[#2a1c14] disabled:opacity-50"
          >
            {busy ? "Menyimpan..." : "Simpan Stok Masuk"}
          </button>
        </form>
      </div>
    </div>
  );
}
