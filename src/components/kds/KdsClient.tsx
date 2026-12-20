"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  BookOpen,
  Check,
  Lock,
  Package,
  Pencil,
  Plus,
  Search,
  Trash2,
  UtensilsCrossed,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import type { VerifiedStaffSession } from "@/types/rbac";
import { formatTableBadge, formatTimeShort } from "@/lib/format";
import {
  formatQty,
  formatStockEquivalent,
  getDefaultRecipeUnit,
  getUnitFamily,
  getUnitFamilyLabel,
} from "@/lib/units";
import { useRealtimeEvents } from "@/hooks/useRealtimeEvents";
import {
  CornerOrnaments,
  NusantaraEmblem,
} from "@/components/heritage/HeritageUI";
import {
  CreateIngredientModal,
  EditIngredientModal,
  RestockIngredientModal,
  type IngredientItem,
  type StockMovementItem,
} from "@/components/shared/IngredientModals";
import {
  RecipeBuilderFields,
  type RecipeDraftItem,
} from "@/components/shared/RecipeBuilderFields";

interface KdsOrderItem {
  id: string;
  itemName: string;
  quantity: number;
  notes: string | null;
}

interface KdsOrder {
  id: string;
  orderNumber: string;
  tableNumber: string;
  customerName: string | null;
  orderSource: string;
  orderStatus: "BARU" | "DIPROSES" | "SIAP_SAJI" | "SELESAI" | "BATAL";
  paymentStatus: string;
  createdAt: string;
  items: KdsOrderItem[];
}

interface KdsMenuRecipeRow {
  ingredientId: string;
  ingredientName: string;
  unit: string;
  usageUnit?: string;
  stockUnit?: string;
  quantityNeeded: number;
  currentStock: number;
}

interface KdsMenuItem {
  id: string;
  categoryName: string;
  name: string;
  imageUrl: string;
  prepStation: "BAR" | "KITCHEN";
  isAvailable: boolean;
  recipes: KdsMenuRecipeRow[];
}

type KdsViewTab = "tickets" | "inventory" | "recipes";

const COLUMNS: Array<{
  key: "BARU" | "DIPROSES" | "SIAP_SAJI" | "SELESAI";
  title: string;
  headerBg: string;
  badgeBg: string;
  colBg: string;
}> = [
  {
    key: "BARU",
    title: "BARU",
    headerBg: "bg-[#3B281E] text-[#FAF6F0]",
    badgeBg: "bg-[#B0894C] text-[#FAF6F0]",
    colBg: "bg-[#EFE6D7]",
  },
  {
    key: "DIPROSES",
    title: "DIPROSES",
    headerBg: "bg-[#3B281E] text-[#FAF6F0]",
    badgeBg: "bg-[#B0894C] text-[#FAF6F0]",
    colBg: "bg-[#EFE6D7]",
  },
  {
    key: "SIAP_SAJI",
    title: "SIAP SAJI",
    headerBg: "bg-[#B0894C] text-[#FAF6F0]",
    badgeBg: "bg-[#3B281E] text-[#FAF6F0]",
    colBg: "bg-[#EBDEC8]",
  },
  {
    key: "SELESAI",
    title: "SELESAI",
    headerBg: "bg-[#CFC0AA] text-[#3B281E]",
    badgeBg: "bg-[#3B281E] text-[#FAF6F0]",
    colBg: "bg-[#ECE4D7]",
  },
];

function playNewOrderChime() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(587.33, ctx.currentTime);
    osc.frequency.setValueAtTime(880, ctx.currentTime + 0.11);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.36);
  } catch {
    // Audio playback blocked before user gesture
  }
}

function formatElapsed(createdAt: string, nowMs: number): {
  label: string;
  tier: "normal" | "warning" | "overdue";
} {
  const diffSec = Math.max(
    0,
    Math.floor((nowMs - new Date(createdAt).getTime()) / 1000)
  );
  const mins = Math.floor(diffSec / 60);
  const secs = diffSec % 60;
  const label = `${String(mins).padStart(2, "0")}:${String(secs).padStart(
    2,
    "0"
  )}`;
  const tier = mins >= 10 ? "overdue" : mins >= 5 ? "warning" : "normal";
  return { label, tier };
}

