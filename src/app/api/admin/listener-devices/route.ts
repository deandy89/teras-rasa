import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq, ne } from "drizzle-orm";
import { getDb, isExternalPostgres } from "@/db";
import { ensureDbReady } from "@/db/bootstrap";
import { orders, qrisListenerDevices, qrisSignalLogs } from "@/db/schema";
import { assertStaffPermission, recordAccessAudit } from "@/lib/auth";
import { getMerchantQrisConfig } from "@/lib/qris";
import { APP_VERSION } from "@/lib/version";

export const dynamic = "force-dynamic";

function maskSecret(secret: string): string {
  if (secret.length <= 8) return "********";
  return `${secret.slice(0, 4)}...${secret.slice(-4)}`;
}

export async function GET(request: NextRequest) {
  const guard = await assertStaffPermission(
    "QRIS_LISTENER_CONFIG",
    "/api/admin/listener-devices"
  );
  if (!guard.ok) return guard.response;

  await ensureDbReady();
  const db = getDb();

  const url = new URL(request.url);
  const appBase =
    process.env.NEXT_PUBLIC_APP_URL?.trim() || `${url.protocol}//${url.host}`;

  const [devices, signals, recentOrders, pendingQrisOrders] = await Promise.all([
    db
      .select()
      .from(qrisListenerDevices)
      .orderBy(desc(qrisListenerDevices.createdAt)),
    db
      .select({
        id: qrisSignalLogs.id,
        notificationHash: qrisSignalLogs.notificationHash,
        deviceId: qrisSignalLogs.deviceId,
        gatewayRefId: qrisSignalLogs.gatewayRefId,
        sourcePackage: qrisSignalLogs.sourcePackage,
        sourceAppName: qrisSignalLogs.sourceAppName,
        title: qrisSignalLogs.title,
        rawText: qrisSignalLogs.rawText,
        parsedAmount: qrisSignalLogs.parsedAmount,
        notifiedAt: qrisSignalLogs.notifiedAt,
        orderId: qrisSignalLogs.orderId,
        paymentId: qrisSignalLogs.paymentId,
        matchStatus: qrisSignalLogs.matchStatus,
        createdAt: qrisSignalLogs.createdAt,
      })
      .from(qrisSignalLogs)
      .orderBy(desc(qrisSignalLogs.createdAt))
      .limit(50),
    db
      .select({
        id: orders.id,
        orderNumber: orders.orderNumber,
        tableNumber: orders.tableNumber,
      })
      .from(orders)
      .orderBy(desc(orders.createdAt))
      .limit(200),
    db
      .select({ id: orders.id })
      .from(orders)
      .where(
        and(
          eq(orders.paymentStatus, "PENDING_QRIS"),
          ne(orders.orderStatus, "BATAL")
        )
      ),
  ]);

  const orderMap = new Map(recentOrders.map((o) => [o.id, o]));

  const qrisConfig = await getMerchantQrisConfig();

  return NextResponse.json({
    systemConfig: {
      appVersion: APP_VERSION,
      qrisChannel: "ANDROID_QRIS_LISTENER",
      qrisSignalEndpoint: `${appBase.replace(/\/$/, "")}/api/payments/qris-signal`,
      databaseMode: isExternalPostgres()
        ? "EXTERNAL_POSTGRES"
        : "EMBEDDED_PGLITE",
      hasStaticQrisPayload: qrisConfig.hasConfiguredQris,
      qrisMode: qrisConfig.mode,
      hasDatabaseUrl: Boolean(process.env.DATABASE_URL?.trim()),
      hasSessionSecret: Boolean(process.env.AUTH_SESSION_SECRET?.trim()),
      pendingQrisCount: pendingQrisOrders.length,
    },
    devices: devices.map((d) => ({
      id: d.id,
      deviceId: d.deviceId,
      deviceName: d.deviceName,
      merchantCode: d.merchantCode,
      isActive: d.isActive,
      lastSeenAt: d.lastSeenAt,
      createdAt: d.createdAt,
      secretPreview: maskSecret(d.secretKey),
    })),
    signals: signals.map((s) => ({
      ...s,
      orderNumber: s.orderId ? orderMap.get(s.orderId)?.orderNumber ?? null : null,
      tableNumber: s.orderId ? orderMap.get(s.orderId)?.tableNumber ?? null : null,
    })),
  });
}

