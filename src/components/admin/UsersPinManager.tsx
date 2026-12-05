"use client";

import { useCallback, useEffect, useState } from "react";
import {
  KeyRound,
  LockOpen,
  Plus,
  ShieldAlert,
  UserCheck,
  UserPlus,
  UserX,
  X,
} from "lucide-react";
import { formatTimeShort } from "@/lib/format";
import type { StaffRole } from "@/types/rbac";

interface StaffUser {
  id: string;
  name: string;
  username: string;
  email: string | null;
  role: StaffRole;
  failedPinAttempts: number;
  lockedUntil: string | null;
  isActive: boolean;
  lastLoginAt: string | null;
  hasPin: boolean;
  hasPassword: boolean;
}

interface AccessAuditLog {
  id: string;
  actorRole: string;
  action: string;
  targetResource: string | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
}

export function UsersPinManager() {
  const [staffList, setStaffList] = useState<StaffUser[]>([]);
  const [auditLogs, setAuditLogs] = useState<AccessAuditLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState({
    name: "",
    username: "",
    email: "",
    role: "CASHIER" as StaffRole,
    pin: "",
    password: "",
  });

  const [credTarget, setCredTarget] = useState<StaffUser | null>(null);
  const [newPin, setNewPin] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [newRole, setNewRole] = useState<StaffRole>("CASHIER");

  const loadData = useCallback(async () => {
    try {
      const res = await fetch("/api/users");
      if (!res.ok) {
        const json = await res.json();
        setErrorMsg(json.error || "Gagal memuat data staf.");
        return;
      }
      const json = await res.json();
      setStaffList(json.users ?? []);
      setAuditLogs(json.accessLogs ?? []);
      setErrorMsg(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const res = await fetch("/api/users", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(createForm),
    });
    const json = await res.json();
    if (!res.ok) {
      setErrorMsg(json.error || "Gagal membuat akun staf.");
      return;
    }
    setCreateOpen(false);
    setCreateForm({
      name: "",
      username: "",
      email: "",
      role: "CASHIER",
      pin: "",
      password: "",
    });
    await loadData();
  };

  const toggleActive = async (user: StaffUser) => {
    setErrorMsg(null);
    const res = await fetch(`/api/users/${user.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isActive: !user.isActive }),
    });
    const json = await res.json();
    if (!res.ok) {
      setErrorMsg(json.error || "Gagal mengubah status staf.");
      return;
    }
    await loadData();
  };

  const unlockPin = async (user: StaffUser) => {
    await fetch(`/api/users/${user.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ unlockPin: true }),
    });
    await loadData();
  };

  const submitCredAndRole = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!credTarget) return;
    setErrorMsg(null);
    const res = await fetch(`/api/users/${credTarget.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        role: newRole,
        newPin: newPin.trim() || undefined,
        newPassword: newPassword.trim() || undefined,
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      setErrorMsg(json.error || "Gagal memperbarui kredensial.");
      return;
    }
    setCredTarget(null);
    setNewPin("");
    setNewPassword("");
    await loadData();
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-editorial text-2xl font-bold">
            Manajemen User, Peran &amp; PIN Staf (Khusus Owner)
          </h3>
          <p className="text-xs text-[#6C5547]">
            Kelola akun internal tanpa pihak ketiga. Menonaktifkan akun atau
            mengubah peran langsung mencabut seluruh sesi aktif staf (*Instant
            Offboarding*).
          </p>
        </div>

        <button
          type="button"
          onClick={() => setCreateOpen(true)}
          className="inline-flex items-center gap-1.5 rounded-xl bg-[#B0894C] px-4 py-2 text-xs font-bold text-[#FAF6F0] hover:bg-[#936F37]"
        >
          <UserPlus className="h-4 w-4" />
          Tambah Akun Staf
        </button>
      </div>

      {errorMsg ? (
        <div className="rounded-xl border border-[#B83A2D]/35 bg-[#B83A2D]/10 px-4 py-2.5 text-xs font-semibold text-[#B83A2D]">
          {errorMsg}
        </div>
      ) : null}

      {/* Staff Accounts Table */}
      <div className="card-heritage overflow-x-auto p-5">
        {loading ? (
          <p className="py-6 text-center text-xs text-[#6C5547]">
            Memuat akun staf...
          </p>
        ) : (
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[#E5D9C7] bg-[#F5EFE6] text-[#6C5547]">
                <th className="px-3 py-2.5">Nama &amp; Username</th>
                <th className="px-3 py-2.5">Peran</th>
                <th className="px-3 py-2.5">Metode Masuk</th>
                <th className="px-3 py-2.5">Status</th>
                <th className="px-3 py-2.5">Login Terakhir</th>
                <th className="px-3 py-2.5 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5D9C7]">
              {staffList.map((u) => {
                const isLocked =
                  u.lockedUntil && new Date(u.lockedUntil).getTime() > Date.now();
                return (
                  <tr key={u.id}>
                    <td className="px-3 py-3">
                      <div className="font-bold text-[#3B281E]">{u.name}</div>
                      <div className="font-mono text-[11px] text-[#6C5547]">
                        @{u.username}
                        {u.email ? ` · ${u.email}` : ""}
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      <span className="rounded-full bg-[#3B281E] px-2.5 py-0.5 text-[10px] font-bold text-[#FAF6F0]">
                        {u.role}
                      </span>
                    </td>
                    <td className="px-3 py-3">
                      {u.hasPin ? "PIN 4–6 Digit" : ""}
                      {u.hasPin && u.hasPassword ? " & " : ""}
                      {u.hasPassword ? "Password" : ""}
                    </td>
                    <td className="px-3 py-3">
                      {isLocked ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[#C87D28]/20 px-2.5 py-0.5 text-[10px] font-bold text-[#936F37]">
                          <ShieldAlert className="h-3 w-3" />
                          PIN Terkunci
                        </span>
                      ) : u.isActive ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[#2E6F40]/15 px-2.5 py-0.5 text-[10px] font-bold text-[#2E6F40]">
                          <UserCheck className="h-3 w-3" />
                          Aktif
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[#B83A2D]/15 px-2.5 py-0.5 text-[10px] font-bold text-[#B83A2D]">
                          <UserX className="h-3 w-3" />
                          Nonaktif
                        </span>
                      )}
                    </td>
                    <td className="tabular-nums px-3 py-3 text-[#6C5547]">
                      {u.lastLoginAt ? formatTimeShort(u.lastLoginAt) : "Belum pernah"}
                    </td>
                    <td className="px-3 py-3 text-right">
                      <div className="inline-flex flex-wrap justify-end gap-1.5">
                        {isLocked ? (
                          <button
                            type="button"
                            onClick={() => unlockPin(u)}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#C87D28] px-2.5 py-1 text-[11px] font-semibold text-[#936F37]"
                          >
                            <LockOpen className="h-3 w-3" />
                            Buka Kunci
                          </button>
                        ) : null}
                        <button
                          type="button"
                          onClick={() => {
                            setCredTarget(u);
                            setNewRole(u.role);
                            setNewPin("");
                            setNewPassword("");
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#E5D9C7] bg-[#F5EFE6] px-2.5 py-1 text-[11px] font-semibold hover:border-[#B0894C]"
                        >
                          <KeyRound className="h-3 w-3" />
                          Reset / Peran
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleActive(u)}
                          className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold ${
                            u.isActive
                              ? "border border-[#B83A2D]/40 text-[#B83A2D] hover:bg-[#B83A2D]/10"
                              : "bg-[#2E6F40] text-white"
                          }`}
                        >
                          {u.isActive ? "Nonaktifkan" : "Aktifkan"}
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Access Audit Logs */}
      <div className="card-heritage overflow-x-auto p-5">
        <h4 className="font-editorial mb-3 text-xl font-bold">
          Log Audit Akses &amp; Keamanan (access_audit_logs)
        </h4>
        <div className="max-h-72 overflow-y-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[#E5D9C7] text-[#6C5547]">
                <th className="py-2">Waktu</th>
                <th className="py-2">Peran</th>
                <th className="py-2">Aksi</th>
                <th className="py-2">Target</th>
                <th className="py-2">Detail</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5D9C7]/60">
              {auditLogs.map((log) => (
                <tr key={log.id}>
                  <td className="tabular-nums py-2">
                    {formatTimeShort(log.createdAt)}
                  </td>
                  <td className="py-2 font-semibold">{log.actorRole}</td>
                  <td
                    className={`py-2 font-mono text-[11px] font-bold ${
                      log.action.includes("FAILED") ||
                      log.action.includes("FORBIDDEN") ||
                      log.action.includes("LOCKED")
                        ? "text-[#B83A2D]"
                        : "text-[#2E6F40]"
                    }`}
                  >
                    {log.action}
                  </td>
                  <td className="py-2 text-[#6C5547]">
                    {log.targetResource ?? "-"}
                  </td>
                  <td className="max-w-xs truncate py-2 font-mono text-[10px] text-[#6C5547]">
                    {JSON.stringify(log.metadata)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create Staff Modal */}
      {createOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#3B281E]/60 p-4">
          <form
            onSubmit={handleCreateUser}
            className="card-heritage relative w-full max-w-md space-y-3 p-6 text-xs"
          >
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="absolute top-4 right-4 rounded-lg p-1"
            >
              <X className="h-4 w-4" />
            </button>
            <h3 className="font-editorial text-2xl font-bold">
              Tambah Akun Staf Baru
            </h3>

            <div>
              <label className="font-semibold">Nama Lengkap</label>
              <input
                type="text"
                required
                value={createForm.name}
                onChange={(e) =>
                  setCreateForm({ ...createForm, name: e.target.value })
                }
                className="mt-1 w-full rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] px-3 py-2 text-sm"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="font-semibold">Username</label>
                <input
                  type="text"
                  required
                  value={createForm.username}
                  onChange={(e) =>
                    setCreateForm({ ...createForm, username: e.target.value })
                  }
                  className="mt-1 w-full rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="font-semibold">Peran</label>
                <select
                  value={createForm.role}
                  onChange={(e) =>
                    setCreateForm({
                      ...createForm,
                      role: e.target.value as StaffRole,
                    })
                  }
                  className="mt-1 w-full rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] px-3 py-2 text-sm"
                >
                  <option value="CASHIER">Kasir (CASHIER)</option>
                  <option value="KITCHEN">Dapur / Barista (KITCHEN)</option>
                  <option value="MANAGER">Manager (MANAGER)</option>
                  <option value="OWNER">Owner (OWNER)</option>
                </select>
              </div>
            </div>

            <div>
              <label className="font-semibold">Email (Opsional)</label>
              <input
                type="email"
                value={createForm.email}
                onChange={(e) =>
                  setCreateForm({ ...createForm, email: e.target.value })
                }
                className="mt-1 w-full rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] px-3 py-2 text-sm"
              />
            </div>

            {createForm.role === "CASHIER" || createForm.role === "KITCHEN" ? (
              <div>
                <label className="font-semibold">PIN Tablet (4–6 Digit)</label>
                <input
                  type="password"
                  inputMode="numeric"
                  pattern="\d{4,6}"
                  required
                  value={createForm.pin}
                  onChange={(e) =>
                    setCreateForm({ ...createForm, pin: e.target.value })
                  }
                  placeholder="Contoh: 5678"
                  className="mt-1 w-full rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] px-3 py-2 text-sm"
                />
              </div>
            ) : (
              <div>
                <label className="font-semibold">
                  Password Akun (Minimal 6 karakter)
                </label>
                <input
                  type="password"
                  minLength={6}
                  required
                  value={createForm.password}
                  onChange={(e) =>
                    setCreateForm({ ...createForm, password: e.target.value })
                  }
                  className="mt-1 w-full rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] px-3 py-2 text-sm"
                />
              </div>
            )}

            <button
              type="submit"
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#3B281E] py-2.5 text-xs font-bold text-[#FAF6F0] uppercase"
            >
              <Plus className="h-4 w-4" />
              Simpan Akun Staf
            </button>
          </form>
        </div>
      ) : null}

      {/* Reset Credentials & Role Modal */}
      {credTarget ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#3B281E]/60 p-4">
          <form
            onSubmit={submitCredAndRole}
            className="card-heritage relative w-full max-w-md space-y-3 p-6 text-xs"
          >
            <button
              type="button"
              onClick={() => setCredTarget(null)}
              className="absolute top-4 right-4 rounded-lg p-1"
            >
              <X className="h-4 w-4" />
            </button>
            <h3 className="font-editorial text-2xl font-bold">
              Ubah Peran / Reset Kredensial
            </h3>
            <p className="text-[#6C5547]">
              Staf: <strong>{credTarget.name}</strong> (@{credTarget.username})
            </p>

            <div>
              <label className="font-semibold">Peran Staf</label>
              <select
                value={newRole}
                onChange={(e) => setNewRole(e.target.value as StaffRole)}
                className="mt-1 w-full rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] px-3 py-2 text-sm"
              >
                <option value="CASHIER">Kasir (CASHIER)</option>
                <option value="KITCHEN">Dapur / Barista (KITCHEN)</option>
                <option value="MANAGER">Manager (MANAGER)</option>
                <option value="OWNER">Owner (OWNER)</option>
              </select>
            </div>

            <div>
              <label className="font-semibold">
                PIN Baru 4–6 Digit (Kosongkan jika tidak diubah)
              </label>
              <input
                type="password"
                inputMode="numeric"
                value={newPin}
                onChange={(e) => setNewPin(e.target.value)}
                placeholder="4–6 digit angka"
                className="mt-1 w-full rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label className="font-semibold">
                Password Baru (Kosongkan jika tidak diubah)
              </label>
              <input
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Minimal 6 karakter"
                className="mt-1 w-full rounded-xl border border-[#E5D9C7] bg-[#F5EFE6] px-3 py-2 text-sm"
              />
            </div>

            <button
              type="submit"
              className="w-full rounded-xl bg-[#B0894C] py-2.5 text-xs font-bold text-[#FAF6F0] uppercase"
            >
              Simpan Perubahan &amp; Cabut Sesi Lama
            </button>
          </form>
        </div>
      ) : null}
    </div>
  );
}
