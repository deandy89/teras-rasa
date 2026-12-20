import { NextRequest, NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { getDb } from "@/db";
import { ensureDbReady } from "@/db/bootstrap";
import { storeSettings } from "@/db/schema";
import { assertStaffPermission, recordAccessAudit } from "@/lib/auth";
import { publishEvent } from "@/lib/events";
import { validateMerchantQrisImageUrl } from "@/lib/images";
import { getMerchantQrisConfig, QRIS_SETTING_KEYS } from "@/lib/qris";

export const dynamic = "force-dynamic";

export async function GET() {
  const guard = await assertStaffPermission(
    "QRIS_LISTENER_CONFIG",
    "/api/admin/qris-config"
  );
  if (!guard.ok) return guard.response;

  const config = await getMerchantQrisConfig();
  return NextResponse.json({ config });
}

export async function PUT(request: NextRequest) {
  const guard = await assertStaffPermission(
    "QRIS_LISTENER_CONFIG",
    "/api/admin/qris-config"
  );
  if (!guard.ok) return guard.response;

  await ensureDbReady();
  const db = getDb();

  try {
    const body = (await request.json()) as {
      merchantName?: string;
      nmid?: string;
      staticPayload?: string;
      imageUrl?: string;
    };

    const merchantName = (body.merchantName ?? "").trim().slice(0, 120);
    const nmid = (body.nmid ?? "").trim().slice(0, 80);
    const staticPayload = (body.staticPayload ?? "").trim();
    const rawImageUrl = (body.imageUrl ?? "").trim();

    if (staticPayload) {
      if (staticPayload.length > 1500) {
        return NextResponse.json(
          { error: "Payload QRIS terlalu panjang (maks 1500 karakter)." },
          { status: 400 }
        );
      }
      if (!staticPayload.startsWith("000201")) {
        return NextResponse.json(
          {
            error:
              "Payload QRIS EMVCo standar Indonesia harus diawali dengan '000201'.",
          },
          { status: 400 }
        );
      }
    }

    let validatedImageUrl = "";
    if (rawImageUrl) {
      const imgCheck = validateMerchantQrisImageUrl(rawImageUrl);
      if (!imgCheck.ok) {
        return NextResponse.json({ error: imgCheck.error }, { status: 400 });
      }
      validatedImageUrl = imgCheck.value;
    }

    const entries = [
      { key: QRIS_SETTING_KEYS.MERCHANT_NAME, value: merchantName },
      { key: QRIS_SETTING_KEYS.NMID, value: nmid },
      { key: QRIS_SETTING_KEYS.STATIC_PAYLOAD, value: staticPayload },
      { key: QRIS_SETTING_KEYS.IMAGE_URL, value: validatedImageUrl },
    ];

    await db.transaction(async (tx) => {
      for (const entry of entries) {
        await tx
          .insert(storeSettings)
          .values({
            key: entry.key,
            value: entry.value,
          })
          .onConflictDoUpdate({
            target: storeSettings.key,
            set: {
              value: entry.value,
              updatedAt: sql`NOW()`,
            },
          });
      }
    });

    await recordAccessAudit({
      actorUserId: guard.session.userId,
      actorRole: guard.session.role,
      action: "QRIS_MERCHANT_CONFIG_UPDATED",
      targetResource: "store_settings:qris",
      metadata: {
        hasStaticPayload: Boolean(staticPayload),
        hasImageUrl: Boolean(validatedImageUrl),
        merchantName: merchantName || "Teras Rasa",
      },
    });

    publishEvent({
      type: "MENU_UPDATED",
      payload: { qrisConfigUpdated: true },
    });

    const config = await getMerchantQrisConfig();
    return NextResponse.json({ config });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Gagal menyimpan konfigurasi QRIS asli.",
      },
      { status: 400 }
    );
  }
}
