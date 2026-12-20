"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  BarChart3,
  BookOpen,
  Calendar,
  Check,
  Copy,
  Download,
  ExternalLink,
  Home,
  ImagePlus,
  Lock,
  Package,
  Pencil,
  Plus,
  QrCode,
  Receipt,
  RefreshCw,
  Search,
  ShieldCheck,
  Smartphone,
  Star,
  Tags,
  Trash2,
  TrendingDown,
  TrendingUp,
  Upload,
  UserCog,
  Utensils,
  X,
} from "lucide-react";
import { compressImageFileToDataUrl, decodeQrisFromImageFile } from "@/lib/client-image";
import { formatDateId, formatRupiah, formatTimeShort } from "@/lib/format";
import { useRealtimeEvents } from "@/hooks/useRealtimeEvents";
import { CornerOrnaments } from "@/components/heritage/HeritageUI";
import { QrCodeCanvas } from "@/components/shared/QrCodeCanvas";
import { UsersPinManager } from "@/components/admin/UsersPinManager";
import type { VerifiedStaffSession } from "@/types/rbac";

type AdminTab =
  | "dashboard"
  | "menu"
  | "inventory"
  | "finance"
  | "tables"
  | "users";

interface DashboardData {
  kpis: {
    totalRevenue: number;
    totalTransactions: number;
    avgOrderValue: number;
    lowStockCount: number;
  };
  hourlySales: Array<{
    hour: number;
    label: string;
    cashDebit: number;
    qris: number;
    total: number;
  }>;
  topMenus: Array<{
    name: string;
    imageUrl: string;
    quantity: number;
    revenue: number;
  }>;
  lowStockIngredients: Array<{
    id: string;
    name: string;
    unit: string;
    currentStock: number;
    minStock: number;
    status: string;
  }>;
  financialSummary: {
    totalQrisGross: number;
    totalQrisMdr: number;
    totalQrisNet: number;
    totalCashGross: number;
    totalDebitGross: number;
  };
  recentPayments: Array<{
    id: string;
    orderId: string;
    orderNumber: string;
    tableNumber: string;
    paymentMethod: string;
    gatewayProvider: string | null;
    gatewayRefId: string | null;
    grossAmount: number;
    mdrFee: number;
    netAmount: number;
    status: string;
    createdAt: string;
  }>;
  ownerAuditRestricted?: boolean;
  auditLogs: Array<{
    id: string;
    orderNumber: string;
    eventType: string;
    actor: string;
    rawPayload: Record<string, unknown> | null;
    createdAt: string;
  }>;
  shifts: Array<{
    id: string;
    cashierName: string;
    openedAt: string;
    closedAt: string | null;
    openingCash: number;
    expectedCash: number | null;
    actualCash: number | null;
    verifiedQrisTotal: number | null;
    cashVariance: number | null;
    notes: string | null;
  }>;
}

interface MenuItemAdmin {
  id: string;
  categoryId: string;
  categoryName: string;
  name: string;
  description: string;
  price: number;
  imageUrl: string;
  prepStation: "BAR" | "KITCHEN";
  isAvailable: boolean;
  isFavorite: boolean;
  recipes: Array<{
    ingredientId: string;
    ingredientName: string;
    unit: string;
    quantityNeeded: number;
    currentStock: number;
  }>;
}

interface CategoryAdmin {
  id: string;
  slug: string;
  name: string;
  sortOrder: number;
  menuCount?: number;
}

interface IngredientAdmin {
  id: string;
  name: string;
  unit: string;
  currentStock: number;
  minStock: number;
  costPerUnit: number;
  status: string;
}

interface StockMovementAdmin {
  id: string;
  ingredientName: string;
  unit: string;
  movementType: string;
  delta: number;
  balanceAfter: number;
  notes: string | null;
  createdAt: string;
}

interface CafeTableAdmin {
  id: string;
  code: string;
  label: string;
  area: string;
  capacity: number;
  isActive: boolean;
}

const IMAGE_CHOICES = [
  { label: "Kopi Tubruk", url: "/menu/kopi-tubruk.svg" },
  { label: "Es Kopi Susu", url: "/menu/es-kopi-susu.svg" },
  { label: "Kopi Luwak", url: "/menu/kopi-luwak.svg" },
  { label: "Kopi Lanang", url: "/menu/kopi-lanang.svg" },
  { label: "Kopi Sembrung", url: "/menu/kopi-sembrung.svg" },
  { label: "Es Teh Manis", url: "/menu/es-teh-manis.svg" },
  { label: "Wedang Ronde", url: "/menu/wedang-ronde.svg" },
  { label: "Wedang Jahe", url: "/menu/wedang-jahe.svg" },
  { label: "Teh Tarik Pandan", url: "/menu/teh-tarik-pandan.svg" },
  { label: "Pisang Goreng", url: "/menu/pisang-goreng.svg" },
  { label: "Roti Bakar", url: "/menu/roti-bakar.svg" },
  { label: "Tahu Bulat", url: "/menu/tahu-bulat.svg" },
  { label: "Sate Ayam", url: "/menu/sate-ayam.svg" },
  { label: "Nasi Goreng Kampung", url: "/menu/nasi-goreng-kampung.svg" },
  { label: "Nasi Goreng Teras", url: "/menu/nasi-goreng-teras.svg" },
];