export function KdsClient({
  staffSession,
}: {
  staffSession: VerifiedStaffSession;
}) {
  const router = useRouter();
  const canVoidOrders = staffSession.permissions.includes("SETTLED_VOID_REFUND");
  const canManageInventory = staffSession.permissions.includes(
    "INVENTORY_AND_RESTOCK"
  );
  const canEditIngredients =
    staffSession.permissions.includes("EDIT_INGREDIENTS");
  const canEditRecipes =
    staffSession.permissions.includes("EDIT_RECIPES") ||
    staffSession.permissions.includes("MENU_AND_RECIPES");

  const [activeView, setActiveView] = useState<KdsViewTab>("tickets");
  const [orders, setOrders] = useState<KdsOrder[]>([]);
  const [ingredients, setIngredients] = useState<IngredientItem[]>([]);
  const [movements, setMovements] = useState<StockMovementItem[]>([]);
  const [menus, setMenus] = useState<KdsMenuItem[]>([]);

  const [nowMs, setNowMs] = useState(() => Date.now());
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [confirmCancelId, setConfirmCancelId] = useState<string | null>(null);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const prevBaruCount = useRef<number>(0);

  // Inventory filters & modals
  const [ingQuery, setIngQuery] = useState("");
  const [onlyLowStock, setOnlyLowStock] = useState(false);
  const [restockTarget, setRestockTarget] = useState<IngredientItem | null>(
    null
  );
  const [editIngredientTarget, setEditIngredientTarget] =
    useState<IngredientItem | null>(null);
  const [newIngredientOpen, setNewIngredientOpen] = useState(false);

  // Recipe filters & modal
  const [recipeQuery, setRecipeQuery] = useState("");
  const [stationFilter, setStationFilter] = useState<"ALL" | "KITCHEN" | "BAR">(
    "ALL"
  );
  const [editingRecipeMenu, setEditingRecipeMenu] =
    useState<KdsMenuItem | null>(null);
  const [isCreatingRecipe, setIsCreatingRecipe] = useState(false);
  const [confirmDeleteRecipe, setConfirmDeleteRecipe] = useState(false);
  const [recipeDraft, setRecipeDraft] = useState<RecipeDraftItem[]>([]);
  const [recipeSaving, setRecipeSaving] = useState(false);
  const [recipeError, setRecipeError] = useState<string | null>(null);
  const [recipeFeedback, setRecipeFeedback] = useState<string | null>(null);

  const loadOrders = useCallback(async () => {
    const res = await fetch("/api/orders?view=kds&limit=80");
    if (!res.ok) return;
    const data = await res.json();
    const fetched: KdsOrder[] = data.orders ?? [];
    const newBaru = fetched.filter((o) => o.orderStatus === "BARU").length;
    if (soundEnabled && prevBaruCount.current > 0 && newBaru > prevBaruCount.current) {
      playNewOrderChime();
    }
    prevBaruCount.current = newBaru;
    setOrders(fetched);
  }, [soundEnabled]);

  const loadKitchenResources = useCallback(async () => {
    if (!canManageInventory && !canEditRecipes) return;
    const [invRes, menuRes] = await Promise.all([
      canManageInventory ? fetch("/api/inventory") : Promise.resolve(null),
      canEditRecipes ? fetch("/api/menu") : Promise.resolve(null),
    ]);
    if (invRes && invRes.ok) {
      const inv = await invRes.json();
      setIngredients(inv.ingredients ?? []);
      setMovements(inv.movements ?? []);
    }
    if (menuRes && menuRes.ok) {
      const m = await menuRes.json();
      setMenus(m.menuItems ?? []);
    }
  }, [canManageInventory, canEditRecipes]);

  useEffect(() => {
    loadOrders();
    loadKitchenResources();
    const tick = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(tick);
  }, [loadOrders, loadKitchenResources]);

  useRealtimeEvents(
    useCallback(
      (evt) => {
        if (
          evt.type === "ORDER_CREATED" ||
          evt.type === "ORDER_UPDATED" ||
          evt.type === "PAYMENT_SETTLED"
        ) {
          loadOrders();
        }
        if (evt.type === "STOCK_UPDATED" || evt.type === "MENU_UPDATED") {
          loadKitchenResources();
        }
      },
      [loadOrders, loadKitchenResources]
    )
  );

  const updateOrderStatus = async (
    orderId: string,
    nextStatus: KdsOrder["orderStatus"]
  ) => {
    setUpdatingId(orderId);
    try {
      const res = await fetch(`/api/orders/${orderId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderStatus: nextStatus }),
      });
      if (res.ok) {
        setConfirmCancelId(null);
        await loadOrders();
      }
    } finally {
      setUpdatingId(null);
    }
  };

  const openRecipeModal = (menu: KdsMenuItem) => {
    setIsCreatingRecipe(false);
    setConfirmDeleteRecipe(false);
    setEditingRecipeMenu(menu);
    setRecipeError(null);
    setRecipeDraft(
      menu.recipes.map((r) => ({
        ingredientId: r.ingredientId,
        quantityNeeded: r.quantityNeeded,
        usageUnit: r.usageUnit ?? getDefaultRecipeUnit(r.stockUnit ?? r.unit),
      }))
    );
  };

  const openCreateRecipeModal = () => {
    const target = menus.find((m) => m.recipes.length === 0) ?? menus[0];
    if (!target) return;
    setIsCreatingRecipe(true);
    setConfirmDeleteRecipe(false);
    setEditingRecipeMenu(target);
    setRecipeError(null);
    if (target.recipes.length > 0) {
      setRecipeDraft(
        target.recipes.map((r) => ({
          ingredientId: r.ingredientId,
          quantityNeeded: r.quantityNeeded,
          usageUnit: r.usageUnit ?? getDefaultRecipeUnit(r.stockUnit ?? r.unit),
        }))
      );
    } else if (ingredients[0]) {
      const firstIng = ingredients[0];
      const defUnit = getDefaultRecipeUnit(firstIng.unit);
      setRecipeDraft([
        {
          ingredientId: firstIng.id,
          quantityNeeded: defUnit === "gram" ? 15 : defUnit === "ml" ? 100 : 1,
          usageUnit: defUnit,
        },
      ]);
    } else {
      setRecipeDraft([]);
    }
  };

  const saveMenuRecipes = async () => {
    if (!editingRecipeMenu) return;
    setRecipeError(null);
    const hasInvalid = recipeDraft.some(
      (r) => !r.ingredientId || !Number.isFinite(r.quantityNeeded) || r.quantityNeeded <= 0
    );
    if (hasInvalid) {
      setRecipeError(
        "Pastikan setiap baris bahan dipilih dan takaran lebih besar dari 0."
      );
      return;
    }

    setRecipeSaving(true);
    try {
      const res = await fetch(`/api/menu/${editingRecipeMenu.id}/recipes`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ recipes: recipeDraft }),
      });
      const json = await res.json();
      if (!res.ok) {
        setRecipeError(json.error ?? "Gagal menyimpan komposisi resep.");
        return;
      }
      const savedName = editingRecipeMenu.name;
      setEditingRecipeMenu(null);
      setIsCreatingRecipe(false);
      setConfirmDeleteRecipe(false);
      setRecipeFeedback(`Resep "${savedName}" berhasil diperbarui.`);
      await loadKitchenResources();
    } catch {
      setRecipeError("Gangguan jaringan saat menyimpan resep.");
    } finally {
      setRecipeSaving(false);
    }
  };

  const deleteMenuRecipes = async () => {
    if (!editingRecipeMenu) return;
    setRecipeError(null);
    setRecipeSaving(true);
    try {
      const res = await fetch(`/api/menu/${editingRecipeMenu.id}/recipes`, {
        method: "DELETE",
      });
      const json = await res.json();
      if (!res.ok) {
        setRecipeError(json.error ?? "Gagal menghapus resep.");
        setConfirmDeleteRecipe(false);
        return;
      }
      const deletedName = editingRecipeMenu.name;
      setEditingRecipeMenu(null);
      setIsCreatingRecipe(false);
      setConfirmDeleteRecipe(false);
      setRecipeFeedback(`Resep menu "${deletedName}" berhasil dikosongkan.`);
      await loadKitchenResources();
    } catch {
      setRecipeError("Gangguan jaringan saat menghapus resep.");
    } finally {
      setRecipeSaving(false);
    }
  };

  const grouped = useMemo(() => {
    const map: Record<string, KdsOrder[]> = {
      BARU: [],
      DIPROSES: [],
      SIAP_SAJI: [],
      SELESAI: [],
    };
    for (const o of orders) {
      if (map[o.orderStatus]) {
        map[o.orderStatus].push(o);
      }
    }
    return map;
  }, [orders]);

  const activeTicketCount =
    grouped.BARU.length + grouped.DIPROSES.length + grouped.SIAP_SAJI.length;

  const lowStockCount = useMemo(
    () => ingredients.filter((i) => i.status !== "AMAN").length,
    [ingredients]
  );

  const filteredIngredients = useMemo(() => {
    const q = ingQuery.trim().toLowerCase();
    return ingredients.filter((i) => {
      if (onlyLowStock && i.status === "AMAN") return false;
      if (q && !i.name.toLowerCase().includes(q) && !i.unit.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [ingredients, ingQuery, onlyLowStock]);

  const filteredMenus = useMemo(() => {
    const q = recipeQuery.trim().toLowerCase();
    return menus.filter((m) => {
      if (stationFilter !== "ALL" && m.prepStation !== stationFilter) {
        return false;
      }
      if (
        q &&
        !m.name.toLowerCase().includes(q) &&
        !m.categoryName.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [menus, recipeQuery, stationFilter]);

  const handleLockScreen = async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/gate?role=KITCHEN&next=/kds");
    router.refresh();
  };

  const clockLabel = new Date(nowMs).toLocaleTimeString("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

  return (
    <div className="min-h-screen bg-[#F5EFE6] p-3 text-[#3B281E] sm:p-5">
      <div className="mx-auto max-w-[1440px] rounded-2xl border-2 border-[#3B281E]/75 bg-[#FAF6F0] p-3 shadow-sm sm:p-4">
        {/* KDS Header Bar (UI Reference 3) */}
        <header className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#B0894C]/55 bg-[#3B281E] px-4 py-3 text-[#FAF6F0]">
          <div className="flex flex-wrap items-center gap-3">
            <Link
              href="/"
              className="rounded-lg border border-[#B0894C]/40 bg-[#4A3327] p-1.5 text-[#FAF6F0] hover:bg-[#5b4031]"
              title="Kembali ke Beranda"
              aria-label="Kembali ke Beranda"
            >
              <ArrowLeft className="h-4 w-4" />
            </Link>
            <h1 className="font-editorial text-2xl font-bold tracking-[0.12em] sm:text-3xl">
              TERAS RASA
            </h1>
            <span className="text-xs font-medium tracking-[0.2em] text-[#E6D5BA] uppercase sm:text-sm">
              KITCHEN &amp; BARISTA DISPLAY SYSTEM
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 sm:gap-3">
            <button
              type="button"
              onClick={() => setSoundEnabled((s) => !s)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#B0894C]/45 bg-[#4A3327] px-2.5 py-1.5 text-xs text-[#FAF6F0]"
              title="Toggle suara notifikasi tiket baru"
            >
              {soundEnabled ? (
                <Volume2 className="h-3.5 w-3.5 text-[#B0894C]" />
              ) : (
                <VolumeX className="h-3.5 w-3.5 text-[#CBBBA4]" />
              )}
              <span className="hidden sm:inline">
                {soundEnabled ? "Bel Aktif" : "Senyap"}
              </span>
            </button>

            <span className="hidden items-center gap-1.5 rounded-full bg-[#2E6F40]/30 px-2.5 py-1 text-[11px] font-semibold text-[#A7E3B6] sm:inline-flex">
              <span className="h-2 w-2 rounded-full bg-[#4ADE80]" />
              Live SSE
            </span>

            <NusantaraEmblem className="h-6 w-6" />

            <button
              type="button"
              onClick={handleLockScreen}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#B0894C]/55 bg-[#4A3327] px-2.5 py-1.5 text-xs font-semibold text-[#FAF6F0] hover:bg-[#5b4031]"
              title={`Masuk sebagai ${staffSession.name}`}
            >
              <Lock className="h-3.5 w-3.5 text-[#B0894C]" />
              <span className="hidden md:inline">{staffSession.name} · Kunci</span>
            </button>

            <span className="tabular-nums font-sans text-xl font-semibold tracking-wide sm:text-2xl">
              {clockLabel}
            </span>
          </div>
        </header>

        {/* Kitchen Workspace Switcher: Tickets / Ingredients / Recipes */}
        {canManageInventory || canEditRecipes ? (
          <nav className="mt-3 flex flex-wrap items-center gap-2 border-b border-[#E5D9C7] pb-3">
            <button
              type="button"
              onClick={() => setActiveView("tickets")}
              className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition ${
                activeView === "tickets"
                  ? "bg-[#3B281E] text-[#FAF6F0]"
                  : "border border-[#E5D9C7] bg-[#F5EFE6] text-[#3B281E] hover:border-[#B0894C]"
              }`}
            >
              <UtensilsCrossed className="h-4 w-4 text-[#B0894C]" />
              <span>Tiket Pesanan</span>
              <span className="tabular-nums rounded-full bg-[#B0894C]/25 px-2 py-0.5 text-[10px] font-bold">
                {activeTicketCount}
              </span>
            </button>

            {canManageInventory ? (
              <button
                type="button"
                onClick={() => setActiveView("inventory")}
                className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition ${
                  activeView === "inventory"
                    ? "bg-[#3B281E] text-[#FAF6F0]"
                    : "border border-[#E5D9C7] bg-[#F5EFE6] text-[#3B281E] hover:border-[#B0894C]"
                }`}
              >
                <Package className="h-4 w-4 text-[#B0894C]" />
                <span>Isi Bahan Baku</span>
                {lowStockCount > 0 ? (
                  <span className="tabular-nums rounded-full bg-[#B83A2D] px-2 py-0.5 text-[10px] font-bold text-white">
                    {lowStockCount} menipis
                  </span>
                ) : (
                  <span className="tabular-nums rounded-full bg-[#E5D9C7] px-2 py-0.5 text-[10px] font-bold text-[#3B281E]">
                    {ingredients.length}
                  </span>
                )}
              </button>
            ) : null}

            {canEditRecipes ? (
              <button
                type="button"
                onClick={() => setActiveView("recipes")}
                className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition ${
                  activeView === "recipes"
                    ? "bg-[#3B281E] text-[#FAF6F0]"
                    : "border border-[#E5D9C7] bg-[#F5EFE6] text-[#3B281E] hover:border-[#B0894C]"
                }`}
              >
                <BookOpen className="h-4 w-4 text-[#B0894C]" />
                <span>Edit Resep Menu</span>
                <span className="tabular-nums rounded-full bg-[#B0894C]/25 px-2 py-0.5 text-[10px] font-bold">
                  {menus.length}
                </span>
              </button>
            ) : null}
          </nav>
        ) : null}

        {/* VIEW 1: 4-Column Kanban Board */}
        {activeView === "tickets" ? (
          <main className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
            {COLUMNS.map((col) => {
              const list = grouped[col.key] ?? [];
              const isFinishedCol = col.key === "SELESAI";

              return (
                <section
                  key={col.key}
                  className={`flex min-h-[540px] flex-col rounded-xl ${col.colBg} p-2.5`}
                >
                  {/* Column Header */}
                  <div
                    className={`flex items-center justify-between rounded-xl px-4 py-2.5 ${col.headerBg}`}
                  >
                    <h2 className="text-sm font-bold tracking-wider uppercase">
                      {col.title}
                    </h2>
                    <span
                      className={`tabular-nums flex h-6 min-w-6 items-center justify-center rounded-full px-1.5 text-xs font-bold ${col.badgeBg}`}
                    >
                      {list.length}
                    </span>
                  </div>

                  {/* Tickets List */}
                  <div className="mt-3 flex-1 space-y-3">
                    {list.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-[#B0894C]/35 p-6 text-center text-xs text-[#6C5547]">
                        Belum ada tiket di tahap {col.title.toLowerCase()}.
                      </div>
                    ) : (
                      list.map((order) => {
                        const elapsed = formatElapsed(order.createdAt, nowMs);
                        const timerPillClass = isFinishedCol
                          ? "bg-[#C8B9A6] text-[#FAF6F0]"
                          : elapsed.tier === "overdue"
                            ? "bg-[#B83A2D] text-white"
                            : elapsed.tier === "warning"
                              ? "bg-[#C87D28] text-white"
                              : "bg-[#3B281E] text-[#FAF6F0]";

                        return (
                          <article
                            key={order.id}
                            className={`relative rounded-xl border border-[#B0894C]/40 bg-[#FAF6F0] p-4 shadow-xs ${
                              isFinishedCol ? "opacity-65" : ""
                            }`}
                          >
                            <CornerOrnaments size={14} opacity={0.5} />

                            <div className="flex items-start justify-between gap-2">
                              <div>
                                <div className="text-2xl font-extrabold tracking-tight text-[#3B281E]">
                                  {formatTableBadge(order.tableNumber)}
                                </div>
                                <div className="text-[11px] font-bold tracking-wide text-[#6C5547] uppercase">
                                  PESANAN #{order.orderNumber}
                                </div>
                              </div>

                              <span
                                className={`tabular-nums rounded-full px-2.5 py-0.5 text-xs font-bold ${timerPillClass}`}
                              >
                                {elapsed.label}
                              </span>
                            </div>

                            <div className="my-2.5 border-t border-[#E5D9C7]" />

                            {/* Items + Highlighted Flavor Modification Notes */}
                            <ul className="space-y-2">
                              {order.items.map((item) => (
                                <li key={item.id}>
                                  <div className="text-sm text-[#3B281E]">
                                    <strong className="tabular-nums font-bold">
                                      {item.quantity}x
                                    </strong>{" "}
                                    <span className="font-medium">
                                      {item.itemName}
                                    </span>
                                  </div>
                                  {item.notes ? (
                                    <div className="mt-0.5 inline-block rounded-md bg-[#C87D28]/14 px-2 py-0.5 text-xs font-semibold italic text-[#936F37]">
                                      *{item.notes}
                                    </div>
                                  ) : null}
                                </li>
                              ))}
                            </ul>

                            {/* Action Buttons */}
                            <div className="mt-4">
                              {col.key === "BARU" ? (
                                confirmCancelId === order.id && canVoidOrders ? (
                                  <div className="flex gap-2">
                                    <button
                                      type="button"
                                      disabled={updatingId === order.id}
                                      onClick={() =>
                                        updateOrderStatus(order.id, "BATAL")
                                      }
                                      className="flex-1 rounded-full bg-[#B83A2D] py-1.5 text-xs font-bold text-white"
                                    >
                                      Ya, Batalkan
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmCancelId(null)}
                                      className="flex-1 rounded-full border border-[#3B281E] py-1.5 text-xs font-bold"
                                    >
                                      Kembali
                                    </button>
                                  </div>
                                ) : (
                                  <div
                                    className={
                                      canVoidOrders ? "grid grid-cols-2 gap-2" : "flex"
                                    }
                                  >
                                    <button
                                      type="button"
                                      disabled={updatingId === order.id}
                                      onClick={() =>
                                        updateOrderStatus(order.id, "DIPROSES")
                                      }
                                      className="w-full rounded-full bg-[#B0894C] py-1.5 text-xs font-bold tracking-wide text-[#FAF6F0] uppercase hover:bg-[#936F37]"
                                    >
                                      PROSES
                                    </button>
                                    {canVoidOrders ? (
                                      <button
                                        type="button"
                                        onClick={() => setConfirmCancelId(order.id)}
                                        className="rounded-full border border-[#3B281E] bg-white py-1.5 text-xs font-bold tracking-wide text-[#3B281E] uppercase hover:bg-[#F5EFE6]"
                                      >
                                        BATAL
                                      </button>
                                    ) : null}
                                  </div>
                                )
                              ) : null}

                              {col.key === "DIPROSES" ? (
                                confirmCancelId === order.id && canVoidOrders ? (
                                  <div className="flex gap-2">
                                    <button
                                      type="button"
                                      disabled={updatingId === order.id}
                                      onClick={() =>
                                        updateOrderStatus(order.id, "BATAL")
                                      }
                                      className="flex-1 rounded-full bg-[#B83A2D] py-1.5 text-xs font-bold text-white"
                                    >
                                      Ya, Batalkan
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmCancelId(null)}
                                      className="flex-1 rounded-full border border-[#3B281E] py-1.5 text-xs font-bold"
                                    >
                                      Kembali
                                    </button>
                                  </div>
                                ) : (
                                  <div
                                    className={
                                      canVoidOrders ? "grid grid-cols-2 gap-2" : "flex"
                                    }
                                  >
                                    <button
                                      type="button"
                                      disabled={updatingId === order.id}
                                      onClick={() =>
                                        updateOrderStatus(order.id, "SIAP_SAJI")
                                      }
                                      className="w-full rounded-full bg-[#3B281E] py-1.5 text-xs font-bold tracking-wide text-[#FAF6F0] uppercase hover:bg-[#2a1c14]"
                                    >
                                      SIAP SAJI
                                    </button>
                                    {canVoidOrders ? (
                                      <button
                                        type="button"
                                        onClick={() => setConfirmCancelId(order.id)}
                                        className="rounded-full border border-[#3B281E] bg-white py-1.5 text-xs font-bold tracking-wide text-[#3B281E] uppercase hover:bg-[#F5EFE6]"
                                      >
                                        BATAL
                                      </button>
                                    ) : null}
                                  </div>
                                )
                              ) : null}

                              {col.key === "SIAP_SAJI" ? (
                                <button
                                  type="button"
                                  disabled={updatingId === order.id}
                                  onClick={() =>
                                    updateOrderStatus(order.id, "SELESAI")
                                  }
                                  className="w-full rounded-full bg-[#B0894C] py-2 text-xs font-bold tracking-wide text-[#FAF6F0] uppercase hover:bg-[#936F37]"
                                >
                                  SELESAIKAN PESANAN
                                </button>
                              ) : null}

                              {col.key === "SELESAI" ? (
                                <div className="flex items-center justify-center gap-1 rounded-full bg-[#CFC0AA] py-1.5 text-xs font-bold text-[#FAF6F0] uppercase">
                                  <Check className="h-3.5 w-3.5" />
                                  SELESAI
                                </div>
                              ) : null}
                            </div>
                          </article>
                        );
                      })
                    )}
                  </div>
                </section>
              );
            })}
          </main>
        ) : null}

        {/* VIEW 2: Kitchen Ingredients Stock & Refill */}
        {activeView === "inventory" && canManageInventory ? (
          <section className="mt-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-editorial text-2xl font-bold">
                  Stok &amp; Pengisian Bahan Baku (Dapur / Barista)
                </h2>
                <p className="text-xs text-[#6C5547]">
                  Catat bahan masuk dalam <strong>kg / gram</strong> (padat),{" "}
                  <strong>liter / ml</strong> (cair), atau tambah bahan baru.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setNewIngredientOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#B0894C] px-4 py-2 text-xs font-bold text-[#FAF6F0] hover:bg-[#936F37]"
              >
                <Plus className="h-4 w-4" />
                Tambah Bahan Baku
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] p-3">
              <div className="relative min-w-[220px] flex-1 sm:max-w-xs">
                <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[#6C5547]" />
                <input
                  type="text"
                  value={ingQuery}
                  onChange={(e) => setIngQuery(e.target.value)}
                  placeholder="Cari nama bahan baku..."
                  className="w-full rounded-xl border border-[#E5D9C7] bg-white py-1.5 pr-3 pl-8 text-xs focus:border-[#B0894C] focus:outline-none"
                />
              </div>
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold">
                <input
                  type="checkbox"
                  checked={onlyLowStock}
                  onChange={(e) => setOnlyLowStock(e.target.checked)}
                  className="h-4 w-4 accent-[#B83A2D]"
                />
                Tampilkan hanya stok menipis / habis ({lowStockCount})
              </label>
            </div>

            <div className="overflow-x-auto rounded-xl border border-[#E5D9C7] bg-white p-3">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-[#E5D9C7] bg-[#F5EFE6] text-xs font-bold text-[#6C5547]">
                    <th className="px-3 py-2.5">Nama Bahan</th>
                    <th className="px-3 py-2.5">Jenis</th>
                    <th className="px-3 py-2.5">Stok Saat Ini</th>
                    <th className="px-3 py-2.5">Minimal</th>
                    <th className="px-3 py-2.5">Status</th>
                    <th className="px-3 py-2.5 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5D9C7]">
                  {filteredIngredients.length === 0 ? (
                    <tr>
                      <td
                        colSpan={6}
                        className="px-3 py-8 text-center text-xs text-[#6C5547]"
                      >
                        Tidak ada bahan baku yang cocok dengan pencarian.
                      </td>
                    </tr>
                  ) : (
                    filteredIngredients.map((ing) => {
                      const fam = getUnitFamily(ing.unit);
                      const equiv = formatStockEquivalent(
                        ing.currentStock,
                        ing.unit
                      );
                      return (
                        <tr key={ing.id}>
                          <td className="px-3 py-2.5 font-semibold">
                            {ing.name}
                          </td>
                          <td className="px-3 py-2.5 text-xs text-[#6C5547]">
                            {getUnitFamilyLabel(fam)}
                          </td>
                          <td className="tabular-nums px-3 py-2.5">
                            <div className="font-bold">
                              {formatQty(ing.currentStock)} {ing.unit}
                            </div>
                            {equiv ? (
                              <div className="text-[10px] text-[#6C5547]">
                                ({equiv})
                              </div>
                            ) : null}
                          </td>
                          <td className="tabular-nums px-3 py-2.5 text-xs text-[#6C5547]">
                            {formatQty(ing.minStock)} {ing.unit}
                          </td>
                          <td className="px-3 py-2.5">
                            <span
                              className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${
                                ing.status === "AMAN"
                                  ? "bg-[#2E6F40]/15 text-[#2E6F40]"
                                  : ing.status === "HABIS"
                                    ? "bg-[#B83A2D]/15 text-[#B83A2D]"
                                    : "bg-[#C87D28]/15 text-[#C87D28]"
                              }`}
                            >
                              {ing.status}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 text-right">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              {canEditIngredients ? (
                                <button
                                  type="button"
                                  onClick={() => setEditIngredientTarget(ing)}
                                  className="inline-flex items-center gap-1 rounded-lg border border-[#D8CBB8] bg-[#FAF6F0] px-2.5 py-1.5 text-xs font-semibold text-[#3B281E] hover:border-[#B0894C]"
                                >
                                  <Pencil className="h-3 w-3 text-[#936F37]" />
                                  Edit / Hapus
                                </button>
                              ) : null}
                              <button
                                type="button"
                                onClick={() => setRestockTarget(ing)}
                                className="rounded-lg bg-[#3B281E] px-3 py-1.5 text-xs font-semibold text-[#FAF6F0] hover:bg-[#2a1c14]"
                              >
                                + Isi Stok
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {movements.length > 0 ? (
              <div className="rounded-xl border border-[#E5D9C7] bg-white p-4">
                <h3 className="font-editorial text-lg font-bold">
                  Mutasi Stok Terbaru
                </h3>
                <div className="mt-2 max-h-60 overflow-y-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-[#E5D9C7] text-[#6C5547]">
                        <th className="py-1.5">Waktu</th>
                        <th className="py-1.5">Bahan</th>
                        <th className="py-1.5">Tipe</th>
                        <th className="py-1.5">Perubahan</th>
                        <th className="py-1.5">Saldo</th>
                        <th className="py-1.5">Catatan</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5D9C7]/60">
                      {movements.slice(0, 20).map((mv) => (
                        <tr key={mv.id}>
                          <td className="tabular-nums py-1.5">
                            {formatTimeShort(mv.createdAt)}
                          </td>
                          <td className="py-1.5 font-semibold">
                            {mv.ingredientName}
                          </td>
                          <td className="py-1.5">{mv.movementType}</td>
                          <td
                            className={`tabular-nums py-1.5 font-bold ${
                              mv.delta >= 0
                                ? "text-[#2E6F40]"
                                : "text-[#B83A2D]"
                            }`}
                          >
                            {mv.delta >= 0
                              ? `+${formatQty(mv.delta)}`
                              : formatQty(mv.delta)}{" "}
                            {mv.unit}
                          </td>
                          <td className="tabular-nums py-1.5">
                            {formatQty(mv.balanceAfter)} {mv.unit}
                          </td>
                          <td className="py-1.5 text-[#6C5547]">{mv.notes}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : null}
          </section>
        ) : null}

        {/* VIEW 3: Kitchen Menu Recipes Editor */}
        {activeView === "recipes" && canEditRecipes ? (
          <section className="mt-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-editorial text-2xl font-bold">
                  Komposisi Resep Menu (Dapur &amp; Barista)
                </h2>
                <p className="text-xs text-[#6C5547]">
                  Atur takaran bahan tiap menu dalam <strong>gram</strong>{" "}
                  (bahan padat) atau <strong>ml / mili</strong> (bahan cair).
                  Pemotongan stok kasir dihitung otomatis.
                </p>
              </div>
              <button
                type="button"
                disabled={menus.length === 0}
                onClick={openCreateRecipeModal}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#B0894C] px-4 py-2 text-xs font-bold text-[#FAF6F0] hover:bg-[#936F37] disabled:opacity-50"
              >
                <Plus className="h-4 w-4" />
                Tambah / Kelola Resep
              </button>
            </div>

            {recipeFeedback ? (
              <div className="rounded-xl border border-[#2E6F40]/35 bg-[#2E6F40]/10 px-4 py-2.5 text-xs font-semibold text-[#2E6F40]">
                {recipeFeedback}
              </div>
            ) : null}

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] p-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: "ALL", label: "Semua Stasiun" },
                    { id: "KITCHEN", label: "Dapur (KITCHEN)" },
                    { id: "BAR", label: "Barista (BAR)" },
                  ] as const
                ).map((st) => (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => setStationFilter(st.id)}
                    className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                      stationFilter === st.id
                        ? "bg-[#3B281E] text-[#FAF6F0]"
                        : "border border-[#E5D9C7] bg-white text-[#3B281E] hover:border-[#B0894C]"
                    }`}
                  >
                    {st.label}
                  </button>
                ))}
              </div>
              <div className="relative min-w-[220px] flex-1 sm:max-w-xs">
                <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[#6C5547]" />
                <input
                  type="text"
                  value={recipeQuery}
                  onChange={(e) => setRecipeQuery(e.target.value)}
                  placeholder="Cari menu atau kategori..."
                  className="w-full rounded-xl border border-[#E5D9C7] bg-white py-1.5 pr-3 pl-8 text-xs focus:border-[#B0894C] focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
              {filteredMenus.map((item) => (
                <div
                  key={item.id}
                  className="flex flex-col justify-between rounded-xl border border-[#E5D9C7] bg-white p-4 shadow-xs"
                >
                  <div>
                    <div className="flex items-start gap-3">
                      <img
                        src={item.imageUrl}
                        alt={item.name}
                        className="h-14 w-14 rounded-xl bg-[#F5EFE6] object-cover"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-[10px] font-bold text-[#B0894C] uppercase">
                            {item.categoryName} · {item.prepStation}
                          </span>
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                              item.isAvailable
                                ? "bg-[#2E6F40]/15 text-[#2E6F40]"
                                : "bg-[#B83A2D]/15 text-[#B83A2D]"
                            }`}
                          >
                            {item.isAvailable ? "Tersedia" : "Habis"}
                          </span>
                        </div>
                        <h3 className="font-editorial truncate text-lg font-bold">
                          {item.name}
                        </h3>
                      </div>
                    </div>

                    <div className="mt-3 rounded-xl bg-[#F5EFE6] p-2.5 text-xs">
                      <div className="font-semibold text-[#6C5547]">
                        Komposisi Resep:
                      </div>
                      {item.recipes.length === 0 ? (
                        <div className="text-[11px] italic text-[#6C5547]">
                          Belum ada bahan tertaut
                        </div>
                      ) : (
                        <div className="mt-1 flex flex-wrap gap-1.5">
                          {item.recipes.map((r) => (
                            <span
                              key={r.ingredientId}
                              className="rounded-md border border-[#E5D9C7] bg-white px-2 py-0.5 text-[11px]"
                            >
                              {r.ingredientName}:{" "}
                              <strong className="tabular-nums">
                                {formatQty(r.quantityNeeded)}{" "}
                                {r.usageUnit || r.unit}
                              </strong>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="mt-3 flex justify-end">
                    <button
                      type="button"
                      onClick={() => openRecipeModal(item)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#B0894C]/55 bg-[#FAF6F0] px-3 py-1.5 text-xs font-bold text-[#3B281E] hover:bg-[#EFE4D4]"
                    >
                      {item.recipes.length === 0 ? (
                        <>
                          <Plus className="h-3.5 w-3.5 text-[#936F37]" />
                          Buat Resep
                        </>
                      ) : (
                        <>
                          <Pencil className="h-3.5 w-3.5 text-[#936F37]" />
                          Edit Resep
                        </>
                      )}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        ) : null}
      </div>

      {/* Kitchen Modals */}
      <RestockIngredientModal
        target={restockTarget}
        onClose={() => setRestockTarget(null)}
        onSaved={loadKitchenResources}
      />
      <CreateIngredientModal
        open={newIngredientOpen}
        showCostField={false}
        onClose={() => setNewIngredientOpen(false)}
        onCreated={loadKitchenResources}
      />
      {canEditIngredients ? (
        <EditIngredientModal
          ingredient={editIngredientTarget}
          showCostField={false}
          onClose={() => setEditIngredientTarget(null)}
          onSaved={loadKitchenResources}
        />
      ) : null}

      {editingRecipeMenu ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#3B281E]/60 p-4">
          <div className="card-heritage relative max-h-[90vh] w-full max-w-lg overflow-y-auto p-5 text-[#3B281E]">
            <button
              type="button"
              onClick={() => {
                setEditingRecipeMenu(null);
                setIsCreatingRecipe(false);
                setConfirmDeleteRecipe(false);
              }}
              className="absolute top-4 right-4 rounded-lg p-1.5 hover:bg-[#E5D9C7]/50"
            >
              <X className="h-4 w-4" />
            </button>

            <div className="flex items-center gap-3">
              <img
                src={editingRecipeMenu.imageUrl}
                alt={editingRecipeMenu.name}
                className="h-12 w-12 rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] object-cover"
              />
              <div>
                <div className="text-[10px] font-bold text-[#B0894C] uppercase">
                  {isCreatingRecipe ? "Buat / Pilih Menu" : "Edit Resep"} ·{" "}
                  {editingRecipeMenu.categoryName}
                </div>
                <h3 className="font-editorial text-xl font-bold">
                  {editingRecipeMenu.name}
                </h3>
              </div>
            </div>

            <div className="mt-4 space-y-3 text-xs">
              {isCreatingRecipe ? (
                <div>
                  <label className="font-semibold">Pilih Menu Tujuan Resep</label>
                  <select
                    value={editingRecipeMenu.id}
                    onChange={(e) => {
                      const nextMenu = menus.find((m) => m.id === e.target.value);
                      if (nextMenu) {
                        setEditingRecipeMenu(nextMenu);
                        setConfirmDeleteRecipe(false);
                        setRecipeDraft(
                          nextMenu.recipes.map((r) => ({
                            ingredientId: r.ingredientId,
                            quantityNeeded: r.quantityNeeded,
                            usageUnit:
                              r.usageUnit ??
                              getDefaultRecipeUnit(r.stockUnit ?? r.unit),
                          }))
                        );
                      }
                    }}
                    className="mt-1 w-full rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] px-3 py-2 text-xs font-semibold text-[#3B281E]"
                  >
                    {menus.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name} ({m.recipes.length} bahan)
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}

              <RecipeBuilderFields
                recipes={recipeDraft}
                ingredients={ingredients}
                onChange={setRecipeDraft}
                compact
              />

              {recipeError ? (
                <div className="rounded-xl border border-[#B83A2D]/35 bg-[#B83A2D]/10 px-3 py-2 font-semibold text-[#B83A2D]">
                  {recipeError}
                </div>
              ) : null}

              {confirmDeleteRecipe ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#B83A2D]/40 bg-[#B83A2D]/10 p-2.5">
                  <span className="text-[11px] font-bold text-[#B83A2D]">
                    Kosongkan semua bahan dari resep menu ini?
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteRecipe(false)}
                      className="rounded-lg border border-[#D8CBB8] bg-white px-2.5 py-1 text-[11px] font-semibold"
                    >
                      Batal
                    </button>
                    <button
                      type="button"
                      disabled={recipeSaving}
                      onClick={deleteMenuRecipes}
                      className="rounded-lg bg-[#B83A2D] px-3 py-1 text-[11px] font-bold text-white disabled:opacity-50"
                    >
                      Ya, Hapus Resep
                    </button>
                  </div>
                </div>
              ) : null}

              <div className="flex flex-wrap items-center gap-2 pt-1">
                {editingRecipeMenu.recipes.length > 0 && !confirmDeleteRecipe ? (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteRecipe(true)}
                    className="inline-flex items-center gap-1 rounded-xl border border-[#B83A2D]/45 bg-[#FAF6F0] px-3 py-2.5 text-xs font-bold text-[#B83A2D] hover:bg-[#B83A2D]/10"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Hapus Resep
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => {
                    setEditingRecipeMenu(null);
                    setIsCreatingRecipe(false);
                    setConfirmDeleteRecipe(false);
                  }}
                  className="rounded-xl border border-[#D8CBB8] bg-white px-4 py-2.5 text-xs font-semibold text-[#3B281E]"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={recipeSaving}
                  onClick={saveMenuRecipes}
                  className="flex-1 rounded-xl bg-[#B0894C] py-2.5 text-xs font-bold text-[#FAF6F0] uppercase hover:bg-[#936F37] disabled:opacity-50"
                >
                  {recipeSaving ? "Menyimpan..." : "Simpan Komposisi Resep"}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
