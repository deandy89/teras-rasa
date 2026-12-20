export type Role = "CUSTOMER" | "CASHIER" | "KITCHEN" | "MANAGER" | "OWNER";
export type StaffRole = "CASHIER" | "KITCHEN" | "MANAGER" | "OWNER";

export type ModulePermission =
  | "SELF_ORDER_QR"
  | "OWN_TABLE_ORDER_STATUS"
  | "POS_CASHIER"
  | "VALIDATE_QR_ORDERS"
  | "PRINT_RECEIPT"
  | "OPEN_CLOSE_SHIFT"
  | "KDS_DISPLAY"
  | "ADVANCE_TICKET_STATUS"
  | "VIEW_RECIPE_NOTES"
  | "EDIT_RECIPES"
  | "MENU_AND_RECIPES"
  | "INVENTORY_AND_RESTOCK"
  | "EDIT_INGREDIENTS"
  | "TABLES_AND_QR_MANAGEMENT"
  | "DAILY_REPORTS"
  | "QRIS_AUDIT_LOGS"
  | "SHIFT_RECONCILIATION"
  | "USER_AND_PIN_MANAGEMENT"
  | "SETTLED_VOID_REFUND"
  | "QRIS_LISTENER_CONFIG";

export interface RolePolicy {
  role: Role;
  label: string;
  primaryRoute: string;
  allowedRoutes: string[];
  loginMethod: "GUEST_QR" | "PIN" | "PASSWORD";
  permissions: ModulePermission[];
}

export const TERAS_RASA_ROLE_MATRIX: Record<Role, RolePolicy> = {
  CUSTOMER: {
    role: "CUSTOMER",
    label: "Pelanggan",
    primaryRoute: "/order/meja-12",
    allowedRoutes: ["/order"],
    loginMethod: "GUEST_QR",
    permissions: ["SELF_ORDER_QR", "OWN_TABLE_ORDER_STATUS"],
  },
  CASHIER: {
    role: "CASHIER",
    label: "Kasir",
    primaryRoute: "/pos",
    allowedRoutes: ["/pos"],
    loginMethod: "PIN",
    permissions: [
      "POS_CASHIER",
      "VALIDATE_QR_ORDERS",
      "PRINT_RECEIPT",
      "OPEN_CLOSE_SHIFT",
    ],
  },
  KITCHEN: {
    role: "KITCHEN",
    label: "Dapur / Barista",
    primaryRoute: "/kds",
    allowedRoutes: ["/kds"],
    loginMethod: "PIN",
    permissions: [
      "KDS_DISPLAY",
      "ADVANCE_TICKET_STATUS",
      "VIEW_RECIPE_NOTES",
      "INVENTORY_AND_RESTOCK",
      "EDIT_RECIPES",
    ],
  },
  MANAGER: {
    role: "MANAGER",
    label: "Manager",
    primaryRoute: "/admin",
    allowedRoutes: ["/admin"],
    loginMethod: "PASSWORD",
    permissions: [
      "MENU_AND_RECIPES",
      "EDIT_RECIPES",
      "INVENTORY_AND_RESTOCK",
      "TABLES_AND_QR_MANAGEMENT",
      "DAILY_REPORTS",
    ],
  },
  OWNER: {
    role: "OWNER",
    label: "Owner",
    primaryRoute: "/admin",
    allowedRoutes: ["/admin", "/pos", "/kds", "/order"],
    loginMethod: "PASSWORD",
    permissions: [
      "SELF_ORDER_QR",
      "OWN_TABLE_ORDER_STATUS",
      "POS_CASHIER",
      "VALIDATE_QR_ORDERS",
      "PRINT_RECEIPT",
      "OPEN_CLOSE_SHIFT",
      "KDS_DISPLAY",
      "ADVANCE_TICKET_STATUS",
      "VIEW_RECIPE_NOTES",
      "EDIT_RECIPES",
      "MENU_AND_RECIPES",
      "INVENTORY_AND_RESTOCK",
      "EDIT_INGREDIENTS",
      "TABLES_AND_QR_MANAGEMENT",
      "DAILY_REPORTS",
      "QRIS_AUDIT_LOGS",
      "SHIFT_RECONCILIATION",
      "USER_AND_PIN_MANAGEMENT",
      "SETTLED_VOID_REFUND",
      "QRIS_LISTENER_CONFIG",
    ],
  },
};

export interface VerifiedStaffSession {
  sessionId: string;
  userId: string;
  name: string;
  username: string;
  role: StaffRole;
  permissions: ModulePermission[];
  expiresAt: string;
}

export interface VerifiedTableGuestSession {
  tableCode: string;
  tableLabel: string;
  expiresAt: string;
}

export function hasPermission(
  role: Role,
  permission: ModulePermission
): boolean {
  return TERAS_RASA_ROLE_MATRIX[role].permissions.includes(permission);
}

export function isRouteAllowedForRole(role: Role, pathname: string): boolean {
  const allowed = TERAS_RASA_ROLE_MATRIX[role].allowedRoutes;
  return allowed.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}
