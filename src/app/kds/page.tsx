import { KdsClient } from "@/components/kds/KdsClient";
import { requireStaffPageSession } from "@/lib/page-guard";

export const dynamic = "force-dynamic";

export default async function KdsPage() {
  const session = await requireStaffPageSession(
    ["KITCHEN", "OWNER"],
    "KITCHEN",
    "/kds"
  );
  return <KdsClient staffSession={session} />;
}
