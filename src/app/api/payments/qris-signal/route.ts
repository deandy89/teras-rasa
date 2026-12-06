import { NextRequest, NextResponse } from "next/server";
import { eq, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { ensureDbReady } from "@/db/bootstrap";
import { qrisListenerDevices } from "@/db/schema";
import { processAndroidQrisSignal } from "@/lib/order-service";
import {
  checkListenerDeviceRateLimit,
  parseListenerTimestamp,
  validateQrisSignalPayload,
  verifyListenerDeviceSignature,
} from "@/lib/qris-listener";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    const rawBody = await request.text();

    let parsedJson: Record<string, unknown>;
    try {
      const value = rawBody ? JSON.parse(rawBody) : null;
      if (!value || typeof value !== "object" || Array.isArray(value)) {
        return NextResponse.json(
          { error: "Body request harus berupa JSON object" },
          { status: 400 }
        );
      }
      parsedJson = value as Record<string, unknown>;
    } catch {
      return NextResponse.json(
        { error: "Format JSON body tidak valid" },
        { status: 400 }
      );
    }

    const headerDeviceId = request.headers.get("x-device-id")?.trim() || null;
    const bodyDeviceId =
      typeof parsedJson.device_id === "string"
        ? parsedJson.device_id.trim() || null
        : null;

    if (headerDeviceId && bodyDeviceId && headerDeviceId !== bodyDeviceId) {
      return NextResponse.json(
        { error: "X-Device-ID tidak cocok dengan device_id pada payload" },
        { status: 401 }
      );
    }

    const deviceId = headerDeviceId ?? bodyDeviceId;
    if (!deviceId) {
      return NextResponse.json(
        { error: "Header X-Device-ID atau field device_id wajib diisi" },
        { status: 401 }
      );
    }

    const rawTimestamp = request.headers.get("x-timestamp");
    const tsValidation = parseListenerTimestamp(rawTimestamp);
    if (!tsValidation.valid) {
      return NextResponse.json(
        { error: tsValidation.reason ?? "Header X-Timestamp tidak valid" },
        { status: 401 }
      );
    }

    await ensureDbReady();
    const db = getDb();

    const [device] = await db
      .select()
      .from(qrisListenerDevices)
      .where(eq(qrisListenerDevices.deviceId, deviceId))
      .limit(1);

    if (!device) {
      return NextResponse.json(
        { error: "Device QRIS Listener tidak terdaftar" },
        { status: 401 }
      );
    }

    if (!device.isActive) {
      return NextResponse.json(
        { error: "Device QRIS Listener sedang dinonaktifkan" },
        { status: 403 }
      );
    }

    const rawSignature = request.headers.get("x-signature");
    const isSignatureValid = verifyListenerDeviceSignature({
      secretKey: device.secretKey,
      deviceId,
      rawTimestamp: rawTimestamp!.trim(),
      rawBody,
      providedSignature: rawSignature,
    });

    if (!isSignatureValid) {
      return NextResponse.json(
        { error: "X-Signature HMAC-SHA256 tidak valid" },
        { status: 401 }
      );
    }

    const rate = checkListenerDeviceRateLimit(deviceId);
    if (!rate.allowed) {
      return NextResponse.json(
        { error: "Rate limit device terlampaui, coba lagi sebentar" },
        {
          status: 429,
          headers: {
            "Retry-After": String(
              Math.max(1, Math.ceil((rate.resetAtMs - Date.now()) / 1000))
            ),
          },
        }
      );
    }

    await db
      .update(qrisListenerDevices)
      .set({ lastSeenAt: sql`NOW()` })
      .where(eq(qrisListenerDevices.id, device.id));

    const payloadValidation = validateQrisSignalPayload(parsedJson);
    if (!payloadValidation.ok) {
      return NextResponse.json(
        { error: payloadValidation.error },
        { status: 400 }
      );
    }

    const result = await processAndroidQrisSignal({
      deviceId,
      notificationHash: payloadValidation.data.notificationHash,
      sourcePackage: payloadValidation.data.sourcePackage,
      sourceAppName: payloadValidation.data.sourceAppName,
      title: payloadValidation.data.title,
      rawText: payloadValidation.data.rawText,
      parsedAmount: payloadValidation.data.parsedAmount,
      notifiedAt: payloadValidation.data.notifiedAt,
      orderId: payloadValidation.data.orderId,
      gatewayRefId: payloadValidation.data.gatewayRefId,
      rawPayload: parsedJson,
    });

    return NextResponse.json({
      ok: true,
      deviceId,
      deduplicated: result.deduplicated,
      matched: result.matched,
      matchStatus: result.matchStatus,
      signalId: result.signalId,
      orderId: result.orderId,
      orderNumber: result.orderNumber,
      paymentId: result.paymentId,
      reason: result.reason,
      expectedAmount: result.expectedAmount,
      receivedAmount: result.receivedAmount,
      candidateOrderIds: result.candidateOrderIds,
    });
  } catch (error) {
    console.error("POST /api/payments/qris-signal error:", error);
    return NextResponse.json(
      { error: "Gagal memproses sinyal QRIS Listener" },
      { status: 500 }
    );
  }
}
