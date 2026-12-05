"use client";

import { useEffect, useState } from "react";
import QRCode from "qrcode";

export function QrCodeCanvas({
  value,
  size = 200,
  className = "",
}: {
  value: string;
  size?: number;
  className?: string;
}) {
  const isDirectImageUrl =
    value.startsWith("https://") || value.startsWith("http://");
  const [dataUrl, setDataUrl] = useState<string>("");

  useEffect(() => {
    if (isDirectImageUrl) return;
    let active = true;
    QRCode.toDataURL(value, {
      width: size,
      margin: 2,
      color: {
        dark: "#3B281E",
        light: "#FAF6F0",
      },
    })
      .then((url) => {
        if (active) setDataUrl(url);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [value, size, isDirectImageUrl]);

  if (isDirectImageUrl) {
    return (
      <img
        src={value}
        alt="QRIS Code"
        width={size}
        height={size}
        className={`rounded-xl border border-[#B0894C]/40 bg-[#FAF6F0] object-contain ${className}`}
      />
    );
  }

  if (!dataUrl) {
    return (
      <div
        className={`flex items-center justify-center rounded-xl border border-[#E5D9C7] bg-[#FAF6F0] text-xs text-[#6C5547] ${className}`}
        style={{ width: size, height: size }}
      >
        Memuat QR...
      </div>
    );
  }

  return (
    <img
      src={dataUrl}
      alt="QR Code"
      width={size}
      height={size}
      className={`rounded-xl border border-[#B0894C]/40 bg-[#FAF6F0] ${className}`}
    />
  );
}
