import { and, desc, eq, inArray, lt, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { ensureDbReady } from "@/db/bootstrap";
import {
  menuItems,
  orderItems,
  orders,
  paymentAuditLogs,
  payments,
  qrisSignalLogs,
} from "@/db/schema";
import { publishEvent } from "@/lib/events";
import { calculateOrderTotals } from "@/lib/format";
import { deductStockForPaidOrder } from "@/lib/inventory";
import { createDynamicQrisCharge } from "@/lib/payment-gateway";
import { calculateMdrFee } from "@/lib/qris";
import {
  ANDROID_QRIS_PROVIDER,
  extractOrderNumberHint,
} from "@/lib/qris-listener";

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

export interface ProcessAndroidQrisSignalParams {
  deviceId: string;
  notificationHash: string;
  sourcePackage: string;
  sourceAppName: string | null;
  title: string | null;
  rawText: string;
  parsedAmount: number;
  notifiedAt: Date | null;
  orderId: string | null;
  gatewayRefId: string | null;
  rawPayload: Record<string, unknown>;
}

export interface ProcessAndroidQrisSignalResult {
  deduplicated: boolean;
  matched: boolean;
  matchStatus:
    | "MATCHED"
    | "UNMATCHED"
    | "AMBIGUOUS"
    | "AMOUNT_MISMATCH"
    | "IGNORED";
  signalId: string;
  orderId: string | null;
  orderNumber: string | null;
  paymentId: string | null;
  reason?: string;
  expectedAmount?: number;
  receivedAmount?: number;
  candidateOrderIds?: string[];
  lowStockAlerts: string[];
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUniqueConstraintError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const code = (err as { code?: string }).code;
  const message = (err as { message?: string }).message ?? "";
  return (
    code === "23505" ||
    message.includes("duplicate key value") ||
    message.includes("qris_signal_logs_notification_hash_unique")
  );
}

/**
 * Processes a verified Android QRIS Listener notification idempotently inside
 * an ACID database transaction.
 */
export async function processAndroidQrisSignal(
  params: ProcessAndroidQrisSignalParams
): Promise<ProcessAndroidQrisSignalResult> {
  await ensureDbReady();
  await expireStaleQrisPayments();
  const db = getDb();

  try {
    const { outcome, eventMeta } = await db.transaction(async (tx) => {
      // 1. Idempotency check by notification_hash
      const [existingByHash] = await tx
        .select()
        .from(qrisSignalLogs)
        .where(eq(qrisSignalLogs.notificationHash, params.notificationHash))
        .limit(1);

      if (existingByHash) {
        let existingOrderNumber: string | null = null;
        if (existingByHash.orderId) {
          const [ord] = await tx
            .select({ orderNumber: orders.orderNumber })
            .from(orders)
            .where(eq(orders.id, existingByHash.orderId))
            .limit(1);
          existingOrderNumber = ord?.orderNumber ?? null;
        }
        return {
          eventMeta: null,
          outcome: {
            deduplicated: true,
            matched: existingByHash.matchStatus === "MATCHED",
            matchStatus:
              existingByHash.matchStatus as ProcessAndroidQrisSignalResult["matchStatus"],
            signalId: existingByHash.id,
            orderId: existingByHash.orderId,
            orderNumber: existingOrderNumber,
            paymentId: existingByHash.paymentId,
            reason: "Duplicate notification_hash",
            lowStockAlerts: [] as string[],
          },
        };
      }

      // 2. Idempotency check by gateway_ref_id (if supplied by bridge)
      if (params.gatewayRefId) {
        const [existingByGatewayPayment] = await tx
          .select()
          .from(payments)
          .where(eq(payments.gatewayRefId, params.gatewayRefId))
          .limit(1);

        if (
          existingByGatewayPayment &&
          existingByGatewayPayment.status === "SETTLED"
        ) {
          const [ord] = await tx
            .select({ orderNumber: orders.orderNumber })
            .from(orders)
            .where(eq(orders.id, existingByGatewayPayment.orderId))
            .limit(1);

          return {
            eventMeta: null,
            outcome: {
              deduplicated: true,
              matched: true,
              matchStatus: "IGNORED" as const,
              signalId: existingByGatewayPayment.id,
              orderId: existingByGatewayPayment.orderId,
              orderNumber: ord?.orderNumber ?? null,
              paymentId: existingByGatewayPayment.id,
              reason: "Duplicate gateway_ref_id already SETTLED",
              lowStockAlerts: [] as string[],
            },
          };
        }

        const [existingByGatewaySignal] = await tx
          .select()
          .from(qrisSignalLogs)
          .where(eq(qrisSignalLogs.gatewayRefId, params.gatewayRefId))
          .limit(1);

        if (
          existingByGatewaySignal &&
          existingByGatewaySignal.matchStatus === "MATCHED"
        ) {
          return {
            eventMeta: null,
            outcome: {
              deduplicated: true,
              matched: true,
              matchStatus: "IGNORED" as const,
              signalId: existingByGatewaySignal.id,
              orderId: existingByGatewaySignal.orderId,
              orderNumber: null,
              paymentId: existingByGatewaySignal.paymentId,
              reason: "Duplicate gateway_ref_id in qris_signal_logs",
              lowStockAlerts: [] as string[],
            },
          };
        }
      }

      // 3. Resolve target order (explicit order_id -> TR-xxxx hint -> unique PENDING_QRIS by exact amount)
      let targetOrder: typeof orders.$inferSelect | null = null;
      let explicitOrderRequested = false;

      if (params.orderId) {
        explicitOrderRequested = true;
        if (UUID_REGEX.test(params.orderId)) {
          const [found] = await tx
            .select()
            .from(orders)
            .where(eq(orders.id, params.orderId))
            .limit(1);
          targetOrder = found ?? null;
        } else if (/^TR-\d+$/i.test(params.orderId)) {
          const [found] = await tx
            .select()
            .from(orders)
            .where(eq(orders.orderNumber, params.orderId.toUpperCase()))
            .limit(1);
          targetOrder = found ?? null;
        }
      } else {
        const orderNumberHint = extractOrderNumberHint(params.rawText);
        if (orderNumberHint) {
          const [found] = await tx
            .select()
            .from(orders)
            .where(eq(orders.orderNumber, orderNumberHint))
            .limit(1);
          if (found) {
            targetOrder = found;
          }
        }
      }

      if (!targetOrder && !explicitOrderRequested) {
        const candidates = await tx
          .select()
          .from(orders)
          .where(
            and(
              eq(orders.paymentStatus, "PENDING_QRIS"),
              eq(orders.totalAmount, params.parsedAmount)
            )
          )
          .orderBy(desc(orders.createdAt))
          .limit(5);

        if (candidates.length === 0) {
          const [logRow] = await tx
            .insert(qrisSignalLogs)
            .values({
              notificationHash: params.notificationHash,
              deviceId: params.deviceId,
              gatewayRefId: params.gatewayRefId,
              sourcePackage: params.sourcePackage,
              sourceAppName: params.sourceAppName,
              title: params.title,
              rawText: params.rawText,
              parsedAmount: params.parsedAmount,
              notifiedAt: params.notifiedAt,
              orderId: null,
              paymentId: null,
              matchStatus: "UNMATCHED",
              rawPayload: params.rawPayload,
            })
            .returning();

          return {
            eventMeta: null,
            outcome: {
              deduplicated: false,
              matched: false,
              matchStatus: "UNMATCHED" as const,
              signalId: logRow.id,
              orderId: null,
              orderNumber: null,
              paymentId: null,
              reason: "Tidak ada order PENDING_QRIS dengan nominal yang cocok",
              lowStockAlerts: [] as string[],
            },
          };
        }

        if (candidates.length > 1) {
          const [logRow] = await tx
            .insert(qrisSignalLogs)
            .values({
              notificationHash: params.notificationHash,
              deviceId: params.deviceId,
              gatewayRefId: params.gatewayRefId,
              sourcePackage: params.sourcePackage,
              sourceAppName: params.sourceAppName,
              title: params.title,
              rawText: params.rawText,
              parsedAmount: params.parsedAmount,
              notifiedAt: params.notifiedAt,
              orderId: null,
              paymentId: null,
              matchStatus: "AMBIGUOUS",
              rawPayload: params.rawPayload,
            })
            .returning();

          return {
            eventMeta: null,
            outcome: {
              deduplicated: false,
              matched: false,
              matchStatus: "AMBIGUOUS" as const,
              signalId: logRow.id,
              orderId: null,
              orderNumber: null,
              paymentId: null,
              candidateOrderIds: candidates.map((c) => c.id),
              reason: "Lebih dari satu order PENDING_QRIS memiliki nominal yang sama",
              lowStockAlerts: [] as string[],
            },
          };
        }

        targetOrder = candidates[0];
      }

      if (!targetOrder) {
        const [logRow] = await tx
          .insert(qrisSignalLogs)
          .values({
            notificationHash: params.notificationHash,
            deviceId: params.deviceId,
            gatewayRefId: params.gatewayRefId,
            sourcePackage: params.sourcePackage,
            sourceAppName: params.sourceAppName,
            title: params.title,
            rawText: params.rawText,
            parsedAmount: params.parsedAmount,
            notifiedAt: params.notifiedAt,
            orderId: null,
            paymentId: null,
            matchStatus: "UNMATCHED",
            rawPayload: params.rawPayload,
          })
          .returning();

        return {
          eventMeta: null,
          outcome: {
            deduplicated: false,
            matched: false,
            matchStatus: "UNMATCHED" as const,
            signalId: logRow.id,
            orderId: null,
            orderNumber: null,
            paymentId: null,
            reason: "Order yang dirujuk tidak ditemukan",
            lowStockAlerts: [] as string[],
          },
        };
      }

      // 4. Reject re-settlement if order already PAID
      if (targetOrder.paymentStatus === "PAID") {
        const [settledPayment] = await tx
          .select()
          .from(payments)
          .where(
            and(
              eq(payments.orderId, targetOrder.id),
              eq(payments.status, "SETTLED")
            )
          )
          .orderBy(desc(payments.createdAt))
          .limit(1);

        const [logRow] = await tx
          .insert(qrisSignalLogs)
          .values({
            notificationHash: params.notificationHash,
            deviceId: params.deviceId,
            gatewayRefId: params.gatewayRefId,
            sourcePackage: params.sourcePackage,
            sourceAppName: params.sourceAppName,
            title: params.title,
            rawText: params.rawText,
            parsedAmount: params.parsedAmount,
            notifiedAt: params.notifiedAt,
            orderId: targetOrder.id,
            paymentId: settledPayment?.id ?? null,
            matchStatus: "IGNORED",
            rawPayload: params.rawPayload,
          })
          .returning();

        return {
          eventMeta: null,
          outcome: {
            deduplicated: true,
            matched: false,
            matchStatus: "IGNORED" as const,
            signalId: logRow.id,
            orderId: targetOrder.id,
            orderNumber: targetOrder.orderNumber,
            paymentId: settledPayment?.id ?? null,
            reason: "Order sudah berstatus PAID",
            lowStockAlerts: [] as string[],
          },
        };
      }

      // 5. Verify exact amount match
      if (targetOrder.totalAmount !== params.parsedAmount) {
        const [logRow] = await tx
          .insert(qrisSignalLogs)
          .values({
            notificationHash: params.notificationHash,
            deviceId: params.deviceId,
            gatewayRefId: params.gatewayRefId,
            sourcePackage: params.sourcePackage,
            sourceAppName: params.sourceAppName,
            title: params.title,
            rawText: params.rawText,
            parsedAmount: params.parsedAmount,
            notifiedAt: params.notifiedAt,
            orderId: targetOrder.id,
            paymentId: null,
            matchStatus: "AMOUNT_MISMATCH",
            rawPayload: params.rawPayload,
          })
          .returning();

        return {
          eventMeta: null,
          outcome: {
            deduplicated: false,
            matched: false,
            matchStatus: "AMOUNT_MISMATCH" as const,
            signalId: logRow.id,
            orderId: targetOrder.id,
            orderNumber: targetOrder.orderNumber,
            paymentId: null,
            expectedAmount: targetOrder.totalAmount,
            receivedAmount: params.parsedAmount,
            reason: "Nominal notifikasi tidak sama dengan total order",
            lowStockAlerts: [] as string[],
          },
        };
      }

      // 6. Map and persist QRIS settlement safely inside ACID transaction
      const mdrFee = calculateMdrFee(params.parsedAmount);
      const netAmount = params.parsedAmount - mdrFee;
      const fallbackGatewayRef = `QL-${params.notificationHash.slice(0, 32)}`.slice(
        0,
        100
      );
      const requestedGatewayRef = params.gatewayRefId
        ? params.gatewayRefId.slice(0, 100)
        : null;

      const [existingPayment] = await tx
        .select()
        .from(payments)
        .where(eq(payments.orderId, targetOrder.id))
        .orderBy(desc(payments.createdAt))
        .limit(1);

      let settledPayment: typeof payments.$inferSelect;
      if (existingPayment) {
        const [updated] = await tx
          .update(payments)
          .set({
            paymentMethod: "QRIS",
            gatewayProvider: ANDROID_QRIS_PROVIDER,
            gatewayRefId:
              requestedGatewayRef ??
              existingPayment.gatewayRefId ??
              fallbackGatewayRef,
            grossAmount: params.parsedAmount,
            mdrFee,
            netAmount,
            status: "SETTLED",
            settledAt: sql`NOW()`,
          })
          .where(eq(payments.id, existingPayment.id))
          .returning();
        settledPayment = updated;
      } else {
        const [inserted] = await tx
          .insert(payments)
          .values({
            orderId: targetOrder.id,
            paymentMethod: "QRIS",
            gatewayProvider: ANDROID_QRIS_PROVIDER,
            gatewayRefId: requestedGatewayRef ?? fallbackGatewayRef,
            qrisString: null,
            grossAmount: params.parsedAmount,
            mdrFee,
            netAmount,
            status: "SETTLED",
            settledAt: sql`NOW()`,
          })
          .returning();
        settledPayment = inserted;
      }

      const [updatedOrder] = await tx
        .update(orders)
        .set({
          paymentStatus: "PAID",
          updatedAt: sql`NOW()`,
        })
        .where(eq(orders.id, targetOrder.id))
        .returning();

      await tx.insert(paymentAuditLogs).values({
        paymentId: settledPayment.id,
        orderId: updatedOrder.id,
        eventType: "ANDROID_QRIS_SETTLED",
        actor: `DEVICE:${params.deviceId}`.slice(0, 50),
        rawPayload: params.rawPayload,
      });

      const lowStockAlerts = await deductStockForPaidOrder(
        tx as unknown as ReturnType<typeof getDb>,
        updatedOrder.id,
        updatedOrder.orderNumber
      );

      const [logRow] = await tx
        .insert(qrisSignalLogs)
        .values({
          notificationHash: params.notificationHash,
          deviceId: params.deviceId,
          gatewayRefId: params.gatewayRefId,
          sourcePackage: params.sourcePackage,
          sourceAppName: params.sourceAppName,
          title: params.title,
          rawText: params.rawText,
          parsedAmount: params.parsedAmount,
          notifiedAt: params.notifiedAt,
          orderId: updatedOrder.id,
          paymentId: settledPayment.id,
          matchStatus: "MATCHED",
          rawPayload: params.rawPayload,
        })
        .returning();

      return {
        eventMeta: {
          orderId: updatedOrder.id,
          orderNumber: updatedOrder.orderNumber,
          tableNumber: updatedOrder.tableNumber,
          lowStockAlerts,
        },
        outcome: {
          deduplicated: false,
          matched: true,
          matchStatus: "MATCHED" as const,
          signalId: logRow.id,
          orderId: updatedOrder.id,
          orderNumber: updatedOrder.orderNumber,
          paymentId: settledPayment.id,
          lowStockAlerts,
        },
      };
    });

    if (eventMeta) {
      publishEvent({
        type: "PAYMENT_SETTLED",
        orderId: eventMeta.orderId,
        orderNumber: eventMeta.orderNumber,
        tableNumber: eventMeta.tableNumber,
      });
      if (eventMeta.lowStockAlerts.length > 0) {
        publishEvent({
          type: "STOCK_UPDATED",
          payload: { alerts: eventMeta.lowStockAlerts },
        });
      }
    }

    return outcome;
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      const [existingByHash] = await db
        .select()
        .from(qrisSignalLogs)
        .where(eq(qrisSignalLogs.notificationHash, params.notificationHash))
        .limit(1);

      if (existingByHash) {
        return {
          deduplicated: true,
          matched: existingByHash.matchStatus === "MATCHED",
          matchStatus:
            existingByHash.matchStatus as ProcessAndroidQrisSignalResult["matchStatus"],
          signalId: existingByHash.id,
          orderId: existingByHash.orderId,
          orderNumber: null,
          paymentId: existingByHash.paymentId,
          reason: "Duplicate notification_hash",
          lowStockAlerts: [],
        };
      }
    }
    throw error;
  }
}
