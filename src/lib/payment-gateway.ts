import { buildDynamicQrisString } from "@/lib/qris";

export type QrisProviderType = "MIDTRANS" | "XENDIT" | "LOCAL_SIMULATOR";
export type QrisEnvType = "sandbox" | "production";

export function resolveActiveQrisProvider(): QrisProviderType {
  const explicit = process.env.QRIS_PROVIDER?.trim().toUpperCase();
  if (explicit === "MIDTRANS" && process.env.MIDTRANS_SERVER_KEY?.trim()) {
    return "MIDTRANS";
  }
  if (explicit === "XENDIT" && process.env.XENDIT_SECRET_KEY?.trim()) {
    return "XENDIT";
  }
  if (explicit === "LOCAL_SIMULATOR") {
    return "LOCAL_SIMULATOR";
  }

  // Auto-detect when keys are provided in .env
  if (process.env.MIDTRANS_SERVER_KEY?.trim()) return "MIDTRANS";
  if (process.env.XENDIT_SECRET_KEY?.trim()) return "XENDIT";
  return "LOCAL_SIMULATOR";
}

export function resolveQrisEnv(): QrisEnvType {
  return process.env.QRIS_ENV?.trim().toLowerCase() === "production"
    ? "production"
    : "sandbox";
}

export interface DynamicQrisChargeResult {
  provider: QrisProviderType;
  gatewayRefId: string;
  qrisString: string;
  expiresAt: Date;
  rawResponse?: Record<string, unknown>;
}

/**
 * Creates a locked exact-amount dynamic QRIS charge against Midtrans Core API, Xendit QR Codes,
 * or falls back cleanly to LOCAL_SIMULATOR when gateway credentials are not yet configured.
 */
export async function createDynamicQrisCharge(params: {
  orderNumber: string;
  totalAmount: number;
  tableNumber: string;
  customerName?: string | null;
}): Promise<DynamicQrisChargeResult> {
  const provider = resolveActiveQrisProvider();
  const env = resolveQrisEnv();
  const expiresAt = new Date(Date.now() + 15 * 60_000);

  if (provider === "MIDTRANS") {
    const serverKey = process.env.MIDTRANS_SERVER_KEY!.trim();
    const baseUrl =
      env === "production"
        ? "https://api.midtrans.com/v2/charge"
        : "https://api.sandbox.midtrans.com/v2/charge";

    const auth = Buffer.from(`${serverKey}:`).toString("base64");
    const appUrl = process.env.NEXT_PUBLIC_APP_URL?.trim();
    const headers: Record<string, string> = {
      Accept: "application/json",
      "Content-Type": "application/json",
      Authorization: `Basic ${auth}`,
    };
    if (appUrl && appUrl.startsWith("https://")) {
      headers["X-Override-Notification"] = `${appUrl.replace(/\/$/, "")}/api/webhooks/qris`;
    }

    const res = await fetch(baseUrl, {
      method: "POST",
      headers,
      body: JSON.stringify({
        payment_type: "qris",
        transaction_details: {
          order_id: params.orderNumber,
          gross_amount: params.totalAmount,
        },
        qris: {
          acquirer: "gopay",
        },
        custom_expiry: {
          expiry_duration: 15,
          unit: "minute",
        },
        customer_details: {
          first_name: params.customerName?.trim() || params.tableNumber,
        },
      }),
    });

    const data = (await res.json()) as {
      status_code?: string;
      status_message?: string;
      transaction_id?: string;
      qr_string?: string;
      actions?: Array<{ name: string; url: string }>;
    };

    if (!res.ok || (data.status_code && !data.status_code.startsWith("2"))) {
      throw new Error(
        data.status_message || "Midtrans Core API gagal membuat QRIS dinamis."
      );
    }

    const qrActionUrl = data.actions?.find((a) => a.name === "generate-qr-code")?.url;
    const qrisString = data.qr_string || qrActionUrl;
    if (!qrisString) {
      throw new Error("Respons Midtrans tidak menyertakan qr_string.");
    }

    return {
      provider: "MIDTRANS",
      gatewayRefId: data.transaction_id || `MID-${params.orderNumber}`,
      qrisString,
      expiresAt,
      rawResponse: data as unknown as Record<string, unknown>,
    };
  }

  if (provider === "XENDIT") {
    const secretKey = process.env.XENDIT_SECRET_KEY!.trim();
    const auth = Buffer.from(`${secretKey}:`).toString("base64");

    const res = await fetch("https://api.xendit.co/qr_codes", {
      method: "POST",
      headers: {
        Authorization: `Basic ${auth}`,
        "Content-Type": "application/json",
        "api-version": "2022-07-31",
      },
      body: JSON.stringify({
        reference_id: params.orderNumber,
        type: "DYNAMIC",
        currency: "IDR",
        amount: params.totalAmount,
        expires_at: expiresAt.toISOString(),
        metadata: {
          table: params.tableNumber,
        },
      }),
    });

    const data = (await res.json()) as {
      id?: string;
      qr_string?: string;
      message?: string;
    };

    if (!res.ok || !data.qr_string) {
      throw new Error(
        data.message || "Xendit API gagal membuat QRIS dinamis."
      );
    }

    return {
      provider: "XENDIT",
      gatewayRefId: data.id || `XND-${params.orderNumber}`,
      qrisString: data.qr_string,
      expiresAt,
      rawResponse: data as unknown as Record<string, unknown>,
    };
  }

  // Local Sandbox Simulator mode
  const gatewayRefId = `QRIS-${params.orderNumber}-${Date.now()}`;
  const qrisString = buildDynamicQrisString({
    orderNumber: params.orderNumber,
    gatewayRefId,
    amount: params.totalAmount,
    expiresAt,
  });

  return {
    provider: "LOCAL_SIMULATOR",
    gatewayRefId,
    qrisString,
    expiresAt,
  };
}
