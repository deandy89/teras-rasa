import Link from "next/link";
import {
  ChefHat,
  CreditCard,
  KeyRound,
  LayoutDashboard,
  QrCode,
  ShieldCheck,
  Smartphone,
  WifiOff,
} from "lucide-react";
import {
  CornerOrnaments,
  RosterDivider,
} from "@/components/heritage/HeritageUI";
import { getVerifiedStaffSession } from "@/lib/auth";
import { isRouteAllowedForRole, TERAS_RASA_ROLE_MATRIX } from "@/types/rbac";

export const dynamic = "force-dynamic";

const MODULES = [
  {
    href: "/order/meja-12",
    badge: "UI Front · Pelanggan",
    title: "Self-Order QR Meja",
    desc: "Katalog menu responsif untuk scan QR di meja (contoh Meja 12), catatan racikan, & checkout QRIS atau bayar di kasir.",
    icon: Smartphone,
    accent: "bg-[#B0894C] text-[#FAF6F0]",
    staffProtected: false,
  },
  {
    href: "/pos",
    badge: "UI Kasir · PWA Offline-First",
    title: "Point of Sale (POS)",
    desc: "Validasi pesanan QR meja & input langsung, PPN 11% otomatis, pembayaran Tunai / QRIS / Debit, cetak thermal ESC/POS & tutup shift.",
    icon: CreditCard,
    accent: "bg-[#3B281E] text-[#FAF6F0]",
    staffProtected: true,
  },
  {
    href: "/kds",
    badge: "UI Bar & Dapur · Real-time SSE",
    title: "Kitchen Display System",
    desc: "Papan Kanban 4 tahap (Baru → Diproses → Siap Saji → Selesai) dengan timer badge SLA dan sorotan catatan racikan.",
    icon: ChefHat,
    accent: "bg-[#2E6F40] text-[#FAF6F0]",
    staffProtected: true,
  },
  {
    href: "/admin",
    badge: "UI Owner & Manajer",
    title: "Dashboard & Audit Keuangan",
    desc: "KPI omzet real-time, grafik penjualan tiap jam, manajemen menu & resep, stok bahan baku otomatis, audit QRIS & cetak QR meja.",
    icon: LayoutDashboard,
    accent: "bg-[#936F37] text-[#FAF6F0]",
    staffProtected: true,
  },
];

