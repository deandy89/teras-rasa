"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  ChefHat,
  CreditCard,
  Delete,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  ShieldCheck,
  Smartphone,
  UserCog,
} from "lucide-react";
import { CornerOrnaments } from "@/components/heritage/HeritageUI";
import { isRouteAllowedForRole, type StaffRole } from "@/types/rbac";

interface StaffProfile {
  id: string;
  name: string;
  username: string;
  role: "CASHIER" | "KITCHEN";
  isLocked: boolean;
}

const ROLE_TABS: Array<{
  role: StaffRole;
  label: string;
  mode: "PIN" | "PASSWORD";
  icon: typeof CreditCard;
}> = [
  { role: "CASHIER", label: "Kasir", mode: "PIN", icon: CreditCard },
  { role: "KITCHEN", label: "Dapur / Bar", mode: "PIN", icon: ChefHat },
  { role: "MANAGER", label: "Manager", mode: "PASSWORD", icon: UserCog },
  { role: "OWNER", label: "Owner", mode: "PASSWORD", icon: ShieldCheck },
];

export function RoleGateClient({
  initialRole = "CASHIER",
  nextPath,
  activeSession = null,
}: {
  initialRole?: StaffRole;
  nextPath?: string;
  activeSession?: {
    name: string;
    role: StaffRole;
    primaryRoute: string;
    label: string;
  } | null;
}) {
  const router = useRouter();
  const [selectedRole, setSelectedRole] = useState<StaffRole>(initialRole);
  const [currentSession, setCurrentSession] = useState(activeSession);

  // PIN Login state
  const [profiles, setProfiles] = useState<StaffProfile[]>([]);
  const [selectedUsername, setSelectedUsername] = useState<string>("");
  const [manualUsername, setManualUsername] = useState(false);
  const [pin, setPin] = useState<string>("");

  // Password Login state
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const isPinRole = selectedRole === "CASHIER" || selectedRole === "KITCHEN";

  const loadProfiles = useCallback(async (role: "CASHIER" | "KITCHEN") => {
    try {
      const res = await fetch(`/api/auth/staff-profiles?role=${role}`);
      if (!res.ok) return;
      const json = await res.json();
      const list: StaffProfile[] = json.profiles ?? [];
      setProfiles(list);
      if (list.length > 0) {
        setSelectedUsername(list[0].username);
      } else {
        setSelectedUsername("");
      }
    } catch {
      // Ignore transient error
    }
  }, []);

  useEffect(() => {
    setErrorMsg(null);
    setPin("");
    if (selectedRole === "CASHIER" || selectedRole === "KITCHEN") {
      loadProfiles(selectedRole);
    }
  }, [selectedRole, loadProfiles]);

  const appendDigit = (digit: string) => {
    setErrorMsg(null);
    setPin((prev) => (prev.length < 6 ? prev + digit : prev));
  };

  const handlePinSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!selectedUsername.trim()) {
      setErrorMsg("Pilih profil staf atau masukkan username terlebih dahulu.");
      return;
    }
    if (pin.length < 4) {
      setErrorMsg("Masukkan minimal 4 digit PIN.");
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/auth/pin-login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: selectedUsername.trim(),
          pin,
          expectedRole: selectedRole,
          deviceLabel: `Role Gate (${selectedRole})`,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setErrorMsg(json.error || "Login PIN gagal.");
        setPin("");
        if (selectedRole === "CASHIER" || selectedRole === "KITCHEN") {
          loadProfiles(selectedRole);
        }
        return;
      }

      const target =
        nextPath &&
        nextPath.startsWith("/") &&
        isRouteAllowedForRole(selectedRole, nextPath)
          ? nextPath
          : json.redirectTo;
      router.push(target);
      router.refresh();
    } catch {
      setErrorMsg("Gangguan jaringan saat memverifikasi PIN.");
    } finally {
      setSubmitting(false);
    }
  };

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!identifier.trim() || !password) {
      setErrorMsg("Username/email dan password wajib diisi.");
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          identifier: identifier.trim(),
          password,
          expectedRole: selectedRole,
          deviceLabel: `Role Gate (${selectedRole})`,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setErrorMsg(json.error || "Login gagal.");
        return;
      }

      const target =
        nextPath &&
        nextPath.startsWith("/") &&
        isRouteAllowedForRole(selectedRole, nextPath)
          ? nextPath
          : json.redirectTo;
      router.push(target);
      router.refresh();
    } catch {
      setErrorMsg("Gangguan jaringan saat masuk.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-[#F5EFE6] px-4 py-8 text-[#3B281E]">
      <div className="w-full max-w-xl">
        <div className="mb-4 flex items-center justify-between">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5D9C7] bg-[#FAF6F0] px-3 py-1.5 text-xs font-semibold hover:border-[#B0894C]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Beranda
          </Link>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#3B281E] px-3 py-1 text-[11px] font-semibold text-[#FAF6F0]">
            <Lock className="h-3 w-3 text-[#B0894C]" />
            Internal Auth · Tanpa OAuth
          </span>
        </div>

        <section className="card-heritage-brass relative p-6 sm:p-8">
          <CornerOrnaments size={18} opacity={0.6} />

          {/* Header Logo */}
          <div className="flex flex-col items-center text-center">
            <img
              src="/brand/teras-rasa-logo.jpg"
              alt="Logo Teras Rasa"
              className="h-16 w-16 rounded-2xl border border-[#B0894C]/55 object-cover shadow-xs"
            />
            <h1 className="font-editorial mt-2.5 text-2xl font-bold tracking-[0.14em]">
              TERAS RASA
            </h1>
            <p className="text-xs font-semibold tracking-widest text-[#B0894C] uppercase">
              Role Gate Staf &amp; Manajemen
            </p>
          </div>

          {currentSession ? (
            <div className="mt-4 rounded-xl border border-[#2E6F40]/35 bg-[#2E6F40]/10 p-3.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-bold text-[#2E6F40]">
                    Sesi Aktif: {currentSession.name} ({currentSession.label})
                  </div>
                  <div className="mt-0.5 text-[11px] text-[#3B281E]/80">
                    Anda sudah login dan tidak perlu memasukkan ulang PIN/password.
                  </div>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await fetch("/api/auth/logout", { method: "POST" });
                    setCurrentSession(null);
                    router.refresh();
                  }}
                  className="rounded-lg border border-[#B83A2D]/40 bg-white px-2.5 py-1 text-[11px] font-semibold text-[#B83A2D] hover:bg-[#B83A2D]/10"
                >
                  Keluar / Ganti Akun
                </button>
              </div>
              <div className="mt-2.5 flex flex-wrap gap-2">
                <Link
                  href={currentSession.primaryRoute}
                  className="rounded-lg bg-[#3B281E] px-3 py-1.5 font-bold text-[#FAF6F0] hover:bg-[#2a1c14]"
                >
                  Lanjutkan ke {currentSession.label} →
                </Link>
                {currentSession.role === "OWNER" ? (
                  <>
                    <Link
                      href="/pos"
                      className="rounded-lg border border-[#B0894C]/60 bg-[#FAF6F0] px-3 py-1.5 font-semibold text-[#3B281E] hover:border-[#3B281E]"
                    >
                      Buka Kasir (POS)
                    </Link>
                    <Link
                      href="/kds"
                      className="rounded-lg border border-[#B0894C]/60 bg-[#FAF6F0] px-3 py-1.5 font-semibold text-[#3B281E] hover:border-[#3B281E]"
                    >
                      Buka Kitchen (KDS)
                    </Link>
                  </>
                ) : null}
              </div>
            </div>
          ) : null}

          {/* Role Selector */}
          <div className="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {ROLE_TABS.map((tab) => {
              const Icon = tab.icon;
              const active = selectedRole === tab.role;
              return (
                <button
                  key={tab.role}
                  type="button"
                  onClick={() => setSelectedRole(tab.role)}
                  className={`flex flex-col items-center justify-center gap-1 rounded-xl px-2 py-2.5 text-xs font-semibold transition ${
                    active
                      ? "bg-[#3B281E] text-[#FAF6F0] shadow-xs"
                      : "border border-[#E5D9C7] bg-[#F5EFE6] text-[#3B281E] hover:border-[#B0894C]"
                  }`}
                >
                  <Icon
                    className={`h-4 w-4 ${
                      active ? "text-[#B0894C]" : "text-[#6C5547]"
                    }`}
                  />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          {/* PIN Pad Mode (CASHIER & KITCHEN) */}
          {isPinRole ? (
            <form onSubmit={handlePinSubmit} className="mt-5 space-y-4">
              <div>
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-[#6C5547]">
                    Pilih Profil Staf ({selectedRole === "CASHIER" ? "Kasir" : "Dapur / Barista"})
                  </label>
                  <button
                    type="button"
                    onClick={() => setManualUsername((m) => !m)}
                    className="text-[11px] font-semibold text-[#936F37] underline"
                  >
                    {manualUsername ? "Pilih dari Daftar" : "Ketik Username"}
                  </button>
                </div>

                {manualUsername ? (
                  <input
                    type="text"
                    value={selectedUsername}
                    onChange={(e) => setSelectedUsername(e.target.value)}
                    placeholder="Contoh: syahrievl"
                    className="mt-1.5 w-full rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] px-3.5 py-2 text-sm font-semibold focus:border-[#B0894C] focus:outline-none"
                  />
                ) : (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {profiles.map((p) => {
                      const active = selectedUsername === p.username;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => {
                            setSelectedUsername(p.username);
                            setErrorMsg(null);
                          }}
                          className={`rounded-xl border px-3.5 py-2 text-xs font-semibold transition ${
                            active
                              ? "border-[#B0894C] bg-[#B0894C] text-[#FAF6F0]"
                              : "border-[#E5D9C7] bg-[#F5EFE6] text-[#3B281E] hover:border-[#B0894C]"
                          }`}
                        >
                          {p.name}
                          {p.isLocked ? " (Terkunci)" : ""}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Masked PIN Dots */}
              <div className="rounded-2xl border border-[#E5D9C7] bg-[#F5EFE6] p-3.5 text-center">
                <div className="text-[11px] font-semibold text-[#6C5547] uppercase">
                  Masukkan PIN (4–6 Digit)
                </div>
                <div className="mt-2 flex justify-center gap-2.5">
                  {Array.from({ length: 6 }).map((_, idx) => (
                    <span
                      key={idx}
                      className={`h-3.5 w-3.5 rounded-full border transition ${
                        idx < pin.length
                          ? "border-[#3B281E] bg-[#3B281E]"
                          : "border-[#B0894C]/50 bg-[#FAF6F0]"
                      }`}
                    />
                  ))}
                </div>
              </div>

              {errorMsg ? (
                <div className="rounded-xl border border-[#B83A2D]/35 bg-[#B83A2D]/10 px-3 py-2 text-center text-xs font-semibold text-[#B83A2D]">
                  {errorMsg}
                </div>
              ) : null}

              {/* Numeric PIN Pad */}
              <div className="mx-auto grid max-w-xs grid-cols-3 gap-2.5">
                {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((digit) => (
                  <button
                    key={digit}
                    type="button"
                    onClick={() => appendDigit(digit)}
                    className="tabular-nums rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] py-3.5 text-lg font-bold text-[#3B281E] transition hover:border-[#B0894C] hover:bg-[#EFE4D4] active:scale-95"
                  >
                    {digit}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setPin("")}
                  className="rounded-xl border border-[#E5D9C7] bg-[#FAF6F0] py-3.5 text-xs font-bold text-[#6C5547] hover:border-[#B0894C]"
                >
                  Hapus
                </button>
                <button
                  type="button"
                  onClick={() => appendDigit("0")}
                  className="tabular-nums rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] py-3.5 text-lg font-bold text-[#3B281E] transition hover:border-[#B0894C] hover:bg-[#EFE4D4] active:scale-95"
                >
                  0
                </button>
                <button
                  type="button"
                  onClick={() => setPin((p) => p.slice(0, -1))}
                  className="flex items-center justify-center rounded-xl border border-[#E5D9C7] bg-[#FAF6F0] py-3.5 text-[#3B281E] hover:border-[#B0894C]"
                  aria-label="Hapus satu digit"
                >
                  <Delete className="h-5 w-5" />
                </button>
              </div>

              <button
                type="submit"
                disabled={submitting || pin.length < 4}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#B0894C] py-3 text-sm font-bold tracking-wider text-[#FAF6F0] uppercase transition hover:bg-[#936F37] disabled:opacity-50"
              >
                <KeyRound className="h-4 w-4" />
                {submitting ? "Memverifikasi PIN..." : "Masuk Terminal"}
              </button>
            </form>
          ) : (
            /* Username & Password Mode (MANAGER & OWNER) */
            <form onSubmit={handlePasswordSubmit} className="mt-5 space-y-4">
              <div>
                <label className="text-xs font-semibold text-[#6C5547]">
                  Username atau Email ({selectedRole})
                </label>
                <input
                  type="text"
                  autoComplete="username"
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder={
                    selectedRole === "OWNER"
                      ? "owner atau owner@terasrasa.id"
                      : "manager atau manager@terasrasa.id"
                  }
                  className="mt-1 w-full rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] px-3.5 py-2.5 text-sm focus:border-[#B0894C] focus:outline-none"
                />
              </div>

              <div>
                <label className="text-xs font-semibold text-[#6C5547]">
                  Password Akun
                </label>
                <div className="relative mt-1">
                  <input
                    type={showPassword ? "text" : "password"}
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Masukkan password..."
                    className="w-full rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] py-2.5 pr-10 pl-3.5 text-sm focus:border-[#B0894C] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((s) => !s)}
                    className="absolute top-1/2 right-3 -translate-y-1/2 text-[#6C5547]"
                    aria-label="Tampilkan atau sembunyikan password"
                  >
                    {showPassword ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
              </div>

              {errorMsg ? (
                <div className="rounded-xl border border-[#B83A2D]/35 bg-[#B83A2D]/10 px-3 py-2 text-xs font-semibold text-[#B83A2D]">
                  {errorMsg}
                </div>
              ) : null}

              <button
                type="submit"
                disabled={submitting}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#3B281E] py-3 text-sm font-bold tracking-wider text-[#FAF6F0] uppercase transition hover:bg-[#2a1c14] disabled:opacity-50"
              >
                <ShieldCheck className="h-4 w-4 text-[#B0894C]" />
                {submitting ? "Memverifikasi..." : "Masuk Dashboard"}
              </button>
            </form>
          )}

          {/* Customer Self-Order Note */}
          <div className="mt-6 border-t border-[#E5D9C7] pt-4 text-center text-xs text-[#6C5547]">
            Pelanggan tidak perlu login. Pindai QR di meja atau buka{" "}
            <Link
              href="/order/meja-12"
              className="inline-flex items-center gap-1 font-semibold text-[#936F37] underline"
            >
              <Smartphone className="h-3.5 w-3.5" />
              Self-Order Meja 12
            </Link>
            .
          </div>
        </section>
      </div>
    </main>
  );
}
