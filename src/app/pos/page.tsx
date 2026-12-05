import { PosClient } from "@/components/pos/PosClient";
import { requireStaffPageSession } from "@/lib/page-guard";

export const dynamic = "force-dynamic";

export default async function PosPage() {
  const session = await requireStaffPageSession(
    ["CASHIER", "OWNER"],
    "CASHIER",
    "/pos"
  );
  return <PosClient staffSession={session} />;
}
