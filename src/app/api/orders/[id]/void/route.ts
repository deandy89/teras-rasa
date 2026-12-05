import { NextResponse } from "next/server";
import { desc, eq, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { ensureDbReady } from "@/db/bootstrap";
import { orders, paymentAuditLogs, payments } from "@/db/schema";
import { assertStaffPermission, recordAccessAudit } from "@/lib/auth";
import { publishEvent } from "@/lib/events";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const guard = await assertStaffPermission(
    "SETTLED_VOID_REFUND",
    "/api/orders/[id]/void"
  );
  if (!guard.ok) return guard.response;

  await ensureDbReady();
  const db = getDb();
  const { id } = await context.params;

  try {
    const body = (await req.json()) as { reason?: string };
    const reason = body.reason?.trim() || "Void resmi oleh Owner";

    const result = await db.transaction(async (tx) => {
      const [order] = await tx
        .select()
        .from(orders)
        .where(eq(orders.id, id))
        .limit(1);

      if (!order) return null;

      const [updatedOrder] = await tx
        .update(orders)
        .set({
          orderStatus: "BATAL",
          updatedAt: sql`NOW()`,
        })
        .where(eq(orders.id, id))
        .returning();

      const [latestPayment] = await tx
        .select()
        .from(payments)
        .where(eq(payments.orderId, id))
        .orderBy(desc(payments.createdAt))
        .limit(1);

      if (latestPayment) {
        await tx
          .update(payments)
          .set({ status: "REFUNDED" })
          .where(eq(payments.id, latestPayment.id));
      }

      await tx.insert(paymentAuditLogs).values({
        paymentId: latestPayment?.id ?? null,
        orderId: id,
        eventType: "ORDER_VOID_REFUNDED",
        actor: `OWNER:${guard.session.username}`,
        rawPayload: {
          orderNumber: order.orderNumber,
          previousPaymentStatus: order.paymentStatus,
          reason,
        },
      });

      return updatedOrder;
    });

    if (!result) {
      return NextResponse.json(
        { error: "Pesanan tidak ditemukan." },
        { status: 404 }
      );
    }

    await recordAccessAudit({
      actorUserId: guard.session.userId,
      actorRole: guard.session.role,
      action: "VOID_ORDER",
      targetResource: `order:${result.orderNumber}`,
      metadata: { orderId: id, reason },
    });

    publishEvent({
      type: "ORDER_UPDATED",
      orderId: result.id,
      orderNumber: result.orderNumber,
      tableNumber: result.tableNumber,
      payload: { orderStatus: "BATAL" },
    });

    return NextResponse.json({ order: result });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Gagal melakukan void pesanan." },
      { status: 500 }
    );
  }
}
