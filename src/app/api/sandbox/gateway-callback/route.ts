import { NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { ensureDbReady } from "@/db/bootstrap";
import { orders, payments } from "@/db/schema";
import { processVerifiedQrisSettlement } from "@/lib/order-service";
import { computeMidtransSha512, verifyWebhookSignature } from "@/lib/qris";

export const dynamic = "force-dynamic";

/**
 * Local Sandbox Payment Gateway Simulator.
 * Only active when real production Midtrans/Xendit keys are NOT configured.
 * Generates a real SHA-512 signed webhook payload and executes the cryptographic verifier.
 */
export async function POST(req: Request) {
  if (process.env.MIDTRANS_SERVER_KEY || process.env.XENDIT_CALLBACK_TOKEN) {
    return NextResponse.json(
      {
        error:
          "Simulator gateway dinonaktifkan pada lingkungan produksi dengan kunci gateway aktif.",
      },
      { status: 403 }
    );
  }

  await ensureDbReady();
  const db = getDb();

  try {
    const body = (await req.json()) as {
      orderNumber: string;
      outcome?: "settlement" | "expire";
      issuer?: string;
    };

    if (!body.orderNumber) {
      return NextResponse.json(
        { error: "orderNumber wajib diisi." },
        { status: 400 }
      );
    }

    const [order] = await db
      .select()
      .from(orders)
      .where(eq(orders.orderNumber, body.orderNumber))
      .limit(1);

    if (!order) {
      return NextResponse.json(
        { error: "Pesanan tidak ditemukan." },
        { status: 404 }
      );
    }

    const [payment] = await db
      .select()
      .from(payments)
      .where(eq(payments.orderId, order.id))
      .orderBy(desc(payments.createdAt))
      .limit(1);

    const statusCode = body.outcome === "expire" ? "407" : "200";
    const grossAmount = String(order.totalAmount);
    const signatureKey = computeMidtransSha512({
      orderId: order.orderNumber,
      statusCode,
      grossAmount,
    });

    const simulatedWebhookPayload = {
      order_id: order.orderNumber,
      status_code: statusCode,
      gross_amount: grossAmount,
      transaction_status: body.outcome === "expire" ? "expire" : "settlement",
      transaction_id:
        payment?.gatewayRefId ?? `SIM-QRIS-${order.orderNumber}-${Date.now()}`,
      payment_type: "qris",
      issuer: body.issuer ?? "GoPay / QRIS Nasional",
      signature_key: signatureKey,
    };

    const verified = verifyWebhookSignature({
      orderId: simulatedWebhookPayload.order_id,
      statusCode: simulatedWebhookPayload.status_code,
      grossAmount: simulatedWebhookPayload.gross_amount,
      signatureKey: simulatedWebhookPayload.signature_key,
    });

    if (!verified.valid) {
      return NextResponse.json(
        { error: "Verifikasi signature internal gagal." },
        { status: 500 }
      );
    }

    const result = await processVerifiedQrisSettlement({
      orderNumber: order.orderNumber,
      gatewayRefId: simulatedWebhookPayload.transaction_id,
      provider: verified.provider,
      status: body.outcome === "expire" ? "EXPIRED" : "SETTLED",
      rawPayload: simulatedWebhookPayload,
    });

    return NextResponse.json({
      ok: true,
      result,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Gagal menjalankan simulasi webhook QRIS.",
      },
      { status: 500 }
    );
  }
}
