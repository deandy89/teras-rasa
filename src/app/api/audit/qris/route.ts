import { NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { ensureDbReady } from "@/db/bootstrap";
import {
  accessAuditLogs,
  orders,
  paymentAuditLogs,
  payments,
} from "@/db/schema";
import { assertStaffPermission } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function GET() {
  const guard = await assertStaffPermission("QRIS_AUDIT_LOGS", "/api/audit/qris");
  if (!guard.ok) return guard.response;

  await ensureDbReady();
  const db = getDb();

  const [qrisPayments, paymentLogs, accessLogs, allOrders] = await Promise.all([
    db
      .select()
      .from(payments)
      .where(eq(payments.paymentMethod, "QRIS"))
      .orderBy(desc(payments.createdAt))
      .limit(100),
    db
      .select()
      .from(paymentAuditLogs)
      .orderBy(desc(paymentAuditLogs.createdAt))
      .limit(100),
    db
      .select()
      .from(accessAuditLogs)
      .orderBy(desc(accessAuditLogs.createdAt))
      .limit(100),
    db.select({ id: orders.id, orderNumber: orders.orderNumber, tableNumber: orders.tableNumber }).from(orders),
  ]);

  const orderMap = new Map(allOrders.map((o) => [o.id, o]));

  return NextResponse.json({
    qrisPayments: qrisPayments.map((p) => ({
      ...p,
      orderNumber: orderMap.get(p.orderId)?.orderNumber ?? "-",
      tableNumber: orderMap.get(p.orderId)?.tableNumber ?? "-",
    })),
    paymentAuditLogs: paymentLogs.map((l) => ({
      ...l,
      orderNumber: l.orderId ? orderMap.get(l.orderId)?.orderNumber ?? "-" : "-",
    })),
    accessAuditLogs: accessLogs,
  });
}