export async function POST(request: NextRequest) {
  const guard = await assertStaffPermission(
    "QRIS_LISTENER_CONFIG",
    "/api/admin/listener-devices"
  );
  if (!guard.ok) return guard.response;

  try {
    const body = (await request.json()) as {
      deviceId?: string;
      deviceName?: string;
      secretKey?: string;
      merchantCode?: string;
      isActive?: boolean;
    };

    const deviceId = body.deviceId?.trim();
    if (!deviceId || deviceId.length > 100) {
      return NextResponse.json(
        { error: "deviceId wajib diisi (maks 100 karakter)" },
        { status: 400 }
      );
    }

    const secretKey =
      body.secretKey?.trim() || crypto.randomBytes(32).toString("hex");
    if (secretKey.length < 16) {
      return NextResponse.json(
        { error: "secretKey minimal 16 karakter" },
        { status: 400 }
      );
    }

    await ensureDbReady();
    const db = getDb();

    const [created] = await db
      .insert(qrisListenerDevices)
      .values({
        deviceId,
        deviceName: body.deviceName?.trim().slice(0, 100) || null,
        secretKey,
        merchantCode: body.merchantCode?.trim().slice(0, 100) || null,
        isActive: body.isActive ?? true,
      })
      .returning();

    await recordAccessAudit({
      actorUserId: guard.session.userId,
      actorRole: guard.session.role,
      action: "QRIS_LISTENER_DEVICE_REGISTERED",
      targetResource: `qris-device:${created.deviceId}`,
      metadata: {
        deviceId: created.deviceId,
        merchantCode: created.merchantCode,
      },
    });

    return NextResponse.json(
      {
        device: {
          id: created.id,
          deviceId: created.deviceId,
          deviceName: created.deviceName,
          merchantCode: created.merchantCode,
          isActive: created.isActive,
          lastSeenAt: created.lastSeenAt,
          createdAt: created.createdAt,
          secretKey: created.secretKey,
        },
      },
      { status: 201 }
    );
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Gagal mendaftarkan device listener (deviceId mungkin sudah ada)",
      },
      { status: 400 }
    );
  }
}

export async function PATCH(request: NextRequest) {
  const guard = await assertStaffPermission(
    "QRIS_LISTENER_CONFIG",
    "/api/admin/listener-devices"
  );
  if (!guard.ok) return guard.response;

  try {
    const body = (await request.json()) as {
      deviceId?: string;
      deviceName?: string;
      merchantCode?: string;
      isActive?: boolean;
      rotateSecret?: boolean;
      secretKey?: string;
    };

    const deviceId = body.deviceId?.trim();
    if (!deviceId) {
      return NextResponse.json(
        { error: "deviceId wajib diisi" },
        { status: 400 }
      );
    }

    await ensureDbReady();
    const db = getDb();

    const [existing] = await db
      .select()
      .from(qrisListenerDevices)
      .where(eq(qrisListenerDevices.deviceId, deviceId))
      .limit(1);

    if (!existing) {
      return NextResponse.json(
        { error: "Device listener tidak ditemukan" },
        { status: 404 }
      );
    }

    const rotatedSecret = body.rotateSecret
      ? body.secretKey?.trim() || crypto.randomBytes(32).toString("hex")
      : undefined;

    if (rotatedSecret && rotatedSecret.length < 16) {
      return NextResponse.json(
        { error: "secretKey minimal 16 karakter" },
        { status: 400 }
      );
    }

    const [updated] = await db
      .update(qrisListenerDevices)
      .set({
        ...(typeof body.isActive === "boolean" ? { isActive: body.isActive } : {}),
        ...(body.deviceName !== undefined
          ? { deviceName: body.deviceName.trim().slice(0, 100) || null }
          : {}),
        ...(body.merchantCode !== undefined
          ? { merchantCode: body.merchantCode.trim().slice(0, 100) || null }
          : {}),
        ...(rotatedSecret ? { secretKey: rotatedSecret } : {}),
      })
      .where(eq(qrisListenerDevices.id, existing.id))
      .returning();

    await recordAccessAudit({
      actorUserId: guard.session.userId,
      actorRole: guard.session.role,
      action: "QRIS_LISTENER_DEVICE_UPDATED",
      targetResource: `qris-device:${updated.deviceId}`,
      metadata: {
        isActive: updated.isActive,
        secretRotated: Boolean(rotatedSecret),
      },
    });

    return NextResponse.json({
      device: {
        id: updated.id,
        deviceId: updated.deviceId,
        deviceName: updated.deviceName,
        merchantCode: updated.merchantCode,
        isActive: updated.isActive,
        lastSeenAt: updated.lastSeenAt,
        createdAt: updated.createdAt,
        secretPreview: maskSecret(updated.secretKey),
        ...(rotatedSecret ? { secretKey: rotatedSecret } : {}),
      },
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Gagal memperbarui konfigurasi device listener",
      },
      { status: 400 }
    );
  }
}
