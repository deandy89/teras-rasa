import {
  buildDynamicQrisString,
  computeIpaymuSignature,
  formatIpaymuTimestamp,
} from "@/lib/qris";

export type QrisProviderType = "IPAYMU" | "LOCAL_SIMULATOR";
export type QrisEnvType = "sandbox" | "production";

export function isIpaymuConfigured(): boolean {
  return Boolean(
    process.env.IPAYMU_VA?.trim() && process.env.IPAYMU_API_KEY?.trim()
  );
}

export function resolveActiveQrisProvider(): QrisProviderType {
  const explicit = process.env.QRIS_PROVIDER?.trim().toUpperCase();
  if (explicit === "IPAYMU" && isIpaymuConfigured()) {
    return "IPAYMU";
  }
  if (explicit === "LOCAL_SIMULATOR") {
    return "LOCAL_SIMULATOR";
  }

  // Auto-detect when iPaymu VA & API Key are configured
  if (isIpaymuConfigured()) return "IPAYMU";
  return "LOCAL_SIMULATOR";
}

export function resolveQrisEnv(): QrisEnvType {
  return process.env.QRIS_ENV?.trim().toLowerCase() === "production"
    ? "production"
    : "sandbox";
}

export function getIpaymuBaseUrl(): string {
  return resolveQrisEnv() === "production"
    ? "https://my.ipaymu.com"
    : "https://sandbox.ipaymu.com";
}

export interface DynamicQrisChargeResult {
  provider: QrisProviderType;
  gatewayRefId: string;
  qrisString: string;
  expiresAt: Date;
  rawResponse?: Record<string, unknown>;
}

/**
 * Creates a locked exact-amount dynamic QRIS charge against iPaymu API v2 Direct Payment
 * (POST /api/v2/payment/direct with paymentMethod: "qris", paymentChannel: "qris"),
 * or falls back cleanly to LOCAL_SIMULATOR when iPaymu credentials are not yet set.
 */
export async function createDynamicQrisCharge(params: {
  orderNumber: string;
  totalAmount: number;
  tableNumber: string;
  customerName?: string | null;
}): Promise<DynamicQrisChargeResult> {
  const provider = resolveActiveQrisProvider();
  const expiresAt = new Date(Date.now() + 15 * 60_000);

  if (provider === "IPAYMU") {
    const va = process.env.IPAYMU_VA!.trim();
    const apiKey = process.env.IPAYMU_API_KEY!.trim();
    const baseUrl = getIpaymuBaseUrl();
    const appBase =
      process.env.NEXT_PUBLIC_APP_URL?.trim() || "https://teras-rasa-phi.vercel.app";
    const notifyUrl = `${appBase.replace(/\/$/, "")}/api/webhooks/qris`;

    const payload = {
      name: params.customerName?.trim() || `Tamu ${params.tableNumber}`,
      phone: "081200000000",
      email: "tamu@terasrasa.id",
      amount: params.totalAmount,
      notifyUrl,
      referenceId: params.orderNumber,
      paymentMethod: "qris",
      paymentChannel: "qris",
      comments: `TERAS RASA - ${params.tableNumber} (${params.orderNumber})`,
    };

    const jsonBody = JSON.stringify(payload);
    const timestamp = formatIpaymuTimestamp();
    const signature = computeIpaymuSignature({
      method: "POST",
      va,
      apiKey,
      jsonBody,
    });

    const res = await fetch(`${baseUrl}/api/v2/payment/direct`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        va,
        signature,
        timestamp,
      },
      body: jsonBody,
    });

    const json = (await res.json()) as {
      Status?: number;
      Success?: boolean;
      Message?: string;
      Data?: {
        TransactionId?: number | string;
        ReferenceId?: string;
        QrString?: string;
        PaymentNo?: string;
        QrImage?: string;
        QrTemplate?: string;
        Url?: string;
        Expired?: string;
      };
    };

    if (!res.ok || json.Success === false || (json.Status && json.Status !== 200)) {
      throw new Error(
        json.Message || "iPaymu API v2 gagal membuat QRIS dinamis."
      );
    }

    const qrisString =
      json.Data?.QrString ||
      json.Data?.PaymentNo ||
      json.Data?.QrImage ||
      json.Data?.QrTemplate;

    if (!qrisString) {
      throw new Error(
        "Respons iPaymu tidak menyertakan QrString, PaymentNo, maupun QrImage."
      );
    }

    const trxId = json.Data?.TransactionId
      ? String(json.Data.TransactionId)
      : `IPAYMU-${params.orderNumber}`;

    return {
      provider: "IPAYMU",
      gatewayRefId: trxId,
      qrisString,
      expiresAt,
      rawResponse: json as unknown as Record<string, unknown>,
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

/**
 * Active server-to-server inquiry against iPaymu Check Transaction API v2 (POST /api/v2/transaction)
 * to independently confirm transaction status & amount when verifying callbacks.
 */
export async function checkIpaymuTransaction(transactionId: string): Promise<{
  verified: boolean;
  status: "SETTLED" | "EXPIRED" | "FAILED" | "PENDING";
  amount?: number;
  referenceId?: string;
  raw?: Record<string, unknown>;
}> {
  if (!isIpaymuConfigured()) {
    return { verified: false, status: "FAILED" };
  }

  const va = process.env.IPAYMU_VA!.trim();
  const apiKey = process.env.IPAYMU_API_KEY!.trim();
  const baseUrl = getIpaymuBaseUrl();

  const numericId = Number(transactionId);
  const payload = {
    transactionId: Number.isFinite(numericId) ? numericId : transactionId,
  };
  const jsonBody = JSON.stringify(payload);
  const timestamp = formatIpaymuTimestamp();
  const signature = computeIpaymuSignature({
    method: "POST",
    va,
    apiKey,
    jsonBody,
  });

  const res = await fetch(`${baseUrl}/api/v2/transaction`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      va,
      signature,
      timestamp,
    },
    body: jsonBody,
  });

  if (!res.ok) {
    return { verified: false, status: "FAILED" };
  }

  const json = (await res.json()) as {
    Status?: number;
    Success?: boolean;
    Data?: {
      TransactionId?: number | string;
      ReferenceId?: string;
      Status?: number;
      StatusDesc?: string;
      Amount?: number;
      PaidStatus?: string;
    };
  };

  if (!json.Success || !json.Data) {
    return { verified: false, status: "FAILED" };
  }

  const d = json.Data;
  const statusDesc = (d.StatusDesc || d.PaidStatus || "").toLowerCase();
  const isSettled =
    d.Status === 1 ||
    statusDesc === "berhasil" ||
    statusDesc === "completed" ||
    statusDesc === "paid" ||
    statusDesc === "settled";
  const isExpired = d.Status === 6 || statusDesc.includes("expired");
  const isPending = d.Status === 0 || statusDesc.includes("pending");

  return {
    verified: true,
    status: isSettled
      ? "SETTLED"
      : isExpired
        ? "EXPIRED"
        : isPending
          ? "PENDING"
          : "FAILED",
    amount: typeof d.Amount === "number" ? d.Amount : undefined,
    referenceId: d.ReferenceId,
    raw: json as unknown as Record<string, unknown>,
  };
}
