"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  CheckCircle2,
  ChevronUp,
  Coffee,
  Cookie,
  Leaf,
  Minus,
  Plus,
  Search,
  ShoppingCart,
  Trash2,
  UtensilsCrossed,
  X,
} from "lucide-react";
import { useCartStore } from "@/store/useCartStore";
import { calculateOrderTotals, formatRupiah } from "@/lib/format";
import {
  QrisCheckoutModal,
  type QrisModalData,
} from "@/components/shared/QrisCheckoutModal";
import { useRealtimeEvents } from "@/hooks/useRealtimeEvents";
import { CornerOrnaments } from "@/components/heritage/HeritageUI";

interface Category {
  id: string;
  slug: string;
  name: string;
}

interface MenuItem {
  id: string;
  categoryId: string;
  categoryName: string;
  categorySlug: string;
  name: string;
  description: string;
  price: number;
  imageUrl: string;
  isAvailable: boolean;
  isFavorite: boolean;
}

interface CafeTable {
  id: string;
  code: string;
  label: string;
  area: string;
}

interface ActiveTrackedOrder {
  id: string;
  orderNumber: string;
  tableNumber: string;
  orderStatus: string;
  paymentStatus: string;
  totalAmount: number;
}

const NOTE_CHIPS = [
  "Tanpa gula",
  "Sedikit gula",
  "Es dipisah",
  "Sedikit es",
  "Pedas sedang",
  "Ekstra pedas",
  "Tidak pedas",
];

function CategoryIcon({ slug }: { slug: string }) {
  if (slug.includes("kopi") || slug.includes("coffee")) {
    return <Coffee className="h-4 w-4" />;
  }
  if (
    slug.includes("teh") ||
    slug.includes("rempah") ||
    slug.includes("minum") ||
    slug.includes("mojito") ||
    slug.includes("jus") ||
    slug.includes("segar")
  ) {
    return <Leaf className="h-4 w-4" />;
  }
  if (
    slug.includes("kudapan") ||
    slug.includes("camilan") ||
    slug.includes("snack")
  ) {
    return <Cookie className="h-4 w-4" />;
  }
  return <UtensilsCrossed className="h-4 w-4" />;
}

