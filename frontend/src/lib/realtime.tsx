"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useSWRConfig } from "swr";
import { getToken } from "./api";
import { useAuth } from "./auth";
import type { LiveEvent, Presence } from "./types";

export type ConnectionState = "connecting" | "live" | "offline";

interface RealtimeState {
  state: ConnectionState;
  presence: Presence;
  events: LiveEvent[]; // newest first
  lastEventAt: string | null;
  toasts: Toast[];
  dismissToast: (id: number) => void;
  pushToast: (t: Omit<Toast, "id">) => void;
}

export interface Toast {
  id: number;
  kind: "info" | "success" | "warning" | "error";
  title: string;
  subtitle?: string;
  href?: string;
}

const RealtimeContext = createContext<RealtimeState | null>(null);
const WS_URL = process.env.NEXT_PUBLIC_WS_URL ?? "ws://127.0.0.1:8000/ws";
const MAX_EVENTS = 80;

/** Which SWR caches a given server event invalidates. */
function affectedKeys(event: string): ((key: string) => boolean) | null {
  if (event.startsWith("submission.") || event === "branch.overdue" || event === "import.committed") {
    return (k) => /^\/api\/(dashboard|submissions|reports|audit|notifications|analytics|pos|branches|rates)/.test(k);
  }
  if (event.startsWith("pos.")) return (k) => k.startsWith("/api/pos") || k.startsWith("/api/dashboard");
  if (event === "rates.updated") return (k) => /^\/api\/(rates|dashboard|config|pos|analytics)/.test(k);
  if (event === "branch.changed") return (k) => /^\/api\/(branches|dashboard|users|pos)/.test(k);
  if (event === "settings.updated") return (k) => /^\/api\/(config|branding|dashboard)/.test(k);
  if (event === "presence") return (k) => k.startsWith("/api/dashboard");
  if (event.startsWith("sale.")) return (k) => /^\/api\/(sales|pos|dashboard|inventory|customers|analytics|quotations)/.test(k);
  if (event.startsWith("quotation.")) return (k) => /^\/api\/(quotations|dashboard)/.test(k);
  if (event.startsWith("stock.") || event === "catalog.updated") return (k) => /^\/api\/(inventory|pos\/catalog|sales\/today|dashboard|notifications)/.test(k);
  if (event.startsWith("security.")) return (k) => /^\/api\/(security|users|audit|notifications)/.test(k);
  return null;
}

function toastFor(ev: LiveEvent, isHQ: boolean): Omit<Toast, "id"> | null {
  const d = ev.data as Record<string, any>;
  const branch = d?.branch?.name as string | undefined;
  const amount = d?.total_reporting ? `${d.reporting_currency} ${Number(d.total_reporting).toLocaleString("en-US", { minimumFractionDigits: 2 })}` : "";
  const href = d?.id ? `/submissions/${d.id}` : undefined;
  switch (ev.event) {
    case "submission.created":
      return isHQ ? { kind: "info", title: `${branch} submitted ${amount}`, subtitle: `${d.reference} · ${d.source === "pos" ? "closed from POS feed" : "awaiting review"}`, href } : null;
    case "submission.updated":
      return isHQ ? { kind: "info", title: `${branch} updated ${d.reference}`, subtitle: `Now ${amount} (v${d.version})`, href } : null;
    case "submission.approved":
      return { kind: "success", title: `${d.reference} approved`, subtitle: `${branch} · ${amount}`, href };
    case "submission.queried":
      return { kind: "warning", title: `Query raised on ${d.reference}`, subtitle: d.review_note ?? branch, href };
    case "submission.returned":
      return { kind: "error", title: `${d.reference} returned for correction`, subtitle: d.review_note ?? branch, href };
    case "submission.reconciled":
      return isHQ ? { kind: "success", title: `${d.reference} reconciled`, subtitle: branch, href } : null;
    case "branch.overdue":
      return { kind: "warning", title: `${d.branch} is overdue`, subtitle: `No submission for ${d.date} by the deadline` };
    case "rates.updated":
      return isHQ ? { kind: "info", title: `${d.currency} rate updated`, subtitle: d.rate ? `${d.rate} per reporting unit from ${d.rate_date}` : undefined } : null;
    case "import.committed":
      return isHQ ? { kind: "success", title: `${d.kind} import committed`, subtitle: JSON.stringify(d.result) } : null;
    case "sale.created": {
      const s = d.sale as Record<string, any> | undefined;
      return isHQ && s ? { kind: "info", title: `${s.branch?.name ?? "Branch"} sale ${s.currency} ${Number(s.total).toLocaleString("en-US", { minimumFractionDigits: 2 })}`, subtitle: `${s.receipt_no} · ${s.payment_channel}${s.customer ? ` · ${s.customer.name}` : ""}`, href: "/pos" } : null;
    }
    case "sale.voided": {
      const s = d.sale as Record<string, any> | undefined;
      return isHQ && s ? { kind: "warning", title: `Sale voided at ${s.branch?.name ?? "branch"}`, subtitle: `${s.receipt_no}: ${s.void_reason ?? ""}`, href: "/pos" } : null;
    }
    case "stock.stockout":
      return isHQ ? { kind: "warning", title: `Unmet demand at ${d.branch}`, subtitle: `${d.quantity} × ${d.product} requested but out of stock`, href: "/inventory?tab=replenishment" } : null;
    case "stock.transfer": {
      const t = d.transfer as Record<string, any> | undefined;
      if (!t) return null;
      if (d.action === "dispatched") return isHQ ? null : { kind: "info", title: `Stock on the way: ${t.reference}`, subtitle: `${t.units} units from Head Office. Receive them under Stock & deliveries.`, href: "/inventory" };
      if (d.action === "received") return isHQ ? { kind: "success", title: `${t.branch?.name ?? "Branch"} received ${t.reference}`, href: "/inventory?tab=transfers" } : null;
      return null;
    }
    case "security.violation":
      return isHQ ? { kind: "error", title: `Access refused: ${d.user} (${String(d.role).replace("_", " ")})`, subtitle: `${d.method} ${d.path} · ${d.policy}`, href: "/admin?tab=security" } : null;
    default:
      return null;
  }
}

