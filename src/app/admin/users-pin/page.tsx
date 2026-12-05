import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { requireStaffPageSession } from "@/lib/page-guard";
import { UsersPinManager } from "@/components/admin/UsersPinManager";

export const dynamic = "force-dynamic";

export default async function AdminUsersPinPage() {
  const session = await requireStaffPageSession(
    ["OWNER"],
    "OWNER",
    "/admin/users-pin"
  );

  return (
    <main className="min-h-screen bg-[#F5EFE6] p-5 text-[#3B281E] sm:p-8">
      <div className="mx-auto max-w-6xl space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link
            href="/admin"
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5D9C7] bg-[#FAF6F0] px-3.5 py-2 text-xs font-semibold hover:border-[#B0894C]"
          >
            <ArrowLeft className="h-4 w-4" />
            Kembali ke Dashboard Admin
          </Link>
          <span className="rounded-full bg-[#3B281E] px-3.5 py-1.5 text-xs font-semibold text-[#FAF6F0]">
            Masuk sebagai {session.name} ({session.role})
          </span>
        </div>

        <UsersPinManager />
      </div>
    </main>
  );
}
