import { NextResponse, type NextRequest } from "next/server";
import { ROLE_COOKIE, routeAllowed, routeRule, type Role } from "@/lib/routes";

/**
 * Edge middleware: keeps people out of pages their role may not open before any page code runs.
 * The role comes from a non-sensitive cookie set at sign-in; the bearer token and every data call are still
 * checked by the API, so a forged cookie only ever shows an empty page.
 */
const PUBLIC = ["/login", "/setup"];
const ROLES: Role[] = ["branch_user", "reviewer", "management", "admin"];

export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (pathname === "/" || PUBLIC.some((p) => pathname.startsWith(p))) return NextResponse.next();
  const raw = req.cookies.get(ROLE_COOKIE)?.value;
  const role = ROLES.includes(raw as Role) ? (raw as Role) : null;
  if (!role) return redirect(req, "/login", `?next=${encodeURIComponent(pathname)}`);
  if (!routeAllowed(role, pathname)) return redirect(req, "/dashboard", `?denied=${encodeURIComponent(routeRule(pathname)?.label ?? pathname)}`);
  return NextResponse.next();
}

/** Redirect to the public address the visitor used, not the internal host the Node process listens on behind nginx. */
function redirect(req: NextRequest, path: string, search: string) {
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? req.nextUrl.host;
  const proto = req.headers.get("x-forwarded-proto") ?? req.nextUrl.protocol.replace(":", "");
  return NextResponse.redirect(new URL(`${proto}://${host}${path}${search}`));
}

export const config = {
  // every app page; not the API proxy, Next internals or static files
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico|pos/|brand-|.*\\.(?:png|svg|jpg|ico|css|js|map)).*)"],
};
