"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Check, Lock, Volume2, VolumeX } from "lucide-react";
import type { VerifiedStaffSession } from "@/types/rbac";
import { formatTableBadge } from "@/lib/format";
import { useRealtimeEvents } from "@/hooks/useRealtimeEvents";
import {
  CornerOrnaments,
  NusantaraEmblem,
} from "@/components/heritage/HeritageUI";

interface KdsOrderItem {
  id: string;
  itemName: string;
  quantity: number;
  notes: string | null;
}

interface KdsOrder {
  id: string;
  orderNumber: string;
  tableNumber: string;
  customerName: string | null;
  orderSource: string;
  orderStatus: "BARU" | "DIPROSES" | "SIAP_SAJI" | "SELESAI" | "BATAL";
  paymentStatus: string;
  createdAt: string;
  items: KdsOrderItem[];
}

const COLUMNS: Array<{
  key: "BARU" | "DIPROSES" | "SIAP_SAJI" | "SELESAI";
  title: string;
  headerBg: string;
  badgeBg: string;
  colBg: string;
}> = [
  {
    key: "BARU",
    title: "BARU",
    headerBg: "bg-[#3B281E] text-[#FAF6F0]",
    badgeBg: "bg-[#B0894C] text-[#FAF6F0]",
    colBg: "bg-[#EFE6D7]",
  },
  {
    key: "DIPROSES",
    title: "DIPROSES",
    headerBg: "bg-[#3B281E] text-[#FAF6F0]",
    badgeBg: "bg-[#B0894C] text-[#FAF6F0]",
    colBg: "bg-[#EFE6D7]",
  },
  {
    key: "SIAP_SAJI",
    title: "SIAP SAJI",
    headerBg: "bg-[#B0894C] text-[#FAF6F0]",
    badgeBg: "bg-[#3B281E] text-[#FAF6F0]",
    colBg: "bg-[#EBDEC8]",
  },
  {
    key: "SELESAI",
    title: "SELESAI",
    headerBg: "bg-[#CFC0AA] text-[#3B281E]",
    badgeBg: "bg-[#3B281E] text-[#FAF6F0]",
    colBg: "bg-[#ECE4D7]",
  },
];

function playNewOrderChime() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(587.33, ctx.currentTime);
    osc.frequency.setValueAtTime(880, ctx.currentTime + 0.11);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.36);
  } catch {
    // Audio playback blocked before user gesture
  }
}

function formatElapsed(createdAt: string, nowMs: number): {
  label: string;
  tier: "normal" | "warning" | "overdue";
} {
  const diffSec = Math.max(
    0,
    Math.floor((nowMs - new Date(createdAt).getTime()) / 1000)
  );
  const mins = Math.floor(diffSec / 60);
  const secs = diffSec % 60;
  const label = `${String(mins).padStart(2, "0")}:${String(secs).padStart(
    2,
    "0"
  )}`;
  const tier = mins >= 10 ? "overdue" : mins >= 5 ? "warning" : "normal";
  return { label, tier };
}

