const RASTER_DATA_URL_REGEX =
  /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i;

export function validateSafeImageValue(
  raw: string,
  maxDataUrlChars: number
): { ok: true; value: string } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: "Gambar atau URL tidak boleh kosong." };
  }

  if (trimmed.startsWith("data:")) {
    if (!RASTER_DATA_URL_REGEX.test(trimmed)) {
      return {
        ok: false,
        error:
          "Format gambar unggahan harus berupa PNG, JPG, WEBP, atau GIF yang valid.",
      };
    }
    if (trimmed.length > maxDataUrlChars) {
      return {
        ok: false,
        error:
          "Ukuran file gambar terlalu besar setelah dikompresi. Gunakan gambar di bawah 450 KB.",
      };
    }
    return { ok: true, value: trimmed };
  }

  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) {
    if (trimmed.length > 300) {
      return { ok: false, error: "Path gambar terlalu panjang." };
    }
    return { ok: true, value: trimmed };
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return {
        ok: false,
        error: "URL gambar harus diawali http:// atau https://.",
      };
    }
    if (trimmed.length > 1200) {
      return { ok: false, error: "URL gambar terlalu panjang." };
    }
    return { ok: true, value: trimmed };
  } catch {
    return {
      ok: false,
      error: "Masukkan URL gambar yang valid atau unggah file foto produk.",
    };
  }
}

export function validateProductImageUrl(raw: string) {
  return validateSafeImageValue(raw, 650_000);
}

export function validateMerchantQrisImageUrl(raw: string) {
  return validateSafeImageValue(raw, 950_000);
}
