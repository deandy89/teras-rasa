"use client";

import { useEffect, useState } from "react";
import QRCode from "qrcode";

export function QrCodeCanvas({
  value,
  size = 200,
  alt = "Kode QR Teras Rasa",
  className = "",
}: {
  value: string;
  size?: number;
  alt?: string;
  className?: string;
}) {
  const normalizedValue = value.trim();
  const isDataImage = normalizedValue.startsWith("data:image/");

  const [rendered, setRendered] = useState<{
    source: string;
    dataUrl: string;
    failed: boolean;
  } | null>(null);

  useEffect(() => {
    if (!normalizedValue || isDataImage) {
      return;
    }

    let active = true;
    const renderWidth = Math.max(size * 2, 320);

    QRCode.toDataURL(normalizedValue, {
      width: renderWidth,
      margin: 2,
      errorCorrectionLevel: "M",
      color: {
        dark: "#3B281E",
        light: "#FAF6F0",
      },
    })
      .then((url) => {
        if (active) {
          setRendered({ source: normalizedValue, dataUrl: url, failed: false });
        }
      })
      .catch(() => {
        if (active) {
          setRendered({ source: normalizedValue, dataUrl: "", failed: true });
        }
      });

    return () => {
      active = false;
    };
  }, [normalizedValue, size, isDataImage]);

  if (!normalizedValue) {
    return (
      <div
        className={`flex items-center justify-center rounded-xl border border-[#E5D9C7] bg-[#FAF6F0] px-2 text-center text-xs text-[#6C5547] ${className}`}
        style={{ width: size, height: size }}
      >
        Menyiapkan QR...
      </div>
    );
  }

  if (isDataImage) {
    return (
      <img
        src={normalizedValue}
        alt={alt}
        width={size}
        height={size}
        decoding="async"
        className={`rounded-xl border border-[#B0894C]/40 bg-[#FAF6F0] object-contain ${className}`}
      />
    );
  }

  const isCurrent = rendered?.source === normalizedValue;

  if (!isCurrent) {
    return (
      <div
        className={`flex items-center justify-center rounded-xl border border-[#E5D9C7] bg-[#FAF6F0] text-xs text-[#6C5547] ${className}`}
        style={{ width: size, height: size }}
      >
        Memuat QR...
      </div>
    );
  }

  if (rendered.failed || !rendered.dataUrl) {
    return (
      <div
        role="img"
        aria-label={alt}
        className={`flex flex-col items-center justify-center gap-1 rounded-xl border border-[#B83A2D]/40 bg-[#FAF6F0] p-2 text-center text-[11px] text-[#B83A2D] ${className}`}
        style={{ width: size, height: size }}
      >
        <span className="font-bold">QR gagal dibuat</span>
        <span className="line-clamp-2 font-mono text-[9px] text-[#6C5547]">
          {normalizedValue}
        </span>
      </div>
    );
  }

  return (
    <img
      src={rendered.dataUrl}
      alt={alt}
      width={size}
      height={size}
      decoding="async"
      onError={() =>
        setRendered({ source: normalizedValue, dataUrl: "", failed: true })
      }
      className={`rounded-xl border border-[#B0894C]/40 bg-[#FAF6F0] object-contain ${className}`}
    />
  );
}
