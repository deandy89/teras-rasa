"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  Bell,
  CheckCircle2,
  ClipboardList,
  Lock,
  Minus,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Star,
  Trash2,
  UserCheck,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import type { VerifiedStaffSession } from "@/types/rbac";
import { useCartStore } from "@/store/useCartStore";
import { calculateOrderTotals, formatRupiah } from "@/lib/format";
import { formatQty } from "@/lib/units";
import { offlineDb } from "@/lib/offline-db";
import { useRealtimeEvents } from "@/hooks/useRealtimeEvents";
import {
  QrisCheckoutModal,
  type QrisModalData,
} from "@/components/shared/QrisCheckoutModal";
import { ThermalReceiptModal } from "@/components/shared/ThermalReceiptModal";
import type { ReceiptPayload } from "@/lib/escpos";
import { CornerOrnaments } from "@/components/heritage/HeritageUI";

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

interface Category {
  id: string;
  slug: string;
  name: string;
}

interface CafeTable {
  id: string;
  code: string;
  label: string;
}

interface UnpaidQrOrder {
  id: string;
  orderNumber: string;
  tableNumber: string;
  customerName: string | null;
  paymentStatus: string;
  totalAmount: number;
  subtotal: number;
  taxAmount: number;
  createdAt: string;
  items: Array<{
    id: string;
    menuItemId: string | null;
    itemName: string;
    unitPrice: number;
    quantity: number;
    notes: string | null;
  }>;
}

interface ShiftState {
  activeShift: {
    id: string;
    cashierName: string;
    openedAt: string;
    openingCash: number;
  } | null;
  summary: {
    cashSales: number;
    qrisVerifiedSales: number;
    qrisNetSettlement: number;
    qrisMdrTotal: number;
    debitSales: number;
    expectedDrawerCash: number;
    settledCount: number;
  };
}

interface LowStockItem {
  id: string;
  name: string;
  unit: string;
  currentStock: number;
  minStock: number;
  status: string;
}

interface PosQrisSignalItem {
  id: string;
  deviceId: string;
  sourcePackage: string;
  sourceAppName: string | null;
  parsedAmount: number;
  orderNumber: string | null;
  tableNumber: string | null;
  matchStatus: string;
  createdAt: string;
}

