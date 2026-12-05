import { NextResponse } from "next/server";
import { desc, inArray } from "drizzle-orm";
import { getDb } from "@/db";
import { ensureDbReady } from "@/db/bootstrap";
import { orderItems, orders, payments } from "@/db/schema";
import {
  getVerifiedStaffSession,
  getVerifiedTableGuestSession,
  recordAccessAudit,
} from "@/lib/auth";
import {
  createOrderWithOptionalPayment,
  expireStaleQrisPayments,
  type CreateOrderInput,
} from "@/lib/order-service";
import { hasPermission } from "@/types/rbac";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  await ensureDbReady();
  await expireStaleQrisPayments();
  const db = getDb();

  const { searchParams } = new URL(req.url);
  const view = searchParams.get("view"); // 'kds' | 'pos_unpaid' | 'own_table' | 'all'
  const table = searchParams.get("table");
  const limitParam = Number(searchParams.get("limit") ?? "60");
  const limit = Number.isFinite(limitParam)
    ? Math.min(200, Math.max(1, limitParam))
    : 60;

  const staff = await getVerifiedStaffSession();
  const guest = staff ? null : await getVerifiedTableGuestSession();

  if (!staff && !guest) {
    return NextResponse.json(
      { error: "Sesi meja atau autentikasi staf diperlukan." },
      { status: 401 }
    );
  }

  // Enforce strict role permissions when accessed by staff
  if (staff) {
    if (view === "kds" && !hasPermission(staff.role, "KDS_DISPLAY")) {
      await recordAccessAudit({
        actorUserId: staff.userId,
        actorRole: staff.role,
        action: "FORBIDDEN_ACCESS",
        targetResource: "/api/orders?view=kds",
      });
      return NextResponse.json(
        { error: "Akses ditolak: hanya Dapur/Barista atau Owner." },
        { status: 403 }
      );
    }
    if (
      (view === "pos_unpaid" || view === "all" || !view) &&
      !hasPermission(staff.role, "POS_CASHIER") &&
      !hasPermission(staff.role, "DAILY_REPORTS") &&
      !(view === "own_table")
    ) {
      await recordAccessAudit({
        actorUserId: staff.userId,
        actorRole: staff.role,
        action: "FORBIDDEN_ACCESS",
        targetResource: `/api/orders?view=${view ?? "all"}`,
      });
      return NextResponse.json(
        { error: "Akses ditolak untuk daftar pesanan ini." },
        { status: 403 }
      );
    }
  }

  let orderRows = await db
    .select()
    .from(orders)
    .orderBy(desc(orders.createdAt))
    .limit(limit);

  if (guest) {
    // Customer guest session is strictly scoped to their own QR table!
    orderRows = orderRows.filter(
      (o) => o.tableNumber.toLowerCase() === guest.tableLabel.toLowerCase()
    );
  } else if (view === "kds") {
    orderRows = orderRows.filter(
      (o) => o.paymentStatus === "PAID" && o.orderStatus !== "BATAL"
    );
  } else if (view === "pos_unpaid") {
    orderRows = orderRows.filter(
      (o) =>
        (o.paymentStatus === "UNPAID" || o.paymentStatus === "PENDING_QRIS") &&
        o.orderStatus !== "BATAL"
    );
  }

  if (staff && table) {
    orderRows = orderRows.filter(
      (o) => o.tableNumber.toLowerCase() === table.toLowerCase()
    );
  }

  const orderIds = orderRows.map((o) => o.id);
  const [itemRows, paymentRows] =
    orderIds.length > 0
      ? await Promise.all([
          db
            .select()
            .from(orderItems)
            .where(inArray(orderItems.orderId, orderIds)),
          db
            .select()
            .from(payments)
            .where(inArray(payments.orderId, orderIds))
            .orderBy(desc(payments.createdAt)),
        ])
      : [[], []];

  const itemsByOrder = new Map<string, typeof itemRows>();
  for (const item of itemRows) {
    const arr = itemsByOrder.get(item.orderId) ?? [];
    arr.push(item);
    itemsByOrder.set(item.orderId, arr);
  }

  const latestPaymentByOrder = new Map<string, (typeof paymentRows)[number]>();
  for (const p of paymentRows) {
    if (!latestPaymentByOrder.has(p.orderId)) {
      latestPaymentByOrder.set(p.orderId, p);
    }
  }

  const enriched = orderRows.map((o) => ({
    ...o,
    items: itemsByOrder.get(o.id) ?? [],
    payment: latestPaymentByOrder.get(o.id) ?? null,
  }));

  return NextResponse.json({ orders: enriched });
}

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as CreateOrderInput;
    const staff = await getVerifiedStaffSession();

    const isPosOperation =
      body.orderSource === "POS_CASHIER" ||
      body.paymentMethod === "CASH" ||
      body.paymentMethod === "DEBIT";

    if (isPosOperation) {
      if (!staff || !hasPermission(staff.role, "POS_CASHIER")) {
        if (staff) {
          await recordAccessAudit({
            actorUserId: staff.userId,
            actorRole: staff.role,
            action: "FORBIDDEN_ACCESS",
            targetResource: "POST /api/orders (POS)",
          });
        }
        return NextResponse.json(
          { error: "Hanya Kasir atau Owner yang dapat memproses transaksi POS." },
          { status: staff ? 403 : 401 }
        );
      }
      // Override cashier name from verified session for accountability
      body.cashierName = staff.name;
    } else {
      // Customer Self-Order QR: must be bound to their own QR table session unless staff
      if (!staff) {
        const guest = await getVerifiedTableGuestSession();
        if (!guest) {
          return NextResponse.json(
            { error: "Sesi meja QR diperlukan untuk memesan." },
            { status: 401 }
          );
        }
        if (
          body.tableNumber.trim().toLowerCase() !==
          guest.tableLabel.toLowerCase()
        ) {
          return NextResponse.json(
            {
              error: `Sesi QR ini hanya berlaku untuk ${guest.tableLabel}, tidak dapat memesan atas nama ${body.tableNumber}.`,
            },
            { status: 403 }
          );
        }
      }
    }

    const result = await createOrderWithOptionalPayment(body);
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      {
        error: err instanceof Error ? err.message : "Gagal memproses pesanan.",
      },
      { status: 400 }
    );
  }
}
