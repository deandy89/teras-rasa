import { NextResponse } from "next/server";
import { createOrderWithOptionalPayment } from "@/lib/order-service";
import { assertStaffPermission } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const guard = await assertStaffPermission("POS_CASHIER", "/api/pos/sync");
  if (!guard.ok) return guard.response;

  try {
    const body = (await req.json()) as {
      transactions: Array<{
        localId: string;
        tableNumber: string;
        customerName?: string;
        cashierName?: string;
        paymentMethod: "CASH" | "DEBIT";
        cashReceived?: number;
        items: Array<{
          menuItemId: string;
          quantity: number;
          notes?: string;
        }>;
      }>;
    };

    const syncedIds: string[] = [];
    const failed: Array<{ localId: string; error: string }> = [];

    for (const tx of body.transactions ?? []) {
      try {
        await createOrderWithOptionalPayment({
          tableNumber: tx.tableNumber,
          customerName: tx.customerName,
          cashierName: tx.cashierName,
          orderSource: "POS_CASHIER",
          paymentMethod: tx.paymentMethod,
          cashReceived: tx.cashReceived,
          items: tx.items,
        });
        syncedIds.push(tx.localId);
      } catch (err) {
        failed.push({
          localId: tx.localId,
          error: err instanceof Error ? err.message : "Sync gagal",
        });
      }
    }

    return NextResponse.json({ syncedIds, failed });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Gagal sinkronisasi offline." },
      { status: 400 }
    );
  }
}