export function RealtimeProvider({ children }: { children: React.ReactNode }) {
  const { user, isHQ } = useAuth();
  const { mutate } = useSWRConfig();
  const [state, setState] = useState<ConnectionState>("offline");
  const [presence, setPresence] = useState<Presence>({ connections: 0, branches_online: [], head_office_online: 0 });
  const [events, setEvents] = useState<LiveEvent[]>([]);
  const [lastEventAt, setLastEventAt] = useState<string | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const toastId = useRef(0);
  const wsRef = useRef<WebSocket | null>(null);
  const retry = useRef(0);

  const pushToast = useCallback((t: Omit<Toast, "id">) => {
    const id = ++toastId.current;
    setToasts((prev) => [...prev.slice(-4), { ...t, id }]);
    window.setTimeout(() => setToasts((prev) => prev.filter((x) => x.id !== id)), 8000);
  }, []);
  const dismissToast = useCallback((id: number) => setToasts((prev) => prev.filter((x) => x.id !== id)), []);

  useEffect(() => {
    if (!user) {
      wsRef.current?.close();
      wsRef.current = null;
      setState("offline");
      return;
    }
    let closed = false;
    let timer: number | undefined;
    let ping: number | undefined;

    const connect = () => {
      const token = getToken();
      if (!token || closed) return;
      setState("connecting");
      const ws = new WebSocket(`${WS_URL}?token=${encodeURIComponent(token)}`);
      wsRef.current = ws;
      ws.onopen = () => {
        retry.current = 0;
        setState("live");
        ping = window.setInterval(() => ws.readyState === WebSocket.OPEN && ws.send("ping"), 25000);
      };
      ws.onmessage = (msg) => {
        let ev: LiveEvent;
        try {
          ev = JSON.parse(msg.data);
        } catch {
          return;
        }
        if (ev.event === "pong") return;
        if (ev.event === "hello") {
          setPresence((ev.data as any).presence);
          return;
        }
        if (ev.event === "presence") setPresence(ev.data as unknown as Presence);
        setLastEventAt(ev.at ?? new Date().toISOString());
        if (ev.event !== "presence") setEvents((prev) => [ev, ...prev].slice(0, MAX_EVENTS));
        const filter = affectedKeys(ev.event);
        if (filter) mutate((key) => typeof key === "string" && filter(key), undefined, { revalidate: true });
        const t = toastFor(ev, isHQ);
        if (t) pushToast(t);
      };
      ws.onclose = () => {
        if (ping) window.clearInterval(ping);
        if (closed) return;
        setState("offline");
        const delay = Math.min(30000, 1000 * 2 ** retry.current++);
        timer = window.setTimeout(connect, delay);
      };
      ws.onerror = () => ws.close();
    };
    connect();
    return () => {
      closed = true;
      if (timer) window.clearTimeout(timer);
      if (ping) window.clearInterval(ping);
      wsRef.current?.close();
    };
  }, [user, isHQ, mutate, pushToast]);

  const value = useMemo<RealtimeState>(() => ({ state, presence, events, lastEventAt, toasts, dismissToast, pushToast }), [state, presence, events, lastEventAt, toasts, dismissToast, pushToast]);
  return <RealtimeContext.Provider value={value}>{children}</RealtimeContext.Provider>;
}

export function useRealtime(): RealtimeState {
  const ctx = useContext(RealtimeContext);
  if (!ctx) throw new Error("useRealtime must be used inside RealtimeProvider");
  return ctx;
}
