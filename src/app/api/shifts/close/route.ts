import { NextResponse } from "next/server";
import { desc, eq, gte, isNull, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { ensureDbReady } from "@/db/bootstrap";
import { cashierShifts, payments } from "@/db/schema";
import { assertStaffPermission, recordAccessAudit } from "@/lib/auth";
import { publishEvent } from "@/lib/events";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const guard = await assertStaffPermission(
    "OPEN_CLOSE_SHIFT",
    "/api/shifts/close"
  );
  if (!guard.ok) return guard.response;

  await ensureDbReady();
  const db = getDb();

  try {
    const body = (await req.json()) as {
      shiftId?: string;
      actualCash: number;
      notes?: string;
    };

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
        { error: "Tidak ada shift aktif yang bisa ditutup." },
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

    await recordAccessAudit({
      actorUserId: guard.session.userId,
      actorRole: guard.session.role,
      action: "SHIFT_CLOSED",
      targetResource: `shift:${closed.id}`,
      metadata: { expectedCash, actualCash, cashVariance, qrisTotal },
    });

    publishEvent({ type: "SHIFT_UPDATED", payload: { shiftId: closed.id } });
    return NextResponse.json({ shift: closed });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Gagal menutup shift." },
      { status: 500 }
    );
  }
}
