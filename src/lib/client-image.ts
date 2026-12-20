import jsQR from "jsqr";

function loadImageFromFile(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error("File gambar tidak dapat dibaca browser."));
    };
    img.src = objectUrl;
  });
}

export async function compressImageFileToDataUrl(
  file: File,
  options?: {
    maxDimension?: number;
    quality?: number;
    preferPng?: boolean;
  }
): Promise<string> {
  if (!file.type.startsWith("image/") || file.type === "image/svg+xml") {
    throw new Error("Pilih file foto PNG, JPG, atau WEBP.");
  }
  if (file.size > 10 * 1024 * 1024) {
    throw new Error("Ukuran file asli maksimal 10 MB.");
  }

  const img = await loadImageFromFile(file);
  const maxDim = options?.maxDimension ?? 540;
  const scale = Math.min(1, maxDim / Math.max(img.width, img.height, 1));
  const targetW = Math.max(1, Math.round(img.width * scale));
  const targetH = Math.max(1, Math.round(img.height * scale));

  const canvas = document.createElement("canvas");
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Browser tidak mendukung pemrosesan gambar kanvas.");
  }

  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(0, 0, targetW, targetH);
  ctx.drawImage(img, 0, 0, targetW, targetH);

  if (options?.preferPng) {
    const pngUrl = canvas.toDataURL("image/png");
    if (pngUrl.length <= 850_000) {
      return pngUrl;
    }
  }

  const webpUrl = canvas.toDataURL("image/webp", options?.quality ?? 0.84);
  if (webpUrl.startsWith("data:image/webp")) {
    return webpUrl;
  }
  return canvas.toDataURL("image/jpeg", options?.quality ?? 0.84);
}

/**
 * Extracts merchant name (EMVCo Tag 59) from a standard Indonesian QRIS payload.
 */
export function extractEmvMerchantName(emvPayload: string): string | null {
  let idx = 0;
  const text = emvPayload.trim();
  while (idx + 4 <= text.length) {
    const tag = text.slice(idx, idx + 2);
    const lenStr = text.slice(idx + 2, idx + 4);
    if (!/^\d{2}$/.test(tag) || !/^\d{2}$/.test(lenStr)) {
      break;
    }
    const len = Number.parseInt(lenStr, 10);
    const valStart = idx + 4;
    const valEnd = valStart + len;
    if (valEnd > text.length) break;
    if (tag === "59") {
      return text.slice(valStart, valEnd).trim() || null;
    }
    idx = valEnd;
  }
  return null;
}

/**
 * Decodes QRIS code from an uploaded image using jsQR, returning the raw payload
 * (e.g. "000201...") if found plus a compressed fallback image preview data URL.
 */
export async function decodeQrisFromImageFile(file: File): Promise<{
  decodedText: string | null;
  merchantNameHint: string | null;
  imageDataUrl: string;
}> {
  if (!file.type.startsWith("image/") || file.type === "image/svg+xml") {
    throw new Error("Pilih file gambar PNG, JPG, atau WEBP.");
  }

  const img = await loadImageFromFile(file);
  const decodeScale = Math.min(1, 1200 / Math.max(img.width, img.height, 1));
  const dw = Math.max(1, Math.round(img.width * decodeScale));
  const dh = Math.max(1, Math.round(img.height * decodeScale));

  const decodeCanvas = document.createElement("canvas");
  decodeCanvas.width = dw;
  decodeCanvas.height = dh;
  const dCtx = decodeCanvas.getContext("2d");
  if (!dCtx) {
    throw new Error("Gagal membaca kanvas untuk dekode QRIS.");
  }

  dCtx.fillStyle = "#FFFFFF";
  dCtx.fillRect(0, 0, dw, dh);
  dCtx.drawImage(img, 0, 0, dw, dh);

  const imageData = dCtx.getImageData(0, 0, dw, dh);
  const decoded = jsQR(imageData.data, dw, dh, {
    inversionAttempts: "attemptBoth",
  });

  const decodedText = decoded?.data?.trim() || null;
  const merchantNameHint =
    decodedText && decodedText.startsWith("000201")
      ? extractEmvMerchantName(decodedText)
      : null;

  const imageDataUrl = await compressImageFileToDataUrl(file, {
    maxDimension: 720,
    quality: 0.9,
    preferPng: true,
  });

  return {
    decodedText,
    merchantNameHint,
    imageDataUrl,
  };
}
