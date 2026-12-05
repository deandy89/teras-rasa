import { redirect } from "next/navigation";
import { getVerifiedStaffSession, recordAccessAudit } from "@/lib/auth";
import {
  TERAS_RASA_ROLE_MATRIX,
  type StaffRole,
  type VerifiedStaffSession,
} from "@/types/rbac";

export async function requireStaffPageSession(
  allowedRoles: StaffRole[],
  gateRole: StaffRole,
  currentPath: string
): Promise<VerifiedStaffSession> {
  const session = await getVerifiedStaffSession();
  if (!session) {
    redirect(`/gate?next=${encodeURIComponent(currentPath)}&role=${gateRole}`);
  }

  if (!allowedRoles.includes(session.role)) {
    await recordAccessAudit({
      actorUserId: session.userId,
      actorRole: session.role,
      action: "FORBIDDEN_ACCESS",
      targetResource: currentPath,
    });
    const fallback = TERAS_RASA_ROLE_MATRIX[session.role].primaryRoute;
    redirect(`${fallback}?forbidden=1`);
  }

  return session;
}
