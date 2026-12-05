import { AdminClient } from "@/components/admin/AdminClient";
import { requireStaffPageSession } from "@/lib/page-guard";

export const dynamic = "force-dynamic";

export default async function AdminPage() {
  const session = await requireStaffPageSession(
    ["MANAGER", "OWNER"],
    "MANAGER",
    "/admin"
  );
  return <AdminClient staffSession={session} />;
}
