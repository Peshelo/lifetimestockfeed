/**
 * Route access policy shared by the Next.js middleware (cookie-based, first line), the client route guard
 * (second line) and the navigation (which only shows links the role may open). The API enforces the same
 * rules server-side, so the UI policy is a convenience and a courtesy, never the only control.
 */
export type Role = "branch_user" | "reviewer" | "management" | "admin";

const ALL: Role[] = ["branch_user", "reviewer", "management", "admin"];
const HQ: Role[] = ["reviewer", "management", "admin"];
const WRITERS: Role[] = ["branch_user", "reviewer", "admin"];
const FINANCE: Role[] = ["reviewer", "admin"];

/** Longest prefix wins. */
export const ROUTE_POLICY: { prefix: string; roles: Role[]; label: string }[] = [
  { prefix: "/admin", roles: ["admin"], label: "Administration" },
  { prefix: "/pos-demo", roles: FINANCE, label: "POS integration" },
  { prefix: "/pos", roles: WRITERS, label: "Point of sale" },
  { prefix: "/submissions/new", roles: WRITERS, label: "Revenue capture" },
  { prefix: "/submissions", roles: ALL, label: "Submissions" },
  { prefix: "/inventory", roles: ALL, label: "Inventory" },
  { prefix: "/quotations", roles: ALL, label: "Quotations" },
  { prefix: "/customers", roles: ALL, label: "Customers" },
  { prefix: "/analytics", roles: ALL, label: "Analytics" },
  { prefix: "/reports", roles: ALL, label: "Reports" },
  { prefix: "/audit", roles: ALL, label: "Audit trail" },
  { prefix: "/dashboard", roles: ALL, label: "Dashboard" },
];

export function routeRule(pathname: string) {
  let best: (typeof ROUTE_POLICY)[number] | null = null;
  for (const r of ROUTE_POLICY) {
    if ((pathname === r.prefix || pathname.startsWith(r.prefix + "/") || pathname.startsWith(r.prefix + "?")) && (!best || r.prefix.length > best.prefix.length)) best = r;
  }
  return best;
}

export function routeAllowed(role: Role | null | undefined, pathname: string): boolean {
  if (!role) return false;
  const rule = routeRule(pathname);
  return rule ? rule.roles.includes(role) : true;
}

export const ROLE_COOKIE = "brms_role";
export const HQ_ROLES_LIST = HQ;
