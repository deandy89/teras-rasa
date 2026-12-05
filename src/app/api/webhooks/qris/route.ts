import { NextResponse } from "next/server";
import { processVerifiedQrisSettlement } from "@/lib/order-service";
import {
  checkIpaymuTransaction,
  isIpaymuConfigured,
} from "@/lib/payment-gateway";
import {
  verifyIpaymuCallbackSignature,
  verifyLocalSimulatorSignature,
} from "@/lib/qris";

export const dynamic = "force-dynamic";

function parseWebhookPayload(
  rawText: string,
  contentType: string
): Record<string, unknown> {
  if (contentType.includes("application/x-www-form-urlencoded")) {
    const params = new URLSearchParams(rawText);
    const obj: Record<string, unknown> = {};
    for (const [k, v] of params.entries()) {
      obj[k] = v;
    }
    return obj;
  }
  return JSON.parse(rawText) as Record<string, unknown>;
}

export async function POST(req: Request) {
  try {
    const rawText = await req.text();
    if (!rawText.trim()) {
      return NextResponse.json(
        { error: "Payload webhook kosong." },
        { status: 400 }
      );
    }

    const contentType = req.headers.get("content-type")?.toLowerCase() || "";
    const rawBody = parseWebhookPayload(rawText, contentType);

    const orderNumber = String(
      rawBody.reference_id || rawBody.ReferenceId || rawBody.order_id || ""
    ).trim();
    const trxId = rawBody.trx_id
      ? String(rawBody.trx_id)
      : rawBody.transaction_id
        ? String(rawBody.transaction_id)
        : null;
    const rawAmount =
      rawBody.total ??
      rawBody.nominal ??
      rawBody.amount ??
      rawBody.gross_amount ??
      "";
    const statusCode = String(rawBody.status_code ?? "200");

    if (!orderNumber) {
      return NextResponse.json(
        { error: "Payload webhook QRIS tidak menyertakan reference_id / order_id." },
        { status: 400 }
      );
    }

    // 1. Verify authenticity: iPaymu X-Signature HMAC-SHA256 / active Check Transaction, or Local Simulator SHA-512
    const ipaymuHeaderSig =
      req.headers.get("x-signature") || req.headers.get("signature");
    const ipaymuVa = process.env.IPAYMU_VA?.trim() || "";

    let provider = "UNKNOWN";
    let isVerified = false;
    let verifiedStatusFromApi: "SETTLED" | "EXPIRED" | "FAILED" | null = null;
    let verifiedAmountFromApi: number | undefined;

    if (isIpaymuConfigured()) {
      if (
        ipaymuHeaderSig &&
        verifyIpaymuCallbackSignature({
          rawBody: rawText,
          headerSignature: ipaymuHeaderSig,
          va: ipaymuVa,
        })
      ) {
        isVerified = true;
        provider = "IPAYMU";
      } else if (trxId) {
        // Active server-to-server inquiry against iPaymu /api/v2/transaction
        const inquiry = await checkIpaymuTransaction(trxId);
        if (
          inquiry.verified &&
          inquiry.status !== "PENDING" &&
          (!inquiry.referenceId || inquiry.referenceId === orderNumber)
        ) {
          isVerified = true;
          provider = "IPAYMU";
          verifiedStatusFromApi = inquiry.status;
          verifiedAmountFromApi = inquiry.amount;
        }
      }
    }

    // Local Simulator fallback (only active when real iPaymu credentials are NOT configured)
    if (
      !isVerified &&
      !isIpaymuConfigured() &&
      typeof rawBody.signature_key === "string" &&
      String(rawAmount)
    ) {
      if (
        verifyLocalSimulatorSignature({
          orderId: orderNumber,
          statusCode,
          grossAmount: String(rawAmount),
          signatureKey: rawBody.signature_key,
        })
      ) {
        isVerified = true;
        provider = "LOCAL_SIMULATOR";
      }
    }

    if (!isVerified) {
      return NextResponse.json(
        {
          error:
            "Signature / verifikasi callback iPaymu tidak valid. Ditolak demi keamanan zero-discrepancy.",
        },
        { status: 401 }
      );
    }

    const rawTxStatus = String(
      rawBody.status || rawBody.transaction_status || ""
    ).toLowerCase();

    const normalizedStatus: "SETTLED" | "EXPIRED" | "FAILED" =
      verifiedStatusFromApi ??
      (rawTxStatus === "berhasil" ||
      rawTxStatus === "completed" ||
      rawTxStatus === "settlement" ||
      rawTxStatus === "capture" ||
      rawTxStatus === "paid" ||
      rawTxStatus === "settled" ||
      statusCode === "1"
        ? "SETTLED"
        : rawTxStatus === "expire" || rawTxStatus === "expired"
          ? "EXPIRED"
          : "FAILED");

    const parsedGross =
      verifiedAmountFromApi !== undefined
        ? verifiedAmountFromApi
        : rawAmount !== ""
          ? Number(rawAmount)
          : undefined;

    const result = await processVerifiedQrisSettlement({
      orderNumber,
      gatewayRefId: trxId,
      provider,
      grossAmount:
        parsedGross !== undefined && Number.isFinite(parsedGross)
          ? parsedGross
          : undefined,
      status: normalizedStatus,
      rawPayload: rawBody,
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
          error: `Nominal callback (${result.receivedAmount}) tidak cocok dengan total tagihan order (${result.expectedAmount}).`,
        },
        { status: 400 }
      );
    }

    return NextResponse.json({
      ok: true,
      idempotent: result.alreadyProcessed,
      orderNumber: result.order.orderNumber,
      paymentStatus: result.order.paymentStatus,
      provider,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Kesalahan pemrosesan callback webhook iPaymu.",
      },
      { status: 500 }
    );
  }
}