export function SelfOrderClient({ tableCode }: { tableCode: string }) {
  const [categories, setCategories] = useState<Category[]>([]);
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [selectedTable, setSelectedTable] = useState<string>(() => {
    const match = tableCode.match(/(\d+)/);
    return match ? `Meja ${match[1]}` : tableCode.replace(/-/g, " ");
  });

  const [activeCategory, setActiveCategory] = useState<string>("all");
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [loading, setLoading] = useState(true);

  const [customizingItem, setCustomizingItem] = useState<MenuItem | null>(null);
  const [modalQty, setModalQty] = useState(1);
  const [modalNotes, setModalNotes] = useState("");

  const [cartDrawerOpen, setCartDrawerOpen] = useState(false);
  const [customerName, setCustomerName] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [qrisModal, setQrisModal] = useState<QrisModalData | null>(null);
  const [qrisMeta, setQrisMeta] = useState<{
    merchantName: string;
    nmid: string;
    hasConfiguredQris: boolean;
    mode: string;
  } | null>(null);
  const [trackedOrder, setTrackedOrder] = useState<ActiveTrackedOrder | null>(
    null
  );

  const { items, addItem, updateQty, removeItem, clearCart } = useCartStore();

  const fetchCatalog = useCallback(async () => {
    try {
      const res = await fetch("/api/menu");
      if (!res.ok) return;
      const data = await res.json();
      setCategories(data.categories ?? []);
      setMenuItems(data.menuItems ?? []);
      setQrisMeta(data.qrisMeta ?? null);
      const matched = (data.tables ?? []).find(
        (t: CafeTable) => t.code.toLowerCase() === tableCode.toLowerCase()
      );
      if (matched) {
        setSelectedTable(matched.label);
      }
    } finally {
      setLoading(false);
    }
  }, [tableCode]);

  const refreshTrackedOrder = useCallback(async (orderId: string) => {
    const res = await fetch(`/api/orders/${orderId}`);
    if (!res.ok) return;
    const data = await res.json();
    if (data.order) {
      setTrackedOrder({
        id: data.order.id,
        orderNumber: data.order.orderNumber,
        tableNumber: data.order.tableNumber,
        orderStatus: data.order.orderStatus,
        paymentStatus: data.order.paymentStatus,
        totalAmount: data.order.totalAmount,
      });
    }
  }, []);

  useEffect(() => {
    fetch("/api/auth/table-session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tableCode }),
    }).catch(() => undefined);

    fetchCatalog();

    fetch("/api/orders?view=own_table&limit=5")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        const latest = data?.orders?.[0];
        if (latest && latest.orderStatus !== "SELESAI" && latest.orderStatus !== "BATAL") {
          setTrackedOrder({
            id: latest.id,
            orderNumber: latest.orderNumber,
            tableNumber: latest.tableNumber,
            orderStatus: latest.orderStatus,
            paymentStatus: latest.paymentStatus,
            totalAmount: latest.totalAmount,
          });
        }
      })
      .catch(() => undefined);
  }, [fetchCatalog, tableCode]);

  useRealtimeEvents(
    useCallback(
      (evt) => {
        if (evt.type === "MENU_UPDATED" || evt.type === "STOCK_UPDATED") {
          fetchCatalog();
        }
        if (trackedOrder && evt.orderId === trackedOrder.id) {
          refreshTrackedOrder(trackedOrder.id);
        }
      },
      [fetchCatalog, refreshTrackedOrder, trackedOrder]
    )
  );

  const filteredMenu = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return menuItems.filter((item) => {
      const matchesCat =
        activeCategory === "all" || item.categorySlug === activeCategory;
      const matchesQuery =
        !q ||
        item.name.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.categoryName.toLowerCase().includes(q);
      return matchesCat && matchesQuery;
    });
  }, [menuItems, activeCategory, searchQuery]);

  const totals = useMemo(() => calculateOrderTotals(items), [items]);
  const totalCount = useMemo(
    () => items.reduce((sum, i) => sum + i.quantity, 0),
    [items]
  );

  const openCustomize = (item: MenuItem) => {
    if (!item.isAvailable) return;
    setCustomizingItem(item);
    setModalQty(1);
    setModalNotes("");
  };

  const handleConfirmCustomize = () => {
    if (!customizingItem) return;
    addItem({
      menuItemId: customizingItem.id,
      name: customizingItem.name,
      unitPrice: customizingItem.price,
      imageUrl: customizingItem.imageUrl,
      quantity: modalQty,
      notes: modalNotes,
    });
    setCustomizingItem(null);
  };

  const toggleNoteChip = (chip: string) => {
    const current = modalNotes
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (current.includes(chip)) {
      setModalNotes(current.filter((c) => c !== chip).join(", "));
    } else {
      setModalNotes([...current, chip].join(", "));
    }
  };

  const handleCheckout = async (method: "QRIS" | "NONE") => {
    if (items.length === 0) return;
    setSubmitting(true);
    setCheckoutError(null);
    try {
      const res = await fetch("/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tableNumber: selectedTable,
          customerName: customerName.trim() || undefined,
          orderSource: "QR_SELF_ORDER",
          paymentMethod: method,
          items: items.map((i) => ({
            menuItemId: i.menuItemId,
            quantity: i.quantity,
            notes: i.notes,
          })),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setCheckoutError(json.error || "Gagal mengirim pesanan.");
        return;
      }

      setTrackedOrder({
        id: json.order.id,
        orderNumber: json.order.orderNumber,
        tableNumber: json.order.tableNumber,
        orderStatus: json.order.orderStatus,
        paymentStatus: json.order.paymentStatus,
        totalAmount: json.order.totalAmount,
      });

      if (method === "QRIS" && json.payment) {
        setCartDrawerOpen(false);
        setQrisModal({
          orderId: json.order.id,
          orderNumber: json.order.orderNumber,
          tableNumber: json.order.tableNumber,
          totalAmount: json.order.totalAmount,
          qrisString: json.payment.qrisString ?? null,
          gatewayRefId: json.payment.gatewayRefId,
          expiresAt: json.payment.expiresAt,
          merchantName: json.payment.merchantName ?? qrisMeta?.merchantName,
          nmid: json.payment.nmid ?? qrisMeta?.nmid,
        });
      } else {
        clearCart();
        setCartDrawerOpen(false);
      }
    } catch {
      setCheckoutError("Koneksi terputus saat mengirim pesanan.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F5EFE6] pb-28 text-[#3B281E]">
      {/* Top Dark Roasted Coffee Header (UI Reference 1) */}
      <header className="sticky top-0 z-30 bg-[#3B281E] text-[#FAF6F0] shadow-sm">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3.5 sm:px-6">
          <Link
            href="/"
            className="font-editorial text-lg font-bold tracking-[0.14em] text-[#FAF6F0] sm:text-xl"
          >
            &lsquo;TERAS RASA&rsquo;
          </Link>

          {/* Table Identity Pill (Bound to QR Guest Session) */}
          <div className="inline-flex items-center gap-2 rounded-xl border border-[#B0894C]/55 bg-[#4D3629] px-4 py-1.5 text-sm font-semibold text-[#FAF6F0]">
            <span>{selectedTable}</span>
            <span className="h-1.5 w-1.5 rounded-full bg-[#B0894C]" />
            <span className="text-[11px] font-normal text-[#D9C096]">QR Aktif</span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setCartDrawerOpen(true)}
              className="relative rounded-xl p-2 text-[#FAF6F0] hover:bg-[#4D3629]"
              aria-label="Buka keranjang pesanan"
            >
              <ShoppingCart className="h-5 w-5" />
              {totalCount > 0 ? (
                <span className="tabular-nums absolute -top-0.5 -right-0.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-[#B0894C] px-1 text-[11px] font-bold text-[#FAF6F0]">
                  {totalCount}
                </span>
              ) : null}
            </button>
            <button
              type="button"
              onClick={() => setSearchOpen((prev) => !prev)}
              className="rounded-xl p-2 text-[#FAF6F0] hover:bg-[#4D3629]"
              aria-label="Cari menu"
            >
              <Search className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Optional Search Strip */}
        {searchOpen ? (
          <div className="border-t border-[#B0894C]/25 bg-[#473125] px-4 py-2.5">
            <div className="mx-auto flex max-w-6xl items-center gap-2">
              <Search className="h-4 w-4 text-[#D9C096]" />
              <input
                type="text"
                autoFocus
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari kopi, teh rempah, atau kudapan..."
                className="w-full bg-transparent text-sm text-[#FAF6F0] placeholder:text-[#D9C096]/65 focus:outline-none"
              />
              {searchQuery ? (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  className="text-xs text-[#D9C096]"
                >
                  Reset
                </button>
              ) : null}
            </div>
          </div>
        ) : null}
      </header>

      {/* Active Order Live Tracker */}
      {trackedOrder ? (
        <div className="mx-auto mt-4 max-w-6xl px-4 sm:px-6">
          <div className="card-heritage-brass flex flex-wrap items-center justify-between gap-3 p-4">
            <div className="flex items-center gap-3">
              <CheckCircle2 className="h-6 w-6 shrink-0 text-[#2E6F40]" />
              <div>
                <div className="text-sm font-bold">
                  Pesanan {trackedOrder.orderNumber} ({trackedOrder.tableNumber})
                </div>
                <div className="text-xs text-[#6C5547]">
                  Pembayaran:{" "}
                  <strong className="text-[#3B281E]">
                    {trackedOrder.paymentStatus === "PAID"
                      ? "Lunas (Diproses Dapur)"
                      : trackedOrder.paymentStatus === "PENDING_QRIS"
                        ? "Menunggu QRIS"
                        : "Bayar di Kasir"}
                  </strong>{" "}
                  · Status Dapur:{" "}
                  <strong className="text-[#B0894C]">
                    {trackedOrder.orderStatus.replace("_", " ")}
                  </strong>
                </div>
              </div>
            </div>
            <div className="tabular-nums text-sm font-bold text-[#3B281E]">
              {formatRupiah(trackedOrder.totalAmount)}
            </div>
          </div>
        </div>
      ) : null}

      {/* Category Filter Strip (UI Reference 1) */}
      <div className="border-b border-[#E5D9C7] bg-[#FAF6F0]/90">
        <div className="mx-auto flex max-w-6xl gap-2.5 overflow-x-auto px-4 py-3 sm:px-6">
          <button
            type="button"
            onClick={() => setActiveCategory("all")}
            className={`inline-flex shrink-0 items-center gap-2 rounded-full px-4 py-2 text-xs font-semibold transition sm:text-sm ${
              activeCategory === "all"
                ? "bg-[#B0894C] text-[#FAF6F0] shadow-xs"
                : "border border-[#E5D9C7] bg-[#FAF6F0] text-[#3B281E] hover:border-[#B0894C]"
            }`}
          >
            Semua Menu
          </button>
          {categories.map((cat) => {
            const active = activeCategory === cat.slug;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => setActiveCategory(cat.slug)}
                className={`inline-flex shrink-0 items-center gap-2 rounded-full px-4 py-2 text-xs font-semibold transition sm:text-sm ${
                  active
                    ? "bg-[#B0894C] text-[#FAF6F0] shadow-xs"
                    : "border border-[#E5D9C7] bg-[#FAF6F0] text-[#3B281E] hover:border-[#B0894C]"
                }`}
              >
                <CategoryIcon slug={cat.slug} />
                {cat.name}
              </button>
            );
          })}
        </div>
      </div>

      {/* Menu Grid */}
      <main className="mx-auto max-w-6xl px-4 py-5 sm:px-6">
        {loading ? (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
            {Array.from({ length: 8 }).map((_, idx) => (
              <div
                key={idx}
                className="card-heritage h-64 animate-pulse bg-[#FAF6F0]/70 p-4"
              />
            ))}
          </div>
        ) : filteredMenu.length === 0 ? (
          <div className="card-heritage p-10 text-center">
            <p className="font-editorial text-xl font-semibold">
              Menu tidak ditemukan
            </p>
            <p className="mt-1 text-sm text-[#6C5547]">
              Coba ubah kata kunci pencarian atau pilih kategori lain.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4">
            {filteredMenu.map((item) => {
              const inCartQty = items
                .filter((c) => c.menuItemId === item.id)
                .reduce((s, c) => s + c.quantity, 0);

              return (
                <article
                  key={item.id}
                  onClick={() => openCustomize(item)}
                  className={`card-heritage relative flex cursor-pointer flex-col justify-between p-3.5 transition hover:border-[#B0894C] sm:p-4 ${
                    !item.isAvailable ? "opacity-60" : ""
                  }`}
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <h2 className="line-clamp-2 text-sm font-semibold text-[#3B281E] sm:text-base">
                        {item.name}
                      </h2>
                      {inCartQty > 0 ? (
                        <span className="tabular-nums shrink-0 rounded-full bg-[#3B281E] px-2 py-0.5 text-[11px] font-bold text-[#FAF6F0]">
                          {inCartQty}x
                        </span>
                      ) : null}
                    </div>

                    <div className="relative mt-2.5 overflow-hidden rounded-xl bg-[#F5EFE6]">
                      <img
                        src={item.imageUrl}
                        alt={item.name}
                        className="h-28 w-full object-cover sm:h-36"
                      />
                      {!item.isAvailable ? (
                        <div className="absolute inset-0 flex items-center justify-center bg-[#3B281E]/55">
                          <span className="rounded-full bg-[#B83A2D] px-3 py-1 text-xs font-bold text-white">
                            Habis
                          </span>
                        </div>
                      ) : null}
                    </div>

                    <p className="mt-2 line-clamp-2 text-xs text-[#6C5547]">
                      {item.description}
                    </p>
                  </div>

                  <div className="mt-3 flex items-center justify-between pt-1">
                    <span className="tabular-nums text-sm font-bold text-[#3B281E] sm:text-base">
                      {formatRupiah(item.price)}
                    </span>

                    <button
                      type="button"
                      disabled={!item.isAvailable}
                      onClick={(e) => {
                        e.stopPropagation();
                        addItem({
                          menuItemId: item.id,
                          name: item.name,
                          unitPrice: item.price,
                          imageUrl: item.imageUrl,
                          quantity: 1,
                        });
                      }}
                      className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#B0894C] text-[#FAF6F0] transition hover:bg-[#936F37] disabled:bg-[#C6B7A3]"
                      aria-label={`Tambah ${item.name}`}
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </main>

      {/* Floating Bottom Order Summary Bar (UI Reference 1) */}
      {totalCount > 0 ? (
        <div className="fixed right-0 bottom-4 left-0 z-30 px-4">
          <div className="mx-auto flex max-w-3xl items-center justify-between gap-3 rounded-2xl bg-[#3B281E] px-4 py-3 text-[#FAF6F0] shadow-lg sm:px-5">
            <button
              type="button"
              onClick={() => setCartDrawerOpen(true)}
              className="flex items-center gap-3 text-left"
            >
              <div>
                <div className="tabular-nums text-sm font-semibold sm:text-base">
                  {totalCount} Item Terpilih
                </div>
                <div className="tabular-nums text-xs text-[#D9C096]">
                  Estimasi Total (termasuk PPN 11%):{" "}
                  <strong className="text-[#FAF6F0]">
                    {formatRupiah(totals.totalAmount)}
                  </strong>
                </div>
              </div>
              <ChevronUp className="h-4 w-4 text-[#D9C096]" />
            </button>

            <button
              type="button"
              onClick={() => setCartDrawerOpen(true)}
              className="shrink-0 rounded-xl bg-[#B0894C] px-5 py-2.5 text-xs font-bold tracking-wider text-[#FAF6F0] uppercase transition hover:bg-[#936F37] sm:text-sm"
            >
              Lihat Pesanan
            </button>
          </div>
        </div>
      ) : null}

      {/* Item Customization Modal */}
      {customizingItem ? (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-[#3B281E]/55 p-0 sm:items-center sm:p-4">
          <div className="card-heritage relative w-full max-w-md rounded-t-2xl p-5 sm:rounded-2xl">
            <button
              type="button"
              onClick={() => setCustomizingItem(null)}
              className="absolute top-4 right-4 rounded-lg p-1.5 text-[#6C5547] hover:bg-[#E5D9C7]/50"
            >
              <X className="h-5 w-5" />
            </button>

            <div className="flex gap-3.5">
              <img
                src={customizingItem.imageUrl}
                alt={customizingItem.name}
                className="h-20 w-20 rounded-xl bg-[#F5EFE6] object-cover"
              />
              <div>
                <span className="text-[11px] font-semibold text-[#B0894C] uppercase">
                  {customizingItem.categoryName}
                </span>
                <h3 className="font-editorial text-xl font-bold">
                  {customizingItem.name}
                </h3>
                <p className="tabular-nums text-sm font-bold text-[#3B281E]">
                  {formatRupiah(customizingItem.price)}
                </p>
              </div>
            </div>

            <p className="mt-3 text-xs leading-relaxed text-[#6C5547]">
              {customizingItem.description}
            </p>

            <div className="mt-4">
              <label className="text-xs font-semibold text-[#3B281E]">
                Catatan Racikan (Opsional)
              </label>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {NOTE_CHIPS.map((chip) => {
                  const selected = modalNotes
                    .split(",")
                    .map((s) => s.trim())
                    .includes(chip);
                  return (
                    <button
                      key={chip}
                      type="button"
                      onClick={() => toggleNoteChip(chip)}
                      className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                        selected
                          ? "bg-[#3B281E] text-[#FAF6F0]"
                          : "border border-[#E5D9C7] bg-[#F5EFE6] text-[#3B281E]"
                      }`}
                    >
                      {chip}
                    </button>
                  );
                })}
              </div>
              <input
                type="text"
                value={modalNotes}
                onChange={(e) => setModalNotes(e.target.value)}
                placeholder="Contoh: sedikit gula, es dipisah, tanpa bawang..."
                className="mt-2.5 w-full rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] px-3 py-2 text-sm text-[#3B281E] focus:border-[#B0894C] focus:outline-none"
              />
            </div>

            <div className="mt-5 flex items-center justify-between gap-4">
              <div className="flex items-center gap-2 rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] px-2 py-1">
                <button
                  type="button"
                  onClick={() => setModalQty((q) => Math.max(1, q - 1))}
                  className="rounded-lg p-1.5 hover:bg-[#E5D9C7]/50"
                >
                  <Minus className="h-4 w-4" />
                </button>
                <span className="tabular-nums w-7 text-center text-sm font-bold">
                  {modalQty}
                </span>
                <button
                  type="button"
                  onClick={() => setModalQty((q) => q + 1)}
                  className="rounded-lg p-1.5 hover:bg-[#E5D9C7]/50"
                >
                  <Plus className="h-4 w-4" />
                </button>
              </div>

              <button
                type="button"
                onClick={handleConfirmCustomize}
                className="tabular-nums flex-1 rounded-xl bg-[#B0894C] px-4 py-2.5 text-sm font-bold text-[#FAF6F0] hover:bg-[#936F37]"
              >
                Tambah · {formatRupiah(customizingItem.price * modalQty)}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Cart & Checkout Drawer */}
      {cartDrawerOpen ? (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-[#3B281E]/60 sm:items-center sm:p-4">
          <div className="card-heritage relative flex max-h-[90vh] w-full max-w-lg flex-col rounded-t-2xl p-5 sm:rounded-2xl">
            <CornerOrnaments />
            <div className="flex items-center justify-between border-b border-[#E5D9C7] pb-3">
              <div>
                <h3 className="font-editorial text-2xl font-bold">
                  Ringkasan Pesanan
                </h3>
                <p className="text-xs text-[#6C5547]">
                  {selectedTable} · TERAS RASA
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCartDrawerOpen(false)}
                className="rounded-lg p-1.5 text-[#6C5547] hover:bg-[#E5D9C7]/50"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="my-3 flex-1 space-y-3 overflow-y-auto pr-1">
              {items.length === 0 ? (
                <p className="py-8 text-center text-sm text-[#6C5547]">
                  Keranjang pesanan Anda masih kosong.
                </p>
              ) : (
                items.map((item) => (
                  <div
                    key={item.key}
                    className="flex items-center justify-between gap-3 rounded-xl border border-[#E5D9C7] bg-[#F5EFE6]/60 p-3"
                  >
                    <img
                      src={item.imageUrl}
                      alt={item.name}
                      className="h-12 w-12 rounded-lg object-cover"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-semibold">
                        {item.name}
                      </div>
                      <div className="tabular-nums text-xs text-[#6C5547]">
                        {formatRupiah(item.unitPrice)}
                      </div>
                      {item.notes ? (
                        <div className="text-[11px] italic text-[#936F37]">
                          *{item.notes}
                        </div>
                      ) : null}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => updateQty(item.key, -1)}
                        className="rounded-lg border border-[#E5D9C7] bg-[#FAF6F0] p-1"
                      >
                        <Minus className="h-3.5 w-3.5" />
                      </button>
                      <span className="tabular-nums w-6 text-center text-xs font-bold">
                        {item.quantity}
                      </span>
                      <button
                        type="button"
                        onClick={() => updateQty(item.key, 1)}
                        className="rounded-lg border border-[#E5D9C7] bg-[#FAF6F0] p-1"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => removeItem(item.key)}
                        className="ml-1 rounded-lg p-1 text-[#B83A2D] hover:bg-[#B83A2D]/10"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>

            {items.length > 0 ? (
              <div className="border-t border-[#E5D9C7] pt-3">
                <div className="mb-3">
                  <label className="text-xs font-semibold text-[#6C5547]">
                    Nama Pemesan (Opsional)
                  </label>
                  <input
                    type="text"
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="Contoh: Deandy"
                    className="mt-1 w-full rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] px-3 py-2 text-sm focus:border-[#B0894C] focus:outline-none"
                  />
                </div>

                <div className="tabular-nums space-y-1 text-sm">
                  <div className="flex justify-between text-[#6C5547]">
                    <span>Subtotal</span>
                    <span>{formatRupiah(totals.subtotal)}</span>
                  </div>
                  <div className="flex justify-between text-[#6C5547]">
                    <span>PPN (11%)</span>
                    <span>{formatRupiah(totals.taxAmount)}</span>
                  </div>
                  <div className="flex justify-between border-t border-[#E5D9C7] pt-2 text-base font-bold text-[#3B281E]">
                    <span>Total Pembayaran</span>
                    <span>{formatRupiah(totals.totalAmount)}</span>
                  </div>
                </div>

                {checkoutError ? (
                  <p className="mt-2 text-xs font-medium text-[#B83A2D]">
                    {checkoutError}
                  </p>
                ) : null}

                {qrisMeta?.hasConfiguredQris ? (
                  <p className="mt-2 text-[11px] font-medium text-[#2E6F40]">
                    Pembayaran QRIS langsung ke{" "}
                    <strong>{qrisMeta.merchantName}</strong>
                    {qrisMeta.nmid ? ` (NMID: ${qrisMeta.nmid})` : ""}
                  </p>
                ) : null}

                <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => handleCheckout("NONE")}
                    className="rounded-xl border border-[#3B281E] bg-[#FAF6F0] px-4 py-2.5 text-xs font-bold text-[#3B281E] transition hover:bg-[#F5EFE6] disabled:opacity-50"
                  >
                    Bayar di Kasir
                  </button>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => handleCheckout("QRIS")}
                    className="rounded-xl bg-[#B0894C] px-4 py-2.5 text-xs font-bold text-[#FAF6F0] transition hover:bg-[#936F37] disabled:opacity-50"
                  >
                    {submitting ? "Memproses..." : "Bayar Sekarang (QRIS)"}
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* QRIS Modal */}
      {qrisModal ? (
        <QrisCheckoutModal
          data={qrisModal}
          onClose={() => setQrisModal(null)}
          onSettled={() => {
            clearCart();
            refreshTrackedOrder(qrisModal.orderId);
            setQrisModal(null);
          }}
        />
      ) : null}
    </div>
  );
}