export function AdminClient({
  staffSession,
}: {
  staffSession: VerifiedStaffSession;
}) {
  const router = useRouter();
  const isOwner = staffSession.role === "OWNER";
  const [activeTab, setActiveTab] = useState<AdminTab>("dashboard");
  const [dateFilter, setDateFilter] = useState<string>("");
  const [dashboard, setDashboard] = useState<DashboardData | null>(null);
  const [categories, setCategories] = useState<CategoryAdmin[]>([]);
  const [menus, setMenus] = useState<MenuItemAdmin[]>([]);
  const [ingredients, setIngredients] = useState<IngredientAdmin[]>([]);
  const [movements, setMovements] = useState<StockMovementAdmin[]>([]);
  const [tables, setTables] = useState<CafeTableAdmin[]>([]);
  const [originUrl, setOriginUrl] = useState(() =>
    (process.env.NEXT_PUBLIC_APP_URL ?? "").trim().replace(/\/$/, "")
  );

  // Menu modal & category state
  const [selectedMenuCategoryId, setSelectedMenuCategoryId] = useState<string>("all");
  const [menuSearchQuery, setMenuSearchQuery] = useState("");
  const [menuModalOpen, setMenuModalOpen] = useState(false);
  const [editingMenuId, setEditingMenuId] = useState<string | null>(null);
  const [menuModalError, setMenuModalError] = useState<string | null>(null);
  const [confirmDeleteMenu, setConfirmDeleteMenu] = useState(false);
  const [menuBusy, setMenuBusy] = useState(false);
  const [menuImageBusy, setMenuImageBusy] = useState(false);
  const [inlineCategoryOpen, setInlineCategoryOpen] = useState(false);
  const [inlineCategoryName, setInlineCategoryName] = useState("");
  const [menuForm, setMenuForm] = useState({
    name: "",
    categoryId: "",
    description: "",
    price: "20000",
    imageUrl: "/menu/kopi-tubruk.svg",
    prepStation: "BAR" as "BAR" | "KITCHEN",
    isAvailable: true,
    isFavorite: false,
    recipes: [] as Array<{ ingredientId: string; quantityNeeded: number }>,
  });

  // Category manager modal state
  const [categoryModalOpen, setCategoryModalOpen] = useState(false);
  const [newCategoryForm, setNewCategoryForm] = useState({
    name: "",
    sortOrder: "",
  });
  const [editingCategoryId, setEditingCategoryId] = useState<string | null>(null);
  const [editCategoryForm, setEditCategoryForm] = useState({
    name: "",
    sortOrder: "0",
  });
  const [deleteCategoryTarget, setDeleteCategoryTarget] =
    useState<CategoryAdmin | null>(null);
  const [reassignCategoryId, setReassignCategoryId] = useState("");
  const [categoryBusy, setCategoryBusy] = useState(false);
  const [categoryError, setCategoryError] = useState<string | null>(null);
  const [categoryFeedback, setCategoryFeedback] = useState<string | null>(null);

  // Inventory modal state
  const [restockTarget, setRestockTarget] = useState<IngredientAdmin | null>(
    null
  );
  const [restockDelta, setRestockDelta] = useState("50");
  const [restockNote, setRestockNote] = useState("Restock supplier masuk");
  const [newIngredientOpen, setNewIngredientOpen] = useState(false);
  const [newIngForm, setNewIngForm] = useState({
    name: "",
    unit: "gram",
    currentStock: "100",
    minStock: "30",
    costPerUnit: "500",
  });

  // Table create state
  const [newTableLabel, setNewTableLabel] = useState("");
  const [newTableArea, setNewTableArea] = useState("Teras Depan");
  const [listenerSystemConfig, setListenerSystemConfig] = useState<{
    appVersion: string;
    qrisChannel: string;
    qrisSignalEndpoint: string;
    databaseMode: string;
    hasStaticQrisPayload: boolean;
    hasDatabaseUrl: boolean;
    hasSessionSecret: boolean;
    pendingQrisCount: number;
  } | null>(null);
  const [listenerDevices, setListenerDevices] = useState<
    Array<{
      id: string;
      deviceId: string;
      deviceName: string | null;
      merchantCode: string | null;
      isActive: boolean;
      lastSeenAt: string | null;
      createdAt: string;
      secretPreview: string;
    }>
  >([]);
  const [listenerSignals, setListenerSignals] = useState<
    Array<{
      id: string;
      notificationHash: string;
      deviceId: string;
      gatewayRefId: string | null;
      sourcePackage: string;
      sourceAppName: string | null;
      rawText?: string | null;
      parsedAmount: number;
      orderId: string | null;
      orderNumber?: string | null;
      tableNumber?: string | null;
      paymentId: string | null;
      matchStatus: string;
      createdAt: string;
    }>
  >([]);
  const [newDeviceForm, setNewDeviceForm] = useState({
    deviceId: "",
    deviceName: "",
    merchantCode: "",
    secretKey: "",
  });
  const [revealedDeviceSecret, setRevealedDeviceSecret] = useState<{
    deviceId: string;
    secretKey: string;
  } | null>(null);
  const [listenerFeedback, setListenerFeedback] = useState<string | null>(null);
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [pairingModal, setPairingModal] = useState<{
    deviceId: string;
    deviceName: string | null;
    isActive: boolean;
    payloadJson: string;
  } | null>(null);
  const [pairingLoadingId, setPairingLoadingId] = useState<string | null>(null);
  const [copiedPairingJson, setCopiedPairingJson] = useState(false);
  const [qrisConfigForm, setQrisConfigForm] = useState({
    merchantName: "TERAS RASA",
    nmid: "",
    staticPayload: "",
    imageUrl: "",
  });
  const [qrisConfigMeta, setQrisConfigMeta] = useState<{
    hasConfiguredQris: boolean;
    mode: string;
    updatedAt: string | null;
  } | null>(null);
  const [qrisConfigDirty, setQrisConfigDirty] = useState(false);
  const [qrisConfigBusy, setQrisConfigBusy] = useState(false);
  const [qrisDecodeInfo, setQrisDecodeInfo] = useState<string | null>(null);
  const [qrisConfigFeedback, setQrisConfigFeedback] = useState<string | null>(
    null
  );
  const [qrisConfigError, setQrisConfigError] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    const dashUrl = dateFilter
      ? `/api/admin/dashboard?date=${encodeURIComponent(dateFilter)}`
      : "/api/admin/dashboard";
    const [dashRes, menuRes, invRes, tblRes, listenerRes, qrisCfgRes] =
      await Promise.all([
        fetch(dashUrl),
        fetch("/api/menu"),
        fetch("/api/inventory"),
        fetch("/api/tables"),
        isOwner ? fetch("/api/admin/listener-devices") : Promise.resolve(null),
        isOwner ? fetch("/api/admin/qris-config") : Promise.resolve(null),
      ]);

    if (dashRes.ok) setDashboard(await dashRes.json());
    if (menuRes.ok) {
      const m = await menuRes.json();
      setCategories(m.categories ?? []);
      setMenus(m.menuItems ?? []);
    }
    if (invRes.ok) {
      const inv = await invRes.json();
      setIngredients(inv.ingredients ?? []);
      setMovements(inv.movements ?? []);
    }
    if (tblRes.ok) {
      const t = await tblRes.json();
      setTables(t.tables ?? []);
    }
    if (listenerRes && listenerRes.ok) {
      const ld = await listenerRes.json();
      setListenerSystemConfig(ld.systemConfig ?? null);
      setListenerDevices(ld.devices ?? []);
      setListenerSignals(ld.signals ?? []);
    }
    if (qrisCfgRes && qrisCfgRes.ok) {
      const qc = await qrisCfgRes.json();
      if (qc.config) {
        setQrisConfigMeta({
          hasConfiguredQris: Boolean(qc.config.hasConfiguredQris),
          mode: qc.config.mode ?? "COUNTER_QRIS_LISTENER",
          updatedAt: qc.config.updatedAt ?? null,
        });
        if (!qrisConfigDirty) {
          setQrisConfigForm({
            merchantName: qc.config.merchantName ?? "TERAS RASA",
            nmid: qc.config.nmid ?? "",
            staticPayload: qc.config.staticPayload ?? "",
            imageUrl: qc.config.imageUrl ?? "",
          });
        }
      }
    }
  }, [dateFilter, isOwner, qrisConfigDirty]);

  useEffect(() => {
    if (typeof window !== "undefined") {
      setOriginUrl(window.location.origin);
    }
    loadAll();
  }, [loadAll]);

  useRealtimeEvents(
    useCallback(
      (evt) => {
        if (
          evt.type === "ORDER_CREATED" ||
          evt.type === "ORDER_UPDATED" ||
          evt.type === "PAYMENT_SETTLED" ||
          evt.type === "QRIS_SIGNAL_LOGGED" ||
          evt.type === "STOCK_UPDATED" ||
          evt.type === "MENU_UPDATED" ||
          evt.type === "SHIFT_UPDATED"
        ) {
          loadAll();
        }
      },
      [loadAll]
    )
  );

  const maxHourlyVal = useMemo(() => {
    const vals = (dashboard?.hourlySales ?? []).flatMap((h) => [
      h.cashDebit,
      h.qris,
    ]);
    return Math.max(50000, ...vals);
  }, [dashboard]);

  const filteredMenus = useMemo(() => {
    const q = menuSearchQuery.trim().toLowerCase();
    return menus.filter((item) => {
      if (
        selectedMenuCategoryId !== "all" &&
        item.categoryId !== selectedMenuCategoryId
      ) {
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
  }, [menus, selectedMenuCategoryId, menuSearchQuery]);

  const openNewMenuModal = () => {
    setEditingMenuId(null);
    setMenuModalError(null);
    setConfirmDeleteMenu(false);
    setInlineCategoryOpen(false);
    setInlineCategoryName("");
    const preferredCategoryId =
      selectedMenuCategoryId !== "all"
        ? selectedMenuCategoryId
        : (categories[0]?.id ?? "");
    setMenuForm({
      name: "",
      categoryId: preferredCategoryId,
      description: "",
      price: "20000",
      imageUrl: "/menu/kopi-tubruk.svg",
      prepStation: "BAR",
      isAvailable: true,
      isFavorite: false,
      recipes: [],
    });
    setMenuModalOpen(true);
  };

  const openEditMenuModal = (item: MenuItemAdmin) => {
    setEditingMenuId(item.id);
    setMenuModalError(null);
    setConfirmDeleteMenu(false);
    setInlineCategoryOpen(false);
    setInlineCategoryName("");
    setMenuForm({
      name: item.name,
      categoryId: item.categoryId,
      description: item.description,
      price: String(item.price),
      imageUrl: item.imageUrl,
      prepStation: item.prepStation,
      isAvailable: item.isAvailable,
      isFavorite: item.isFavorite,
      recipes: item.recipes.map((r) => ({
        ingredientId: r.ingredientId,
        quantityNeeded: r.quantityNeeded,
      })),
    });
    setMenuModalOpen(true);
  };

  const saveMenu = async () => {
    setMenuModalError(null);
    if (!menuForm.name.trim() || !menuForm.categoryId) {
      setMenuModalError("Nama menu dan kategori wajib diisi.");
      return;
    }
    setMenuBusy(true);
    try {
      const payload = {
        name: menuForm.name,
        categoryId: menuForm.categoryId,
        description: menuForm.description,
        price: Number(menuForm.price),
        imageUrl: menuForm.imageUrl,
        prepStation: menuForm.prepStation,
        isAvailable: menuForm.isAvailable,
        isFavorite: menuForm.isFavorite,
        recipes: menuForm.recipes,
      };

      const res = editingMenuId
        ? await fetch(`/api/menu/${editingMenuId}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          })
        : await fetch("/api/menu", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          });

      const json = await res.json();
      if (!res.ok) {
        setMenuModalError(json.error ?? "Gagal menyimpan menu.");
        return;
      }

      setMenuModalOpen(false);
      await loadAll();
    } catch {
      setMenuModalError("Gangguan jaringan saat menyimpan menu.");
    } finally {
      setMenuBusy(false);
    }
  };

  const deleteMenu = async (menuId: string) => {
    setMenuBusy(true);
    setMenuModalError(null);
    try {
      const res = await fetch(`/api/menu/${menuId}`, { method: "DELETE" });
      const json = await res.json();
      if (!res.ok) {
        setMenuModalError(json.error ?? "Gagal menghapus menu.");
        return;
      }
      setMenuModalOpen(false);
      setConfirmDeleteMenu(false);
      await loadAll();
    } catch {
      setMenuModalError("Gangguan jaringan saat menghapus menu.");
    } finally {
      setMenuBusy(false);
    }
  };

  const openCategoryManagerModal = () => {
    setCategoryError(null);
    setCategoryFeedback(null);
    setEditingCategoryId(null);
    setDeleteCategoryTarget(null);
    setCategoryModalOpen(true);
  };

  const createCategory = async (
    nameInput: string,
    sortOrderInput?: string,
    autoSelectInMenu?: boolean
  ) => {
    const trimmed = nameInput.trim();
    if (!trimmed) {
      if (autoSelectInMenu) {
        setMenuModalError("Nama kategori baru tidak boleh kosong.");
      } else {
        setCategoryError("Nama kategori wajib diisi.");
      }
      return;
    }

    setCategoryBusy(true);
    setCategoryError(null);
    setCategoryFeedback(null);
    setMenuModalError(null);
    try {
      const parsedOrder =
        sortOrderInput && sortOrderInput.trim() !== ""
          ? Number(sortOrderInput)
          : undefined;
      const res = await fetch("/api/categories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: trimmed,
          ...(parsedOrder !== undefined && Number.isFinite(parsedOrder)
            ? { sortOrder: parsedOrder }
            : {}),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        const msg = json.error ?? "Gagal menambahkan kategori.";
        if (autoSelectInMenu) {
          setMenuModalError(msg);
        } else {
          setCategoryError(msg);
        }
        return;
      }

      await loadAll();
      if (autoSelectInMenu && json.category?.id) {
        setMenuForm((prev) => ({ ...prev, categoryId: json.category.id }));
        setInlineCategoryName("");
        setInlineCategoryOpen(false);
      } else {
        setNewCategoryForm({ name: "", sortOrder: "" });
        setCategoryFeedback(`Kategori "${json.category.name}" berhasil ditambahkan.`);
      }
    } catch {
      const msg = "Gangguan jaringan saat menambah kategori.";
      if (autoSelectInMenu) setMenuModalError(msg);
      else setCategoryError(msg);
    } finally {
      setCategoryBusy(false);
    }
  };

  const startEditCategory = (cat: CategoryAdmin) => {
    setEditingCategoryId(cat.id);
    setDeleteCategoryTarget(null);
    setCategoryError(null);
    setCategoryFeedback(null);
    setEditCategoryForm({
      name: cat.name,
      sortOrder: String(cat.sortOrder ?? 0),
    });
  };

  const saveCategoryEdit = async (catId: string) => {
    const trimmed = editCategoryForm.name.trim();
    if (!trimmed) {
      setCategoryError("Nama kategori tidak boleh kosong.");
      return;
    }
    setCategoryBusy(true);
    setCategoryError(null);
    setCategoryFeedback(null);
    try {
      const res = await fetch(`/api/categories/${catId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: trimmed,
          sortOrder: Number(editCategoryForm.sortOrder || 0),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setCategoryError(json.error ?? "Gagal memperbarui kategori.");
        return;
      }
      setEditingCategoryId(null);
      setCategoryFeedback(`Kategori "${json.category.name}" berhasil diperbarui.`);
      await loadAll();
    } catch {
      setCategoryError("Gangguan jaringan saat menyimpan perubahan kategori.");
    } finally {
      setCategoryBusy(false);
    }
  };

  const startDeleteCategory = (cat: CategoryAdmin) => {
    setEditingCategoryId(null);
    setCategoryError(null);
    setCategoryFeedback(null);
    const alternatives = categories.filter((c) => c.id !== cat.id);
    setDeleteCategoryTarget(cat);
    setReassignCategoryId(alternatives[0]?.id ?? "");
  };

  const confirmDeleteCategory = async () => {
    if (!deleteCategoryTarget) return;
    const countInCat =
      deleteCategoryTarget.menuCount ??
      menus.filter((m) => m.categoryId === deleteCategoryTarget.id).length;

    if (countInCat > 0 && !reassignCategoryId) {
      setCategoryError(
        "Pilih kategori tujuan pemindahan menu terlebih dahulu (atau buat kategori baru)."
      );
      return;
    }

    setCategoryBusy(true);
    setCategoryError(null);
    setCategoryFeedback(null);
    try {
      const res = await fetch(`/api/categories/${deleteCategoryTarget.id}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          countInCat > 0 ? { reassignToCategoryId: reassignCategoryId } : {}
        ),
      });
      const json = await res.json();
      if (!res.ok) {
        setCategoryError(json.error ?? "Gagal menghapus kategori.");
        return;
      }
      if (selectedMenuCategoryId === deleteCategoryTarget.id) {
        setSelectedMenuCategoryId("all");
      }
      setCategoryFeedback(
        countInCat > 0
          ? `Kategori "${deleteCategoryTarget.name}" dihapus dan ${countInCat} menu dipindahkan.`
          : `Kategori "${deleteCategoryTarget.name}" berhasil dihapus.`
      );
      setDeleteCategoryTarget(null);
      await loadAll();
    } catch {
      setCategoryError("Gangguan jaringan saat menghapus kategori.");
    } finally {
      setCategoryBusy(false);
    }
  };

  const toggleMenuAvailability = async (item: MenuItemAdmin) => {
    await fetch(`/api/menu/${item.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isAvailable: !item.isAvailable }),
    });
    loadAll();
  };

  const submitRestock = async () => {
    if (!restockTarget) return;
    const res = await fetch("/api/inventory", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "RESTOCK",
        ingredientId: restockTarget.id,
        delta: Number(restockDelta || 0),
        notes: restockNote,
      }),
    });
    if (res.ok) {
      setRestockTarget(null);
      await loadAll();
    }
  };

  const createIngredient = async () => {
    const res = await fetch("/api/inventory", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "CREATE",
        name: newIngForm.name,
        unit: newIngForm.unit,
        currentStock: Number(newIngForm.currentStock || 0),
        minStock: Number(newIngForm.minStock || 20),
        costPerUnit: Number(newIngForm.costPerUnit || 0),
      }),
    });
    if (res.ok) {
      setNewIngredientOpen(false);
      setNewIngForm({
        name: "",
        unit: "gram",
        currentStock: "100",
        minStock: "30",
        costPerUnit: "500",
      });
      await loadAll();
    }
  };

  const createTable = async () => {
    if (!newTableLabel.trim()) return;
    const res = await fetch("/api/tables", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "CREATE",
        label: newTableLabel.trim(),
        area: newTableArea,
      }),
    });
    if (res.ok) {
      setNewTableLabel("");
      await loadAll();
    }
  };

  const exportPaymentsCsv = () => {
    if (!dashboard) return;
    const headers = [
      "No Order",
      "Meja",
      "Metode",
      "Provider",
      "Ref ID",
      "Gross",
      "MDR",
      "Net",
      "Status",
      "Waktu",
    ];
    const rows = dashboard.recentPayments.map((p) => [
      p.orderNumber,
      p.tableNumber,
      p.paymentMethod,
      p.gatewayProvider ?? "",
      p.gatewayRefId ?? "",
      p.grossAmount,
      p.mdrFee,
      p.netAmount,
      p.status,
      p.createdAt,
    ]);
    const csv = [headers, ...rows].map((r) => r.join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `teras-rasa-audit-keuangan-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleLockScreen = async () => {
    setPairingModal(null);
    setRevealedDeviceSecret(null);
    await fetch("/api/auth/logout", { method: "POST" });
    router.push(`/gate?role=${staffSession.role}&next=/admin`);
    router.refresh();
  };

  const openPairingModal = async (deviceId: string) => {
    if (!isOwner) return;
    setPairingLoadingId(deviceId);
    setListenerFeedback(null);
    setCopiedPairingJson(false);
    try {
      const res = await fetch("/api/admin/listener-devices/pairing", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ deviceId }),
      });
      const data = await res.json();
      if (!res.ok || !data.pairingPayload) {
        setListenerFeedback(data.error ?? "Gagal memuat QR Pairing perangkat");
        return;
      }
      setPairingModal({
        deviceId: data.device?.deviceId ?? deviceId,
        deviceName: data.device?.deviceName ?? null,
        isActive: Boolean(data.device?.isActive),
        payloadJson: JSON.stringify(data.pairingPayload),
      });
    } catch {
      setListenerFeedback("Gagal menghubungi server untuk membuat QR Pairing");
    } finally {
      setPairingLoadingId(null);
    }
  };

  const closePairingModal = () => {
    setPairingModal(null);
    setCopiedPairingJson(false);
  };

  const copyPairingJson = async () => {
    if (
      !pairingModal?.payloadJson ||
      typeof navigator === "undefined" ||
      !navigator.clipboard
    ) {
      return;
    }
    await navigator.clipboard.writeText(pairingModal.payloadJson);
    setCopiedPairingJson(true);
    setTimeout(() => setCopiedPairingJson(false), 1800);
  };

  const registerListenerDevice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOwner || !newDeviceForm.deviceId.trim()) return;
    setListenerFeedback(null);
    const res = await fetch("/api/admin/listener-devices", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        deviceId: newDeviceForm.deviceId.trim(),
        deviceName: newDeviceForm.deviceName.trim() || undefined,
        merchantCode: newDeviceForm.merchantCode.trim() || undefined,
        secretKey: newDeviceForm.secretKey.trim() || undefined,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setListenerFeedback(data.error ?? "Gagal mendaftarkan perangkat");
      return;
    }
    setRevealedDeviceSecret({
      deviceId: data.device.deviceId,
      secretKey: data.device.secretKey,
    });
    setNewDeviceForm({
      deviceId: "",
      deviceName: "",
      merchantCode: "",
      secretKey: "",
    });
    setListenerFeedback(
      `Perangkat ${data.device.deviceId} aktif. Segera salin Secret Key di bawah.`
    );
    await loadAll();
  };

  const toggleListenerDevice = async (deviceId: string, nextActive: boolean) => {
    if (!isOwner) return;
    const res = await fetch("/api/admin/listener-devices", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ deviceId, isActive: nextActive }),
    });
    if (res.ok) {
      await loadAll();
    }
  };

  const rotateListenerSecret = async (deviceId: string) => {
    if (!isOwner) return;
    const res = await fetch("/api/admin/listener-devices", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ deviceId, rotateSecret: true }),
    });
    const data = await res.json();
    if (res.ok && data.device?.secretKey) {
      setRevealedDeviceSecret({
        deviceId: data.device.deviceId,
        secretKey: data.device.secretKey,
      });
      setListenerFeedback(
        `Secret Key baru untuk ${deviceId} berhasil dibuat.`
      );
      await loadAll();
    }
  };

  const copySecretValue = async (secretKey: string) => {
    if (typeof navigator === "undefined" || !navigator.clipboard) return;
    await navigator.clipboard.writeText(secretKey);
    setCopiedSecret(true);
    setTimeout(() => setCopiedSecret(false), 1800);
  };

  const handleMenuImageUpload = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setMenuImageBusy(true);
    setMenuModalError(null);
    try {
      const dataUrl = await compressImageFileToDataUrl(file, {
        maxDimension: 540,
        quality: 0.84,
      });
      setMenuForm((prev) => ({ ...prev, imageUrl: dataUrl }));
    } catch (err) {
      setMenuModalError(
        err instanceof Error
          ? err.message
          : "Gagal memproses gambar produk."
      );
    } finally {
      setMenuImageBusy(false);
    }
  };

  const handleMerchantQrisImageUpload = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !isOwner) return;
    setQrisConfigBusy(true);
    setQrisConfigError(null);
    setQrisConfigFeedback(null);
    setQrisDecodeInfo(null);
    try {
      const result = await decodeQrisFromImageFile(file);
      setQrisConfigDirty(true);
      if (result.decodedText && result.decodedText.startsWith("000201")) {
        setQrisConfigForm((prev) => ({
          ...prev,
          staticPayload: result.decodedText ?? "",
          imageUrl: "",
          merchantName:
            result.merchantNameHint &&
            (!prev.merchantName.trim() || prev.merchantName === "TERAS RASA")
              ? result.merchantNameHint
              : prev.merchantName,
        }));
        setQrisDecodeInfo(
          `Payload QRIS EMVCo berhasil dibaca otomatis (${result.decodedText.length} karakter).`
        );
      } else {
        setQrisConfigForm((prev) => ({
          ...prev,
          staticPayload: "",
          imageUrl: result.imageDataUrl,
        }));
        setQrisDecodeInfo(
          "Gambar QRIS tersimpan sebagai tampilan foto langsung untuk kasir & meja (auto-decode EMVCo tidak ditemukan)."
        );
      }
    } catch (err) {
      setQrisConfigError(
        err instanceof Error
          ? err.message
          : "Gagal membaca berkas gambar QRIS."
      );
    } finally {
      setQrisConfigBusy(false);
    }
  };

  const saveMerchantQrisConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOwner) return;
    setQrisConfigBusy(true);
    setQrisConfigError(null);
    setQrisConfigFeedback(null);
    try {
      const res = await fetch("/api/admin/qris-config", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          merchantName: qrisConfigForm.merchantName,
          nmid: qrisConfigForm.nmid,
          staticPayload: qrisConfigForm.staticPayload,
          imageUrl: qrisConfigForm.imageUrl,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setQrisConfigError(json.error ?? "Gagal menyimpan pengaturan QRIS.");
        return;
      }
      setQrisConfigDirty(false);
      setQrisDecodeInfo(null);
      setQrisConfigFeedback(
        "QRIS asli outlet berhasil disimpan dan langsung aktif di Kasir & Self-Order."
      );
      await loadAll();
    } catch {
      setQrisConfigError("Gangguan jaringan saat menyimpan pengaturan QRIS.");
    } finally {
      setQrisConfigBusy(false);
    }
  };

  const resetMerchantQrisConfig = async () => {
    if (!isOwner) return;
    setQrisConfigBusy(true);
    setQrisConfigError(null);
    setQrisConfigFeedback(null);
    setQrisDecodeInfo(null);
    try {
      const res = await fetch("/api/admin/qris-config", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          merchantName: "TERAS RASA",
          nmid: "",
          staticPayload: "",
          imageUrl: "",
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setQrisConfigError(json.error ?? "Gagal mereset QRIS outlet.");
        return;
      }
      setQrisConfigDirty(false);
      setQrisConfigForm({
        merchantName: "TERAS RASA",
        nmid: "",
        staticPayload: "",
        imageUrl: "",
      });
      setQrisConfigFeedback(
        "QRIS outlet dikembalikan ke mode bawaan / standee kasir."
      );
      await loadAll();
    } catch {
      setQrisConfigError("Gangguan jaringan saat mereset QRIS.");
    } finally {
      setQrisConfigBusy(false);
    }
  };

  const handleVoidOrder = async (orderId: string, orderNumber: string) => {
    if (!isOwner) return;
    const reason = window.prompt(
      `Masukkan alasan Void / Refund untuk pesanan ${orderNumber}:`,
      "Koreksi transaksi oleh Owner"
    );
    if (reason === null) return;
    await fetch(`/api/orders/${orderId}/void`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason }),
    });
    await loadAll();
  };

  const navItems: Array<{ id: AdminTab; label: string; icon: typeof Home }> = [
    { id: "dashboard", label: "Dashboard", icon: Home },
    { id: "menu", label: "Menu & Resep", icon: Utensils },
    { id: "inventory", label: "Stok Bahan", icon: Package },
    {
      id: "finance",
      label: isOwner ? "Audit QRIS & Keuangan" : "Laporan Harian",
      icon: BookOpen,
    },
    { id: "tables", label: "Meja & QR", icon: QrCode },
    ...(isOwner
      ? [{ id: "users" as const, label: "User & PIN Staf", icon: UserCog }]
      : []),
  ];

  return (
    <div className="flex min-h-screen flex-col bg-[#F5EFE6] text-[#3B281E] lg:flex-row">
      {/* Dark Roasted Coffee Sidebar with Corner Ornaments (UI Reference 2) */}
      <aside className="relative flex w-full shrink-0 flex-col justify-between bg-[#3B281E] p-5 text-[#FAF6F0] lg:w-64 print:hidden">
        <div>
          <div className="flex items-center justify-between border-b border-[#B0894C]/30 pb-4">
            <div>
              <h1 className="font-editorial text-2xl font-bold tracking-[0.14em]">
                TERAS RASA
              </h1>
              <p className="text-[10px] tracking-[0.2em] text-[#D9C096] uppercase">
                Warisan Nusantara
              </p>
            </div>
            <Link
              href="/"
              className="rounded-lg border border-[#B0894C]/40 p-1.5 text-[#D9C096] hover:bg-[#4A3327]"
              title="Kembali ke Portal"
            >
              <ArrowLeft className="h-4 w-4" />
            </Link>
          </div>

          <nav className="relative mt-5 space-y-1.5 rounded-xl border border-[#B0894C]/25 p-2.5">
            <CornerOrnaments size={12} opacity={0.5} />
            {navItems.map((nav) => {
              const Icon = nav.icon;
              const active = activeTab === nav.id;
              return (
                <button
                  key={nav.id}
                  type="button"
                  onClick={() => setActiveTab(nav.id)}
                  className={`flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-left text-sm font-medium transition ${
                    active
                      ? "bg-[#B0894C] font-semibold text-[#FAF6F0] shadow-xs"
                      : "text-[#E6D5BA] hover:bg-[#4A3327]"
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  {nav.label}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="mt-6 space-y-2 border-t border-[#B0894C]/25 pt-4 text-xs text-[#D9C096]">
          <div className="flex items-center justify-between gap-2 font-semibold text-[#FAF6F0]">
            <span>{staffSession.name}</span>
            <span className="rounded-full bg-[#B0894C] px-2 py-0.5 text-[10px] font-bold text-[#FAF6F0]">
              {staffSession.role}
            </span>
          </div>
          <div className="flex items-center gap-1.5 text-[11px] opacity-85">
            <ShieldCheck className="h-3.5 w-3.5 text-[#B0894C]" />
            {isOwner ? "Akses Penuh Audit & Staf" : "Akses Operasional Manager"}
          </div>
          <button
            type="button"
            onClick={handleLockScreen}
            className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-[#B0894C]/50 bg-[#4A3327] py-1.5 font-semibold text-[#FAF6F0] hover:bg-[#5b4031]"
          >
            <Lock className="h-3.5 w-3.5 text-[#B0894C]" />
            Kunci Layar / Keluar
          </button>
          {isOwner ? (
            <div className="flex gap-2 pt-1">
              <Link
                href="/pos"
                className="flex-1 rounded-lg border border-[#B0894C]/50 py-1.5 text-center font-semibold text-[#FAF6F0] hover:bg-[#4A3327]"
              >
                POS
              </Link>
              <Link
                href="/kds"
                className="flex-1 rounded-lg border border-[#B0894C]/50 py-1.5 text-center font-semibold text-[#FAF6F0] hover:bg-[#4A3327]"
              >
                KDS
              </Link>
            </div>
          ) : null}
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 p-5 sm:p-7">
        {/* Top Header */}
        <header className="flex flex-wrap items-center justify-between gap-4 pb-5 print:hidden">
          <div>
            <h2 className="font-editorial text-2xl font-bold sm:text-3xl">
              Dashboard {isOwner ? "Owner" : "Manager"}
            </h2>
            <p className="text-xs text-[#6C5547]">
              {formatDateId(new Date())} · Pantau performa operasional &amp;
              rekonsiliasi keuangan
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {activeTab !== "dashboard" ? (
              <button
                type="button"
                onClick={() => setActiveTab("dashboard")}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#B0894C]/60 bg-[#FAF6F0] px-3 py-2 text-xs font-bold text-[#936F37] hover:border-[#3B281E]"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                {isOwner ? "Kembali ke Dashboard Owner" : "Kembali ke Dashboard"}
              </button>
            ) : null}
            {isOwner ? (
              <div className="flex items-center gap-2">
                <Link
                  href="/pos"
                  className="rounded-xl border border-[#3B281E] bg-[#FAF6F0] px-3 py-2 text-xs font-bold text-[#3B281E] hover:bg-[#EFE4D4]"
                >
                  Kasir (POS) →
                </Link>
                <Link
                  href="/kds"
                  className="rounded-xl border border-[#B0894C] bg-[#3B281E] px-3 py-2 text-xs font-bold text-[#FAF6F0] hover:bg-[#2a1c14]"
                >
                  Kitchen (KDS) →
                </Link>
              </div>
            ) : null}
            <div className="flex items-center gap-2 rounded-xl border border-[#E5D9C7] bg-[#FAF6F0] px-3 py-2 text-xs">
              <Calendar className="h-4 w-4 text-[#B0894C]" />
              <input
                type="date"
                aria-label="Filter tanggal laporan"
                value={dateFilter}
                onChange={(e) => setDateFilter(e.target.value)}
                className="bg-transparent font-medium focus:outline-none"
              />
            </div>
            {dateFilter ? (
              <button
                type="button"
                onClick={() => setDateFilter("")}
                className="rounded-xl border border-[#E5D9C7] bg-[#FAF6F0] px-3 py-2 text-xs font-semibold hover:border-[#B0894C]"
              >
                Reset
              </button>
            ) : null}
          </div>
        </header>

        {/* TAB 1: DASHBOARD (UI Reference 2) */}
        {activeTab === "dashboard" && dashboard ? (
          <div className="space-y-5">
            {/* 4 Ornamental KPI Cards */}
            <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <div className="card-heritage relative p-5">
                <CornerOrnaments size={14} opacity={0.55} />
                <div className="flex items-center gap-2 text-xs font-semibold text-[#6C5547]">
                  <Receipt className="h-4 w-4 text-[#B0894C]" />
                  Pendapatan Hari Ini
                </div>
                <div className="tabular-nums mt-2 text-2xl font-extrabold text-[#3B281E]">
                  {formatRupiah(dashboard.kpis.totalRevenue)}
                </div>
                <div className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-[#2E6F40]">
                  <TrendingUp className="h-3.5 w-3.5" />
                  Terkumpul dari transaksi lunas
                </div>
              </div>

              <div className="card-heritage relative p-5">
                <CornerOrnaments size={14} opacity={0.55} />
                <div className="flex items-center gap-2 text-xs font-semibold text-[#6C5547]">
                  <BarChart3 className="h-4 w-4 text-[#B0894C]" />
                  Total Transaksi
                </div>
                <div className="tabular-nums mt-2 text-2xl font-extrabold text-[#3B281E]">
                  {dashboard.kpis.totalTransactions} Transaksi
                </div>
                <div className="mt-1 text-xs text-[#6C5547]">
                  POS Kasir &amp; Self-Order QR
                </div>
              </div>

              <div className="card-heritage relative p-5">
                <CornerOrnaments size={14} opacity={0.55} />
                <div className="flex items-center gap-2 text-xs font-semibold text-[#6C5547]">
                  <Receipt className="h-4 w-4 text-[#B0894C]" />
                  Rata-rata Order
                </div>
                <div className="tabular-nums mt-2 text-2xl font-extrabold text-[#3B281E]">
                  {formatRupiah(dashboard.kpis.avgOrderValue)}
                </div>
                <div className="mt-1 text-xs text-[#6C5547]">
                  Termasuk PPN 11%
                </div>
              </div>

              <div className="card-heritage relative p-5">
                <CornerOrnaments size={14} opacity={0.55} />
                <div className="flex items-center gap-2 text-xs font-semibold text-[#6C5547]">
                  <TrendingDown className="h-4 w-4 text-[#B83A2D]" />
                  Stok Menipis
                </div>
                <div className="tabular-nums mt-2 text-2xl font-extrabold text-[#B83A2D]">
                  {dashboard.kpis.lowStockCount} Bahan
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab("inventory")}
                  className="mt-1 text-xs font-semibold text-[#B0894C] hover:underline"
                >
                  Lihat &amp; Restock →
                </button>
              </div>
            </section>

            {/* Middle Row: Hourly Sales Bar Chart + Top 5 Best Sellers */}
            <section className="grid grid-cols-1 gap-5 xl:grid-cols-12">
              <div className="card-heritage p-5 xl:col-span-7">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-editorial text-xl font-bold">
                    Penjualan Tiap Jam
                  </h3>
                  <div className="flex items-center gap-4 text-xs">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2.5 w-2.5 rounded-xs bg-[#3B281E]" />
                      Tunai &amp; Debit
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2.5 w-2.5 rounded-xs bg-[#B0894C]" />
                      QRIS Terverifikasi
                    </span>
                  </div>
                </div>

                <div className="mt-5 flex h-56 items-end gap-2 border-b border-[#E5D9C7] pb-2">
                  {dashboard.hourlySales.map((bucket) => {
                    const cashPct = Math.round(
                      (bucket.cashDebit / maxHourlyVal) * 100
                    );
                    const qrisPct = Math.round(
                      (bucket.qris / maxHourlyVal) * 100
                    );
                    return (
                      <div
                        key={bucket.hour}
                        className="flex flex-1 flex-col items-center gap-1"
                        title={`${bucket.label} — Tunai/Debit: ${formatRupiah(
                          bucket.cashDebit
                        )} | QRIS: ${formatRupiah(bucket.qris)}`}
                      >
                        <div className="flex h-44 w-full items-end justify-center gap-1">
                          <div
                            className="w-2.5 rounded-t-sm bg-[#3B281E] transition-all sm:w-3"
                            style={{
                              height: `${Math.max(bucket.cashDebit > 0 ? 8 : 2, cashPct)}%`,
                            }}
                          />
                          <div
                            className="w-2.5 rounded-t-sm bg-[#B0894C] transition-all sm:w-3"
                            style={{
                              height: `${Math.max(bucket.qris > 0 ? 8 : 2, qrisPct)}%`,
                            }}
                          />
                        </div>
                        <span className="tabular-nums text-[10px] text-[#6C5547]">
                          {String(bucket.hour).padStart(2, "0")}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="card-heritage p-5 xl:col-span-5">
                <h3 className="font-editorial text-xl font-bold">
                  Menu Terlaris
                </h3>
                <div className="mt-3 space-y-3">
                  {dashboard.topMenus.length === 0 ? (
                    <p className="py-8 text-center text-xs text-[#6C5547]">
                      Belum ada data penjualan pada tanggal ini.
                    </p>
                  ) : (
                    dashboard.topMenus.map((item) => (
                      <div
                        key={item.name}
                        className="flex items-center justify-between gap-3 rounded-xl border border-[#E5D9C7]/75 bg-[#F5EFE6]/50 p-2.5"
                      >
                        <div className="flex items-center gap-3">
                          <img
                            src={item.imageUrl}
                            alt={item.name}
                            className="h-11 w-11 rounded-lg object-cover"
                          />
                          <div>
                            <div className="text-sm font-semibold">
                              {item.name}
                            </div>
                            <div className="tabular-nums text-xs text-[#6C5547]">
                              {item.quantity} terjual
                            </div>
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="text-[10px] text-[#6C5547] uppercase">
                            Revenue
                          </div>
                          <div className="tabular-nums text-sm font-bold text-[#3B281E]">
                            {formatRupiah(item.revenue)}
                          </div>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </section>

            {/* Bottom Row: Low Stock Warning Table */}
            <section className="card-heritage p-5">
              <h3 className="font-editorial text-xl font-bold">
                Peringatan Stok Bahan Baku
              </h3>
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-[#E5D9C7] bg-[#F5EFE6] text-xs font-bold text-[#6C5547]">
                      <th className="rounded-l-lg px-4 py-2.5">Bahan Baku</th>
                      <th className="px-4 py-2.5">Sisa Stok</th>
                      <th className="px-4 py-2.5">Batas Minimal</th>
                      <th className="px-4 py-2.5">Status</th>
                      <th className="rounded-r-lg px-4 py-2.5 text-right">
                        Aksi
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5D9C7]">
                    {dashboard.lowStockIngredients.length === 0 ? (
                      <tr>
                        <td
                          colSpan={5}
                          className="px-4 py-6 text-center text-xs text-[#2E6F40]"
                        >
                          Seluruh stok bahan baku berada pada level aman.
                        </td>
                      </tr>
                    ) : (
                      dashboard.lowStockIngredients.map((ing) => (
                        <tr key={ing.id}>
                          <td className="px-4 py-3 font-semibold">{ing.name}</td>
                          <td className="tabular-nums px-4 py-3">
                            {ing.currentStock} {ing.unit}
                          </td>
                          <td className="tabular-nums px-4 py-3 text-[#6C5547]">
                            {ing.minStock} {ing.unit}
                          </td>
                          <td className="px-4 py-3">
                            <span
                              className={`rounded-full px-3 py-1 text-xs font-bold ${
                                ing.status === "HABIS"
                                  ? "bg-[#B83A2D]/15 text-[#B83A2D]"
                                  : "bg-[#C87D28]/15 text-[#C87D28]"
                              }`}
                            >
                              {ing.status === "HABIS" ? "Habis" : "Hampir Habis"}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-right">
                            <button
                              type="button"
                              onClick={() => {
                                setRestockTarget({
                                  ...ing,
                                  costPerUnit: 0,
                                });
                                setRestockDelta("50");
                              }}
                              className="rounded-lg border border-[#E5D9C7] bg-[#F5EFE6] px-3 py-1 text-xs font-semibold hover:border-[#B0894C]"
                            >
                              Restock
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        ) : null}

        {/* TAB 2: MENU, KATEGORI & RESEP */}
        {activeTab === "menu" ? (
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-editorial text-2xl font-bold">
                  Manajemen Menu, Kategori &amp; Resep
                </h3>
                <p className="text-xs text-[#6C5547]">
                  Setiap penjualan terbayar otomatis memotong stok bahan sesuai
                  resep di bawah ini.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={openCategoryManagerModal}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#3B281E] bg-[#FAF6F0] px-3.5 py-2 text-xs font-bold text-[#3B281E] hover:bg-[#EFE4D4]"
                >
                  <Tags className="h-4 w-4 text-[#B0894C]" />
                  Kelola Kategori ({categories.length})
                </button>
                <button
                  type="button"
                  onClick={openNewMenuModal}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#B0894C] px-4 py-2 text-xs font-bold text-[#FAF6F0] hover:bg-[#936F37]"
                >
                  <Plus className="h-4 w-4" />
                  Tambah Menu Baru
                </button>
              </div>
            </div>

            {/* Category filter bar & menu search */}
            <div className="card-heritage flex flex-col gap-3 p-3.5 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setSelectedMenuCategoryId("all")}
                  className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                    selectedMenuCategoryId === "all"
                      ? "bg-[#3B281E] text-[#FAF6F0]"
                      : "border border-[#E5D9C7] bg-[#F5EFE6] text-[#3B281E] hover:border-[#B0894C]"
                  }`}
                >
                  Semua ({menus.length})
                </button>
                {categories.map((cat) => {
                  const catCount =
                    cat.menuCount ??
                    menus.filter((m) => m.categoryId === cat.id).length;
                  const active = selectedMenuCategoryId === cat.id;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setSelectedMenuCategoryId(cat.id)}
                      className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                        active
                          ? "bg-[#B0894C] text-[#FAF6F0]"
                          : "border border-[#E5D9C7] bg-[#F5EFE6] text-[#3B281E] hover:border-[#B0894C]"
                      }`}
                    >
                      {cat.name} ({catCount})
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={openCategoryManagerModal}
                  className="inline-flex items-center gap-1 rounded-full border border-dashed border-[#B0894C] px-2.5 py-1 text-[11px] font-semibold text-[#936F37] hover:bg-[#F5EFE6]"
                >
                  <Plus className="h-3 w-3" /> Kategori
                </button>
              </div>

              <div className="relative w-full sm:w-60">
                <Search className="absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[#6C5547]" />
                <input
                  type="text"
                  value={menuSearchQuery}
                  onChange={(e) => setMenuSearchQuery(e.target.value)}
                  placeholder="Cari nama menu..."
                  className="w-full rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] py-1.5 pr-3 pl-8 text-xs focus:border-[#B0894C] focus:outline-none"
                />
              </div>
            </div>

            {filteredMenus.length === 0 ? (
              <div className="card-heritage p-8 text-center text-xs text-[#6C5547]">
                Belum ada menu pada kategori atau pencarian ini.
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                {filteredMenus.map((item) => (
                  <div
                    key={item.id}
                    className="card-heritage flex flex-col justify-between p-4"
                  >
                    <div>
                      <div className="flex items-start gap-3">
                        <img
                          src={item.imageUrl}
                          alt={item.name}
                          className="h-16 w-16 rounded-xl bg-[#F5EFE6] object-cover"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate text-[11px] font-bold text-[#B0894C] uppercase">
                              {item.categoryName} · {item.prepStation}
                            </span>
                            <button
                              type="button"
                              onClick={() => toggleMenuAvailability(item)}
                              className={`shrink-0 rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                                item.isAvailable
                                  ? "bg-[#2E6F40]/15 text-[#2E6F40]"
                                  : "bg-[#B83A2D]/15 text-[#B83A2D]"
                              }`}
                            >
                              {item.isAvailable ? "Tersedia" : "Habis"}
                            </button>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <h4 className="font-editorial truncate text-lg font-bold">
                              {item.name}
                            </h4>
                            {item.isFavorite ? (
                              <Star className="h-3.5 w-3.5 shrink-0 fill-[#B0894C] text-[#B0894C]" />
                            ) : null}
                          </div>
                          <div className="tabular-nums text-sm font-bold">
                            {formatRupiah(item.price)}
                          </div>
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
                                  {r.quantityNeeded} {r.unit}
                                </strong>
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="mt-3 flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => openEditMenuModal(item)}
                        className="rounded-lg border border-[#E5D9C7] bg-[#F5EFE6] px-3 py-1.5 text-xs font-semibold hover:border-[#B0894C]"
                      >
                        Edit Menu &amp; Resep
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        ) : null}

        {/* TAB 3: STOK BAHAN */}
        {activeTab === "inventory" ? (
          <section className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-editorial text-2xl font-bold">
                  Inventaris &amp; Pergerakan Stok Bahan Baku
                </h3>
                <p className="text-xs text-[#6C5547]">
                  Pemotongan otomatis saat pesanan terbayar + pencatatan restock
                  masuk.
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

            <div className="card-heritage overflow-x-auto p-4">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-[#E5D9C7] bg-[#F5EFE6] text-xs font-bold text-[#6C5547]">
                    <th className="px-4 py-2.5">Nama Bahan</th>
                    <th className="px-4 py-2.5">Stok Saat Ini</th>
                    <th className="px-4 py-2.5">Minimal</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5 text-right">Restock</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5D9C7]">
                  {ingredients.map((ing) => (
                    <tr key={ing.id}>
                      <td className="px-4 py-2.5 font-semibold">{ing.name}</td>
                      <td className="tabular-nums px-4 py-2.5 font-bold">
                        {ing.currentStock} {ing.unit}
                      </td>
                      <td className="tabular-nums px-4 py-2.5 text-[#6C5547]">
                        {ing.minStock} {ing.unit}
                      </td>
                      <td className="px-4 py-2.5">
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
                      <td className="px-4 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => {
                            setRestockTarget(ing);
                            setRestockDelta("50");
                          }}
                          className="rounded-lg bg-[#3B281E] px-3 py-1 text-xs font-semibold text-[#FAF6F0] hover:bg-[#2a1c14]"
                        >
                          + Restock
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="card-heritage p-5">
              <h4 className="font-editorial text-xl font-bold">
                Riwayat Mutasi Stok Terbaru
              </h4>
              <div className="mt-3 max-h-72 overflow-y-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#E5D9C7] text-[#6C5547]">
                      <th className="py-2">Waktu</th>
                      <th className="py-2">Bahan</th>
                      <th className="py-2">Tipe</th>
                      <th className="py-2">Perubahan</th>
                      <th className="py-2">Saldo Akhir</th>
                      <th className="py-2">Keterangan</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5D9C7]/60">
                    {movements.map((mv) => (
                      <tr key={mv.id}>
                        <td className="tabular-nums py-2">
                          {formatTimeShort(mv.createdAt)}
                        </td>
                        <td className="py-2 font-semibold">
                          {mv.ingredientName}
                        </td>
                        <td className="py-2">{mv.movementType}</td>
                        <td
                          className={`tabular-nums py-2 font-bold ${
                            mv.delta >= 0 ? "text-[#2E6F40]" : "text-[#B83A2D]"
                          }`}
                        >
                          {mv.delta >= 0 ? `+${mv.delta}` : mv.delta} {mv.unit}
                        </td>
                        <td className="tabular-nums py-2">
                          {mv.balanceAfter} {mv.unit}
                        </td>
                        <td className="py-2 text-[#6C5547]">{mv.notes}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        ) : null}

        {/* TAB 4: LAPORAN KEUANGAN & AUDIT QRIS ZERO-DISCREPANCY */}
        {activeTab === "finance" && dashboard ? (
          <section className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-editorial text-2xl font-bold">
                  Audit Keuangan QRIS &amp; Rekonsiliasi Shift
                </h3>
                <p className="text-xs text-[#6C5547]">
                  Catatan transaksi <em>append-only</em> (immutable) dengan
                  rincian MDR dan selisih kas laci.
                </p>
              </div>
              <button
                type="button"
                onClick={exportPaymentsCsv}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#3B281E] px-4 py-2 text-xs font-bold text-[#FAF6F0] hover:bg-[#2a1c14]"
              >
                <Download className="h-4 w-4" />
                Ekspor CSV Audit
              </button>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <div className="card-heritage p-4">
                <div className="text-xs text-[#6C5547]">Kas Tunai Lunas</div>
                <div className="tabular-nums mt-1 text-xl font-bold">
                  {formatRupiah(dashboard.financialSummary.totalCashGross)}
                </div>
              </div>
              <div className="card-heritage p-4">
                <div className="text-xs text-[#6C5547]">
                  QRIS Terverifikasi (Gross)
                </div>
                <div className="tabular-nums mt-1 text-xl font-bold text-[#2E6F40]">
                  {formatRupiah(dashboard.financialSummary.totalQrisGross)}
                </div>
              </div>
              <div className="card-heritage p-4">
                <div className="text-xs text-[#6C5547]">
                  Biaya MDR QRIS (0,7%)
                </div>
                <div className="tabular-nums mt-1 text-xl font-bold text-[#C87D28]">
                  {formatRupiah(dashboard.financialSummary.totalQrisMdr)}
                </div>
              </div>
              <div className="card-heritage p-4">
                <div className="text-xs text-[#6C5547]">
                  Net Settlement QRIS
                </div>
                <div className="tabular-nums mt-1 text-xl font-bold text-[#3B281E]">
                  {formatRupiah(dashboard.financialSummary.totalQrisNet)}
                </div>
              </div>
            </div>

            {isOwner ? (
              <>
                {/* Owner-only Real Merchant QRIS Configuration */}
                <div className="card-heritage-brass space-y-4 p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <QrCode className="h-5 w-5 text-[#936F37]" />
                      <div>
                        <h4 className="font-editorial text-xl font-bold">
                          QRIS Asli Outlet (Kasir &amp; Self-Order Meja)
                        </h4>
                        <p className="text-xs text-[#6C5547]">
                          Unggah foto/gambar QRIS merchant asli atau tempel string payload EMVCo (<code>000201...</code>) agar Kasir dan Self-Order menampilkan QRIS resmi Teras Rasa.
                        </p>
                      </div>
                    </div>
                    <span
                      className={`rounded-full px-3 py-1 text-[11px] font-bold ${
                        qrisConfigMeta?.hasConfiguredQris
                          ? "bg-[#2E6F40]/15 text-[#2E6F40]"
                          : "bg-[#E5D9C7] text-[#6C5547]"
                      }`}
                    >
                      {qrisConfigMeta?.mode === "EMVCO_QRIS_ACTIVE"
                        ? "AKTIF · QRIS EMVCo"
                        : qrisConfigMeta?.mode === "IMAGE_QRIS_ACTIVE"
                          ? "AKTIF · GAMBAR QRIS"
                          : "MODE STANDEE KASIR"}
                    </span>
                  </div>

                  <form
                    onSubmit={saveMerchantQrisConfig}
                    className="grid gap-5 lg:grid-cols-[1fr_220px]"
                  >
                    <div className="space-y-3 text-xs">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[#3B281E] px-3.5 py-2 text-xs font-bold text-[#FAF6F0] hover:bg-[#2a1c14]">
                          <Upload className="h-3.5 w-3.5 text-[#D9C096]" />
                          {qrisConfigBusy
                            ? "Memproses..."
                            : "Upload Gambar / Screenshot QRIS"}
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp"
                            onChange={handleMerchantQrisImageUpload}
                            className="sr-only"
                          />
                        </label>
                        {qrisConfigForm.staticPayload.trim() ||
                        qrisConfigForm.imageUrl.trim() ? (
                          <button
                            type="button"
                            disabled={qrisConfigBusy}
                            onClick={resetMerchantQrisConfig}
                            className="rounded-xl border border-[#B83A2D]/40 px-3 py-2 text-xs font-semibold text-[#B83A2D] hover:bg-[#B83A2D]/10 disabled:opacity-50"
                          >
                            Reset QRIS
                          </button>
                        ) : null}
                      </div>

                      {qrisDecodeInfo ? (
                        <div className="rounded-xl border border-[#2E6F40]/35 bg-[#2E6F40]/10 px-3 py-2 text-[11px] font-medium text-[#2E6F40]">
                          {qrisDecodeInfo}
                        </div>
                      ) : null}

                      <div className="grid gap-3 sm:grid-cols-2">
                        <div>
                          <label className="font-semibold text-[#3B281E]">
                            Nama Merchant QRIS
                          </label>
                          <input
                            type="text"
                            value={qrisConfigForm.merchantName}
                            onChange={(e) => {
                              setQrisConfigDirty(true);
                              setQrisConfigForm((prev) => ({
                                ...prev,
                                merchantName: e.target.value,
                              }));
                            }}
                            placeholder="Contoh: TERAS RASA CAFE"
                            className="mt-1 w-full rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] px-3 py-2 text-xs font-semibold text-[#3B281E]"
                          />
                        </div>
                        <div>
                          <label className="font-semibold text-[#3B281E]">
                            NMID Merchant (Opsional)
                          </label>
                          <input
                            type="text"
                            value={qrisConfigForm.nmid}
                            onChange={(e) => {
                              setQrisConfigDirty(true);
                              setQrisConfigForm((prev) => ({
                                ...prev,
                                nmid: e.target.value,
                              }));
                            }}
                            placeholder="Contoh: ID1024xxxxxxxxx"
                            className="mt-1 w-full rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] px-3 py-2 font-mono text-xs text-[#3B281E]"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="font-semibold text-[#3B281E]">
                          String Payload QRIS EMVCo (<code>000201...</code>)
                        </label>
                        <textarea
                          rows={3}
                          value={qrisConfigForm.staticPayload}
                          onChange={(e) => {
                            setQrisConfigDirty(true);
                            setQrisConfigForm((prev) => ({
                              ...prev,
                              staticPayload: e.target.value,
                            }));
                          }}
                          placeholder="Tempel string QRIS 000201... di sini atau unggah gambar QRIS di atas agar terisi otomatis"
                          className="mt-1 w-full rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] px-3 py-2 font-mono text-[11px] text-[#3B281E]"
                        />
                      </div>

                      {qrisConfigError ? (
                        <div className="rounded-xl border border-[#B83A2D]/35 bg-[#B83A2D]/10 px-3 py-2 font-semibold text-[#B83A2D]">
                          {qrisConfigError}
                        </div>
                      ) : null}
                      {qrisConfigFeedback ? (
                        <div className="rounded-xl border border-[#2E6F40]/35 bg-[#2E6F40]/10 px-3 py-2 font-semibold text-[#2E6F40]">
                          {qrisConfigFeedback}
                        </div>
                      ) : null}

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <span className="text-[11px] text-[#6C5547]">
                          {qrisConfigMeta?.updatedAt
                            ? `Terakhir diperbarui: ${formatDateId(qrisConfigMeta.updatedAt)} ${formatTimeShort(qrisConfigMeta.updatedAt)}`
                            : "Belum disimpan ke database."}
                        </span>
                        <button
                          type="submit"
                          disabled={qrisConfigBusy}
                          className="btn-brass rounded-xl px-4 py-2 text-xs font-bold disabled:opacity-50"
                        >
                          {qrisConfigBusy ? "Menyimpan..." : "Simpan QRIS Outlet"}
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-col items-center justify-center rounded-2xl border border-[#E5D9C7] bg-[#FAF6F0] p-4 text-center">
                      <div className="mb-2 text-[11px] font-bold tracking-wide text-[#936F37] uppercase">
                        Pratinjau QRIS Kasir
                      </div>
                      {qrisConfigForm.staticPayload.trim() ||
                      qrisConfigForm.imageUrl.trim() ? (
                        <QrCodeCanvas
                          value={
                            qrisConfigForm.staticPayload.trim() ||
                            qrisConfigForm.imageUrl.trim()
                          }
                          size={168}
                          alt={`Pratinjau QRIS ${qrisConfigForm.merchantName || "Teras Rasa"}`}
                        />
                      ) : (
                        <div className="flex h-[168px] w-[168px] flex-col items-center justify-center rounded-xl border border-dashed border-[#B0894C]/50 bg-[#F5EFE6] px-3 text-[11px] text-[#6C5547]">
                          <QrCode className="mb-1.5 h-7 w-7 text-[#B0894C]" />
                          Belum ada QRIS tersimpan
                        </div>
                      )}
                      <div className="mt-2 truncate text-xs font-bold text-[#3B281E]">
                        {qrisConfigForm.merchantName || "TERAS RASA"}
                      </div>
                      {qrisConfigForm.nmid ? (
                        <div className="font-mono text-[10px] text-[#6C5547]">
                          {qrisConfigForm.nmid}
                        </div>
                      ) : null}
                    </div>
                  </form>
                </div>

                {/* Owner-only Android QRIS Listener Bridge Devices & Logs */}
                <div className="card-heritage-brass space-y-4 p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Smartphone className="h-5 w-5 text-[#936F37]" />
                      <div>
                        <h4 className="font-editorial text-xl font-bold">
                          Teras Rasa QRIS Listener (Owner · v0.1)
                        </h4>
                        <p className="text-xs text-[#6C5547]">
                          Jalur verifikasi pembayaran QRIS utama via notifikasi perangkat Android terdaftar (tanpa payment gateway pihak ketiga).
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {listenerSystemConfig ? (
                        <span
                          className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                            listenerSystemConfig.databaseMode === "EXTERNAL_POSTGRES"
                              ? "bg-[#2E6F40]/15 text-[#2E6F40]"
                              : "bg-[#C87D28]/15 text-[#936F37]"
                          }`}
                        >
                          DB: {listenerSystemConfig.databaseMode}
                        </span>
                      ) : null}
                      <span className="rounded-full bg-[#3B281E] px-3 py-1 text-xs font-bold text-[#FAF6F0]">
                        {listenerDevices.filter((d) => d.isActive).length} Device Aktif
                      </span>
                    </div>
                  </div>

                  {listenerSystemConfig ? (
                    <div className="flex flex-wrap gap-2 text-[11px]">
                      <span className="rounded-full bg-[#E5D9C7]/70 px-2.5 py-1 font-semibold text-[#3B281E]">
                        Tagihan QRIS Pending: {listenerSystemConfig.pendingQrisCount}
                      </span>
                      <span
                        className={`rounded-full px-2.5 py-1 font-semibold ${
                          listenerSystemConfig.hasStaticQrisPayload
                            ? "bg-[#2E6F40]/15 text-[#2E6F40]"
                            : "bg-[#E5D9C7]/70 text-[#6C5547]"
                        }`}
                      >
                        QRIS Static Display:{" "}
                        {listenerSystemConfig.hasStaticQrisPayload
                          ? "TERKONFIGURASI"
                          : "STAND KASIR / MEJA"}
                      </span>
                      <span
                        className={`rounded-full px-2.5 py-1 font-mono ${
                          listenerSystemConfig.hasDatabaseUrl
                            ? "bg-[#2E6F40]/15 text-[#2E6F40]"
                            : "bg-[#E5D9C7]/70 text-[#6C5547]"
                        }`}
                      >
                        DATABASE_URL:{" "}
                        {listenerSystemConfig.hasDatabaseUrl ? "TERISI" : "LOKAL"}
                      </span>
                      <span
                        className={`rounded-full px-2.5 py-1 font-mono ${
                          listenerSystemConfig.hasSessionSecret
                            ? "bg-[#2E6F40]/15 text-[#2E6F40]"
                            : "bg-[#E5D9C7]/70 text-[#6C5547]"
                        }`}
                      >
                        AUTH_SESSION_SECRET:{" "}
                        {listenerSystemConfig.hasSessionSecret
                          ? "TERISI"
                          : "DEFAULT"}
                      </span>
                    </div>
                  ) : null}

                  <div className="rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] p-3 text-xs">
                    <div className="font-semibold text-[#6C5547]">
                      Endpoint Receiver Sinyal (POST JSON + HMAC-SHA256):
                    </div>
                    <code className="mt-0.5 block font-mono text-xs font-bold text-[#3B281E]">
                      {listenerSystemConfig?.qrisSignalEndpoint ??
                        `${originUrl}/api/payments/qris-signal`}
                    </code>
                    <p className="mt-1 text-[11px] text-[#6C5547]">
                      Header wajib: <code>X-Device-ID</code>, <code>X-Timestamp</code> (±300 detik), <code>X-Signature</code> (HMAC-SHA256 atas <code>{`\${timestamp}.\${rawBody}`}</code>).
                    </p>
                  </div>

                  {revealedDeviceSecret ? (
                    <div className="rounded-xl border border-[#2E6F40]/40 bg-[#2E6F40]/10 p-3 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold text-[#2E6F40]">
                          Secret Key untuk {revealedDeviceSecret.deviceId} (simpan di aplikasi Android):
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            copySecretValue(revealedDeviceSecret.secretKey)
                          }
                          className="inline-flex items-center gap-1 rounded-lg bg-[#2E6F40] px-2.5 py-1 text-[11px] font-bold text-white"
                        >
                          {copiedSecret ? (
                            <>
                              <Check className="h-3.5 w-3.5" /> Tersalin
                            </>
                          ) : (
                            <>
                              <Copy className="h-3.5 w-3.5" /> Salin Secret
                            </>
                          )}
                        </button>
                      </div>
                      <code className="mt-1.5 block break-all rounded bg-white/80 px-2.5 py-1.5 font-mono text-xs text-[#3B281E]">
                        {revealedDeviceSecret.secretKey}
                      </code>
                    </div>
                  ) : null}

                  {listenerFeedback ? (
                    <p className="text-xs font-semibold text-[#936F37]">
                      {listenerFeedback}
                    </p>
                  ) : null}

                  <form
                    onSubmit={registerListenerDevice}
                    className="grid gap-2 sm:grid-cols-5"
                  >
                    <input
                      type="text"
                      required
                      placeholder="Device ID (cth: hp-kasir-01)"
                      value={newDeviceForm.deviceId}
                      onChange={(e) =>
                        setNewDeviceForm((prev) => ({
                          ...prev,
                          deviceId: e.target.value,
                        }))
                      }
                      className="rounded-lg border border-[#D8CBB8] bg-white px-3 py-2 text-xs text-[#3B281E]"
                    />
                    <input
                      type="text"
                      placeholder="Nama HP (opsional)"
                      value={newDeviceForm.deviceName}
                      onChange={(e) =>
                        setNewDeviceForm((prev) => ({
                          ...prev,
                          deviceName: e.target.value,
                        }))
                      }
                      className="rounded-lg border border-[#D8CBB8] bg-white px-3 py-2 text-xs text-[#3B281E]"
                    />
                    <input
                      type="text"
                      placeholder="Merchant Code (opsional)"
                      value={newDeviceForm.merchantCode}
                      onChange={(e) =>
                        setNewDeviceForm((prev) => ({
                          ...prev,
                          merchantCode: e.target.value,
                        }))
                      }
                      className="rounded-lg border border-[#D8CBB8] bg-white px-3 py-2 text-xs text-[#3B281E]"
                    />
                    <input
                      type="text"
                      placeholder="Secret Key (kosong = auto)"
                      value={newDeviceForm.secretKey}
                      onChange={(e) =>
                        setNewDeviceForm((prev) => ({
                          ...prev,
                          secretKey: e.target.value,
                        }))
                      }
                      className="rounded-lg border border-[#D8CBB8] bg-white px-3 py-2 text-xs text-[#3B281E]"
                    />
                    <button
                      type="submit"
                      className="btn-brass inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold"
                    >
                      <Plus className="h-3.5 w-3.5" /> Tambah Device
                    </button>
                  </form>

                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-[#E5D9C7] bg-[#F5EFE6] text-[#6C5547]">
                          <th className="px-3 py-2">Device ID</th>
                          <th className="px-3 py-2">Nama</th>
                          <th className="px-3 py-2">Secret</th>
                          <th className="px-3 py-2">Terakhir Aktif</th>
                          <th className="px-3 py-2">Status</th>
                          <th className="px-3 py-2 text-right">Aksi</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EFE4D4]">
                        {listenerDevices.length === 0 ? (
                          <tr>
                            <td
                              colSpan={6}
                              className="px-3 py-3 text-center text-[#8C7A6B]"
                            >
                              Belum ada perangkat Android listener terdaftar.
                            </td>
                          </tr>
                        ) : (
                          listenerDevices.map((dev) => (
                            <tr key={dev.id}>
                              <td className="px-3 py-2 font-mono font-semibold text-[#3B281E]">
                                {dev.deviceId}
                              </td>
                              <td className="px-3 py-2 text-[#6C5547]">
                                {dev.deviceName ?? "-"}
                              </td>
                              <td className="px-3 py-2 font-mono text-[11px] text-[#6C5547]">
                                {dev.secretPreview}
                              </td>
                              <td className="px-3 py-2 text-[11px] text-[#6C5547]">
                                {dev.lastSeenAt
                                  ? `${formatDateId(dev.lastSeenAt)} ${formatTimeShort(dev.lastSeenAt)}`
                                  : "Belum pernah kirim sinyal"}
                              </td>
                              <td className="px-3 py-2">
                                <span
                                  className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                                    dev.isActive
                                      ? "bg-[#2E6F40]/15 text-[#2E6F40]"
                                      : "bg-[#B83E2B]/15 text-[#B83E2B]"
                                  }`}
                                >
                                  {dev.isActive ? "AKTIF" : "NONAKTIF"}
                                </span>
                              </td>
                              <td className="px-3 py-2 text-right">
                                <div className="inline-flex flex-wrap justify-end gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => openPairingModal(dev.deviceId)}
                                    disabled={pairingLoadingId === dev.deviceId}
                                    className="inline-flex items-center gap-1 rounded border border-[#B0894C] bg-[#3B281E] px-2.5 py-1 text-[11px] font-bold text-[#FAF6F0] hover:bg-[#2a1c14] disabled:opacity-60"
                                  >
                                    <QrCode className="h-3 w-3 text-[#D9C096]" />
                                    {pairingLoadingId === dev.deviceId
                                      ? "Memuat..."
                                      : "QR Pairing"}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      toggleListenerDevice(
                                        dev.deviceId,
                                        !dev.isActive
                                      )
                                    }
                                    className="rounded border border-[#D8CBB8] px-2 py-1 text-[11px] font-semibold text-[#3B281E] hover:bg-[#F5EFE6]"
                                  >
                                    {dev.isActive ? "Nonaktifkan" : "Aktifkan"}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      rotateListenerSecret(dev.deviceId)
                                    }
                                    className="inline-flex items-center gap-1 rounded border border-[#D8CBB8] px-2 py-1 text-[11px] font-semibold text-[#936F37] hover:bg-[#F5EFE6]"
                                  >
                                    <RefreshCw className="h-3 w-3" /> Rotate Key
                                  </button>
                                </div>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>

                  {listenerSignals.length > 0 ? (
                    <div className="overflow-x-auto pt-2">
                      <h5 className="mb-2 text-xs font-bold text-[#6C5547]">
                        Log Sinyal Notifikasi Masuk Terbaru
                      </h5>
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-[#E5D9C7] bg-[#F5EFE6] text-[#6C5547]">
                            <th className="px-3 py-1.5">Waktu</th>
                            <th className="px-3 py-1.5">Device</th>
                            <th className="px-3 py-1.5">Aplikasi</th>
                            <th className="px-3 py-1.5">Nominal</th>
                            <th className="px-3 py-1.5">Order</th>
                            <th className="px-3 py-1.5">Match Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#EFE4D4]">
                          {listenerSignals.slice(0, 15).map((sig) => (
                            <tr key={sig.id}>
                              <td className="px-3 py-1.5 text-[11px] text-[#6C5547]">
                                {formatDateId(sig.createdAt)}{" "}
                                {formatTimeShort(sig.createdAt)}
                              </td>
                              <td className="px-3 py-1.5 font-mono text-[11px]">
                                {sig.deviceId}
                              </td>
                              <td className="px-3 py-1.5 text-[11px]">
                                {sig.sourceAppName || sig.sourcePackage}
                              </td>
                              <td className="px-3 py-1.5 font-semibold">
                                {formatRupiah(sig.parsedAmount)}
                              </td>
                              <td className="px-3 py-1.5 font-mono text-[11px] text-[#3B281E]">
                                {sig.orderNumber
                                  ? `${sig.orderNumber}${sig.tableNumber ? ` (${sig.tableNumber})` : ""}`
                                  : "-"}
                              </td>
                              <td className="px-3 py-1.5">
                                <span
                                  className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                    sig.matchStatus === "MATCHED"
                                      ? "bg-[#2E6F40]/15 text-[#2E6F40]"
                                      : sig.matchStatus === "UNMATCHED" ||
                                          sig.matchStatus === "IGNORED"
                                        ? "bg-[#C87D28]/15 text-[#936F37]"
                                        : "bg-[#B83E2B]/15 text-[#B83E2B]"
                                  }`}
                                >
                                  {sig.matchStatus}
                                </span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : null}
                </div>

                {/* Payments Ledger */}
                <div className="card-heritage overflow-x-auto p-5">
                  <h4 className="font-editorial mb-3 text-xl font-bold">
                    Buku Besar Pembayaran (Payments)
                  </h4>
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-[#E5D9C7] bg-[#F5EFE6] text-[#6C5547]">
                        <th className="px-3 py-2">Order</th>
                        <th className="px-3 py-2">Metode</th>
                        <th className="px-3 py-2">Channel / Ref</th>
                        <th className="px-3 py-2">Gross</th>
                        <th className="px-3 py-2">MDR</th>
                        <th className="px-3 py-2">Net</th>
                        <th className="px-3 py-2">Status</th>
                        <th className="px-3 py-2 text-right">Aksi Owner</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5D9C7]">
                      {dashboard.recentPayments.map((p) => (
                        <tr key={p.id}>
                          <td className="px-3 py-2 font-bold">
                            {p.orderNumber} ({p.tableNumber})
                          </td>
                          <td className="px-3 py-2">{p.paymentMethod}</td>
                          <td className="px-3 py-2 font-mono text-[11px] text-[#6C5547]">
                            {p.gatewayProvider} · {p.gatewayRefId ?? "-"}
                          </td>
                          <td className="tabular-nums px-3 py-2 font-semibold">
                            {formatRupiah(p.grossAmount)}
                          </td>
                          <td className="tabular-nums px-3 py-2 text-[#6C5547]">
                            {formatRupiah(p.mdrFee)}
                          </td>
                          <td className="tabular-nums px-3 py-2 font-bold">
                            {formatRupiah(p.netAmount)}
                          </td>
                          <td className="px-3 py-2">
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                p.status === "SETTLED"
                                  ? "bg-[#2E6F40]/15 text-[#2E6F40]"
                                  : p.status === "PENDING"
                                    ? "bg-[#C87D28]/15 text-[#C87D28]"
                                    : "bg-[#B83A2D]/15 text-[#B83A2D]"
                              }`}
                            >
                              {p.status}
                            </span>
                          </td>
                          <td className="px-3 py-2 text-right">
                            {p.status === "SETTLED" ? (
                              <button
                                type="button"
                                onClick={() =>
                                  handleVoidOrder(p.orderId, p.orderNumber)
                                }
                                className="rounded-lg border border-[#B83A2D]/40 px-2.5 py-1 text-[10px] font-bold text-[#B83A2D] hover:bg-[#B83A2D]/10"
                              >
                                Void / Refund
                              </button>
                            ) : (
                              "-"
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Cashier Shifts Reconciliation */}
                <div className="card-heritage overflow-x-auto p-5">
                  <h4 className="font-editorial mb-3 text-xl font-bold">
                    Riwayat Shift &amp; Rekonsiliasi Kasir
                  </h4>
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-[#E5D9C7] bg-[#F5EFE6] text-[#6C5547]">
                        <th className="px-3 py-2">Kasir</th>
                        <th className="px-3 py-2">Buka</th>
                        <th className="px-3 py-2">Tutup</th>
                        <th className="px-3 py-2">Modal Awal</th>
                        <th className="px-3 py-2">Kas Sistem</th>
                        <th className="px-3 py-2">Kas Aktual</th>
                        <th className="px-3 py-2">QRIS Verified</th>
                        <th className="px-3 py-2">Selisih</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5D9C7]">
                      {dashboard.shifts.map((s) => (
                        <tr key={s.id}>
                          <td className="px-3 py-2 font-bold">{s.cashierName}</td>
                          <td className="tabular-nums px-3 py-2">
                            {formatTimeShort(s.openedAt)}
                          </td>
                          <td className="tabular-nums px-3 py-2">
                            {s.closedAt ? formatTimeShort(s.closedAt) : "Aktif"}
                          </td>
                          <td className="tabular-nums px-3 py-2">
                            {formatRupiah(s.openingCash)}
                          </td>
                          <td className="tabular-nums px-3 py-2">
                            {s.expectedCash !== null
                              ? formatRupiah(s.expectedCash)
                              : "-"}
                          </td>
                          <td className="tabular-nums px-3 py-2">
                            {s.actualCash !== null
                              ? formatRupiah(s.actualCash)
                              : "-"}
                          </td>
                          <td className="tabular-nums px-3 py-2 text-[#2E6F40]">
                            {s.verifiedQrisTotal !== null
                              ? formatRupiah(s.verifiedQrisTotal)
                              : "-"}
                          </td>
                          <td
                            className={`tabular-nums px-3 py-2 font-bold ${
                              (s.cashVariance ?? 0) === 0
                                ? "text-[#2E6F40]"
                                : "text-[#B83A2D]"
                            }`}
                          >
                            {s.cashVariance !== null
                              ? formatRupiah(s.cashVariance)
                              : "-"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Immutable Payment Audit Trail */}
                <div className="card-heritage overflow-x-auto p-5">
                  <h4 className="font-editorial mb-3 text-xl font-bold">
                    Immutable Audit Trail (payment_audit_logs)
                  </h4>
                  <div className="max-h-72 overflow-y-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-[#E5D9C7] text-[#6C5547]">
                          <th className="py-2">Waktu</th>
                          <th className="py-2">Order</th>
                          <th className="py-2">Event</th>
                          <th className="py-2">Actor</th>
                          <th className="py-2">Raw Payload</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E5D9C7]/60">
                        {dashboard.auditLogs.map((log) => (
                          <tr key={log.id}>
                            <td className="tabular-nums py-2">
                              {formatTimeShort(log.createdAt)}
                            </td>
                            <td className="py-2 font-semibold">{log.orderNumber}</td>
                            <td className="py-2 font-mono text-[11px] text-[#936F37]">
                              {log.eventType}
                            </td>
                            <td className="py-2">{log.actor}</td>
                            <td className="max-w-xs truncate py-2 font-mono text-[10px] text-[#6C5547]">
                              {JSON.stringify(log.rawPayload)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </>
            ) : (
              <div className="card-heritage-brass p-5 text-xs text-[#6C5547]">
                <strong className="text-[#3B281E]">
                  Pembatasan Keamanan Peran Manager:
                </strong>{" "}
                Log audit mentah QRIS (<code>payment_audit_logs</code>),
                rekonsiliasi selisih shift kasir, serta aksi Void/Refund hanya
                dapat diakses oleh akun <strong>Owner</strong>.
              </div>
            )}
          </section>
        ) : null}

        {/* TAB 6: USER & PIN STAF (OWNER ONLY) */}
        {activeTab === "users" && isOwner ? (
          <section className="space-y-4">
            <div className="flex justify-end">
              <Link
                href="/admin/users-pin"
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#936F37] underline"
              >
                Buka Halaman Penuh (/admin/users-pin)
                <ExternalLink className="h-3.5 w-3.5" />
              </Link>
            </div>
            <UsersPinManager />
          </section>
        ) : null}

        {/* TAB 5: MEJA & QR */}
        {activeTab === "tables" ? (
          <section className="space-y-5">
            <div className="flex flex-wrap items-end justify-between gap-4 print:hidden">
              <div>
                <h3 className="font-editorial text-2xl font-bold">
                  Manajemen Meja &amp; Generator QR Self-Order
                </h3>
                <p className="text-xs text-[#6C5547]">
                  Pindai QR di meja untuk membuka langsung rute{" "}
                  <code className="font-mono text-[#3B281E]">
                    /order/[tableCode]
                  </code>
                  .
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={newTableLabel}
                  onChange={(e) => setNewTableLabel(e.target.value)}
                  placeholder="Nama Meja (cth: Meja 13)"
                  className="rounded-xl border border-[#E5D9C7] bg-[#FAF6F0] px-3 py-2 text-xs"
                />
                <input
                  type="text"
                  value={newTableArea}
                  onChange={(e) => setNewTableArea(e.target.value)}
                  placeholder="Area"
                  className="rounded-xl border border-[#E5D9C7] bg-[#FAF6F0] px-3 py-2 text-xs"
                />
                <button
                  type="button"
                  onClick={createTable}
                  className="inline-flex items-center gap-1 rounded-xl bg-[#B0894C] px-4 py-2 text-xs font-bold text-[#FAF6F0]"
                >
                  <Plus className="h-4 w-4" />
                  Tambah Meja
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1 rounded-xl border border-[#3B281E] bg-[#FAF6F0] px-4 py-2 text-xs font-bold text-[#3B281E]"
                >
                  Cetak Semua QR
                </button>
              </div>
            </div>

            <div
              id="table-qr-print"
              className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4 print:grid-cols-3 print:gap-4"
            >
              {tables.map((table) => {
                const targetUrl = originUrl
                  ? `${originUrl.replace(/\/$/, "")}/order/${table.code}`
                  : "";
                return (
                  <div
                    key={table.id}
                    className="card-heritage-brass relative flex break-inside-avoid flex-col items-center p-5 text-center print:shadow-none"
                  >
                    <CornerOrnaments size={14} opacity={0.5} />
                    <div className="font-editorial text-xl font-bold">
                      {table.label}
                    </div>
                    <div className="text-[11px] text-[#6C5547]">
                      {table.area} · Kapasitas {table.capacity} kursi
                    </div>
                    <div className="my-3">
                      <QrCodeCanvas
                        value={targetUrl}
                        size={148}
                        alt={`QR Self-Order ${table.label}`}
                      />
                    </div>
                    <div className="text-[10px] font-mono text-[#6C5547]">
                      /order/{table.code}
                    </div>
                    <Link
                      href={`/order/${table.code}`}
                      className="qr-print-hide mt-3 inline-flex items-center gap-1 rounded-xl bg-[#3B281E] px-3.5 py-1.5 text-xs font-semibold text-[#FAF6F0] hover:bg-[#2a1c14] print:hidden"
                    >
                      Buka Menu Meja
                      <ExternalLink className="h-3 w-3" />
                    </Link>
                  </div>
                );
              })}
            </div>
          </section>
        ) : null}
      </main>

      {/* Menu & Recipe Modal */}
      {menuModalOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#3B281E]/60 p-4">
          <div className="card-heritage relative max-h-[90vh] w-full max-w-lg overflow-y-auto p-6">
            <button
              type="button"
              onClick={() => setMenuModalOpen(false)}
              className="absolute top-4 right-4 rounded-lg p-1.5 hover:bg-[#E5D9C7]/50"
            >
              <X className="h-5 w-5" />
            </button>

            <h3 className="font-editorial text-2xl font-bold">
              {editingMenuId ? "Edit Menu & Resep" : "Tambah Menu Baru"}
            </h3>

            <div className="mt-4 space-y-3 text-xs">
              <div>
                <label className="font-semibold">Nama Menu</label>
                <input
                  type="text"
                  value={menuForm.name}
                  onChange={(e) =>
                    setMenuForm({ ...menuForm, name: e.target.value })
                  }
                  className="mt-1 w-full rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] px-3 py-2 text-sm"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <label className="font-semibold">Kategori</label>
                    <button
                      type="button"
                      onClick={() => {
                        setInlineCategoryOpen((prev) => !prev);
                        setMenuModalError(null);
                      }}
                      className="text-[11px] font-bold text-[#936F37] underline"
                    >
                      {inlineCategoryOpen ? "Batal" : "+ Kategori Baru"}
                    </button>
                  </div>
                  <select
                    value={menuForm.categoryId}
                    onChange={(e) =>
                      setMenuForm({ ...menuForm, categoryId: e.target.value })
                    }
                    className="mt-1 w-full rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] px-3 py-2 text-sm"
                  >
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="font-semibold">Harga (Rp)</label>
                  <input
                    type="number"
                    value={menuForm.price}
                    onChange={(e) =>
                      setMenuForm({ ...menuForm, price: e.target.value })
                    }
                    className="tabular-nums mt-1 w-full rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] px-3 py-2 text-sm font-bold"
                  />
                </div>
              </div>

              {inlineCategoryOpen ? (
                <div className="rounded-xl border border-[#B0894C]/55 bg-[#F5EFE6] p-3">
                  <div className="mb-1.5 text-[11px] font-bold text-[#936F37]">
                    Tambah Kategori Cepat (Otomatis Terpilih)
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={inlineCategoryName}
                      onChange={(e) => setInlineCategoryName(e.target.value)}
                      placeholder="Contoh: Minuman Segar / Mocktail"
                      className="flex-1 rounded-lg border border-[#E5D9C7] bg-white px-2.5 py-1.5 text-xs focus:border-[#B0894C] focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={categoryBusy}
                      onClick={() =>
                        createCategory(inlineCategoryName, undefined, true)
                      }
                      className="rounded-lg bg-[#3B281E] px-3 py-1.5 text-xs font-bold text-[#FAF6F0] hover:bg-[#2a1c14] disabled:opacity-50"
                    >
                      {categoryBusy ? "..." : "Simpan"}
                    </button>
                  </div>
                </div>
              ) : null}

              <div className="rounded-xl border border-[#E5D9C7] bg-[#F5EFE6]/65 p-3">
                <label className="font-semibold text-[#3B281E]">
                  Gambar / Foto Produk
                </label>
                <div className="mt-2 flex flex-wrap items-center gap-3">
                  <img
                    src={menuForm.imageUrl || "/menu/kopi-tubruk.svg"}
                    alt={menuForm.name || "Pratinjau Menu"}
                    className="h-16 w-16 shrink-0 rounded-xl border border-[#E5D9C7] bg-white object-cover"
                  />
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[#3B281E] px-3 py-1.5 text-[11px] font-bold text-[#FAF6F0] hover:bg-[#2a1c14]">
                        <ImagePlus className="h-3.5 w-3.5 text-[#D9C096]" />
                        {menuImageBusy ? "Memproses..." : "Upload Foto Produk"}
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp,image/gif"
                          onChange={handleMenuImageUpload}
                          className="sr-only"
                        />
                      </label>
                      <select
                        aria-label="Pilih ilustrasi bawaan"
                        value={
                          IMAGE_CHOICES.some(
                            (img) => img.url === menuForm.imageUrl
                          )
                            ? menuForm.imageUrl
                            : ""
                        }
                        onChange={(e) => {
                          if (e.target.value) {
                            setMenuForm({
                              ...menuForm,
                              imageUrl: e.target.value,
                            });
                          }
                        }}
                        className="rounded-lg border border-[#E5D9C7] bg-white px-2.5 py-1.5 text-[11px] text-[#3B281E]"
                      >
                        <option value="" disabled>
                          -- Foto Upload / URL Kustom --
                        </option>
                        {IMAGE_CHOICES.map((img) => (
                          <option key={img.url} value={img.url}>
                            Ilustrasi: {img.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <input
                      type="text"
                      value={menuForm.imageUrl}
                      onChange={(e) =>
                        setMenuForm({ ...menuForm, imageUrl: e.target.value })
                      }
                      placeholder="Upload foto di atas atau tempel URL gambar https://..."
                      className="w-full rounded-lg border border-[#E5D9C7] bg-white px-2.5 py-1.5 font-mono text-[11px] text-[#6C5547]"
                    />
                  </div>
                </div>
              </div>

              <div>
                <label className="font-semibold">Stasiun KDS</label>
                <select
                  value={menuForm.prepStation}
                  onChange={(e) =>
                    setMenuForm({
                      ...menuForm,
                      prepStation: e.target.value as "BAR" | "KITCHEN",
                    })
                  }
                  className="mt-1 w-full rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] px-3 py-2 text-sm"
                >
                  <option value="BAR">Barista (BAR)</option>
                  <option value="KITCHEN">Dapur (KITCHEN)</option>
                </select>
              </div>

              <div>
                <label className="font-semibold">Deskripsi</label>
                <textarea
                  rows={2}
                  value={menuForm.description}
                  onChange={(e) =>
                    setMenuForm({ ...menuForm, description: e.target.value })
                  }
                  className="mt-1 w-full rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] px-3 py-2 text-xs"
                />
              </div>

              <div className="flex flex-wrap gap-4 pt-0.5">
                <label className="inline-flex cursor-pointer items-center gap-2 font-semibold">
                  <input
                    type="checkbox"
                    checked={menuForm.isAvailable}
                    onChange={(e) =>
                      setMenuForm({
                        ...menuForm,
                        isAvailable: e.target.checked,
                      })
                    }
                    className="h-4 w-4 accent-[#B0894C]"
                  />
                  Menu Tersedia
                </label>
                <label className="inline-flex cursor-pointer items-center gap-2 font-semibold">
                  <input
                    type="checkbox"
                    checked={menuForm.isFavorite}
                    onChange={(e) =>
                      setMenuForm({
                        ...menuForm,
                        isFavorite: e.target.checked,
                      })
                    }
                    className="h-4 w-4 accent-[#B0894C]"
                  />
                  Tandai Favorit
                </label>
              </div>

              {/* Recipe Builder */}
              <div className="rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] p-3">
                <div className="flex items-center justify-between">
                  <span className="font-bold">Komposisi Bahan Resep</span>
                  <button
                    type="button"
                    onClick={() =>
                      setMenuForm({
                        ...menuForm,
                        recipes: [
                          ...menuForm.recipes,
                          {
                            ingredientId: ingredients[0]?.id ?? "",
                            quantityNeeded: 1,
                          },
                        ],
                      })
                    }
                    className="rounded-lg bg-[#3B281E] px-2.5 py-1 text-[11px] font-semibold text-white"
                  >
                    + Bahan
                  </button>
                </div>
                <div className="mt-2 space-y-2">
                  {menuForm.recipes.map((r, idx) => (
                    <div key={idx} className="flex items-center gap-2">
                      <select
                        value={r.ingredientId}
                        onChange={(e) => {
                          const next = [...menuForm.recipes];
                          next[idx].ingredientId = e.target.value;
                          setMenuForm({ ...menuForm, recipes: next });
                        }}
                        className="flex-1 rounded-lg border border-[#E5D9C7] bg-white px-2 py-1.5 text-xs"
                      >
                        {ingredients.map((ing) => (
                          <option key={ing.id} value={ing.id}>
                            {ing.name} ({ing.unit})
                          </option>
                        ))}
                      </select>
                      <input
                        type="number"
                        min={1}
                        value={r.quantityNeeded}
                        onChange={(e) => {
                          const next = [...menuForm.recipes];
                          next[idx].quantityNeeded = Number(e.target.value || 1);
                          setMenuForm({ ...menuForm, recipes: next });
                        }}
                        className="tabular-nums w-20 rounded-lg border border-[#E5D9C7] bg-white px-2 py-1.5 text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const next = menuForm.recipes.filter(
                            (_, i) => i !== idx
                          );
                          setMenuForm({ ...menuForm, recipes: next });
                        }}
                        className="rounded-lg p-1 text-[#B83A2D]"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {menuModalError ? (
                <div className="rounded-xl border border-[#B83A2D]/35 bg-[#B83A2D]/10 px-3 py-2 text-xs font-semibold text-[#B83A2D]">
                  {menuModalError}
                </div>
              ) : null}

              <div className="flex flex-wrap items-center gap-2">
                {editingMenuId ? (
                  confirmDeleteMenu ? (
                    <div className="flex w-full flex-wrap items-center justify-between gap-2 rounded-xl border border-[#B83A2D]/40 bg-[#B83A2D]/10 p-2.5">
                      <span className="text-[11px] font-bold text-[#B83A2D]">
                        Hapus permanen menu ini?
                      </span>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteMenu(false)}
                          className="rounded-lg border border-[#D8CBB8] bg-white px-2.5 py-1 text-[11px] font-semibold"
                        >
                          Batal
                        </button>
                        <button
                          type="button"
                          disabled={menuBusy}
                          onClick={() => deleteMenu(editingMenuId)}
                          className="rounded-lg bg-[#B83A2D] px-3 py-1 text-[11px] font-bold text-white disabled:opacity-50"
                        >
                          {menuBusy ? "Menghapus..." : "Konfirmasi Hapus"}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteMenu(true)}
                      className="inline-flex items-center gap-1 rounded-xl border border-[#B83A2D]/45 bg-[#FAF6F0] px-3.5 py-2.5 text-xs font-bold text-[#B83A2D] hover:bg-[#B83A2D]/10"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Hapus
                    </button>
                  )
                ) : null}

                <button
                  type="button"
                  disabled={menuBusy}
                  onClick={saveMenu}
                  className="flex-1 rounded-xl bg-[#B0894C] py-2.5 text-xs font-bold text-[#FAF6F0] uppercase hover:bg-[#936F37] disabled:opacity-50"
                >
                  {menuBusy ? "Menyimpan..." : "Simpan Menu & Resep"}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* Category Manager Modal */}
      {categoryModalOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#3B281E]/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="category-modal-title"
        >
          <div className="card-heritage-brass relative max-h-[90vh] w-full max-w-lg overflow-y-auto p-6 text-[#3B281E]">
            <CornerOrnaments size={14} opacity={0.5} />
            <button
              type="button"
              onClick={() => setCategoryModalOpen(false)}
              className="absolute top-4 right-4 rounded-lg p-1.5 text-[#6C5547] hover:bg-[#E5D9C7]/50"
              aria-label="Tutup kelola kategori"
            >
              <X className="h-5 w-5" />
            </button>

            <div className="flex items-center gap-2">
              <Tags className="h-5 w-5 text-[#B0894C]" />
              <h3
                id="category-modal-title"
                className="font-editorial text-2xl font-bold"
              >
                Kelola Kategori Menu
              </h3>
            </div>
            <p className="mt-1 text-xs text-[#6C5547]">
              Tambah, ubah nama/urutan, atau hapus kategori. Perubahan otomatis muncul di Self-Order QR &amp; POS Kasir.
            </p>

            {/* Create new category form */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                createCategory(
                  newCategoryForm.name,
                  newCategoryForm.sortOrder,
                  false
                );
              }}
              className="mt-4 rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] p-3 text-xs"
            >
              <div className="mb-2 font-bold text-[#3B281E]">
                Tambah Kategori Baru
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                <input
                  type="text"
                  required
                  value={newCategoryForm.name}
                  onChange={(e) =>
                    setNewCategoryForm((prev) => ({
                      ...prev,
                      name: e.target.value,
                    }))
                  }
                  placeholder="Nama kategori (cth: Minuman Segar)"
                  className="rounded-lg border border-[#E5D9C7] bg-white px-3 py-2 text-xs sm:col-span-6"
                />
                <input
                  type="number"
                  min={0}
                  value={newCategoryForm.sortOrder}
                  onChange={(e) =>
                    setNewCategoryForm((prev) => ({
                      ...prev,
                      sortOrder: e.target.value,
                    }))
                  }
                  placeholder="Urutan (opsional)"
                  className="tabular-nums rounded-lg border border-[#E5D9C7] bg-white px-3 py-2 text-xs sm:col-span-3"
                />
                <button
                  type="submit"
                  disabled={categoryBusy}
                  className="inline-flex items-center justify-center gap-1 rounded-lg bg-[#B0894C] px-3 py-2 text-xs font-bold text-[#FAF6F0] hover:bg-[#936F37] disabled:opacity-50 sm:col-span-3"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Tambah
                </button>
              </div>
            </form>

            {categoryError ? (
              <div className="mt-3 rounded-xl border border-[#B83A2D]/35 bg-[#B83A2D]/10 px-3 py-2 text-xs font-semibold text-[#B83A2D]">
                {categoryError}
              </div>
            ) : null}
            {categoryFeedback ? (
              <div className="mt-3 rounded-xl border border-[#2E6F40]/35 bg-[#2E6F40]/10 px-3 py-2 text-xs font-semibold text-[#2E6F40]">
                {categoryFeedback}
              </div>
            ) : null}

            {/* Safe Delete Reassign Box */}
            {deleteCategoryTarget ? (
              <div className="mt-3 rounded-xl border border-[#B83A2D]/40 bg-[#B83A2D]/10 p-3 text-xs">
                <div className="font-bold text-[#B83A2D]">
                  Hapus Kategori &ldquo;{deleteCategoryTarget.name}&rdquo;
                </div>
                {(() => {
                  const linkedCount =
                    deleteCategoryTarget.menuCount ??
                    menus.filter((m) => m.categoryId === deleteCategoryTarget.id)
                      .length;
                  const alternatives = categories.filter(
                    (c) => c.id !== deleteCategoryTarget.id
                  );

                  if (linkedCount === 0) {
                    return (
                      <p className="mt-1 text-[#3B281E]">
                        Kategori ini belum memiliki menu. Lanjutkan menghapus kategori ini?
                      </p>
                    );
                  }

                  if (alternatives.length === 0) {
                    return (
                      <p className="mt-1 text-[#B83A2D]">
                        Kategori ini masih memiliki {linkedCount} menu dan merupakan satu-satunya kategori. Tambahkan kategori baru terlebih dahulu untuk memindahkan menu.
                      </p>
                    );
                  }

                  return (
                    <div className="mt-2 space-y-2">
                      <p className="text-[#3B281E]">
                        Kategori ini masih digunakan oleh{" "}
                        <strong>{linkedCount} menu</strong>. Pilih kategori tujuan pemindahan menu agar tidak hilang:
                      </p>
                      <select
                        value={reassignCategoryId}
                        onChange={(e) => setReassignCategoryId(e.target.value)}
                        className="w-full rounded-lg border border-[#D8CBB8] bg-white px-2.5 py-1.5 text-xs font-semibold"
                      >
                        {alternatives.map((alt) => (
                          <option key={alt.id} value={alt.id}>
                            Pindahkan ke: {alt.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  );
                })()}
                <div className="mt-3 flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setDeleteCategoryTarget(null)}
                    className="rounded-lg border border-[#D8CBB8] bg-white px-3 py-1 text-[11px] font-semibold"
                  >
                    Batal
                  </button>
                  <button
                    type="button"
                    disabled={categoryBusy}
                    onClick={confirmDeleteCategory}
                    className="rounded-lg bg-[#B83A2D] px-3 py-1 text-[11px] font-bold text-white disabled:opacity-50"
                  >
                    {categoryBusy ? "Memproses..." : "Ya, Hapus Kategori"}
                  </button>
                </div>
              </div>
            ) : null}

            {/* Existing Categories List */}
            <div className="mt-4 space-y-2">
              {categories.map((cat) => {
                const countInCat =
                  cat.menuCount ??
                  menus.filter((m) => m.categoryId === cat.id).length;
                const isEditing = editingCategoryId === cat.id;

                return (
                  <div
                    key={cat.id}
                    className="rounded-xl border border-[#E5D9C7] bg-[#FAF6F0] p-3 text-xs"
                  >
                    {isEditing ? (
                      <div className="space-y-2">
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                          <input
                            type="text"
                            value={editCategoryForm.name}
                            onChange={(e) =>
                              setEditCategoryForm((prev) => ({
                                ...prev,
                                name: e.target.value,
                              }))
                            }
                            placeholder="Nama kategori"
                            className="rounded-lg border border-[#B0894C] bg-white px-2.5 py-1.5 text-xs font-semibold sm:col-span-8"
                          />
                          <input
                            type="number"
                            min={0}
                            value={editCategoryForm.sortOrder}
                            onChange={(e) =>
                              setEditCategoryForm((prev) => ({
                                ...prev,
                                sortOrder: e.target.value,
                              }))
                            }
                            placeholder="Urutan"
                            className="tabular-nums rounded-lg border border-[#B0894C] bg-white px-2.5 py-1.5 text-xs sm:col-span-4"
                          />
                        </div>
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingCategoryId(null)}
                            className="rounded-lg border border-[#D8CBB8] bg-white px-3 py-1 text-[11px] font-semibold"
                          >
                            Batal
                          </button>
                          <button
                            type="button"
                            disabled={categoryBusy}
                            onClick={() => saveCategoryEdit(cat.id)}
                            className="inline-flex items-center gap-1 rounded-lg bg-[#2E6F40] px-3 py-1 text-[11px] font-bold text-white disabled:opacity-50"
                          >
                            <Check className="h-3 w-3" /> Simpan
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="tabular-nums rounded bg-[#E5D9C7]/70 px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#6C5547]">
                              #{cat.sortOrder}
                            </span>
                            <span className="font-bold text-[#3B281E]">
                              {cat.name}
                            </span>
                            <span className="rounded-full bg-[#B0894C]/15 px-2 py-0.5 text-[10px] font-semibold text-[#936F37]">
                              {countInCat} menu
                            </span>
                          </div>
                          <div className="mt-0.5 font-mono text-[10px] text-[#6C5547]">
                            slug: {cat.slug}
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => startEditCategory(cat)}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#D8CBB8] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#3B281E] hover:border-[#B0894C]"
                          >
                            <Pencil className="h-3 w-3 text-[#936F37]" /> Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => startDeleteCategory(cat)}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#B83A2D]/35 bg-white px-2.5 py-1 text-[11px] font-semibold text-[#B83A2D] hover:bg-[#B83A2D]/10"
                          >
                            <Trash2 className="h-3 w-3" /> Hapus
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      ) : null}

      {/* Restock Modal */}
      {restockTarget ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#3B281E]/60 p-4">
          <div className="card-heritage relative w-full max-w-sm p-5">
            <button
              type="button"
              onClick={() => setRestockTarget(null)}
              className="absolute top-3.5 right-3.5 rounded-lg p-1"
            >
              <X className="h-4 w-4" />
            </button>
            <h3 className="font-editorial text-xl font-bold">
              Restock {restockTarget.name}
            </h3>
            <p className="text-xs text-[#6C5547]">
              Stok saat ini: {restockTarget.currentStock} {restockTarget.unit}
            </p>
            <div className="mt-3 space-y-3 text-xs">
              <div>
                <label className="font-semibold">
                  Jumlah Masuk ({restockTarget.unit})
                </label>
                <input
                  type="number"
                  value={restockDelta}
                  onChange={(e) => setRestockDelta(e.target.value)}
                  className="tabular-nums mt-1 w-full rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] px-3 py-2 text-sm font-bold"
                />
              </div>
              <div>
                <label className="font-semibold">Catatan</label>
                <input
                  type="text"
                  value={restockNote}
                  onChange={(e) => setRestockNote(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] px-3 py-2 text-xs"
                />
              </div>
              <button
                type="button"
                onClick={submitRestock}
                className="w-full rounded-xl bg-[#3B281E] py-2.5 text-xs font-bold text-[#FAF6F0] uppercase"
              >
                Simpan Restock
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* New Ingredient Modal */}
      {newIngredientOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#3B281E]/60 p-4">
          <div className="card-heritage relative w-full max-w-sm p-5">
            <button
              type="button"
              onClick={() => setNewIngredientOpen(false)}
              className="absolute top-3.5 right-3.5 rounded-lg p-1"
            >
              <X className="h-4 w-4" />
            </button>
            <h3 className="font-editorial text-xl font-bold">
              Tambah Bahan Baku Baru
            </h3>
            <div className="mt-3 space-y-3 text-xs">
              <div>
                <label className="font-semibold">Nama Bahan</label>
                <input
                  type="text"
                  value={newIngForm.name}
                  onChange={(e) =>
                    setNewIngForm({ ...newIngForm, name: e.target.value })
                  }
                  className="mt-1 w-full rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] px-3 py-2 text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="font-semibold">Satuan</label>
                  <input
                    type="text"
                    value={newIngForm.unit}
                    onChange={(e) =>
                      setNewIngForm({ ...newIngForm, unit: e.target.value })
                    }
                    className="mt-1 w-full rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="font-semibold">Stok Awal</label>
                  <input
                    type="number"
                    value={newIngForm.currentStock}
                    onChange={(e) =>
                      setNewIngForm({
                        ...newIngForm,
                        currentStock: e.target.value,
                      })
                    }
                    className="tabular-nums mt-1 w-full rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] px-3 py-2 text-sm"
                  />
                </div>
              </div>
              <div>
                <label className="font-semibold">Batas Minimum Peringatan</label>
                <input
                  type="number"
                  value={newIngForm.minStock}
                  onChange={(e) =>
                    setNewIngForm({ ...newIngForm, minStock: e.target.value })
                  }
                  className="tabular-nums mt-1 w-full rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] px-3 py-2 text-sm"
                />
              </div>
              <button
                type="button"
                onClick={createIngredient}
                className="w-full rounded-xl bg-[#B0894C] py-2.5 text-xs font-bold text-[#FAF6F0] uppercase"
              >
                Simpan Bahan
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Owner-only QR Pairing Modal for Teras Rasa QRIS Listener */}
      {isOwner && pairingModal ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#3B281E]/65 p-4 print:hidden"
          role="dialog"
          aria-modal="true"
          aria-labelledby="qr-pairing-modal-title"
        >
          <div className="card-heritage-brass relative w-full max-w-md p-6 text-[#3B281E]">
            <CornerOrnaments size={16} opacity={0.55} />
            <button
              type="button"
              onClick={closePairingModal}
              className="absolute top-4 right-4 rounded-lg p-1.5 text-[#6C5547] hover:bg-[#E5D9C7]/50"
              aria-label="Tutup modal QR Pairing"
            >
              <X className="h-5 w-5" />
            </button>

            <div className="text-center">
              <div className="inline-flex items-center gap-1.5 rounded-full bg-[#3B281E] px-3 py-1 text-[11px] font-bold text-[#FAF6F0]">
                <Smartphone className="h-3.5 w-3.5 text-[#D9C096]" />
                QR Pairing · Teras Rasa QRIS Listener
              </div>
              <h3
                id="qr-pairing-modal-title"
                className="font-editorial mt-2 text-2xl font-bold"
              >
                {pairingModal.deviceId}
              </h3>
              <div className="mt-1 flex items-center justify-center gap-2 text-xs text-[#6C5547]">
                {pairingModal.deviceName ? (
                  <span>{pairingModal.deviceName}</span>
                ) : null}
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                    pairingModal.isActive
                      ? "bg-[#2E6F40]/15 text-[#2E6F40]"
                      : "bg-[#B83E2B]/15 text-[#B83E2B]"
                  }`}
                >
                  {pairingModal.isActive ? "AKTIF" : "NONAKTIF"}
                </span>
              </div>
            </div>

            {!pairingModal.isActive ? (
              <div className="mt-3 rounded-xl border border-[#C87D28]/40 bg-[#C87D28]/10 px-3 py-2 text-center text-[11px] font-semibold text-[#936F37]">
                Perangkat ini sedang NONAKTIF. Aktifkan terlebih dahulu agar sinyal QRIS diterima server.
              </div>
            ) : null}

            <div className="my-4 flex flex-col items-center">
              <QrCodeCanvas
                value={pairingModal.payloadJson}
                size={220}
                alt={`QR Pairing perangkat ${pairingModal.deviceId}`}
              />
              <p className="mt-2 text-[11px] text-[#6C5547]">
                Pindai QR ini langsung dari menu <strong>Scan Pairing QR</strong> pada aplikasi Android Teras Rasa QRIS Listener.
              </p>
            </div>

            <div className="flex items-start gap-2 rounded-xl border border-[#B83A2D]/35 bg-[#B83A2D]/10 p-3 text-[11px] text-[#8E2A20]">
              <Lock className="mt-0.5 h-4 w-4 shrink-0 text-[#B83A2D]" />
              <div>
                <strong>Rahasia — Jangan Disebarkan!</strong> Kode QR dan payload JSON ini memuat <em>secret key</em> perangkat. Jangan difoto, diunggah, atau dibagikan ke pihak yang tidak berwenang.
              </div>
            </div>

            <div className="mt-3 rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] p-2.5">
              <div className="mb-1 flex items-center justify-between">
                <span className="text-[11px] font-semibold text-[#6C5547]">
                  Payload JSON Cadangan:
                </span>
                <button
                  type="button"
                  onClick={copyPairingJson}
                  className="inline-flex items-center gap-1 rounded-lg bg-[#3B281E] px-2.5 py-1 text-[11px] font-bold text-[#FAF6F0] hover:bg-[#2a1c14]"
                >
                  {copiedPairingJson ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-[#4ADE80]" /> JSON Tersalin
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5 text-[#D9C096]" /> Salin JSON
                    </>
                  )}
                </button>
              </div>
              <pre className="max-h-24 overflow-y-auto break-all whitespace-pre-wrap rounded bg-white/80 p-2 font-mono text-[10px] text-[#3B281E] select-all">
                {pairingModal.payloadJson}
              </pre>
            </div>

            <button
              type="button"
              onClick={closePairingModal}
              className="mt-4 w-full rounded-xl border border-[#3B281E] bg-[#FAF6F0] py-2 text-xs font-bold text-[#3B281E] hover:bg-[#EFE4D4]"
            >
              Tutup Modal
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
