import { and, desc, eq, inArray, lt, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { ensureDbReady } from "@/db/bootstrap";
import {
  menuItems,
  orderItems,
  orders,
  paymentAuditLogs,
  payments,
} from "@/db/schema";
import { publishEvent } from "@/lib/events";
import { calculateOrderTotals } from "@/lib/format";
import { deductStockForPaidOrder } from "@/lib/inventory";
import { createDynamicQrisCharge } from "@/lib/payment-gateway";
import { calculateMdrFee } from "@/lib/qris";

export interface IncomingOrderItemInput {
  menuItemId: string;
  quantity: number;
  notes?: string;
}

export interface CreateOrderInput {
  tableNumber: string;
  customerName?: string;
  orderSource: "QR_SELF_ORDER" | "POS_CASHIER";
  items: IncomingOrderItemInput[];
  paymentMethod?: "NONE" | "CASH" | "DEBIT" | "QRIS";
  cashReceived?: number;
  cashierName?: string;
  debitRef?: string;
}

export async function generateNextOrderNumber(): Promise<string> {
  const db = getDb();
  const latest = await db
    .select({ orderNumber: orders.orderNumber })
    .from(orders)
    .orderBy(desc(orders.createdAt))
    .limit(20);

  let maxNum = 1025;
  for (const row of latest) {
    const match = row.orderNumber.match(/^TR-(\d+)$/);
    if (match) {
      const parsed = Number.parseInt(match[1], 10);
      if (parsed > maxNum) maxNum = parsed;
    }
  }
  return `TR-${maxNum + 1}`;
}

export async function createOrderWithOptionalPayment(input: CreateOrderInput) {
  await ensureDbReady();
  const db = getDb();

  if (!input.items || input.items.length === 0) {
    throw new Error("Keranjang pesanan masih kosong.");
  }

  const menuIds = Array.from(new Set(input.items.map((i) => i.menuItemId)));
  const dbMenus = await db
    .select()
    .from(menuItems)
    .where(inArray(menuItems.id, menuIds));

  const menuMap = new Map(dbMenus.map((m) => [m.id, m]));

  const resolvedItems = input.items.map((reqItem) => {
    const menu = menuMap.get(reqItem.menuItemId);
    if (!menu) {
      throw new Error(`Menu dengan ID ${reqItem.menuItemId} tidak ditemukan.`);
    }
    if (!menu.isAvailable) {
      throw new Error(`Menu "${menu.name}" sedang habis.`);
    }
    const qty = Math.max(1, Math.floor(reqItem.quantity));
    return {
      menuItemId: menu.id,
      itemName: menu.name,
      unitPrice: menu.price,
      quantity: qty,
      notes: reqItem.notes?.trim() || null,
    };
  });

  const { subtotal, taxAmount, totalAmount } =
    calculateOrderTotals(resolvedItems);
  const orderNumber = await generateNextOrderNumber();
  const method = input.paymentMethod ?? "NONE";

  const qrisCharge =
    method === "QRIS"
      ? await createDynamicQrisCharge({
          orderNumber,
          totalAmount,
          tableNumber: input.tableNumber,
          customerName: input.customerName,
        })
      : null;

  const result = await db.transaction(async (tx) => {
    const paymentStatus =
      method === "CASH" || method === "DEBIT"
        ? "PAID"
        : method === "QRIS"
          ? "PENDING_QRIS"
          : "UNPAID";

    const [createdOrder] = await tx
      .insert(orders)
      .values({
        orderNumber,
        tableNumber: input.tableNumber,
        customerName: input.customerName?.trim() || null,
        orderSource: input.orderSource,
        orderStatus: "BARU",
        paymentStatus,
        subtotal,
        taxAmount,
        totalAmount,
      })
      .returning();

    const createdItems = await tx
      .insert(orderItems)
      .values(
        resolvedItems.map((it) => ({
          orderId: createdOrder.id,
          menuItemId: it.menuItemId,
          itemName: it.itemName,
          unitPrice: it.unitPrice,
          quantity: it.quantity,
          notes: it.notes,
        }))
      )
      .returning();

    let createdPayment = null;
    let lowStockAlerts: string[] = [];

    if (method === "CASH" || method === "DEBIT") {
      const cashReceived =
        method === "CASH"
          ? Math.max(totalAmount, input.cashReceived ?? totalAmount)
          : null;
      const cashChange =
        method === "CASH" && cashReceived !== null
          ? cashReceived - totalAmount
          : null;
      const refId =
        method === "DEBIT" && input.debitRef?.trim()
          ? `DEBIT-${orderNumber}-${input.debitRef.trim()}`
          : `${method}-${orderNumber}-${Date.now()}`;

      const [paymentRow] = await tx
        .insert(payments)
        .values({
          orderId: createdOrder.id,
          paymentMethod: method,
          gatewayProvider: "MANUAL",
          gatewayRefId: refId,
          grossAmount: totalAmount,
          mdrFee: 0,
          netAmount: totalAmount,
          cashReceived,
          cashChange,
          status: "SETTLED",
          settledAt: sql`NOW()`,
        })
        .returning();

      createdPayment = paymentRow;

      await tx.insert(paymentAuditLogs).values({
        paymentId: paymentRow.id,
        orderId: createdOrder.id,
        eventType: method === "CASH" ? "CASH_CONFIRMED" : "DEBIT_CONFIRMED",
        actor: `CASHIER:${input.cashierName?.trim() || "Kasir"}`,
        rawPayload: {
          orderNumber,
          paymentMethod: method,
          grossAmount: totalAmount,
          cashReceived,
          cashChange,
          debitRef: input.debitRef ?? null,
        },
      });

      lowStockAlerts = await deductStockForPaidOrder(
        tx as unknown as ReturnType<typeof getDb>,
        createdOrder.id,
        orderNumber
      );
    } else if (method === "QRIS" && qrisCharge) {
      const mdrFee = calculateMdrFee(totalAmount);

      const [paymentRow] = await tx
        .insert(payments)
        .values({
          orderId: createdOrder.id,
          paymentMethod: "QRIS",
          gatewayProvider: qrisCharge.provider,
          gatewayRefId: qrisCharge.gatewayRefId,
          qrisString: qrisCharge.qrisString,
          grossAmount: totalAmount,
          mdrFee,
          netAmount: totalAmount - mdrFee,
          status: "PENDING",
          expiresAt: qrisCharge.expiresAt,
        })
        .returning();

      createdPayment = paymentRow;

      await tx.insert(paymentAuditLogs).values({
        paymentId: paymentRow.id,
        orderId: createdOrder.id,
        eventType: "QRIS_CREATED",
        actor:
          input.orderSource === "QR_SELF_ORDER"
            ? `CUSTOMER:${input.tableNumber}`
            : `CASHIER:${input.cashierName?.trim() || "Kasir"}`,
        rawPayload: {
          orderNumber,
          provider: qrisCharge.provider,
          gatewayRefId: qrisCharge.gatewayRefId,
          grossAmount: totalAmount,
          expiresAt: qrisCharge.expiresAt.toISOString(),
        },
      });
    }

    return {
      order: createdOrder,
      items: createdItems,
      payment: createdPayment,
      lowStockAlerts,
    };
  });

  publishEvent({
    type: "ORDER_CREATED",
    orderId: result.order.id,
    orderNumber: result.order.orderNumber,
    tableNumber: result.order.tableNumber,
    payload: {
      paymentStatus: result.order.paymentStatus,
      orderSource: result.order.orderSource,
    },
  });

  if (result.order.paymentStatus === "PAID") {
    publishEvent({
      type: "PAYMENT_SETTLED",
      orderId: result.order.id,
      orderNumber: result.order.orderNumber,
      tableNumber: result.order.tableNumber,
    });
  }
  if (result.lowStockAlerts.length > 0) {
    publishEvent({
      type: "STOCK_UPDATED",
      payload: { alerts: result.lowStockAlerts },
    });
  }

  return result;
}

export async function expireStaleQrisPayments(): Promise<number> {
  await ensureDbReady();
  const db = getDb();

  const expiredPayments = await db
    .select()
    .from(payments)
    .where(and(eq(payments.status, "PENDING"), lt(payments.expiresAt, new Date())));

  if (expiredPayments.length === 0) return 0;

  await db.transaction(async (tx) => {
    for (const p of expiredPayments) {
      await tx
        .update(payments)
        .set({ status: "EXPIRED" })
        .where(eq(payments.id, p.id));

      await tx
        .update(orders)
        .set({ paymentStatus: "EXPIRED", updatedAt: sql`NOW()` })
        .where(eq(orders.id, p.orderId));

      await tx.insert(paymentAuditLogs).values({
        paymentId: p.id,
        orderId: p.orderId,
        eventType: "QRIS_AUTO_EXPIRED",
        actor: "SYSTEM_EXPIRY",
        rawPayload: {
          gatewayRefId: p.gatewayRefId,
          expiredAt: p.expiresAt?.toISOString() ?? null,
        },
      });
    }
  });

  return expiredPayments.length;
}

export async function processVerifiedQrisSettlement(params: {
  orderNumber: string;
  gatewayRefId?: string | null;
  provider: string;
  grossAmount?: number;
  status: "SETTLED" | "EXPIRED" | "FAILED";
  rawPayload: Record<string, unknown>;
}) {
  await ensureDbReady();
  const db = getDb();

  const outcome = await db.transaction(async (tx) => {
    const [order] = await tx
      .select()
      .from(orders)
      .where(eq(orders.orderNumber, params.orderNumber))
      .limit(1);

    if (!order) {
      return { found: false as const };
    }

    const [payment] = await tx
      .select()
      .from(payments)
      .where(eq(payments.orderId, order.id))
      .orderBy(desc(payments.createdAt))
      .limit(1);

    if (!payment) {
      return { found: false as const };
    }

    // Exact-amount Zero-Discrepancy guard
    if (
      params.status === "SETTLED" &&
      params.grossAmount !== undefined &&
      Math.round(params.grossAmount) !== order.totalAmount
    ) {
      await tx.insert(paymentAuditLogs).values({
        paymentId: payment.id,
        orderId: order.id,
        eventType: "WEBHOOK_AMOUNT_MISMATCH",
        actor: "SYSTEM_WEBHOOK",
        rawPayload: {
          expected: order.totalAmount,
          received: params.grossAmount,
          raw: params.rawPayload,
        },
      });
      return {
        found: true as const,
        amountMismatch: true as const,
        expectedAmount: order.totalAmount,
        receivedAmount: params.grossAmount,
      };
    }

    // Idempotency protection: already settled!
    if (payment.status === "SETTLED") {
      return {
        found: true as const,
        amountMismatch: false as const,
        alreadyProcessed: true,
        order,
        payment,
        lowStockAlerts: [] as string[],
      };
    }

    if (params.status === "SETTLED") {
      const [updatedPayment] = await tx
        .update(payments)
        .set({
          status: "SETTLED",
          gatewayProvider: params.provider,
          settledAt: sql`NOW()`,
        })
        .where(eq(payments.id, payment.id))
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
        paymentId: payment.id,
        orderId: order.id,
        eventType: "WEBHOOK_SETTLED",
        actor: "SYSTEM_WEBHOOK",
        rawPayload: params.rawPayload,
      });

      const lowStockAlerts = await deductStockForPaidOrder(
        tx as unknown as ReturnType<typeof getDb>,
        order.id,
        order.orderNumber
      );

      return {
        found: true as const,
        amountMismatch: false as const,
        alreadyProcessed: false,
        order: updatedOrder,
        payment: updatedPayment,
        lowStockAlerts,
      };
    }

    // EXPIRED / FAILED
    const [updatedPayment] = await tx
      .update(payments)
      .set({
        status: params.status,
      })
      .where(eq(payments.id, payment.id))
      .returning();

    const [updatedOrder] = await tx
      .update(orders)
      .set({
        paymentStatus: params.status === "EXPIRED" ? "EXPIRED" : "UNPAID",
        updatedAt: sql`NOW()`,
      })
      .where(eq(orders.id, order.id))
      .returning();

    await tx.insert(paymentAuditLogs).values({
      paymentId: payment.id,
      orderId: order.id,
      eventType: params.status === "EXPIRED" ? "QRIS_EXPIRED" : "QRIS_FAILED",
      actor: "SYSTEM_WEBHOOK",
      rawPayload: params.rawPayload,
    });

    return {
      found: true as const,
      amountMismatch: false as const,
      alreadyProcessed: false,
      order: updatedOrder,
      payment: updatedPayment,
      lowStockAlerts: [] as string[],
    };
  });

  if (
    outcome.found &&
    !outcome.amountMismatch &&
    !outcome.alreadyProcessed
  ) {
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
        tableNumber: outcome.order.tableNumber,
      });
    }
    if (outcome.lowStockAlerts.length > 0) {
      publishEvent({
        type: "STOCK_UPDATED",
        payload: { alerts: outcome.lowStockAlerts },
      });
    }
  }

  return outcome;
}
