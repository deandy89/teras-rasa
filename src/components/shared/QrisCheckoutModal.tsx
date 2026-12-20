"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, Clock, Radio, ShieldCheck, X } from "lucide-react";
import { QrCodeCanvas } from "./QrCodeCanvas";
import { formatRupiah } from "@/lib/format";
import { CornerOrnaments } from "@/components/heritage/HeritageUI";

export interface QrisModalData {
  orderId: string;
  orderNumber: string;
  tableNumber: string;
  totalAmount: number;
  qrisString: string | null;
  gatewayRefId: string;
  expiresAt: string;
  merchantName?: string;
  nmid?: string;
}

export function QrisCheckoutModal({
  data,
  onClose,
  onSettled,
}: {
  data: QrisModalData;
  onClose: () => void;
  onSettled: () => void;
}) {
  const [secondsLeft, setSecondsLeft] = useState<number>(() => {
    const diff = Math.floor(
      (new Date(data.expiresAt).getTime() - Date.now()) / 1000
    );
    return Math.max(0, diff);
  });
  const [settled, setSettled] = useState(false);

  useEffect(() => {
    const timer = setInterval(() => {
      const diff = Math.floor(
        (new Date(data.expiresAt).getTime() - Date.now()) / 1000
      );
      setSecondsLeft(Math.max(0, diff));
    }, 1000);
    return () => clearInterval(timer);
  }, [data.expiresAt]);

  // Poll order status + listen to SSE so payment settles automatically upon QRIS Listener signal
  useEffect(() => {
    let active = true;
    const checkStatus = async () => {
      try {
        const res = await fetch(`/api/orders/${data.orderId}`);
        if (!res.ok) return;
        const json = await res.json();
        if (active && json.order?.paymentStatus === "PAID") {
          setSettled(true);
          setTimeout(() => {
            if (active) onSettled();
          }, 1200);
        }
      } catch {
        // Ignore transient fetch failures
      }
    };

    const poll = setInterval(checkStatus, 2500);
    const es = new EventSource("/api/events");
    const onUpdate = (e: MessageEvent) => {
      try {
        const parsed = JSON.parse(e.data);
        if (
          parsed.type === "PAYMENT_SETTLED" &&
          parsed.orderId === data.orderId
        ) {
          setSettled(true);
          setTimeout(() => {
            if (active) onSettled();
          }, 1200);
        }
      } catch {
        // Ignore
      }
    };
    es.addEventListener("update", onUpdate);

    return () => {
      active = false;
      clearInterval(poll);
      es.removeEventListener("update", onUpdate);
      es.close();
    };
  }, [data.orderId, onSettled]);

  const mins = String(Math.floor(secondsLeft / 60)).padStart(2, "0");
  const secs = String(secondsLeft % 60).padStart(2, "0");

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#3B281E]/60 p-4">
      <div className="card-heritage-brass relative w-full max-w-md p-6 text-[#3B281E]">
        <CornerOrnaments />
        <button
          type="button"
          onClick={onClose}
          className="absolute top-4 right-4 rounded-lg p-1.5 text-[#6C5547] hover:bg-[#E5D9C7]/50"
          aria-label="Tutup modal QRIS"
        >
          <X className="h-5 w-5" />
        </button>

        <div className="text-center">
          <div className="inline-flex items-center gap-1.5 rounded-full bg-[#B0894C]/15 px-3 py-1 text-xs font-semibold text-[#936F37]">
            <ShieldCheck className="h-3.5 w-3.5" />
            Menunggu Pembayaran QRIS
          </div>
          <h3 className="font-editorial mt-2 text-2xl font-bold">
            {data.orderNumber} · {data.tableNumber}
          </h3>
          <p className="tabular-nums mt-1 text-2xl font-bold text-[#3B281E]">
            {formatRupiah(data.totalAmount)}
          </p>
        </div>

        {settled ? (
          <div className="my-6 flex flex-col items-center rounded-2xl border border-[#2E6F40]/30 bg-[#2E6F40]/10 p-6 text-center">
            <CheckCircle2 className="h-14 w-14 text-[#2E6F40]" />
            <p className="mt-3 text-lg font-bold text-[#2E6F40]">
              Pembayaran QRIS Terverifikasi!
            </p>
            <p className="mt-1 text-xs text-[#3B281E]/80">
              Sinyal Teras Rasa QRIS Listener diterima. Tiket langsung diteruskan ke dapur &amp; barista.
            </p>
          </div>
        ) : (
          <>
            <div className="my-4 flex flex-col items-center">
              {data.merchantName || data.nmid ? (
                <div className="mb-2 text-center">
                  {data.merchantName ? (
                    <div className="text-xs font-bold tracking-wide text-[#3B281E]">
                      {data.merchantName}
                    </div>
                  ) : null}
                  {data.nmid ? (
                    <div className="font-mono text-[10px] text-[#6C5547]">
                      NMID: {data.nmid}
                    </div>
                  ) : null}
                </div>
              ) : null}
              {data.qrisString ? (
                <>
                  <QrCodeCanvas
                    value={data.qrisString}
                    size={210}
                    alt={`QRIS ${data.merchantName || "Teras Rasa"} untuk ${data.orderNumber}`}
                  />
                  <p className="mt-2 max-w-xs text-center text-[11px] text-[#6C5547]">
                    Pindai QRIS resmi{" "}
                    <strong>{data.merchantName || "Teras Rasa"}</strong> di atas
                    dan pastikan nominal transfer tepat{" "}
                    <strong>{formatRupiah(data.totalAmount)}</strong>.
                  </p>
                </>
              ) : (
                <div className="w-full rounded-2xl border border-[#B0894C]/45 bg-[#FAF6F0] p-4 text-center">
                  <p className="text-xs font-semibold text-[#6C5547]">
                    Pindai kode QRIS resmi{" "}
                    <strong>{data.merchantName || "Teras Rasa"}</strong> di
                    kasir / meja dan masukkan nominal tepat:
                  </p>
                  <p className="tabular-nums mt-2 text-2xl font-bold text-[#3B281E]">
                    {formatRupiah(data.totalAmount)}
                  </p>
                </div>
              )}

              <div className="mt-3 flex items-center gap-2 text-xs font-medium text-[#6C5547]">
                <Clock className="h-3.5 w-3.5 text-[#C87D28]" />
                <span className="tabular-nums">
                  Batas bayar: {mins}:{secs}
                </span>
                <span>·</span>
                <span className="font-mono text-[11px]">
                  {data.gatewayRefId.slice(0, 22)}
                </span>
              </div>
            </div>

            <div className="flex items-start gap-2.5 rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] p-3 text-xs text-[#6C5547]">
              <Radio className="mt-0.5 h-4 w-4 shrink-0 text-[#2E6F40]" />
              <div>
                Status pembayaran otomatis menjadi <strong>LUNAS</strong>{" "}
                begitu perangkat <strong>Teras Rasa QRIS Listener</strong>{" "}
                menerima notifikasi transfer sesuai nominal tagihan.
              </div>
            </div>

            {secondsLeft === 0 ? (
              <p className="mt-2 text-center text-xs font-semibold text-[#B83A2D]">
                Waktu pembayaran QRIS habis. Silakan buat tagihan QRIS baru atau bayar di kasir.
              </p>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}