export function KdsClient({
  staffSession,
}: {
  staffSession: VerifiedStaffSession;
}) {
  const router = useRouter();
  const canVoidOrders = staffSession.permissions.includes("SETTLED_VOID_REFUND");
  const [orders, setOrders] = useState<KdsOrder[]>([]);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [confirmCancelId, setConfirmCancelId] = useState<string | null>(null);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const prevBaruCount = useRef<number>(0);

  const loadOrders = useCallback(async () => {
    const res = await fetch("/api/orders?view=kds&limit=80");
    if (!res.ok) return;
    const data = await res.json();
    const fetched: KdsOrder[] = data.orders ?? [];
    const newBaru = fetched.filter((o) => o.orderStatus === "BARU").length;
    if (soundEnabled && prevBaruCount.current > 0 && newBaru > prevBaruCount.current) {
      playNewOrderChime();
    }
    prevBaruCount.current = newBaru;
    setOrders(fetched);
  }, [soundEnabled]);

  useEffect(() => {
    loadOrders();
    const tick = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(tick);
  }, [loadOrders]);

  useRealtimeEvents(
    useCallback(
      (evt) => {
        if (
          evt.type === "ORDER_CREATED" ||
          evt.type === "ORDER_UPDATED" ||
          evt.type === "PAYMENT_SETTLED"
        ) {
          loadOrders();
        }
      },
      [loadOrders]
    )
  );

  const updateOrderStatus = async (
    orderId: string,
    nextStatus: KdsOrder["orderStatus"]
  ) => {
    setUpdatingId(orderId);
    try {
      const res = await fetch(`/api/orders/${orderId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderStatus: nextStatus }),
      });
      if (res.ok) {
        setConfirmCancelId(null);
        await loadOrders();
      }
    } finally {
      setUpdatingId(null);
    }
  };

  const grouped = useMemo(() => {
    const map: Record<string, KdsOrder[]> = {
      BARU: [],
      DIPROSES: [],
      SIAP_SAJI: [],
      SELESAI: [],
    };
    for (const o of orders) {
      if (map[o.orderStatus]) {
        map[o.orderStatus].push(o);
      }
    }
    return map;
  }, [orders]);

  const handleLockScreen = async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/gate?role=KITCHEN&next=/kds");
    router.refresh();
  };

  const clockLabel = new Date(nowMs).toLocaleTimeString("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

  return (
    <div className="min-h-screen bg-[#F5EFE6] p-3 text-[#3B281E] sm:p-5">
      <div className="mx-auto max-w-[1440px] rounded-2xl border-2 border-[#3B281E]/75 bg-[#FAF6F0] p-3 shadow-sm sm:p-4">
        {/* KDS Header Bar (UI Reference 3) */}
        <header className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#B0894C]/55 bg-[#3B281E] px-4 py-3 text-[#FAF6F0]">
          <div className="flex flex-wrap items-center gap-3">
            <Link
              href={staffSession.role === "OWNER" ? "/admin" : "/"}
              className="rounded-lg border border-[#B0894C]/40 bg-[#4A3327] p-1.5 text-[#FAF6F0] hover:bg-[#5b4031]"
              title={
                staffSession.role === "OWNER"
                  ? "Kembali ke Dashboard Owner (/admin)"
                  : "Kembali ke Beranda"
              }
              aria-label={
                staffSession.role === "OWNER"
                  ? "Kembali ke Dashboard Owner"
                  : "Kembali ke Beranda"
              }
            >
              <ArrowLeft className="h-4 w-4" />
            </Link>
            <h1 className="font-editorial text-2xl font-bold tracking-[0.12em] sm:text-3xl">
              TERAS RASA
            </h1>
            <span className="text-xs font-medium tracking-[0.2em] text-[#E6D5BA] uppercase sm:text-sm">
              KITCHEN &amp; BARISTA DISPLAY SYSTEM
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 sm:gap-3">
            {staffSession.role === "OWNER" ? (
              <div className="flex items-center gap-2">
                <Link
                  href="/admin"
                  className="inline-flex items-center gap-1 rounded-lg border border-[#B0894C] bg-[#B0894C] px-2.5 py-1.5 text-xs font-bold text-[#FAF6F0] hover:bg-[#936F37]"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  <span>Admin / Owner</span>
                </Link>
                <Link
                  href="/pos"
                  className="inline-flex items-center rounded-lg border border-[#B0894C]/55 bg-[#4A3327] px-2.5 py-1.5 text-xs font-semibold text-[#FAF6F0] hover:bg-[#5b4031]"
                >
                  Kasir (POS)
                </Link>
              </div>
            ) : null}
            <button
              type="button"
              onClick={() => setSoundEnabled((s) => !s)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#B0894C]/45 bg-[#4A3327] px-2.5 py-1.5 text-xs text-[#FAF6F0]"
              title="Toggle suara notifikasi tiket baru"
            >
              {soundEnabled ? (
                <Volume2 className="h-3.5 w-3.5 text-[#B0894C]" />
              ) : (
                <VolumeX className="h-3.5 w-3.5 text-[#CBBBA4]" />
              )}
              <span className="hidden sm:inline">
                {soundEnabled ? "Bel Aktif" : "Senyap"}
              </span>
            </button>

            <span className="hidden items-center gap-1.5 rounded-full bg-[#2E6F40]/30 px-2.5 py-1 text-[11px] font-semibold text-[#A7E3B6] sm:inline-flex">
              <span className="h-2 w-2 rounded-full bg-[#4ADE80]" />
              Live SSE
            </span>

            <NusantaraEmblem className="h-6 w-6" />

            <button
              type="button"
              onClick={handleLockScreen}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#B0894C]/55 bg-[#4A3327] px-2.5 py-1.5 text-xs font-semibold text-[#FAF6F0] hover:bg-[#5b4031]"
              title={`Masuk sebagai ${staffSession.name}`}
            >
              <Lock className="h-3.5 w-3.5 text-[#B0894C]" />
              <span className="hidden md:inline">{staffSession.name} · Kunci</span>
            </button>

            <span className="tabular-nums font-sans text-xl font-semibold tracking-wide sm:text-2xl">
              {clockLabel}
            </span>
          </div>
        </header>

        {/* 4-Column Kanban Board */}
        <main className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
          {COLUMNS.map((col) => {
            const list = grouped[col.key] ?? [];
            const isFinishedCol = col.key === "SELESAI";

            return (
              <section
                key={col.key}
                className={`flex min-h-[540px] flex-col rounded-xl ${col.colBg} p-2.5`}
              >
                {/* Column Header */}
                <div
                  className={`flex items-center justify-between rounded-xl px-4 py-2.5 ${col.headerBg}`}
                >
                  <h2 className="text-sm font-bold tracking-wider uppercase">
                    {col.title}
                  </h2>
                  <span
                    className={`tabular-nums flex h-6 min-w-6 items-center justify-center rounded-full px-1.5 text-xs font-bold ${col.badgeBg}`}
                  >
                    {list.length}
                  </span>
                </div>

                {/* Tickets List */}
                <div className="mt-3 flex-1 space-y-3">
                  {list.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-[#B0894C]/35 p-6 text-center text-xs text-[#6C5547]">
                      Belum ada tiket di tahap {col.title.toLowerCase()}.
                    </div>
                  ) : (
                    list.map((order) => {
                      const elapsed = formatElapsed(order.createdAt, nowMs);
                      const timerPillClass = isFinishedCol
                        ? "bg-[#C8B9A6] text-[#FAF6F0]"
                        : elapsed.tier === "overdue"
                          ? "bg-[#B83A2D] text-white"
                          : elapsed.tier === "warning"
                            ? "bg-[#C87D28] text-white"
                            : "bg-[#3B281E] text-[#FAF6F0]";

                      return (
                        <article
                          key={order.id}
                          className={`relative rounded-xl border border-[#B0894C]/40 bg-[#FAF6F0] p-4 shadow-xs ${
                            isFinishedCol ? "opacity-65" : ""
                          }`}
                        >
                          <CornerOrnaments size={14} opacity={0.5} />

                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <div className="text-2xl font-extrabold tracking-tight text-[#3B281E]">
                                {formatTableBadge(order.tableNumber)}
                              </div>
                              <div className="text-[11px] font-bold tracking-wide text-[#6C5547] uppercase">
                                PESANAN #{order.orderNumber}
                              </div>
                            </div>

                            <span
                              className={`tabular-nums rounded-full px-2.5 py-0.5 text-xs font-bold ${timerPillClass}`}
                            >
                              {elapsed.label}
                            </span>
                          </div>

                          <div className="my-2.5 border-t border-[#E5D9C7]" />

                          {/* Items + Highlighted Flavor Modification Notes */}
                          <ul className="space-y-2">
                            {order.items.map((item) => (
                              <li key={item.id}>
                                <div className="text-sm text-[#3B281E]">
                                  <strong className="tabular-nums font-bold">
                                    {item.quantity}x
                                  </strong>{" "}
                                  <span className="font-medium">
                                    {item.itemName}
                                  </span>
                                </div>
                                {item.notes ? (
                                  <div className="mt-0.5 inline-block rounded-md bg-[#C87D28]/14 px-2 py-0.5 text-xs font-semibold italic text-[#936F37]">
                                    *{item.notes}
                                  </div>
                                ) : null}
                              </li>
                            ))}
                          </ul>

                          {/* Action Buttons */}
                          <div className="mt-4">
                            {col.key === "BARU" ? (
                              confirmCancelId === order.id && canVoidOrders ? (
                                <div className="flex gap-2">
                                  <button
                                    type="button"
                                    disabled={updatingId === order.id}
                                    onClick={() =>
                                      updateOrderStatus(order.id, "BATAL")
                                    }
                                    className="flex-1 rounded-full bg-[#B83A2D] py-1.5 text-xs font-bold text-white"
                                  >
                                    Ya, Batalkan
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmCancelId(null)}
                                    className="flex-1 rounded-full border border-[#3B281E] py-1.5 text-xs font-bold"
                                  >
                                    Kembali
                                  </button>
                                </div>
                              ) : (
                                <div
                                  className={
                                    canVoidOrders ? "grid grid-cols-2 gap-2" : "flex"
                                  }
                                >
                                  <button
                                    type="button"
                                    disabled={updatingId === order.id}
                                    onClick={() =>
                                      updateOrderStatus(order.id, "DIPROSES")
                                    }
                                    className="w-full rounded-full bg-[#B0894C] py-1.5 text-xs font-bold tracking-wide text-[#FAF6F0] uppercase hover:bg-[#936F37]"
                                  >
                                    PROSES
                                  </button>
                                  {canVoidOrders ? (
                                    <button
                                      type="button"
                                      onClick={() => setConfirmCancelId(order.id)}
                                      className="rounded-full border border-[#3B281E] bg-white py-1.5 text-xs font-bold tracking-wide text-[#3B281E] uppercase hover:bg-[#F5EFE6]"
                                    >
                                      BATAL
                                    </button>
                                  ) : null}
                                </div>
                              )
                            ) : null}

                            {col.key === "DIPROSES" ? (
                              confirmCancelId === order.id && canVoidOrders ? (
                                <div className="flex gap-2">
                                  <button
                                    type="button"
                                    disabled={updatingId === order.id}
                                    onClick={() =>
                                      updateOrderStatus(order.id, "BATAL")
                                    }
                                    className="flex-1 rounded-full bg-[#B83A2D] py-1.5 text-xs font-bold text-white"
                                  >
                                    Ya, Batalkan
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmCancelId(null)}
                                    className="flex-1 rounded-full border border-[#3B281E] py-1.5 text-xs font-bold"
                                  >
                                    Kembali
                                  </button>
                                </div>
                              ) : (
                                <div
                                  className={
                                    canVoidOrders ? "grid grid-cols-2 gap-2" : "flex"
                                  }
                                >
                                  <button
                                    type="button"
                                    disabled={updatingId === order.id}
                                    onClick={() =>
                                      updateOrderStatus(order.id, "SIAP_SAJI")
                                    }
                                    className="w-full rounded-full bg-[#3B281E] py-1.5 text-xs font-bold tracking-wide text-[#FAF6F0] uppercase hover:bg-[#2a1c14]"
                                  >
                                    SIAP SAJI
                                  </button>
                                  {canVoidOrders ? (
                                    <button
                                      type="button"
                                      onClick={() => setConfirmCancelId(order.id)}
                                      className="rounded-full border border-[#3B281E] bg-white py-1.5 text-xs font-bold tracking-wide text-[#3B281E] uppercase hover:bg-[#F5EFE6]"
                                    >
                                      BATAL
                                    </button>
                                  ) : null}
                                </div>
                              )
                            ) : null}

                            {col.key === "SIAP_SAJI" ? (
                              <button
                                type="button"
                                disabled={updatingId === order.id}
                                onClick={() =>
                                  updateOrderStatus(order.id, "SELESAI")
                                }
                                className="w-full rounded-full bg-[#B0894C] py-2 text-xs font-bold tracking-wide text-[#FAF6F0] uppercase hover:bg-[#936F37]"
                              >
                                SELESAIKAN PESANAN
                              </button>
                            ) : null}

                            {col.key === "SELESAI" ? (
                              <div className="flex items-center justify-center gap-1 rounded-full bg-[#CFC0AA] py-1.5 text-xs font-bold text-[#FAF6F0] uppercase">
                                <Check className="h-3.5 w-3.5" />
                                SELESAI
                              </div>
                            ) : null}
                          </div>
                        </article>
                      );
                    })
                  )}
                </div>
              </section>
            );
          })}
        </main>
      </div>
    </div>
  );
}
