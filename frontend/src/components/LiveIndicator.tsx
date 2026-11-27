"use client";

import { useRealtime } from "@/lib/realtime";
import { useAuth } from "@/lib/auth";

export function LiveIndicator() {
  const { state, presence } = useRealtime();
  const { isHQ } = useAuth();
  const label = state === "live" ? "Live" : state === "connecting" ? "Connecting" : "Offline";
  const detail =
    state === "live"
      ? isHQ
        ? `${presence.branches_online.length} branch${presence.branches_online.length === 1 ? "" : "es"} online`
        : `Head Office ${presence.head_office_online > 0 ? "online" : "offline"}`
      : "reconnecting…";
  return (
    <div className={`brms-live brms-live--${state}`} title={`${label} · ${presence.connections} connection(s)`}>
      <span className="brms-live__dot" />
      <span>
        {label} <span style={{ opacity: 0.7 }}>· {detail}</span>
      </span>
    </div>
  );
}
