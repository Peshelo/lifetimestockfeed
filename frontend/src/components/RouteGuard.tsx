"use client";

import { Suspense } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { ActionableNotification } from "@carbon/react";
import { useAuth } from "@/lib/auth";
import { routeAllowed, routeRule } from "@/lib/routes";

/** Second line of defence after the edge middleware: never renders a page the signed-in role may not open. */
export function RouteGuard({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const pathname = usePathname();
  if (user && !routeAllowed(user.role, pathname)) {
    const rule = routeRule(pathname);
    return (
      <div style={{ maxWidth: 640 }}>
        <ActionableNotification kind="error" lowContrast hideCloseButton inline title="Not available for your role" subtitle={`${rule?.label ?? "This page"} is outside what a ${user.role.replace("_", " ")} account may open. The attempt is not an error on your part; if you need this access, ask your administrator.`} actionButtonLabel="Back to my dashboard" onActionButtonClick={() => { window.location.href = "/dashboard"; }} style={{ maxWidth: "none" }} />
      </div>
    );
  }
  return (
    <>
      <Suspense fallback={null}>
        <DeniedNotice />
      </Suspense>
      {children}
    </>
  );
}

function DeniedNotice() {
  const params = useSearchParams();
  const denied = params.get("denied");
  if (!denied) return null;
  return (
    <ActionableNotification kind="warning" lowContrast inline title={`${denied} is not available for your role`} subtitle="You were brought back to your own workspace." style={{ maxWidth: "none", marginBottom: 16 }} hideCloseButton actionButtonLabel="Dismiss" onActionButtonClick={() => { window.history.replaceState(null, "", "/dashboard"); window.location.reload(); }} />
  );
}
