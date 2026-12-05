import { NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { getDb, isExternalPostgres } from "@/db";
import { ensureDbReady } from "@/db/bootstrap";
import { resolveActiveQrisProvider, resolveQrisEnv } from "@/lib/payment-gateway";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await ensureDbReady();
    const db = getDb();
    await db.execute(sql`SELECT 1`);

    return NextResponse.json({
      ok: true,
      service: "teras-rasa",
      database: isExternalPostgres() ? "postgresql-external" : "pglite-embedded",
      qrisProvider: resolveActiveQrisProvider(),
      qrisEnv: resolveQrisEnv(),
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : "Health check failed",
      },
      { status: 500 }
    );
  }
}
