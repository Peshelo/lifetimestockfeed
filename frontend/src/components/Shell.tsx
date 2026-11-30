"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import useSWR from "swr";
import {
  Header,
  HeaderContainer,
  HeaderGlobalAction,
  HeaderGlobalBar,
  HeaderMenuButton,
  HeaderName,
  HeaderPanel,
  SideNav,
  SideNavDivider,
  SideNavItems,
  SideNavLink,
  SkipToContent,
  Switcher,
  SwitcherDivider,
  SwitcherItem,
  Theme,
} from "@carbon/react";
import { Activity, Analytics, Api, Box, ChartLineData, Dashboard as DashboardIcon, DocumentAdd, List, Notification as NotificationIcon, Settings, ShoppingCart, UserAvatar, MachineLearningModel, UserMultiple, Security, RequestQuote } from "@carbon/icons-react";
import { useAuth } from "@/lib/auth";
import { useAssistant } from "@/lib/pagecontext";
import { routeAllowed } from "@/lib/routes";
import { ROLE_LABEL, type Branding } from "@/lib/types";
import { LiveIndicator } from "./LiveIndicator";
import { NotificationsPanel, useUnreadCount } from "./NotificationsPanel";
import { AssistantPanel, MascotButton } from "./assistant/AssistantPanel";
import { useWorkspace } from "./RoleBanner";

interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ size?: number }>;
}
interface NavSection {
  heading: string;
  items: NavItem[];
}

