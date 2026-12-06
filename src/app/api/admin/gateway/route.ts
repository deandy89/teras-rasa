import { NextResponse } from "next/server";
import { isExternalPostgres } from "@/db";
import { assertStaffPermission } from "@/lib/auth";
import { resolveActiveQrisProvider, resolveQrisEnv } from "@/lib/payment-gateway";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const guard = await assertStaffPermission(
    "WEBHOOK_GATEWAY_CONFIG",
    "/api/admin/gateway"
  );
  if (!guard.ok) return guard.response;

  const url = new URL(req.url);
  const appBase =
    process.env.NEXT_PUBLIC_APP_URL?.trim() || `${url.protocol}//${url.host}`;

  return NextResponse.json({
    qrisProvider: resolveActiveQrisProvider(),
    qrisEnv: resolveQrisEnv(),
    webhookEndpoint: `${appBase.replace(/\/$/, "")}/api/webhooks/qris`,
    qrisSignalEndpoint: `${appBase.replace(/\/$/, "")}/api/payments/qris-signal`,
    databaseMode: isExternalPostgres() ? "EXTERNAL_POSTGRES" : "EMBEDDED_PGLITE",
    keysStatus: {
      DATABASE_URL: Boolean(process.env.DATABASE_URL?.trim()),
      IPAYMU_VA: Boolean(process.env.IPAYMU_VA?.trim()),
      IPAYMU_API_KEY: Boolean(process.env.IPAYMU_API_KEY?.trim()),
      QRIS_WEBHOOK_SECRET: Boolean(process.env.QRIS_WEBHOOK_SECRET?.trim()),
      AUTH_SESSION_SECRET: Boolean(process.env.AUTH_SESSION_SECRET?.trim()),
    },
  });
}
