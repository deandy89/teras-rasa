import { NextResponse, type NextRequest } from "next/server";
import {
  generateRandomHex,
  normalizeTableIdentity,
  signCookieToken,
  STAFF_COOKIE_NAME,
  TABLE_COOKIE_NAME,
  type StaffCookiePayload,
  type TableCookiePayload,
  verifyCookieToken,
} from "@/lib/auth-edge";
import { isRouteAllowedForRole, TERAS_RASA_ROLE_MATRIX } from "@/types/rbac";

function suggestRoleForPath(pathname: string): string {
  if (pathname.startsWith("/pos")) return "CASHIER";
  if (pathname.startsWith("/kds")) return "KITCHEN";
  if (pathname.startsWith("/admin")) return "MANAGER";
  return "CASHIER";
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // 1. Customer QR Self-Order (/order/[tableCode]) — instant guest session bound to tableCode
  if (pathname.startsWith("/order/")) {
    const segment = pathname.split("/")[2] || "meja-12";
    const { code, label } = normalizeTableIdentity(segment);

    const existing = await verifyCookieToken<TableCookiePayload>(
      request.cookies.get(TABLE_COOKIE_NAME)?.value
    );

    const response = NextResponse.next();
    if (!existing || existing.payload.tc !== code) {
      const ttlMs = 8 * 60 * 60 * 1000; // 8 hours
      const exp = Date.now() + ttlMs;
      const rawToken = generateRandomHex(24);
      const signed = await signCookieToken<TableCookiePayload>(rawToken, {
        tc: code,
        tl: label,
        exp,
      });

      response.cookies.set(TABLE_COOKIE_NAME, signed, {
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        maxAge: Math.floor(ttlMs / 1000),
      });
    }
    return response;
  }

  // 2. Staff UI Routes (/pos, /kds, /admin)
  const isStaffUiRoute =
    pathname === "/pos" ||
    pathname.startsWith("/pos/") ||
    pathname === "/kds" ||
    pathname.startsWith("/kds/") ||
    pathname === "/admin" ||
    pathname.startsWith("/admin/");

  if (isStaffUiRoute) {
    const verified = await verifyCookieToken<StaffCookiePayload>(
      request.cookies.get(STAFF_COOKIE_NAME)?.value
    );

    if (!verified) {
      const gateUrl = new URL("/gate", request.url);
      gateUrl.searchParams.set("next", pathname);
      gateUrl.searchParams.set("role", suggestRoleForPath(pathname));
      return NextResponse.redirect(gateUrl);
    }

    if (
      !isRouteAllowedForRole(verified.payload.role, pathname) ||
      (pathname.startsWith("/admin/users-pin") &&
        verified.payload.role !== "OWNER")
    ) {
      const primary = TERAS_RASA_ROLE_MATRIX[verified.payload.role].primaryRoute;
      const redirectUrl = new URL(primary, request.url);
      redirectUrl.searchParams.set("forbidden", "1");
      return NextResponse.redirect(redirectUrl);
    }

    return NextResponse.next();
  }

  // 3. Fast Edge Pre-Check on strictly staff-only API prefixes
  const isStrictlyStaffApi =
    pathname.startsWith("/api/users") ||
    pathname.startsWith("/api/audit") ||
    pathname.startsWith("/api/admin") ||
    pathname.startsWith("/api/shifts") ||
    pathname.startsWith("/api/pos");

  if (isStrictlyStaffApi) {
    const verified = await verifyCookieToken<StaffCookiePayload>(
      request.cookies.get(STAFF_COOKIE_NAME)?.value
    );

    if (!verified) {
      return NextResponse.json(
        { error: "Autentikasi staf diperlukan." },
        { status: 401 }
      );
    }

    if (
      (pathname.startsWith("/api/users") || pathname.startsWith("/api/audit")) &&
      verified.payload.role !== "OWNER"
    ) {
      return NextResponse.json(
        { error: "Akses khusus Owner." },
        { status: 403 }
      );
    }

    if (
      pathname.startsWith("/api/admin") &&
      verified.payload.role !== "MANAGER" &&
      verified.payload.role !== "OWNER"
    ) {
      return NextResponse.json(
        { error: "Akses khusus Manager atau Owner." },
        { status: 403 }
      );
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    "/pos/:path*",
    "/kds/:path*",
    "/admin/:path*",
    "/order/:path*",
    "/api/users/:path*",
    "/api/audit/:path*",
    "/api/admin/:path*",
    "/api/shifts/:path*",
    "/api/pos/:path*",
  ],
};
