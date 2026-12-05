import { NextResponse } from "next/server";
import { desc, eq, gte, isNull, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { ensureDbReady } from "@/db/bootstrap";
import { cashierShifts, payments } from "@/db/schema";
import { publishEvent } from "@/lib/events";
import { assertAnyStaffPermission, assertStaffPermission } from "@/lib/auth";
import { hasPermission } from "@/types/rbac";

export const dynamic = "force-dynamic";

export async function GET() {
  const guard = await assertAnyStaffPermission(
    ["OPEN_CLOSE_SHIFT", "SHIFT_RECONCILIATION"],
    "/api/shifts"
  );
  if (!guard.ok) return guard.response;

  await ensureDbReady();
  const db = getDb();

  const [openShifts, historyShifts] = await Promise.all([
    db
      .select()
      .from(cashierShifts)
      .where(isNull(cashierShifts.closedAt))
      .orderBy(desc(cashierShifts.openedAt))
      .limit(1),
    db
      .select()
      .from(cashierShifts)
      .orderBy(desc(cashierShifts.openedAt))
      .limit(20),
  ]);

  const activeShift = openShifts[0] ?? null;
  let summary = {
    cashSales: 0,
    qrisVerifiedSales: 0,
    qrisNetSettlement: 0,
    qrisMdrTotal: 0,
    debitSales: 0,
    expectedDrawerCash: activeShift?.openingCash ?? 0,
    settledCount: 0,
  };

  if (activeShift) {
    const settledPayments = await db
      .select()
      .from(payments)
      .where(gte(payments.createdAt, activeShift.openedAt));

    const onlySettled = settledPayments.filter((p) => p.status === "SETTLED");
    let cashSales = 0;
    let qrisVerifiedSales = 0;
    let qrisNetSettlement = 0;
    let qrisMdrTotal = 0;
    let debitSales = 0;

    for (const p of onlySettled) {
      if (p.paymentMethod === "CASH") cashSales += p.grossAmount;
      else if (p.paymentMethod === "QRIS") {
        qrisVerifiedSales += p.grossAmount;
        qrisNetSettlement += p.netAmount;
        qrisMdrTotal += p.mdrFee;
      } else if (p.paymentMethod === "DEBIT") {
        debitSales += p.grossAmount;
      }
    }

    summary = {
      cashSales,
      qrisVerifiedSales,
      qrisNetSettlement,
      qrisMdrTotal,
      debitSales,
      expectedDrawerCash: activeShift.openingCash + cashSales,
      settledCount: onlySettled.length,
    };
  }

  const canViewFullHistory = hasPermission(
    guard.session.role,
    "SHIFT_RECONCILIATION"
  );

  return NextResponse.json({
    activeShift,
    summary,
    history: canViewFullHistory ? historyShifts : [],
  });
}

export async function POST(req: Request) {
  const guard = await assertStaffPermission("OPEN_CLOSE_SHIFT", "/api/shifts");
  if (!guard.ok) return guard.response;

  await ensureDbReady();
  const db = getDb();

  try {
    const body = (await req.json()) as {
      action: "OPEN" | "CLOSE";
      cashierName?: string;
      openingCash?: number;
      shiftId?: string;
      actualCash?: number;
      notes?: string;
    };

    if (body.action === "OPEN") {
      if (!body.cashierName?.trim()) {
        return NextResponse.json(
          { error: "Nama kasir wajib diisi untuk membuka shift." },
          { status: 400 }
        );
      }

      const existingOpen = await db
        .select()
        .from(cashierShifts)
        .where(isNull(cashierShifts.closedAt))
        .limit(1);

      if (existingOpen.length > 0) {
        return NextResponse.json(
          {
            error: `Masih ada shift aktif atas nama ${existingOpen[0].cashierName}. Tutup shift terlebih dahulu.`,
          },
          { status: 409 }
        );
      }

      const [opened] = await db
        .insert(cashierShifts)
        .values({
          cashierName: body.cashierName.trim(),
          openedAt: new Date(),
          openingCash: Math.max(0, Math.round(body.openingCash ?? 0)),
          notes: body.notes?.trim() || null,
        })
        .returning();

      publishEvent({ type: "SHIFT_UPDATED", payload: { shiftId: opened.id } });
      return NextResponse.json({ shift: opened }, { status: 201 });
    }

    if (body.action === "CLOSE") {
      const targetShift = body.shiftId
        ? (
            await db
              .select()
              .from(cashierShifts)
              .where(eq(cashierShifts.id, body.shiftId))
              .limit(1)
          )[0]
        : (
            await db
              .select()
              .from(cashierShifts)
              .where(isNull(cashierShifts.closedAt))
              .orderBy(desc(cashierShifts.openedAt))
              .limit(1)
          )[0];

      if (!targetShift) {
        return NextResponse.json(
          { error: "Tidak ditemukan shift kasir yang sedang aktif." },
          { status: 404 }
        );
      }

      const settledPayments = (
        await db
          .select()
          .from(payments)
          .where(gte(payments.createdAt, targetShift.openedAt))
      ).filter((p) => p.status === "SETTLED");

      let cashSales = 0;
      let qrisTotal = 0;
      let debitTotal = 0;
      for (const p of settledPayments) {
        if (p.paymentMethod === "CASH") cashSales += p.grossAmount;
        else if (p.paymentMethod === "QRIS") qrisTotal += p.grossAmount;
        else if (p.paymentMethod === "DEBIT") debitTotal += p.grossAmount;
      }

      const expectedCash = targetShift.openingCash + cashSales;
      const actualCash = Math.max(0, Math.round(body.actualCash ?? 0));
      const cashVariance = actualCash - expectedCash;

      const [closed] = await db
        .update(cashierShifts)
        .set({
          closedAt: sql`NOW()`,
          expectedCash,
          actualCash,
          verifiedQrisTotal: qrisTotal,
          verifiedDebitTotal: debitTotal,
          cashVariance,
          notes: body.notes?.trim() || targetShift.notes,
        })
        .where(eq(cashierShifts.id, targetShift.id))
        .returning();

      publishEvent({ type: "SHIFT_UPDATED", payload: { shiftId: closed.id } });
      return NextResponse.json({ shift: closed });
    }

    return NextResponse.json({ error: "Aksi shift tidak valid." }, { status: 400 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Gagal memproses shift." },
      { status: 500 }
    );
  }
}