export function Shell({ children }: { children: React.ReactNode }) {
  const { user, isHQ, isAdmin, canSubmit, logout } = useAuth();
  const { setOpen } = useAssistant();
  const pathname = usePathname();
  const [panel, setPanel] = useState<"none" | "notifications" | "user">("none");
  const unread = useUnreadCount();
  const workspace = useWorkspace();
  const { data: brand } = useSWR<Branding>("/api/branding");

  const role = user?.role;
  const readOnly = role === "management";
  /* Each dashboard gets only the links that belong to it. The same policy (lib/routes.ts) is enforced by the
     middleware and the route guard, and the API applies its own; a link never appears for a role that cannot use it. */
  const sections: NavSection[] = isHQ
    ? [
        { heading: "Monitor", items: [{ href: "/dashboard", label: "Dashboard", icon: DashboardIcon }, { href: "/submissions", label: "Submissions", icon: List }] },
        { heading: "Operations", items: [{ href: "/inventory", label: "Inventory & supply", icon: Box }, { href: "/quotations", label: "Quotations", icon: RequestQuote }, { href: "/customers", label: "Customers", icon: UserMultiple }, ...(!readOnly ? [{ href: "/pos", label: "Point of sale", icon: ShoppingCart }] : [])] },
        { heading: "Insight", items: [{ href: "/analytics", label: "Analytics & scenarios", icon: ChartLineData }, { href: "/reports", label: "Reports", icon: Analytics }, { href: "/audit", label: "Audit trail", icon: Activity }] },
        { heading: "Integration", items: [...(!readOnly ? [{ href: "/pos-demo", label: "POS integration (API)", icon: Api }] : []), ...(isAdmin ? [{ href: "/admin", label: "Administration", icon: Settings }, { href: "/admin?tab=security", label: "Security & audit", icon: Security }] : [])] },
      ]
    : [
        { heading: "My branch", items: [{ href: "/dashboard", label: "Overview", icon: DashboardIcon }, { href: "/pos", label: "Point of sale", icon: ShoppingCart }, ...(canSubmit ? [{ href: "/submissions/new", label: "Submit revenue", icon: DocumentAdd }] : []), { href: "/submissions", label: "My submissions", icon: List }] },
        { heading: "Stock", items: [{ href: "/inventory", label: "Stock & deliveries", icon: Box }, { href: "/quotations", label: "Quotations", icon: RequestQuote }, { href: "/customers", label: "Customers", icon: UserMultiple }] },
        { heading: "Insight", items: [{ href: "/analytics", label: "Analytics", icon: ChartLineData }, { href: "/reports", label: "Reports", icon: Analytics }, { href: "/audit", label: "Activity", icon: Activity }] },
      ];
  const visible = sections.map((s) => ({ ...s, items: s.items.filter((it) => routeAllowed(role, it.href.split("?")[0])) })).filter((s) => s.items.length);

  const toggle = (p: "notifications" | "user") => setPanel((cur) => (cur === p ? "none" : p));
  const isActive = (href: string) => {
    const [path, query] = href.split("?");
    if (query) return pathname === path && typeof window !== "undefined" && window.location.search.includes(query);
    if (path === "/submissions") return pathname === "/submissions" || /^\/submissions\/\d+/.test(pathname);
    if (path === "/submissions/new") return pathname === path;
    if (path === "/pos") return pathname === "/pos";
    if (path === "/admin") return pathname.startsWith("/admin") && !(typeof window !== "undefined" && window.location.search.includes("tab=security"));
    return pathname.startsWith(path);
  };

  return (
    <HeaderContainer
      isSideNavExpanded
      render={({ isSideNavExpanded, onClickSideNavExpand }) => (
        <div className={`brms-ws brms-ws--${workspace}`}>
          <Theme theme="g100">
            <Header aria-label="Branch Revenue Management" className="brms-no-print">
              <SkipToContent />
              <HeaderMenuButton aria-label={isSideNavExpanded ? "Close menu" : "Open menu"} onClick={onClickSideNavExpand} isActive={isSideNavExpanded} isCollapsible />
              <HeaderName as={Link} href="/dashboard" prefix="">
                {brand?.logo_dark_url ? (
                  <img src={brand.logo_dark_url} alt={brand.organisation_name} className="brms-header-logo brms-header-logo--dark" />
                ) : brand?.logo_url ? (
                  <img src={brand.logo_url} alt={brand.organisation_name} className="brms-header-logo" />
                ) : null}
                {!brand?.logo_dark_url && <span className="brms-header-org">{brand?.organisation_name ?? "Head Office"}</span>}
                <span className="brms-header-app">Branch Revenue</span>
              </HeaderName>
              <HeaderGlobalBar>
                <LiveIndicator />
                <HeaderGlobalAction aria-label="Ask Revi" onClick={() => setOpen(true)} tooltipAlignment="end">
                  <MachineLearningModel size={20} />
                </HeaderGlobalAction>
                <HeaderGlobalAction aria-label="Notifications" onClick={() => toggle("notifications")} isActive={panel === "notifications"} tooltipAlignment="end">
                  <span style={{ position: "relative", display: "inline-flex" }}>
                    <NotificationIcon size={20} />
                    {unread > 0 && <span className="brms-badge">{unread > 99 ? "99+" : unread}</span>}
                  </span>
                </HeaderGlobalAction>
                <HeaderGlobalAction aria-label="Account" onClick={() => toggle("user")} isActive={panel === "user"} tooltipAlignment="end">
                  <UserAvatar size={20} />
                </HeaderGlobalAction>
              </HeaderGlobalBar>

              <HeaderPanel aria-label="Notifications" expanded={panel === "notifications"} className="brms-notif-panel">
                {panel === "notifications" && <NotificationsPanel onNavigate={() => setPanel("none")} />}
              </HeaderPanel>

              <HeaderPanel aria-label="Account" expanded={panel === "user"}>
                <Switcher aria-label="Account menu">
                  <SwitcherItem aria-label="Signed in as" href="#" onClick={(e: React.MouseEvent) => e.preventDefault()}>
                    <strong>{user?.full_name}</strong>
                  </SwitcherItem>
                  <SwitcherItem aria-label="Role" href="#" onClick={(e: React.MouseEvent) => e.preventDefault()}>
                    {user ? ROLE_LABEL[user.role] : ""}
                    {user?.branch ? ` · ${user.branch.name}` : " · Head Office"}
                  </SwitcherItem>
                  <SwitcherDivider />
                  {isAdmin && (
                    <SwitcherItem aria-label="API documentation" href="/api/docs" target="_blank" rel="noreferrer">
                      API documentation
                    </SwitcherItem>
                  )}
                  <SwitcherItem aria-label="Sign out" href="#" onClick={(e: React.MouseEvent) => { e.preventDefault(); logout(); }}>
                    Sign out
                  </SwitcherItem>
                </Switcher>
              </HeaderPanel>

              <SideNav aria-label="Side navigation" expanded={isSideNavExpanded} onOverlayClick={onClickSideNavExpand} isFixedNav isPersistent={false} className="brms-no-print">
                <SideNavItems>
                  {visible.map((s, i) => (
                    <div key={s.heading}>
                      {i > 0 && <SideNavDivider />}
                      <div className="brms-sidenav-heading">{s.heading}</div>
                      {s.items.map((it) => (
                        <SideNavLink key={it.href} as={Link} href={it.href} renderIcon={it.icon} isActive={isActive(it.href)} large>
                          {it.label}
                        </SideNavLink>
                      ))}
                    </div>
                  ))}
                </SideNavItems>
                <div className="brms-sidenav-foot">
                  <strong style={{ display: "block", color: "inherit" }}>{user?.full_name}</strong>
                  {user ? ROLE_LABEL[user.role] : ""}{user?.branch ? ` · ${user.branch.name}` : " · Head Office"}
                </div>
              </SideNav>
            </Header>
          </Theme>
          <Theme theme="g10">
            <main id="main-content" className={`brms-content ${isSideNavExpanded ? "brms-content--nav" : "brms-content--no-nav"}`}>
              {children}
            </main>
            <MascotButton />
            <AssistantPanel />
          </Theme>
        </div>
      )}
    />
  );
}
