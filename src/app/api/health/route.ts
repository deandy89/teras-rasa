import { NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { getDb, isExternalPostgres } from "@/db";
import { ensureDbReady } from "@/db/bootstrap";
import { getStaticMerchantQrisPayload } from "@/lib/qris";
import { APP_VERSION, APP_VERSION_NAME } from "@/lib/version";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await ensureDbReady();
    const db = getDb();
    await db.execute(sql`SELECT 1`);

    return NextResponse.json({
      ok: true,
      service: "teras-rasa",
      version: APP_VERSION,
      versionName: APP_VERSION_NAME,
      database: isExternalPostgres()
        ? "postgresql-external"
        : "pglite-embedded",
      qrisChannel: "ANDROID_QRIS_LISTENER",
      qrisMode: getStaticMerchantQrisPayload()
        ? "STATIC_QRIS_DISPLAY"
        : "COUNTER_QRIS_LISTENER",
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        version: APP_VERSION,
        error: err instanceof Error ? err.message : "Health check failed",
      },
      { status: 500 }
    );
  }
}
