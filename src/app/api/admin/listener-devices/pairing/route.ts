import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { ensureDbReady } from "@/db/bootstrap";
import { qrisListenerDevices } from "@/db/schema";
import { assertStaffPermission, recordAccessAudit } from "@/lib/auth";

export const dynamic = "force-dynamic";

function resolvePairingBaseUrl(request: NextRequest): string {
  const url = new URL(request.url);
  const forwardedProto = request.headers
    .get("x-forwarded-proto")
    ?.split(",")[0]
    ?.trim();
  const forwardedHost = request.headers
    .get("x-forwarded-host")
    ?.split(",")[0]
    ?.trim();

  const protocol = forwardedProto || url.protocol.replace(":", "");
  const host = forwardedHost || url.host;
  const requestOrigin = `${protocol}://${host}`.replace(/\/$/, "");
  const configuredUrl = process.env.NEXT_PUBLIC_APP_URL?.trim().replace(
    /\/$/,
    ""
  );

  const isLocalHost =
    host.startsWith("localhost") || host.startsWith("127.0.0.1");

  if (isLocalHost) {
    return configuredUrl || requestOrigin;
  }

  if (
    configuredUrl &&
    !configuredUrl.includes("localhost") &&
    !configuredUrl.includes("127.0.0.1")
  ) {
    return configuredUrl;
  }

  return requestOrigin;
}

export async function POST(request: NextRequest) {
  const guard = await assertStaffPermission(
    "QRIS_LISTENER_CONFIG",
    "/api/admin/listener-devices/pairing"
  );
  if (!guard.ok) return guard.response;

  try {
    const body = (await request.json()) as { deviceId?: string };
    const deviceId = body.deviceId?.trim();
    if (!deviceId || deviceId.length > 100) {
      return NextResponse.json(
        { error: "deviceId wajib diisi" },
        { status: 400 }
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
        { error: "Device listener tidak ditemukan" },
        { status: 404 }
      );
    }

    const baseUrl = resolvePairingBaseUrl(request);
    const pairingPayload = {
      app: "terasrasa-qris-listener",
      v: 1,
      baseUrl,
      deviceId: device.deviceId,
      secretKey: device.secretKey,
    };

    // Audit access to pairing QR without recording secretKey anywhere
    await recordAccessAudit({
      actorUserId: guard.session.userId,
      actorRole: guard.session.role,
      action: "QRIS_LISTENER_PAIRING_OPENED",
      targetResource: `qris-device:${device.deviceId}`,
      metadata: {
        deviceId: device.deviceId,
        baseUrl,
      },
    });

    return NextResponse.json(
      {
        device: {
          id: device.id,
          deviceId: device.deviceId,
          deviceName: device.deviceName,
          merchantCode: device.merchantCode,
          isActive: device.isActive,
        },
        pairingPayload,
      },
      {
        headers: {
          "Cache-Control": "no-store, private",
        },
      }
    );
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Gagal menyiapkan payload QR Pairing",
      },
      { status: 400 }
    );
  }
}
