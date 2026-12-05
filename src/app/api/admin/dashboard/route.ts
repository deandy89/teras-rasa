import { NextResponse } from "next/server";
import { desc } from "drizzle-orm";
import { getDb } from "@/db";
import { ensureDbReady } from "@/db/bootstrap";
import {
  cashierShifts,
  ingredients,
  menuItems,
  orderItems,
  orders,
  paymentAuditLogs,
  payments,
} from "@/db/schema";
import { assertStaffPermission } from "@/lib/auth";
import { hasPermission } from "@/types/rbac";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const guard = await assertStaffPermission(
    "DAILY_REPORTS",
    "/api/admin/dashboard"
  );
  if (!guard.ok) return guard.response;

  await ensureDbReady();
  const db = getDb();

  const { searchParams } = new URL(req.url);
  const dateFilter = searchParams.get("date"); // YYYY-MM-DD optional

  const [
    allOrders,
    allOrderItems,
    allPayments,
    allAuditLogs,
    allIngredients,
    allMenus,
    allShifts,
  ] = await Promise.all([
    db.select().from(orders).orderBy(desc(orders.createdAt)),
    db.select().from(orderItems),
    db.select().from(payments).orderBy(desc(payments.createdAt)),
    db.select().from(paymentAuditLogs).orderBy(desc(paymentAuditLogs.createdAt)).limit(60),
    db.select().from(ingredients),
    db.select().from(menuItems),
    db.select().from(cashierShifts).orderBy(desc(cashierShifts.openedAt)).limit(20),
  ]);

  const targetDateStr =
    dateFilter || new Date().toISOString().slice(0, 10);

  const paidOrders = allOrders.filter(
    (o) =>
      o.paymentStatus === "PAID" &&
      o.orderStatus !== "BATAL" &&
      (!dateFilter || o.createdAt.toISOString().slice(0, 10) === targetDateStr)
  );

  const orderMap = new Map(allOrders.map((o) => [o.id, o]));
  const menuMap = new Map(allMenus.map((m) => [m.id, m]));

  const totalRevenue = paidOrders.reduce((sum, o) => sum + o.totalAmount, 0);
  const totalTransactions = paidOrders.length;
  const avgOrderValue =
    totalTransactions > 0 ? Math.round(totalRevenue / totalTransactions) : 0;

  // Hourly sales chart (08:00 - 22:00) separating Tunai/Debit vs QRIS
  const hourlyBuckets = Array.from({ length: 14 }, (_, idx) => {
    const hour = idx + 8;
    return {
      hour,
      label: `${String(hour).padStart(2, "0")}:00`,
      cashDebit: 0,
      qris: 0,
      total: 0,
    };
  });

  const paidOrderIds = new Set(paidOrders.map((o) => o.id));
  for (const p of allPayments) {
    if (p.status !== "SETTLED" || !paidOrderIds.has(p.orderId)) continue;
    const d = p.settledAt ?? p.createdAt;
    const h = d.getHours();
    const bucket = hourlyBuckets.find((b) => b.hour === h);
    if (bucket) {
      if (p.paymentMethod === "QRIS") bucket.qris += p.grossAmount;
      else bucket.cashDebit += p.grossAmount;
      bucket.total += p.grossAmount;
    }
  }

  // Top 5 best-selling menu items
  const salesByMenu = new Map<
    string,
    { name: string; imageUrl: string; quantity: number; revenue: number }
  >();
  for (const item of allOrderItems) {
    if (!paidOrderIds.has(item.orderId)) continue;
    const menu = item.menuItemId ? menuMap.get(item.menuItemId) : undefined;
    const prev = salesByMenu.get(item.itemName) ?? {
      name: item.itemName,
      imageUrl: menu?.imageUrl ?? "/menu/kopi-tubruk.svg",
      quantity: 0,
      revenue: 0,
    };
    prev.quantity += item.quantity;
    prev.revenue += item.unitPrice * item.quantity;
    salesByMenu.set(item.itemName, prev);
  }

  const topMenus = Array.from(salesByMenu.values())
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, 5);

  const lowStockIngredients = allIngredients
    .filter((ing) => ing.currentStock <= ing.minStock)
    .sort((a, b) => a.currentStock - b.currentStock)
    .map((ing) => ({
      ...ing,
      status: ing.currentStock <= 0 ? "HABIS" : "HAMPIR HABIS",
    }));

  const settledPayments = allPayments.filter((p) => p.status === "SETTLED");
  const totalQrisGross = settledPayments
    .filter((p) => p.paymentMethod === "QRIS")
    .reduce((s, p) => s + p.grossAmount, 0);
  const totalQrisMdr = settledPayments
    .filter((p) => p.paymentMethod === "QRIS")
    .reduce((s, p) => s + p.mdrFee, 0);
  const totalQrisNet = settledPayments
    .filter((p) => p.paymentMethod === "QRIS")
    .reduce((s, p) => s + p.netAmount, 0);
  const totalCashGross = settledPayments
    .filter((p) => p.paymentMethod === "CASH")
    .reduce((s, p) => s + p.grossAmount, 0);
  const totalDebitGross = settledPayments
    .filter((p) => p.paymentMethod === "DEBIT")
    .reduce((s, p) => s + p.grossAmount, 0);

  const canViewQrisAudit = hasPermission(guard.session.role, "QRIS_AUDIT_LOGS");
  const canViewShifts = hasPermission(
    guard.session.role,
    "SHIFT_RECONCILIATION"
  );

  return NextResponse.json({
    kpis: {
      totalRevenue,
      totalTransactions,
      avgOrderValue,
      lowStockCount: lowStockIngredients.length,
    },
    hourlySales: hourlyBuckets,
    topMenus,
    lowStockIngredients,
    financialSummary: {
      totalQrisGross,
      totalQrisMdr,
      totalQrisNet,
      totalCashGross,
      totalDebitGross,
    },
    recentPayments: canViewQrisAudit
      ? allPayments.slice(0, 40).map((p) => {
          const ord = orderMap.get(p.orderId);
          return {
            ...p,
            orderNumber: ord?.orderNumber ?? "-",
            tableNumber: ord?.tableNumber ?? "-",
          };
        })
      : [],
    auditLogs: canViewQrisAudit
      ? allAuditLogs.map((log) => {
          const ord = log.orderId ? orderMap.get(log.orderId) : undefined;
          return {
            ...log,
            orderNumber: ord?.orderNumber ?? "-",
          };
        })
      : [],
    shifts: canViewShifts ? allShifts : [],
    ownerAuditRestricted: !canViewQrisAudit,
  });
}
