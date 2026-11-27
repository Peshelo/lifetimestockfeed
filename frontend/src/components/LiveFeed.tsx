"use client";

import Link from "next/link";
import { useRealtime } from "@/lib/realtime";
import { fmtTime, money } from "@/lib/format";
import type { LiveEvent } from "@/lib/types";

function describe(ev: LiveEvent): { title: string; sub?: string; href?: string } {
  const d = ev.data as Record<string, any>;
  const branch = d?.branch?.name;
  const amt = d?.total_reporting != null ? money(d.total_reporting, d.reporting_currency) : "";
  const href = d?.id ? `/submissions/${d.id}` : undefined;
  switch (ev.event) {
    case "submission.created":
      return { title: `${branch} ${d.source === "pos" ? "closed the day from POS" : "submitted"} ${amt}`, sub: `${d.reference} · by ${d.submitted_by?.full_name}`, href };
    case "submission.updated":
      return { title: `${branch} updated ${d.reference}`, sub: `Now ${amt} · version ${d.version}`, href };
    case "submission.approved":
      return { title: `${d.reference} approved`, sub: `${branch} · ${amt} · by ${d.reviewed_by?.full_name}`, href };
    case "submission.queried":
      return { title: `${d.reference} queried`, sub: d.review_note, href };
    case "submission.returned":
      return { title: `${d.reference} returned`, sub: d.review_note, href };
    case "submission.submitted":
      return { title: `${d.reference} reopened`, sub: d.review_note, href };
    case "submission.reconciled":
      return { title: `${d.reference} reconciled`, sub: `${branch} · ${d.reconciliation_reference}`, href };
    case "pos.transaction": {
      const t = d.transaction ?? {};
      const neg = Number(t.amount) < 0;
      return { title: `${branch} POS ${neg ? "refund" : "sale"} ${money(Math.abs(Number(t.amount)), t.currency)}`, sub: `${t.payment_channel} · ${t.items?.[0]?.name ?? t.category} · running total ${money(d.summary?.total_reporting, "USD")}` };
    }
    case "pos.batch":
      return { title: `${branch} POS batch received`, sub: `${d.summary?.transactions} sales today · ${money(d.summary?.total_reporting, "USD")}` };
    case "branch.overdue":
      return { title: `${d.branch} overdue`, sub: `No submission for ${d.date}` };
    case "branch.changed":
      return { title: `Branch ${d.name} updated` };
    case "rates.updated":
      return { title: `${d.currency} exchange rate updated`, sub: d.rate ? `${d.rate} per reporting unit (${d.rate_date})` : undefined };
    case "import.committed":
      return { title: `${d.kind} import committed`, sub: JSON.stringify(d.result) };
    case "settings.updated":
      return { title: "Settings updated" };
    default:
      return { title: ev.event };
  }
}

export function LiveFeed({ limit = 25 }: { limit?: number }) {
  const { events, state } = useRealtime();
  const list = events.filter((e) => e.event !== "presence").slice(0, limit);
  return (
    <div className="brms-panel">
      <h3 className="brms-panel__title">
        Live activity
        <span className="brms-muted" style={{ fontSize: 12, fontWeight: 400 }}>{state === "live" ? "streaming" : state}</span>
      </h3>
      <p className="brms-panel__subtitle">Submissions, approvals, POS sales and alerts, pushed the moment they happen.</p>
      {list.length === 0 ? (
        <div className="brms-feed__empty">Waiting for activity. Events appear here without refreshing.</div>
      ) : (
        <ul className="brms-feed">
          {list.map((ev, i) => {
            const d = describe(ev);
            return (
              <li key={`${ev.seq ?? i}-${ev.at}`}>
                <span className="brms-feed__time">{fmtTime(ev.at)}</span>
                <span>
                  <div className="brms-feed__title">{d.href ? <Link href={d.href}>{d.title}</Link> : d.title}</div>
                  {d.sub && <div className="brms-feed__sub">{d.sub}</div>}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
