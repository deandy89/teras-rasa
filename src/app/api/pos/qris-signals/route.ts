import { NextResponse } from "next/server";
import { desc } from "drizzle-orm";
import { getDb } from "@/db";
import { ensureDbReady } from "@/db/bootstrap";
import { orders, qrisSignalLogs } from "@/db/schema";
import { assertStaffPermission } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function GET() {
  const guard = await assertStaffPermission(
    "VALIDATE_QR_ORDERS",
    "/api/pos/qris-signals"
  );
  if (!guard.ok) return guard.response;

  await ensureDbReady();
  const db = getDb();

  const [signalRows, recentOrders] = await Promise.all([
    db
      .select({
        id: qrisSignalLogs.id,
        deviceId: qrisSignalLogs.deviceId,
        sourcePackage: qrisSignalLogs.sourcePackage,
        sourceAppName: qrisSignalLogs.sourceAppName,
        parsedAmount: qrisSignalLogs.parsedAmount,
        orderId: qrisSignalLogs.orderId,
        paymentId: qrisSignalLogs.paymentId,
        matchStatus: qrisSignalLogs.matchStatus,
        createdAt: qrisSignalLogs.createdAt,
      })
      .from(qrisSignalLogs)
      .orderBy(desc(qrisSignalLogs.createdAt))
      .limit(20),
    db
      .select({
        id: orders.id,
        orderNumber: orders.orderNumber,
        tableNumber: orders.tableNumber,
      })
      .from(orders)
      .orderBy(desc(orders.createdAt))
      .limit(200),
  ]);

  const orderMap = new Map(recentOrders.map((o) => [o.id, o]));

  return NextResponse.json({
    signals: signalRows.map((s) => ({
      ...s,
      orderNumber: s.orderId ? orderMap.get(s.orderId)?.orderNumber ?? null : null,
      tableNumber: s.orderId ? orderMap.get(s.orderId)?.tableNumber ?? null : null,
    })),
  });
}
