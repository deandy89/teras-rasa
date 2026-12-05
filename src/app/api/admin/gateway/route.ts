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
    databaseMode: isExternalPostgres() ? "EXTERNAL_POSTGRES" : "EMBEDDED_PGLITE",
    keysStatus: {
      DATABASE_URL: Boolean(process.env.DATABASE_URL?.trim()),
      MIDTRANS_SERVER_KEY: Boolean(process.env.MIDTRANS_SERVER_KEY?.trim()),
      MIDTRANS_CLIENT_KEY: Boolean(process.env.MIDTRANS_CLIENT_KEY?.trim()),
      XENDIT_SECRET_KEY: Boolean(process.env.XENDIT_SECRET_KEY?.trim()),
      XENDIT_CALLBACK_TOKEN: Boolean(process.env.XENDIT_CALLBACK_TOKEN?.trim()),
      QRIS_WEBHOOK_SECRET: Boolean(process.env.QRIS_WEBHOOK_SECRET?.trim()),
      AUTH_SESSION_SECRET: Boolean(process.env.AUTH_SESSION_SECRET?.trim()),
    },
  });
}
