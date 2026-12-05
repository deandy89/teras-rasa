import { RoleGateClient } from "@/components/auth/RoleGateClient";
import type { StaffRole } from "@/types/rbac";

export default async function GatePage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; role?: string }>;
}) {
  const params = await searchParams;
  const roleParam = params.role?.toUpperCase();
  const initialRole: StaffRole =
    roleParam === "CASHIER" ||
    roleParam === "KITCHEN" ||
    roleParam === "MANAGER" ||
    roleParam === "OWNER"
      ? roleParam
      : "CASHIER";

  return <RoleGateClient initialRole={initialRole} nextPath={params.next} />;
}
