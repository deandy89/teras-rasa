import { NextResponse } from "next/server";
import { processVerifiedQrisSettlement } from "@/lib/order-service";
import { verifyWebhookSignature } from "@/lib/qris";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const rawBody = (await req.json()) as {
      // Midtrans Core API fields
      order_id?: string;
      status_code?: string;
      gross_amount?: string | number;
      transaction_status?: string;
      transaction_id?: string;
      signature_key?: string;
      // Xendit QR Codes 2022-07-31 / legacy fields
      external_id?: string;
      status?: string;
      amount?: number;
      data?: {
        id?: string;
        reference_id?: string;
        amount?: number;
        status?: string;
      };
    };

    const orderNumber =
      rawBody.order_id ||
      rawBody.data?.reference_id ||
      rawBody.external_id ||
      "";
    const statusCode = String(rawBody.status_code ?? "200");
    const grossAmount = String(
      rawBody.gross_amount ?? rawBody.data?.amount ?? rawBody.amount ?? ""
    );
    const xCallbackToken = req.headers.get("x-callback-token");

    if (!orderNumber || !grossAmount) {
      return NextResponse.json(
        { error: "Payload webhook QRIS tidak lengkap." },
        { status: 400 }
      );
    }

    // Cryptographic signature verification (Midtrans SHA-512 or Xendit callback token)
    const verification = verifyWebhookSignature({
      orderId: orderNumber,
      statusCode,
      grossAmount,
      signatureKey: rawBody.signature_key ?? null,
      xCallbackToken,
    });

    if (!verification.valid) {
      return NextResponse.json(
        {
          error:
            "Signature key / callback token QRIS tidak valid. Ditolak demi keamanan zero-discrepancy.",
        },
        { status: 401 }
      );
    }

    const rawTxStatus = (
      rawBody.transaction_status ||
      rawBody.data?.status ||
      rawBody.status ||
      ""
    ).toLowerCase();

    const normalizedStatus: "SETTLED" | "EXPIRED" | "FAILED" =
      rawTxStatus === "settlement" ||
      rawTxStatus === "capture" ||
      rawTxStatus === "succeeded" ||
      rawTxStatus === "paid" ||
      rawTxStatus === "settled" ||
      rawTxStatus === "completed"
        ? "SETTLED"
        : rawTxStatus === "expire" || rawTxStatus === "expired"
          ? "EXPIRED"
          : "FAILED";

    const parsedGross = Number(grossAmount);
    const result = await processVerifiedQrisSettlement({
      orderNumber,
      gatewayRefId: rawBody.transaction_id || rawBody.data?.id || null,
      provider: verification.provider,
      grossAmount: Number.isFinite(parsedGross) ? parsedGross : undefined,
      status: normalizedStatus,
      rawPayload: rawBody as Record<string, unknown>,
    });

    if (!result.found) {
      return NextResponse.json(
        { error: `Order ${orderNumber} tidak ditemukan.` },
        { status: 404 }
      );
    }

    if ("amountMismatch" in result && result.amountMismatch) {
      return NextResponse.json(
        {
          error: `Nominal webhook (${result.receivedAmount}) tidak cocok dengan total tagihan order (${result.expectedAmount}).`,
        },
        { status: 400 }
      );
    }

    return NextResponse.json({
      ok: true,
      idempotent: result.alreadyProcessed,
      orderNumber: result.order.orderNumber,
      paymentStatus: result.order.paymentStatus,
      provider: verification.provider,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Kesalahan pemrosesan webhook QRIS.",
      },
      { status: 500 }
    );
  }
}
