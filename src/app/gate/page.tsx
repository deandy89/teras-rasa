import { redirect } from "next/navigation";
import { RoleGateClient } from "@/components/auth/RoleGateClient";
import { getVerifiedStaffSession } from "@/lib/auth";
import {
  isRouteAllowedForRole,
  TERAS_RASA_ROLE_MATRIX,
  type StaffRole,
} from "@/types/rbac";

export const dynamic = "force-dynamic";

export default async function GatePage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; role?: string; switch?: string }>;
}) {
  const params = await searchParams;
  const activeSession = await getVerifiedStaffSession();

  const safeNext =
    params.next && params.next.startsWith("/") && !params.next.startsWith("//")
      ? params.next
      : undefined;

  if (activeSession && params.switch !== "1") {
    if (safeNext && isRouteAllowedForRole(activeSession.role, safeNext)) {
      redirect(safeNext);
    }
  }

  const roleParam = params.role?.toUpperCase();
  const initialRole: StaffRole =
    roleParam === "CASHIER" ||
    roleParam === "KITCHEN" ||
    roleParam === "MANAGER" ||
    roleParam === "OWNER"
      ? roleParam
      : "CASHIER";

  return (
    <RoleGateClient
      initialRole={initialRole}
      nextPath={safeNext}
      activeSession={
        activeSession
          ? {
              name: activeSession.name,
              role: activeSession.role,
              primaryRoute:
                TERAS_RASA_ROLE_MATRIX[activeSession.role].primaryRoute,
              label: TERAS_RASA_ROLE_MATRIX[activeSession.role].label,
            }
          : null
      }
    />
  );
}
