"use client";

import { useState } from "react";
import { Bluetooth, Printer, Usb, X } from "lucide-react";
import { formatRupiah } from "@/lib/format";
import {
  printViaWebBluetooth,
  printViaWebUsb,
  type ReceiptPayload,
} from "@/lib/escpos";

export function ThermalReceiptModal({
  receipt,
  isOfflineQueued = false,
  onClose,
}: {
  receipt: ReceiptPayload;
  isOfflineQueued?: boolean;
  onClose: () => void;
}) {
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const handleUsbPrint = async () => {
    const res = await printViaWebUsb(receipt);
    setStatusMsg(res.message);
  };

  const handleBtPrint = async () => {
    const res = await printViaWebBluetooth(receipt);
    setStatusMsg(res.message);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#3B281E]/60 p-4">
      <div className="card-heritage relative w-full max-w-md p-5 text-[#3B281E]">
        <button
          type="button"
          onClick={onClose}
          className="absolute top-3.5 right-3.5 rounded-lg p-1.5 text-[#6C5547] hover:bg-[#E5D9C7]/50"
          aria-label="Tutup struk"
        >
          <X className="h-5 w-5" />
        </button>

        <div className="mb-3 flex items-center gap-2">
          <span className="rounded-full bg-[#2E6F40]/15 px-3 py-1 text-xs font-semibold text-[#2E6F40]">
            {isOfflineQueued ? "Tersimpan Offline (Antre Sync)" : "Transaksi Lunas"}
          </span>
        </div>

        {/* Printable Thermal Receipt Card */}
        <div
          id="thermal-receipt-print"
          className="mx-auto max-w-[300px] rounded-xl border border-dashed border-[#B0894C]/60 bg-white p-4 font-mono text-xs text-[#3B281E]"
        >
          <div className="text-center">
            <div className="font-editorial text-lg font-bold tracking-[0.14em]">
              TERAS RASA
            </div>
            <div className="text-[10px] tracking-widest text-[#6C5547] uppercase">
              Warisan Nusantara
            </div>
            <div className="my-2 border-b border-dashed border-[#D6C6B0]" />
          </div>

          <div className="space-y-0.5 text-[11px]">
            <div className="flex justify-between">
              <span>No Order</span>
              <span className="font-bold">{receipt.orderNumber}</span>
            </div>
            <div className="flex justify-between">
              <span>Meja</span>
              <span>{receipt.tableNumber}</span>
            </div>
            {receipt.customerName ? (
              <div className="flex justify-between">
                <span>Pelanggan</span>
                <span>{receipt.customerName}</span>
              </div>
            ) : null}
            {receipt.cashierName ? (
              <div className="flex justify-between">
                <span>Kasir</span>
                <span>{receipt.cashierName}</span>
              </div>
            ) : null}
            <div className="flex justify-between">
              <span>Waktu</span>
              <span>
                {new Date(receipt.createdAt).toLocaleTimeString("id-ID", {
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </span>
            </div>
          </div>

          <div className="my-2 border-b border-dashed border-[#D6C6B0]" />

          <div className="space-y-1.5">
            {receipt.items.map((item, idx) => (
              <div key={idx}>
                <div className="font-semibold">{item.itemName}</div>
                <div className="tabular-nums flex justify-between text-[11px]">
                  <span>
                    {item.quantity} x {formatRupiah(item.unitPrice)}
                  </span>
                  <span>{formatRupiah(item.unitPrice * item.quantity)}</span>
                </div>
                {item.notes ? (
                  <div className="text-[10px] italic text-[#6C5547]">
                    *{item.notes}
                  </div>
                ) : null}
              </div>
            ))}
          </div>

          <div className="my-2 border-b border-dashed border-[#D6C6B0]" />

          <div className="tabular-nums space-y-0.5 text-[11px]">
            <div className="flex justify-between">
              <span>Subtotal</span>
              <span>{formatRupiah(receipt.subtotal)}</span>
            </div>
            <div className="flex justify-between">
              <span>PPN (11%)</span>
              <span>{formatRupiah(receipt.taxAmount)}</span>
            </div>
            <div className="flex justify-between pt-1 text-sm font-bold">
              <span>TOTAL</span>
              <span>{formatRupiah(receipt.totalAmount)}</span>
            </div>
            <div className="flex justify-between pt-1">
              <span>Metode</span>
              <span className="font-semibold">{receipt.paymentMethod}</span>
            </div>
            {receipt.paymentMethod === "CASH" &&
            receipt.cashReceived != null ? (
              <>
                <div className="flex justify-between">
                  <span>Tunai</span>
                  <span>{formatRupiah(receipt.cashReceived)}</span>
                </div>
                <div className="flex justify-between font-semibold">
                  <span>Kembalian</span>
                  <span>{formatRupiah(receipt.cashChange ?? 0)}</span>
                </div>
              </>
            ) : null}
          </div>

          <div className="my-2 border-b border-dashed border-[#D6C6B0]" />
          <div className="text-center text-[10px] text-[#6C5547]">
            Terima kasih telah berkunjung
            <br />
            Nikmati hangatnya Teras Rasa
          </div>
        </div>

        {statusMsg ? (
          <p className="mt-2 text-center text-xs font-medium text-[#6C5547]">
            {statusMsg}
          </p>
        ) : null}

        <div className="mt-4 grid grid-cols-3 gap-2">
          <button
            type="button"
            onClick={() => window.print()}
            className="flex items-center justify-center gap-1.5 rounded-xl bg-[#3B281E] px-3 py-2 text-xs font-semibold text-[#FAF6F0] hover:bg-[#2a1c14]"
          >
            <Printer className="h-3.5 w-3.5" />
            Cetak 80mm
          </button>
          <button
            type="button"
            onClick={handleUsbPrint}
            className="flex items-center justify-center gap-1.5 rounded-xl border border-[#B0894C] px-3 py-2 text-xs font-semibold text-[#3B281E] hover:bg-[#B0894C]/10"
          >
            <Usb className="h-3.5 w-3.5" />
            WebUSB
          </button>
          <button
            type="button"
            onClick={handleBtPrint}
            className="flex items-center justify-center gap-1.5 rounded-xl border border-[#B0894C] px-3 py-2 text-xs font-semibold text-[#3B281E] hover:bg-[#B0894C]/10"
          >
            <Bluetooth className="h-3.5 w-3.5" />
            Bluetooth
          </button>
        </div>
      </div>
    </div>
  );
}