export default async function HomePage() {
  const activeSession = await getVerifiedStaffSession();
  const activePolicy = activeSession
    ? TERAS_RASA_ROLE_MATRIX[activeSession.role]
    : null;

  return (
    <main className="min-h-screen bg-[#F5EFE6] px-4 py-8 text-[#3B281E] sm:px-8">
      <div className="mx-auto max-w-6xl">
        {/* Hero Card */}
        <section className="card-heritage-brass relative overflow-hidden p-6 sm:p-10">
          <CornerOrnaments size={22} opacity={0.65} />
          <div className="flex flex-col items-center gap-7 md:flex-row md:items-center">
            <div className="shrink-0">
              <img
                src="/brand/teras-rasa-logo.jpg"
                alt="Logo Resmi Teras Rasa Warisan Nusantara"
                className="h-44 w-44 rounded-2xl border-2 border-[#B0894C]/55 object-cover shadow-sm sm:h-52 sm:w-52"
              />
            </div>

            <div className="flex-1 text-center md:text-left">
              <div className="inline-flex items-center gap-2 rounded-full border border-[#B0894C]/40 bg-[#F5EFE6] px-3.5 py-1 text-xs font-semibold tracking-wider text-[#936F37] uppercase">
                v0.1 · Heritage Veranda Edition
              </div>
              <h1 className="font-editorial mt-3 text-4xl font-bold tracking-wide text-[#3B281E] sm:text-5xl">
                TERAS RASA
              </h1>
              <p className="font-editorial text-lg font-semibold tracking-[0.2em] text-[#B0894C] uppercase">
                Warisan Nusantara
              </p>
              <p className="mt-3 max-w-2xl text-sm leading-relaxed text-[#6C5547] sm:text-base">
                Sistem Pengelolaan Kafe Terpadu yang menghubungkan{" "}
                <strong className="text-[#3B281E]">Self-Order QR Meja</strong>,{" "}
                <strong className="text-[#3B281E]">POS Kasir</strong>,{" "}
                <strong className="text-[#3B281E]">KDS Dapur &amp; Barista</strong>
                , pemotongan <strong className="text-[#3B281E]">Stok Resep</strong>{" "}
                otomatis, hingga <strong className="text-[#3B281E]">Teras Rasa QRIS Listener</strong>.
              </p>

              <div className="mt-5 flex flex-wrap justify-center gap-3 text-xs font-medium text-[#3B281E] md:justify-start">
                {activeSession && activePolicy ? (
                  <>
                    <Link
                      href={activePolicy.primaryRoute}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#3B281E] px-4 py-2 font-bold text-[#FAF6F0] transition hover:bg-[#2a1c14]"
                    >
                      <ShieldCheck className="h-4 w-4 text-[#B0894C]" />
                      Lanjutkan sebagai {activeSession.name} ({activePolicy.label}) →
                    </Link>
                    <Link
                      href="/gate?switch=1"
                      className="inline-flex items-center gap-1.5 rounded-xl border border-[#B0894C]/60 bg-[#FAF6F0] px-3.5 py-2 font-semibold text-[#936F37] transition hover:border-[#3B281E]"
                    >
                      <KeyRound className="h-3.5 w-3.5" />
                      Ganti Akun Staf
                    </Link>
                  </>
                ) : (
                  <Link
                    href="/gate"
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#3B281E] px-4 py-2 font-bold text-[#FAF6F0] transition hover:bg-[#2a1c14]"
                  >
                    <KeyRound className="h-4 w-4 text-[#B0894C]" />
                    Masuk Role Gate Staf (PIN / Akun)
                  </Link>
                )}
                <span className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5D9C7] bg-[#F5EFE6] px-3 py-1.5">
                  <ShieldCheck className="h-4 w-4 text-[#2E6F40]" />
                  RBAC HttpOnly + QRIS Listener HMAC-SHA256
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5D9C7] bg-[#F5EFE6] px-3 py-1.5">
                  <WifiOff className="h-4 w-4 text-[#C87D28]" />
                  Offline-First IndexedDB &amp; ESC/POS
                </span>
              </div>
            </div>
          </div>
        </section>

        <RosterDivider className="my-7" />

        {/* 4 Core Operational Modules */}
        <section className="grid gap-5 md:grid-cols-2">
          {MODULES.map((mod) => {
            const Icon = mod.icon;
            const restrictedForActiveStaff = Boolean(
              activeSession &&
                mod.staffProtected &&
                !isRouteAllowedForRole(activeSession.role, mod.href)
            );
            return (
              <Link
                key={mod.href}
                href={mod.href}
                className={`card-heritage group relative flex flex-col justify-between p-6 transition hover:-translate-y-0.5 hover:border-[#B0894C] ${
                  restrictedForActiveStaff ? "opacity-75" : ""
                }`}
              >
                <CornerOrnaments size={14} opacity={0.4} />
                <div>
                  <div className="flex items-start justify-between gap-4">
                    <span className="rounded-full bg-[#F5EFE6] px-3 py-1 text-[11px] font-semibold tracking-wide text-[#936F37] uppercase">
                      {mod.badge}
                    </span>
                    <div
                      className={`flex h-11 w-11 items-center justify-center rounded-xl ${mod.accent}`}
                    >
                      <Icon className="h-5 w-5" />
                    </div>
                  </div>
                  <h2 className="font-editorial mt-4 text-2xl font-bold text-[#3B281E] group-hover:text-[#936F37]">
                    {mod.title}
                  </h2>
                  <p className="mt-2 text-sm leading-relaxed text-[#6C5547]">
                    {mod.desc}
                  </p>
                </div>

                <div className="mt-5 flex items-center justify-between border-t border-[#E5D9C7] pt-3 text-xs font-semibold text-[#B0894C]">
                  <span>
                    {restrictedForActiveStaff
                      ? "Khusus Role Terkait"
                      : "Buka Modul"}
                  </span>
                  <span className="transition group-hover:translate-x-1">→</span>
                </div>
              </Link>
            );
          })}
        </section>

        {/* Quick Table QR Links */}
        <section className="card-heritage mt-6 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <QrCode className="h-5 w-5 text-[#B0894C]" />
              <h3 className="font-editorial text-lg font-bold">
                Akses Cepat Menu QR Meja
              </h3>
            </div>
            <span className="text-xs text-[#6C5547]">
              Klik nomor meja untuk membuka menu pelanggan
            </span>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            {Array.from({ length: 12 }, (_, idx) => idx + 1).map((num) => (
              <Link
                key={num}
                href={`/order/meja-${num}`}
                className="rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] px-3.5 py-1.5 text-xs font-semibold text-[#3B281E] transition hover:border-[#B0894C] hover:bg-[#B0894C] hover:text-[#FAF6F0]"
              >
                Meja {num}
              </Link>
            ))}
          </div>
        </section>
      </div>
    </main>
  );
}
