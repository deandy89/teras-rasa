import { NextResponse } from "next/server";
import { desc, eq, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { ensureDbReady } from "@/db/bootstrap";
import { orderItems, orders, paymentAuditLogs, payments } from "@/db/schema";
import {
  assertStaffPermission,
  getVerifiedStaffSession,
  getVerifiedTableGuestSession,
  recordAccessAudit,
} from "@/lib/auth";
import { publishEvent } from "@/lib/events";
import { deductStockForPaidOrder } from "@/lib/inventory";
import { createDynamicQrisCharge } from "@/lib/payment-gateway";
import { expireStaleQrisPayments } from "@/lib/order-service";
import { calculateMdrFee } from "@/lib/qris";

export const dynamic = "force-dynamic";

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  await ensureDbReady();
  await expireStaleQrisPayments();
  const db = getDb();
  const { id } = await context.params;

  const staff = await getVerifiedStaffSession();
  const guest = staff ? null : await getVerifiedTableGuestSession();

  if (!staff && !guest) {
    return NextResponse.json(
      { error: "Autentikasi atau sesi QR meja diperlukan." },
      { status: 401 }
    );
  }

  const [order] = await db
    .select()
    .from(orders)
    .where(eq(orders.id, id))
    .limit(1);

  if (!order) {
    return NextResponse.json(
      { error: "Pesanan tidak ditemukan." },
      { status: 404 }
    );
  }

  if (
    guest &&
    order.tableNumber.toLowerCase() !== guest.tableLabel.toLowerCase()
  ) {
    return NextResponse.json(
      { error: "Anda tidak memiliki akses ke pesanan meja lain." },
      { status: 403 }
    );
  }

  const [items, orderPayments] = await Promise.all([
    db.select().from(orderItems).where(eq(orderItems.orderId, id)),
    db
      .select()
      .from(payments)
      .where(eq(payments.orderId, id))
      .orderBy(desc(payments.createdAt)),
  ]);

  return NextResponse.json({
    order: {
      ...order,
      items,
      payment: orderPayments[0] ?? null,
    },
  });
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  await ensureDbReady();
  await expireStaleQrisPayments();
  const db = getDb();
  const { id } = await context.params;

  try {
    const body = (await req.json()) as {
      orderStatus?: "BARU" | "DIPROSES" | "SIAP_SAJI" | "SELESAI" | "BATAL";
      action?: "COLLECT_PAYMENT";
      paymentMethod?: "CASH" | "DEBIT" | "QRIS";
      cashReceived?: number;
      cashierName?: string;
      debitRef?: string;
      actor?: string;
    };

    // 1. Collect payment for an unpaid QR Self-Order from POS
    if (body.action === "COLLECT_PAYMENT" && body.paymentMethod) {
      const guard = await assertStaffPermission(
        "VALIDATE_QR_ORDERS",
        `/api/orders/${id}`
      );
      if (!guard.ok) return guard.response;

      const verifiedCashierName = guard.session.name;

      // Prepare external QRIS charge outside DB transaction if paymentMethod === 'QRIS'
      let preCreatedQris: Awaited<ReturnType<typeof createDynamicQrisCharge>> | null =
        null;
      if (body.paymentMethod === "QRIS") {
        const [existingOrder] = await db
          .select()
          .from(orders)
          .where(eq(orders.id, id))
          .limit(1);
        if (!existingOrder) {
          return NextResponse.json(
            { error: "Pesanan tidak ditemukan." },
            { status: 404 }
          );
        }
        if (existingOrder.paymentStatus === "PAID") {
          return NextResponse.json(
            { error: "Pesanan ini sudah berstatus LUNAS." },
            { status: 400 }
          );
        }
        preCreatedQris = await createDynamicQrisCharge({
          orderNumber: existingOrder.orderNumber,
          totalAmount: existingOrder.totalAmount,
          tableNumber: existingOrder.tableNumber,
          customerName: existingOrder.customerName,
        });
      }

      const outcome = await db.transaction(async (tx) => {
        const [order] = await tx
          .select()
          .from(orders)
          .where(eq(orders.id, id))
          .limit(1);

        if (!order) throw new Error("Pesanan tidak ditemukan.");
        if (order.paymentStatus === "PAID") {
          throw new Error("Pesanan ini sudah berstatus LUNAS.");
        }

        const method = body.paymentMethod!;
        const total = order.totalAmount;

        if (method === "CASH" || method === "DEBIT") {
          const cashReceived =
            method === "CASH"
              ? Math.max(total, body.cashReceived ?? total)
              : null;
          const cashChange =
            method === "CASH" && cashReceived !== null
              ? cashReceived - total
              : null;
          const refId =
            method === "DEBIT" && body.debitRef?.trim()
              ? `DEBIT-${order.orderNumber}-${body.debitRef.trim()}`
              : `${method}-${order.orderNumber}-${Date.now()}`;

          const [paymentRow] = await tx
            .insert(payments)
            .values({
              orderId: order.id,
              paymentMethod: method,
              gatewayProvider: "MANUAL",
              gatewayRefId: refId,
              grossAmount: total,
              mdrFee: 0,
              netAmount: total,
              cashReceived,
              cashChange,
              status: "SETTLED",
              settledAt: sql`NOW()`,
            })
            .returning();

          const [updatedOrder] = await tx
            .update(orders)
            .set({
              paymentStatus: "PAID",
              updatedAt: sql`NOW()`,
            })
            .where(eq(orders.id, order.id))
            .returning();

          await tx.insert(paymentAuditLogs).values({
            paymentId: paymentRow.id,
            orderId: order.id,
            eventType:
              method === "CASH" ? "CASH_CONFIRMED" : "DEBIT_CONFIRMED",
            actor: `CASHIER:${verifiedCashierName}`,
            rawPayload: {
              orderNumber: order.orderNumber,
              paymentMethod: method,
              grossAmount: total,
              cashReceived,
              cashChange,
            },
          });

          const alerts = await deductStockForPaidOrder(
            tx as unknown as ReturnType<typeof getDb>,
            order.id,
            order.orderNumber
          );

          return {
            order: updatedOrder,
            payment: paymentRow,
            alerts,
          };
        }

        // QRIS: create PENDING_QRIS only
        if (!preCreatedQris) {
          throw new Error("Gagal menyiapkan QRIS Dinamis.");
        }
        const mdrFee = calculateMdrFee(total);

        const [paymentRow] = await tx
          .insert(payments)
          .values({
            orderId: order.id,
            paymentMethod: "QRIS",
            gatewayProvider: preCreatedQris.provider,
            gatewayRefId: preCreatedQris.gatewayRefId,
            qrisString: preCreatedQris.qrisString,
            grossAmount: total,
            mdrFee,
            netAmount: total - mdrFee,
            status: "PENDING",
            expiresAt: preCreatedQris.expiresAt,
          })
          .returning();

        const [updatedOrder] = await tx
          .update(orders)
          .set({
            paymentStatus: "PENDING_QRIS",
            updatedAt: sql`NOW()`,
          })
          .where(eq(orders.id, order.id))
          .returning();

        await tx.insert(paymentAuditLogs).values({
          paymentId: paymentRow.id,
          orderId: order.id,
          eventType: "QRIS_CREATED",
          actor: `CASHIER:${verifiedCashierName}`,
          rawPayload: {
            orderNumber: order.orderNumber,
            provider: preCreatedQris.provider,
            gatewayRefId: preCreatedQris.gatewayRefId,
            grossAmount: total,
            expiresAt: preCreatedQris.expiresAt.toISOString(),
          },
        });

        return {
          order: updatedOrder,
          payment: paymentRow,
          alerts: [] as string[],
        };
      });

      const items = await db
        .select()
        .from(orderItems)
        .where(eq(orderItems.orderId, outcome.order.id));

      if (outcome.order.paymentStatus === "PAID") {
        publishEvent({
          type: "PAYMENT_SETTLED",
          orderId: outcome.order.id,
          orderNumber: outcome.order.orderNumber,
          tableNumber: outcome.order.tableNumber,
        });
      } else {
        publishEvent({
          type: "ORDER_UPDATED",
          orderId: outcome.order.id,
          orderNumber: outcome.order.orderNumber,
        });
      }

      if (outcome.alerts.length > 0) {
        publishEvent({
          type: "STOCK_UPDATED",
          payload: { alerts: outcome.alerts },
        });
      }

      return NextResponse.json({
        order: outcome.order,
        items,
        payment: outcome.payment,
      });
    }

    // 2. KDS Order Status Transition
    if (body.orderStatus) {
      if (body.orderStatus === "BATAL") {
        const voidGuard = await assertStaffPermission(
          "SETTLED_VOID_REFUND",
          `/api/orders/${id} (BATAL)`
        );
        if (!voidGuard.ok) return voidGuard.response;
      } else {
        const kdsGuard = await assertStaffPermission(
          "ADVANCE_TICKET_STATUS",
          `/api/orders/${id}`
        );
        if (!kdsGuard.ok) return kdsGuard.response;
      }

      const [updated] = await db
        .update(orders)
        .set({
          orderStatus: body.orderStatus,
          updatedAt: sql`NOW()`,
        })
        .where(eq(orders.id, id))
        .returning();

      if (!updated) {
        return NextResponse.json(
          { error: "Pesanan tidak ditemukan." },
          { status: 404 }
        );
      }

      if (body.orderStatus === "BATAL") {
        const staff = await getVerifiedStaffSession();
        await db.insert(paymentAuditLogs).values({
          orderId: updated.id,
          eventType: "ORDER_CANCELLED",
          actor: `OWNER:${staff?.username ?? "OWNER"}`,
          rawPayload: {
            orderNumber: updated.orderNumber,
            tableNumber: updated.tableNumber,
          },
        });
        await recordAccessAudit({
          actorUserId: staff?.userId ?? null,
          actorRole: staff?.role ?? "OWNER",
          action: "VOID_ORDER",
          targetResource: `order:${updated.orderNumber}`,
        });
      }

      publishEvent({
        type: "ORDER_UPDATED",
        orderId: updated.id,
        orderNumber: updated.orderNumber,
        tableNumber: updated.tableNumber,
        payload: { orderStatus: updated.orderStatus },
      });

      return NextResponse.json({ order: updated });
    }

    return NextResponse.json(
      { error: "Permintaan tidak valid." },
      { status: 400 }
    );
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Gagal memperbarui pesanan.",
      },
      { status: 400 }
    );
  }
}