export function PosClient({
  staffSession,
}: {
  staffSession: VerifiedStaffSession;
}) {
  const router = useRouter();
  const [categories, setCategories] = useState<Category[]>([]);
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [tables, setTables] = useState<CafeTable[]>([]);
  const [unpaidQrOrders, setUnpaidQrOrders] = useState<UnpaidQrOrder[]>([]);
  const [recentQrisSignals, setRecentQrisSignals] = useState<PosQrisSignalItem[]>([]);
  const [lowStockAlerts, setLowStockAlerts] = useState<LowStockItem[]>([]);
  const [shiftState, setShiftState] = useState<ShiftState | null>(null);
  const [qrisMeta, setQrisMeta] = useState<{
    merchantName: string;
    nmid: string;
    hasConfiguredQris: boolean;
    mode: string;
  } | null>(null);

  const [activeCategory, setActiveCategory] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [onlyAvailable, setOnlyAvailable] = useState(false);

  const [selectedTable, setSelectedTable] = useState("Meja 12");
  const [customerName, setCustomerName] = useState("");
  const [activeQrOrderId, setActiveQrOrderId] = useState<string | null>(null);

  const [paymentMethod, setPaymentMethod] = useState<"CASH" | "QRIS" | "DEBIT">(
    "CASH"
  );
  const [cashReceivedInput, setCashReceivedInput] = useState<string>("");
  const [debitRef, setDebitRef] = useState("");
  const [editingNoteKey, setEditingNoteKey] = useState<string | null>(null);
  const [editingNoteValue, setEditingNoteValue] = useState("");

  const [isOnline, setIsOnline] = useState(true);
  const [pendingSyncCount, setPendingSyncCount] = useState(0);
  const [clockText, setClockText] = useState("");

  const [alertsDrawerOpen, setAlertsDrawerOpen] = useState(false);
  const [shiftModalOpen, setShiftModalOpen] = useState(false);
  const [openCashierInput, setOpenCashierInput] = useState(staffSession.name);
  const [openingCashInput, setOpeningCashInput] = useState("500000");
  const [actualCashInput, setActualCashInput] = useState("");
  const [shiftNotes, setShiftNotes] = useState("");
  const [shiftBusy, setShiftBusy] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [posError, setPosError] = useState<string | null>(null);
  const [qrisModal, setQrisModal] = useState<QrisModalData | null>(null);
  const [receiptModal, setReceiptModal] = useState<{
    receipt: ReceiptPayload;
    offline: boolean;
  } | null>(null);

  const {
    items,
    addItem,
    updateQty,
    updateNotes,
    removeItem,
    clearCart,
    loadOrderItems,
  } = useCartStore();

  const refreshPendingCount = useCallback(async () => {
    if (!offlineDb) return;
    const count = await offlineDb.pendingTransactions
      .where("synced")
      .equals(0)
      .count();
    setPendingSyncCount(count);
  }, []);

  const syncOfflineQueue = useCallback(async () => {
    if (!offlineDb || !navigator.onLine) return;
    const pending = await offlineDb.pendingTransactions
      .where("synced")
      .equals(0)
      .toArray();
    if (pending.length === 0) return;

    try {
      const res = await fetch("/api/pos/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          transactions: pending.map((p) => ({
            localId: p.localId,
            ...p.payload,
          })),
        }),
      });
      if (!res.ok) return;
      const json = (await res.json()) as { syncedIds?: string[] };
      for (const localId of json.syncedIds ?? []) {
        await offlineDb.pendingTransactions.update(localId, { synced: 1 });
      }
      await refreshPendingCount();
    } catch {
      // Retry on next reconnect
    }
  }, [refreshPendingCount]);

  const loadPosData = useCallback(async () => {
    try {
      const [menuRes, ordersRes, shiftRes, invRes, sigRes] = await Promise.all([
        fetch("/api/menu"),
        fetch("/api/orders?view=pos_unpaid"),
        fetch("/api/shifts"),
        fetch("/api/inventory"),
        fetch("/api/pos/qris-signals"),
      ]);

      if (menuRes.ok) {
        const menuData = await menuRes.json();
        setCategories(menuData.categories ?? []);
        setMenuItems(menuData.menuItems ?? []);
        setTables(menuData.tables ?? []);
        setQrisMeta(menuData.qrisMeta ?? null);

        if (offlineDb) {
          await offlineDb.menuItems.clear();
          await offlineDb.menuItems.bulkPut(menuData.menuItems ?? []);
          await offlineDb.cafeTables.clear();
          await offlineDb.cafeTables.bulkPut(menuData.tables ?? []);
        }
      }
      if (ordersRes.ok) {
        const ordData = await ordersRes.json();
        setUnpaidQrOrders(ordData.orders ?? []);
      }
      if (shiftRes.ok) {
        const shData = await shiftRes.json();
        setShiftState(shData);
      }
      if (invRes.ok) {
        const invData = await invRes.json();
        setLowStockAlerts(
          (invData.ingredients ?? []).filter(
            (i: LowStockItem) => i.status !== "AMAN"
          )
        );
      }
      if (sigRes.ok) {
        const sigData = await sigRes.json();
        setRecentQrisSignals(sigData.signals ?? []);
      }
    } catch {
      // Load from IndexedDB fallback when offline
      if (offlineDb) {
        const [cachedMenus, cachedTables] = await Promise.all([
          offlineDb.menuItems.toArray(),
          offlineDb.cafeTables.toArray(),
        ]);
        if (cachedMenus.length > 0) setMenuItems(cachedMenus);
        if (cachedTables.length > 0) setTables(cachedTables);
      }
    }
  }, []);

  useEffect(() => {
    setIsOnline(typeof navigator !== "undefined" ? navigator.onLine : true);
    loadPosData();
    refreshPendingCount();

    const onOnline = () => {
      setIsOnline(true);
      syncOfflineQueue().then(() => loadPosData());
    };
    const onOffline = () => setIsOnline(false);

    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, [loadPosData, refreshPendingCount, syncOfflineQueue]);

  useEffect(() => {
    const updateClock = () => {
      setClockText(
        new Date().toLocaleString("id-ID", {
          day: "2-digit",
          month: "short",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
        })
      );
    };
    updateClock();
    const t = setInterval(updateClock, 15_000);
    return () => clearInterval(t);
  }, []);

  useRealtimeEvents(
    useCallback(
      (evt) => {
        if (
          evt.type === "ORDER_CREATED" ||
          evt.type === "ORDER_UPDATED" ||
          evt.type === "PAYMENT_SETTLED" ||
          evt.type === "QRIS_SIGNAL_LOGGED" ||
          evt.type === "MENU_UPDATED" ||
          evt.type === "STOCK_UPDATED" ||
          evt.type === "SHIFT_UPDATED"
        ) {
          loadPosData();
        }
      },
      [loadPosData]
    )
  );

  const filteredMenus = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return menuItems.filter((item) => {
      if (onlyAvailable && !item.isAvailable) return false;
      if (activeCategory !== "all" && item.categorySlug !== activeCategory) {
        return false;
      }
      if (
        q &&
        !item.name.toLowerCase().includes(q) &&
        !item.categoryName.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [menuItems, onlyAvailable, activeCategory, searchQuery]);

  const totals = useMemo(() => calculateOrderTotals(items), [items]);
  const parsedCash = Number(cashReceivedInput || totals.totalAmount);
  const cashChange = Math.max(0, parsedCash - totals.totalAmount);

  const loadIncomingQrOrder = (qrOrder: UnpaidQrOrder) => {
    setActiveQrOrderId(qrOrder.id);
    setSelectedTable(qrOrder.tableNumber);
    setCustomerName(qrOrder.customerName ?? "");
    const menuImgMap = new Map(menuItems.map((m) => [m.id, m.imageUrl]));
    loadOrderItems(
      qrOrder.items.map((it) => ({
        menuItemId: it.menuItemId ?? it.id,
        name: it.itemName,
        unitPrice: it.unitPrice,
        imageUrl:
          (it.menuItemId ? menuImgMap.get(it.menuItemId) : undefined) ??
          "/menu/kopi-tubruk.svg",
        quantity: it.quantity,
        notes: it.notes ?? "",
      }))
    );
    setAlertsDrawerOpen(false);
  };

  const resetCurrentRegister = () => {
    clearCart();
    setActiveQrOrderId(null);
    setCustomerName("");
    setCashReceivedInput("");
    setDebitRef("");
    setPosError(null);
  };

  const handleCheckout = async () => {
    if (items.length === 0) return;
    setPosError(null);

    if (paymentMethod === "CASH") {
      const cashVal = Number(cashReceivedInput || totals.totalAmount);
      if (Number.isNaN(cashVal) || cashVal < totals.totalAmount) {
        setPosError("Nominal tunai kurang dari total tagihan.");
        return;
      }
    }

    const activeCashier =
      shiftState?.activeShift?.cashierName ?? staffSession.name;

    // Offline Fallback for Cash / Debit
    if (!isOnline && paymentMethod !== "QRIS" && offlineDb) {
      const localId = `OFF-${Date.now()}`;
      const cashVal =
        paymentMethod === "CASH"
          ? Number(cashReceivedInput || totals.totalAmount)
          : undefined;
      await offlineDb.pendingTransactions.add({
        localId,
        createdAt: new Date().toISOString(),
        synced: 0,
        payload: {
          tableNumber: selectedTable,
          customerName,
          cashierName: activeCashier,
          paymentMethod,
          cashReceived: cashVal,
          items: items.map((i) => ({
            menuItemId: i.menuItemId,
            itemName: i.name,
            unitPrice: i.unitPrice,
            quantity: i.quantity,
            notes: i.notes,
          })),
        },
      });
      await refreshPendingCount();
      setReceiptModal({
        offline: true,
        receipt: {
          orderNumber: localId,
          tableNumber: selectedTable,
          customerName: customerName || null,
          cashierName: activeCashier,
          paymentMethod,
          createdAt: new Date().toISOString(),
          items: items.map((i) => ({
            itemName: i.name,
            quantity: i.quantity,
            unitPrice: i.unitPrice,
            notes: i.notes,
          })),
          subtotal: totals.subtotal,
          taxAmount: totals.taxAmount,
          totalAmount: totals.totalAmount,
          cashReceived: cashVal ?? null,
          cashChange:
            cashVal !== undefined ? cashVal - totals.totalAmount : null,
        },
      });
      resetCurrentRegister();
      return;
    }

    if (!isOnline && paymentMethod === "QRIS") {
      setPosError(
        "Pembayaran QRIS memerlukan koneksi internet untuk verifikasi Teras Rasa QRIS Listener."
      );
      return;
    }

    setSubmitting(true);
    try {
      const cashVal =
        paymentMethod === "CASH"
          ? Number(cashReceivedInput || totals.totalAmount)
          : undefined;

      let res: Response;
      if (activeQrOrderId) {
        res = await fetch(`/api/orders/${activeQrOrderId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "COLLECT_PAYMENT",
            paymentMethod,
            cashReceived: cashVal,
            cashierName: activeCashier,
            debitRef: debitRef.trim() || undefined,
          }),
        });
      } else {
        res = await fetch("/api/orders", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            tableNumber: selectedTable,
            customerName: customerName.trim() || undefined,
            orderSource: "POS_CASHIER",
            paymentMethod,
            cashReceived: cashVal,
            cashierName: activeCashier,
            debitRef: debitRef.trim() || undefined,
            items: items.map((i) => ({
              menuItemId: i.menuItemId,
              quantity: i.quantity,
              notes: i.notes,
            })),
          }),
        });
      }

      const json = await res.json();
      if (!res.ok) {
        setPosError(json.error || "Gagal memproses transaksi.");
        return;
      }

      if (paymentMethod === "QRIS" && json.payment) {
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
        setReceiptModal({
          offline: false,
          receipt: {
            orderNumber: json.order.orderNumber,
            tableNumber: json.order.tableNumber,
            customerName: json.order.customerName,
            cashierName: activeCashier,
            paymentMethod,
            createdAt: json.order.createdAt,
            items: json.items.map(
              (it: {
                itemName: string;
                quantity: number;
                unitPrice: number;
                notes: string | null;
              }) => ({
                itemName: it.itemName,
                quantity: it.quantity,
                unitPrice: it.unitPrice,
                notes: it.notes,
              })
            ),
            subtotal: json.order.subtotal,
            taxAmount: json.order.taxAmount,
            totalAmount: json.order.totalAmount,
            cashReceived: json.payment?.cashReceived ?? null,
            cashChange: json.payment?.cashChange ?? null,
            gatewayRefId: json.payment?.gatewayRefId ?? null,
          },
        });
        resetCurrentRegister();
        loadPosData();
      }
    } catch {
      setPosError("Terjadi gangguan jaringan saat mengirim transaksi.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleLockScreen = async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/gate?role=CASHIER&next=/pos");
    router.refresh();
  };

  const handleShiftAction = async (action: "OPEN" | "CLOSE") => {
    setShiftBusy(true);
    try {
      const res = await fetch(
        action === "CLOSE" ? "/api/shifts/close" : "/api/shifts",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            action === "OPEN"
              ? {
                  action: "OPEN",
                  cashierName: openCashierInput,
                  openingCash: Number(openingCashInput || 0),
                  notes: shiftNotes,
                }
              : {
                  shiftId: shiftState?.activeShift?.id,
                  actualCash: Number(actualCashInput || 0),
                  notes: shiftNotes,
                }
          ),
        }
      );
      if (res.ok) {
        setActualCashInput("");
        setShiftNotes("");
        await loadPosData();
        setShiftModalOpen(false);
      }
    } finally {
      setShiftBusy(false);
    }
  };

  const totalAlerts = unpaidQrOrders.length + lowStockAlerts.length;

  return (
    <div className="flex min-h-screen flex-col bg-[#F5EFE6] text-[#3B281E]">
      {/* Top Bar (UI Reference 4) */}
      <header className="relative flex flex-wrap items-center justify-between gap-3 border-b border-[#E5D9C7] bg-[#F5EFE6] px-4 py-3 sm:px-6">
        <div className="flex items-center gap-3">
          <Link
            href={staffSession.role === "OWNER" ? "/admin" : "/"}
            className="rounded-xl border border-[#E5D9C7] bg-[#FAF6F0] p-2 text-[#3B281E] hover:border-[#B0894C]"
            title={
              staffSession.role === "OWNER"
                ? "Kembali ke Dashboard Owner (/admin)"
                : "Kembali ke Beranda"
            }
            aria-label={
              staffSession.role === "OWNER"
                ? "Kembali ke Dashboard Owner"
                : "Kembali ke Beranda"
            }
          >
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <span className="font-editorial text-xl font-bold tracking-[0.12em]">
            TERAS RASA
          </span>
          <span className="hidden text-xs text-[#6C5547] sm:inline">|</span>
          <span className="tabular-nums hidden text-xs font-medium text-[#6C5547] sm:inline">
            {clockText}
          </span>
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
              isOnline
                ? "bg-[#2E6F40]/12 text-[#2E6F40]"
                : "bg-[#B83A2D]/15 text-[#B83A2D]"
            }`}
          >
            {isOnline ? (
              <Wifi className="h-3 w-3" />
            ) : (
              <WifiOff className="h-3 w-3" />
            )}
            {isOnline ? "Online" : "Offline"}
          </span>
          {pendingSyncCount > 0 ? (
            <button
              type="button"
              onClick={syncOfflineQueue}
              className="inline-flex items-center gap-1 rounded-full bg-[#C87D28] px-2.5 py-0.5 text-[11px] font-bold text-white"
            >
              <RefreshCw className="h-3 w-3" />
              Sync {pendingSyncCount} Antrean
            </button>
          ) : null}
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => setShiftModalOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5D9C7] bg-[#FAF6F0] px-3 py-1.5 text-xs font-semibold hover:border-[#B0894C]"
          >
            <UserCheck className="h-3.5 w-3.5 text-[#B0894C]" />
            {shiftState?.activeShift
              ? `Cashier: ${shiftState.activeShift.cashierName}`
              : "Buka Shift Kasir"}
          </button>

          <button
            type="button"
            onClick={() => setAlertsDrawerOpen(true)}
            className="relative inline-flex items-center gap-1.5 rounded-xl border border-[#E5D9C7] bg-[#FAF6F0] px-3 py-1.5 text-xs font-semibold hover:border-[#B0894C]"
          >
            <AlertTriangle className="h-3.5 w-3.5 text-[#C87D28]" />
            <span className="hidden sm:inline">System Alerts</span>
            <Bell className="h-3.5 w-3.5 text-[#3B281E]" />
            {totalAlerts > 0 ? (
              <span className="tabular-nums rounded-full bg-[#B83A2D] px-1.5 py-0.5 text-[10px] font-bold text-white">
                {totalAlerts}
              </span>
            ) : null}
          </button>

          <button
            type="button"
            onClick={handleLockScreen}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#3B281E] px-3 py-1.5 text-xs font-semibold text-[#FAF6F0] hover:bg-[#2c1d15]"
            title="Kunci layar atau ganti shift kasir"
          >
            <Lock className="h-3.5 w-3.5 text-[#B0894C]" />
            <span className="hidden sm:inline">Kunci Layar</span>
          </button>

          {staffSession.role === "OWNER" ? (
            <div className="flex items-center gap-2">
              <Link
                href="/admin"
                className="inline-flex items-center gap-1 rounded-xl border border-[#B0894C]/60 bg-[#FAF6F0] px-3 py-1.5 text-xs font-bold text-[#936F37] hover:border-[#3B281E] hover:bg-[#EFE4D4]"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Admin / Owner</span>
              </Link>
              <Link
                href="/kds"
                className="inline-flex rounded-xl border border-[#3B281E] bg-[#FAF6F0] px-3 py-1.5 text-xs font-semibold text-[#3B281E] hover:bg-[#EFE4D4]"
              >
                Kitchen (KDS) →
              </Link>
            </div>
          ) : null}
        </div>
      </header>

      {/* Main Split Workspace: Left Menu Grid (~65%) + Right Dark Coffee Cart Dock (~35%) */}
      <div className="grid flex-1 grid-cols-1 lg:grid-cols-12">
        {/* Left Workspace */}
        <section className="flex flex-col p-4 sm:p-5 lg:col-span-8">
          {/* Search + Availability Toggle */}
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative min-w-[220px] flex-1">
              <Search className="absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[#D9C096]" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari menu atau kategori..."
                className="w-full rounded-xl bg-[#3B281E] py-2.5 pr-4 pl-10 text-sm text-[#FAF6F0] placeholder:text-[#D9C096]/70 focus:outline-none"
              />
            </div>

            {unpaidQrOrders.length > 0 ? (
              <button
                type="button"
                onClick={() => setAlertsDrawerOpen(true)}
                className="inline-flex items-center gap-2 rounded-xl border border-[#C87D28] bg-[#C87D28]/15 px-3.5 py-2 text-xs font-bold text-[#936F37]"
              >
                <ClipboardList className="h-4 w-4" />
                {unpaidQrOrders.length} Pesanan QR Masuk
              </button>
            ) : null}

            <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-[#E5D9C7] bg-[#FAF6F0] px-3 py-2 text-xs font-semibold">
              <input
                type="checkbox"
                checked={onlyAvailable}
                onChange={(e) => setOnlyAvailable(e.target.checked)}
                className="h-4 w-4 accent-[#B0894C]"
              />
              Stok Tersedia
            </label>
          </div>

          {/* Category Filter Pills (UI Reference 4) */}
          <div className="mt-3.5 flex gap-2 overflow-x-auto pb-1">
            <button
              type="button"
              onClick={() => setActiveCategory("all")}
              className={`shrink-0 rounded-full px-4 py-1.5 text-xs font-semibold transition ${
                activeCategory === "all"
                  ? "bg-[#3B281E] text-[#FAF6F0]"
                  : "border border-[#E5D9C7] bg-[#FAF6F0] text-[#3B281E] hover:border-[#B0894C]"
              }`}
            >
              Semua
            </button>
            {categories.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setActiveCategory(cat.slug)}
                className={`shrink-0 rounded-full px-4 py-1.5 text-xs font-semibold transition ${
                  activeCategory === cat.slug
                    ? "bg-[#3B281E] text-[#FAF6F0]"
                    : "border border-[#E5D9C7] bg-[#FAF6F0] text-[#3B281E] hover:border-[#B0894C]"
                }`}
              >
                {cat.name}
              </button>
            ))}
          </div>

          {/* 5-Column Menu Grid (UI Reference 4) */}
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
            {filteredMenus.map((item) => {
              const countInCart = items
                .filter((c) => c.menuItemId === item.id)
                .reduce((s, c) => s + c.quantity, 0);

              return (
                <button
                  key={item.id}
                  type="button"
                  disabled={!item.isAvailable}
                  onClick={() =>
                    addItem({
                      menuItemId: item.id,
                      name: item.name,
                      unitPrice: item.price,
                      imageUrl: item.imageUrl,
                    })
                  }
                  className={`card-heritage relative flex flex-col justify-between p-3 text-left transition hover:border-[#B0894C] active:scale-[0.99] ${
                    !item.isAvailable ? "opacity-55" : ""
                  }`}
                >
                  {/* Top-right badge: count or favorite star */}
                  <div className="flex justify-end">
                    {countInCart > 0 ? (
                      <span className="tabular-nums flex h-5 min-w-5 items-center justify-center rounded-full bg-[#B0894C] px-1.5 text-[11px] font-bold text-[#FAF6F0]">
                        {countInCart}
                      </span>
                    ) : item.isFavorite ? (
                      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#B0894C]/85 text-[#FAF6F0]">
                        <Star className="h-3 w-3 fill-current" />
                      </span>
                    ) : (
                      <span className="h-5 w-5 rounded-full bg-[#E5D9C7]/60" />
                    )}
                  </div>

                  <div className="my-2 overflow-hidden rounded-xl bg-[#F5EFE6]">
                    <img
                      src={item.imageUrl}
                      alt={item.name}
                      className="h-24 w-full object-cover"
                    />
                  </div>

                  <div>
                    <div className="line-clamp-2 text-xs font-semibold text-[#3B281E]">
                      {item.name}
                    </div>
                    <div className="mt-1 flex items-center justify-between">
                      <span className="tabular-nums text-xs font-bold text-[#3B281E]">
                        {formatRupiah(item.price)}
                      </span>
                      {!item.isAvailable ? (
                        <span className="rounded bg-[#B83A2D] px-1.5 py-0.5 text-[10px] font-bold text-white">
                          Habis
                        </span>
                      ) : null}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* Right Dark Coffee Dock with Rounded Cream Order Card (UI Reference 4) */}
        <aside className="bg-[#3B281E] p-4 sm:p-5 lg:col-span-4">
          <div className="flex h-full flex-col justify-between rounded-2xl bg-[#FAF6F0] p-4 shadow-md sm:p-5">
            <div>
              {/* Table & Customer Header */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5D9C7] pb-3">
                <select
                  aria-label="Pilih Meja Kasir"
                  value={selectedTable}
                  onChange={(e) => setSelectedTable(e.target.value)}
                  className="font-editorial rounded-lg bg-[#F5EFE6] px-2.5 py-1 text-lg font-bold text-[#3B281E] focus:outline-none"
                >
                  {tables.map((t) => (
                    <option key={t.id} value={t.label}>
                      {t.label}
                    </option>
                  ))}
                  <option value="Takeaway">Takeaway</option>
                </select>

                <div className="flex items-center gap-1.5 text-xs">
                  <span className="text-[#6C5547]">Pelanggan:</span>
                  <input
                    type="text"
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="Tamu"
                    className="w-28 rounded-lg border border-[#E5D9C7] bg-[#F5EFE6] px-2 py-1 text-xs font-semibold text-[#3B281E] focus:border-[#B0894C] focus:outline-none"
                  />
                </div>
              </div>

              {activeQrOrderId ? (
                <div className="mt-2.5 flex items-center justify-between rounded-xl bg-[#C87D28]/15 px-3 py-1.5 text-xs font-semibold text-[#936F37]">
                  <span>Validasi Pesanan QR Meja</span>
                  <button
                    type="button"
                    onClick={resetCurrentRegister}
                    className="underline"
                  >
                    Batalkan
                  </button>
                </div>
              ) : null}

              {/* Cart Items */}
              <div className="my-3 max-h-[300px] space-y-2.5 overflow-y-auto pr-1">
                {items.length === 0 ? (
                  <div className="py-10 text-center text-xs text-[#6C5547]">
                    Klik menu di sebelah kiri untuk menambahkan pesanan, atau
                    buka <strong>System Alerts</strong> untuk memuat pesanan QR
                    dari meja.
                  </div>
                ) : (
                  items.map((item) => (
                    <div
                      key={item.key}
                      className="rounded-xl border border-[#E5D9C7]/80 bg-[#F5EFE6]/55 p-2.5"
                    >
                      <div className="flex items-center gap-2.5">
                        <img
                          src={item.imageUrl}
                          alt={item.name}
                          className="h-10 w-10 rounded-lg object-cover"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-xs font-bold">
                            {item.name}
                          </div>
                          <div className="tabular-nums text-[11px] font-semibold text-[#6C5547]">
                            {formatRupiah(item.unitPrice)}
                          </div>
                        </div>

                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => updateQty(item.key, -1)}
                            className="rounded-md border border-[#E5D9C7] bg-white p-1"
                          >
                            <Minus className="h-3 w-3" />
                          </button>
                          <span className="tabular-nums w-6 text-center text-xs font-bold">
                            x {item.quantity}
                          </span>
                          <button
                            type="button"
                            onClick={() => updateQty(item.key, 1)}
                            className="rounded-md border border-[#E5D9C7] bg-white p-1"
                          >
                            <Plus className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => removeItem(item.key)}
                            className="ml-0.5 rounded-md p-1 text-[#B83A2D] hover:bg-[#B83A2D]/10"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      </div>

                      {editingNoteKey === item.key ? (
                        <div className="mt-2 flex gap-1.5">
                          <input
                            type="text"
                            autoFocus
                            value={editingNoteValue}
                            onChange={(e) => setEditingNoteValue(e.target.value)}
                            placeholder="Catatan racikan..."
                            className="flex-1 rounded-lg border border-[#B0894C] bg-white px-2 py-1 text-[11px]"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              updateNotes(item.key, editingNoteValue);
                              setEditingNoteKey(null);
                            }}
                            className="rounded-lg bg-[#3B281E] px-2.5 py-1 text-[11px] font-semibold text-white"
                          >
                            Simpan
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingNoteKey(item.key);
                            setEditingNoteValue(item.notes);
                          }}
                          className="mt-1 inline-flex items-center gap-1 text-[11px] italic text-[#6C5547] hover:text-[#3B281E]"
                        >
                          <Pencil className="h-2.5 w-2.5" />
                          {item.notes ? `- ${item.notes}` : "Tambah catatan"}
                        </button>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Bottom Summary & Payment Methods */}
            <div className="border-t border-dashed border-[#D6C6B0] pt-3">
              <div className="tabular-nums space-y-1 text-xs">
                <div className="flex justify-between text-[#6C5547]">
                  <span>Subtotal:</span>
                  <span className="font-semibold text-[#3B281E]">
                    {formatRupiah(totals.subtotal)}
                  </span>
                </div>
                <div className="flex justify-between text-[#6C5547]">
                  <span>PPN (11%):</span>
                  <span className="font-semibold text-[#3B281E]">
                    {formatRupiah(totals.taxAmount)}
                  </span>
                </div>
                <div className="flex justify-between pt-1.5 text-lg font-bold text-[#3B281E]">
                  <span>Total:</span>
                  <span>{formatRupiah(totals.totalAmount)}</span>
                </div>
              </div>

              <div className="mt-3">
                <div className="text-xs font-semibold text-[#6C5547]">
                  Payment Methods
                </div>
                <div className="mt-1.5 grid grid-cols-3 gap-2">
                  {(["CASH", "QRIS", "DEBIT"] as const).map((m) => {
                    const label = m === "CASH" ? "TUNAI" : m;
                    const active = paymentMethod === m;
                    return (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setPaymentMethod(m)}
                        className={`rounded-xl py-2 text-xs font-bold transition ${
                          active
                            ? "bg-[#3B281E] text-[#FAF6F0]"
                            : "border border-[#E5D9C7] bg-[#F5EFE6] text-[#3B281E] hover:border-[#B0894C]"
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {paymentMethod === "QRIS" && items.length > 0 ? (
                <div className="mt-3 rounded-xl border border-[#B0894C]/45 bg-[#FAF6F0] px-3 py-2 text-[11px] text-[#3B281E]">
                  <div className="flex items-center justify-between gap-2 font-bold">
                    <span>
                      {qrisMeta?.hasConfiguredQris
                        ? `QRIS Asli: ${qrisMeta.merchantName}`
                        : "QRIS Teras Rasa Listener"}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] ${
                        qrisMeta?.hasConfiguredQris
                          ? "bg-[#2E6F40]/15 text-[#2E6F40]"
                          : "bg-[#E5D9C7] text-[#6C5547]"
                      }`}
                    >
                      {qrisMeta?.hasConfiguredQris ? "Terkonfigurasi" : "Standee"}
                    </span>
                  </div>
                  {qrisMeta?.nmid ? (
                    <div className="mt-0.5 font-mono text-[10px] text-[#6C5547]">
                      NMID: {qrisMeta.nmid}
                    </div>
                  ) : null}
                </div>
              ) : null}

              {/* Cash Quick Change Calculator */}
              {paymentMethod === "CASH" && items.length > 0 ? (
                <div className="mt-3 rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-[#6C5547]">
                      Uang Diterima:
                    </span>
                    <input
                      type="number"
                      value={cashReceivedInput}
                      onChange={(e) => setCashReceivedInput(e.target.value)}
                      placeholder={String(totals.totalAmount)}
                      className="tabular-nums w-32 rounded-lg border border-[#E5D9C7] bg-white px-2.5 py-1 text-right text-xs font-bold focus:border-[#B0894C] focus:outline-none"
                    />
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {[
                      totals.totalAmount,
                      50000,
                      100000,
                      150000,
                      200000,
                    ].map((denom, i) => (
                      <button
                        key={`${denom}-${i}`}
                        type="button"
                        onClick={() => setCashReceivedInput(String(denom))}
                        className="tabular-nums rounded-lg border border-[#E5D9C7] bg-white px-2 py-0.5 text-[10px] font-semibold hover:border-[#B0894C]"
                      >
                        {i === 0 ? "Uang Pas" : formatRupiah(denom)}
                      </button>
                    ))}
                  </div>
                  <div className="tabular-nums mt-2 flex justify-between text-xs font-bold text-[#2E6F40]">
                    <span>Kembalian:</span>
                    <span>{formatRupiah(cashChange)}</span>
                  </div>
                </div>
              ) : null}

              {paymentMethod === "DEBIT" && items.length > 0 ? (
                <div className="mt-3">
                  <input
                    type="text"
                    value={debitRef}
                    onChange={(e) => setDebitRef(e.target.value)}
                    placeholder="Kode Approval EDC (opsional)"
                    className="w-full rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] px-3 py-2 text-xs focus:border-[#B0894C] focus:outline-none"
                  />
                </div>
              ) : null}

              {posError ? (
                <p className="mt-2 text-xs font-semibold text-[#B83A2D]">
                  {posError}
                </p>
              ) : null}

              <button
                type="button"
                disabled={items.length === 0 || submitting}
                onClick={handleCheckout}
                className="mt-3 w-full rounded-xl bg-[#B0894C] py-3 text-sm font-bold tracking-wider text-[#FAF6F0] uppercase transition hover:bg-[#936F37] disabled:opacity-50"
              >
                {submitting ? "Memproses..." : "BAYAR SEKARANG"}
              </button>
            </div>
          </div>
        </aside>
      </div>

      {/* System Alerts Drawer (Incoming QR Orders + Low Stock Warnings) */}
      {alertsDrawerOpen ? (
        <div className="fixed inset-0 z-50 flex justify-end bg-[#3B281E]/55">
          <div className="flex h-full w-full max-w-md flex-col bg-[#FAF6F0] p-5 shadow-xl">
            <div className="flex items-center justify-between border-b border-[#E5D9C7] pb-3">
              <h3 className="font-editorial text-2xl font-bold">
                System Alerts
              </h3>
              <button
                type="button"
                onClick={() => setAlertsDrawerOpen(false)}
                className="rounded-lg p-1.5 hover:bg-[#E5D9C7]/50"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 flex-1 space-y-5 overflow-y-auto">
              {/* Incoming QR Self-Orders */}
              <div>
                <h4 className="text-xs font-bold tracking-wider text-[#936F37] uppercase">
                  Pesanan QR Meja Menunggu Pembayaran ({unpaidQrOrders.length})
                </h4>
                <div className="mt-2 space-y-2.5">
                  {unpaidQrOrders.length === 0 ? (
                    <p className="rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] p-3 text-xs text-[#6C5547]">
                      Tidak ada pesanan QR meja yang belum dibayar.
                    </p>
                  ) : (
                    unpaidQrOrders.map((ord) => (
                      <div
                        key={ord.id}
                        className="rounded-xl border border-[#B0894C]/45 bg-[#F5EFE6] p-3"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-sm">
                            {ord.orderNumber} · {ord.tableNumber}
                          </span>
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                              ord.paymentStatus === "PENDING_QRIS"
                                ? "bg-[#C87D28]/20 text-[#936F37]"
                                : "bg-[#E5D9C7] text-[#3B281E]"
                            }`}
                          >
                            {ord.paymentStatus === "PENDING_QRIS"
                              ? "Menunggu QRIS"
                              : "Bayar di Kasir"}
                          </span>
                        </div>
                        <div className="tabular-nums mt-0.5 text-xs font-bold text-[#3B281E]">
                          {formatRupiah(ord.totalAmount)}
                        </div>
                        <div className="mt-1 text-xs text-[#6C5547]">
                          {ord.items
                            .map((i) => `${i.quantity}x ${i.itemName}`)
                            .join(", ")}
                        </div>
                        <button
                          type="button"
                          onClick={() => loadIncomingQrOrder(ord)}
                          className="mt-2.5 w-full rounded-lg bg-[#3B281E] py-1.5 text-xs font-semibold text-[#FAF6F0] hover:bg-[#2a1c14]"
                        >
                          Muat ke Kasir &amp; Tagih
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* Recent QRIS Listener Signals */}
              <div>
                <h4 className="text-xs font-bold tracking-wider text-[#2E6F40] uppercase">
                  Sinyal QRIS Listener Terbaru ({recentQrisSignals.length})
                </h4>
                <div className="mt-2 space-y-2">
                  {recentQrisSignals.length === 0 ? (
                    <p className="rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] p-3 text-xs text-[#6C5547]">
                      Belum ada sinyal notifikasi QRIS masuk.
                    </p>
                  ) : (
                    recentQrisSignals.slice(0, 8).map((sig) => (
                      <div
                        key={sig.id}
                        className="flex items-center justify-between gap-2 rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] px-3 py-2 text-xs"
                      >
                        <div>
                          <div className="font-semibold text-[#3B281E]">
                            {formatRupiah(sig.parsedAmount)}
                            {sig.orderNumber ? ` · ${sig.orderNumber}` : ""}
                          </div>
                          <div className="text-[10px] text-[#6C5547]">
                            {sig.sourceAppName || sig.sourcePackage} ·{" "}
                            <span className="font-mono">{sig.deviceId}</span>
                          </div>
                        </div>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                            sig.matchStatus === "MATCHED"
                              ? "bg-[#2E6F40]/15 text-[#2E6F40]"
                              : sig.matchStatus === "UNMATCHED" ||
                                  sig.matchStatus === "IGNORED"
                                ? "bg-[#C87D28]/15 text-[#936F37]"
                                : "bg-[#B83A2B]/15 text-[#B83A2B]"
                          }`}
                        >
                          {sig.matchStatus}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* Low Stock Alerts */}
              <div>
                <h4 className="text-xs font-bold tracking-wider text-[#B83A2D] uppercase">
                  Peringatan Stok Menipis ({lowStockAlerts.length})
                </h4>
                <div className="mt-2 space-y-2">
                  {lowStockAlerts.map((ing) => (
                    <div
                      key={ing.id}
                      className="flex items-center justify-between rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] px-3 py-2 text-xs"
                    >
                      <span className="font-semibold">{ing.name}</span>
                      <span className="tabular-nums font-bold text-[#B83A2D]">
                        Sisa {formatQty(ing.currentStock)} {ing.unit}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* Cashier Shift Open / Close Reconciliation Modal */}
      {shiftModalOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#3B281E]/60 p-4">
          <div className="card-heritage-brass relative w-full max-w-md p-6">
            <CornerOrnaments />
            <button
              type="button"
              onClick={() => setShiftModalOpen(false)}
              className="absolute top-4 right-4 rounded-lg p-1.5 hover:bg-[#E5D9C7]/50"
            >
              <X className="h-5 w-5" />
            </button>

            {shiftState?.activeShift ? (
              <div>
                <h3 className="font-editorial text-2xl font-bold">
                  Rekonsiliasi Tutup Shift
                </h3>
                <p className="text-xs text-[#6C5547]">
                  Kasir: <strong>{shiftState.activeShift.cashierName}</strong>
                </p>

                <div className="tabular-nums mt-4 space-y-2 rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] p-3.5 text-xs">
                  <div className="flex justify-between">
                    <span>Modal Awal Laci:</span>
                    <span className="font-semibold">
                      {formatRupiah(shiftState.activeShift.openingCash)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>Penjualan Tunai:</span>
                    <span className="font-semibold">
                      {formatRupiah(shiftState.summary.cashSales)}
                    </span>
                  </div>
                  <div className="flex justify-between border-t border-[#E5D9C7] pt-1.5 font-bold text-[#3B281E]">
                    <span>Ekspektasi Kas Tunai Laci:</span>
                    <span>
                      {formatRupiah(shiftState.summary.expectedDrawerCash)}
                    </span>
                  </div>
                  <div className="flex justify-between text-[#2E6F40]">
                    <span>QRIS Terverifikasi Listener:</span>
                    <span className="font-bold">
                      {formatRupiah(shiftState.summary.qrisVerifiedSales)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>Debit / EDC:</span>
                    <span className="font-semibold">
                      {formatRupiah(shiftState.summary.debitSales)}
                    </span>
                  </div>
                </div>

                <div className="mt-4 space-y-3">
                  <div>
                    <label className="text-xs font-semibold">
                      Hitung Uang Fisik Laci (Aktual)
                    </label>
                    <input
                      type="number"
                      value={actualCashInput}
                      onChange={(e) => setActualCashInput(e.target.value)}
                      placeholder={String(
                        shiftState.summary.expectedDrawerCash
                      )}
                      className="tabular-nums mt-1 w-full rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] px-3 py-2 text-sm font-bold"
                    />
                    {actualCashInput ? (
                      <div className="tabular-nums mt-1 text-xs font-semibold">
                        Selisih (Variance):{" "}
                        <span
                          className={
                            Number(actualCashInput) -
                              shiftState.summary.expectedDrawerCash ===
                            0
                              ? "text-[#2E6F40]"
                              : "text-[#B83A2D]"
                          }
                        >
                          {formatRupiah(
                            Number(actualCashInput) -
                              shiftState.summary.expectedDrawerCash
                          )}
                        </span>
                      </div>
                    ) : null}
                  </div>
                  <div>
                    <label className="text-xs font-semibold">Catatan Shift</label>
                    <input
                      type="text"
                      value={shiftNotes}
                      onChange={(e) => setShiftNotes(e.target.value)}
                      placeholder="Contoh: Semua selisih nihil"
                      className="mt-1 w-full rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] px-3 py-2 text-xs"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={shiftBusy || !actualCashInput}
                    onClick={() => handleShiftAction("CLOSE")}
                    className="w-full rounded-xl bg-[#3B281E] py-2.5 text-xs font-bold text-[#FAF6F0] uppercase hover:bg-[#2a1c14] disabled:opacity-50"
                  >
                    {shiftBusy ? "Menyimpan..." : "Tutup Shift & Simpan Audit"}
                  </button>
                </div>
              </div>
            ) : (
              <div>
                <h3 className="font-editorial text-2xl font-bold">
                  Buka Shift Kasir Baru
                </h3>
                <div className="mt-4 space-y-3">
                  <div>
                    <label className="text-xs font-semibold">Nama Kasir</label>
                    <input
                      type="text"
                      value={openCashierInput}
                      onChange={(e) => setOpenCashierInput(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-semibold">
                      Modal Awal Laci Tunai (Rp)
                    </label>
                    <input
                      type="number"
                      value={openingCashInput}
                      onChange={(e) => setOpeningCashInput(e.target.value)}
                      className="tabular-nums mt-1 w-full rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] px-3 py-2 text-sm font-bold"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={shiftBusy}
                    onClick={() => handleShiftAction("OPEN")}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#B0894C] py-2.5 text-xs font-bold text-[#FAF6F0] uppercase"
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    Buka Shift
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      ) : null}

      {qrisModal ? (
        <QrisCheckoutModal
          data={qrisModal}
          onClose={() => setQrisModal(null)}
          onSettled={() => {
            const currentItems = [...items];
            const currentTable = selectedTable;
            const currentCust = customerName;
            setReceiptModal({
              offline: false,
              receipt: {
                orderNumber: qrisModal.orderNumber,
                tableNumber: currentTable,
                customerName: currentCust || null,
                cashierName: shiftState?.activeShift?.cashierName ?? "Syahrievl",
                paymentMethod: "QRIS",
                createdAt: new Date().toISOString(),
                items: currentItems.map((i) => ({
                  itemName: i.name,
                  quantity: i.quantity,
                  unitPrice: i.unitPrice,
                  notes: i.notes,
                })),
                subtotal: totals.subtotal,
                taxAmount: totals.taxAmount,
                totalAmount: qrisModal.totalAmount,
                gatewayRefId: qrisModal.gatewayRefId,
              },
            });
            setQrisModal(null);
            resetCurrentRegister();
            loadPosData();
          }}
        />
      ) : null}

      {receiptModal ? (
        <ThermalReceiptModal
          receipt={receiptModal.receipt}
          isOfflineQueued={receiptModal.offline}
          onClose={() => setReceiptModal(null)}
        />
      ) : null}
    </div>
  );
}
