"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import useSWR from "swr";
import { Button, InlineNotification, ProgressBar, SkeletonText, Tag, Tile } from "@carbon/react";
import { ArrowRight, Checkmark, DocumentAdd, DocumentPdf, ShoppingCart, Warning } from "@carbon/icons-react";
import { useAuth } from "@/lib/auth";
import { useRealtime } from "@/lib/realtime";
import { qs } from "@/lib/api";
import { fmtDate, fmtDateTime, isoToday, money, num, shiftDays } from "@/lib/format";
import { generateReport } from "@/lib/reports";
import type { Dashboard, PosSummary, SubmissionPage } from "@/lib/types";
import { usePageContext } from "@/lib/pagecontext";
import { PageHeader } from "@/components/PageHeader";
import { StatusTag } from "@/components/StatusTag";
import { AiSummary } from "@/components/assistant/AiSummary";
import { RoleBanner } from "@/components/RoleBanner";
import { TrendLineChart } from "@/components/Charts";
import { Letterhead } from "@/components/Letterhead";
import type { Product, Transfer } from "@/lib/inventory-types";

/** Task-first dashboard for a branch user: today's position, what to do before the deadline, own trend and returns. */
export function BranchDashboard() {
  const { user, canSubmit } = useAuth();
  const { state } = useRealtime();
  const today = isoToday();
  const { data, error } = useSWR<Dashboard>(`/api/dashboard?for_date=${today}`, { refreshInterval: 60000 });
  const { data: recent } = useSWR<SubmissionPage>(`/api/submissions${qs({ date_from: shiftDays(today, -13), date_to: today, limit: 14 })}`);
  const branch = user?.branch;
  const { data: pos } = useSWR<PosSummary[]>(branch?.pos_enabled ? `/api/pos/summary${qs({ business_date: today })}` : null, { refreshInterval: 15000 });
  const live = pos?.[0];
  const [pdfBusy, setPdfBusy] = useState(false);
  const { data: stock } = useSWR<{ rows: Product[] }>("/api/inventory/stock", { refreshInterval: 60000 });
  const { data: incoming } = useSWR<Transfer[]>("/api/inventory/transfers?status=dispatched&limit=20");
  const outOfStock = (stock?.rows ?? []).filter((p) => p.status === "stockout");
  const short = (stock?.rows ?? []).filter((p) => p.status === "shortage");

  const row = data?.rows[0];
  const cur = data?.currency ?? "USD";
  const target = row?.target ? num(row.target) : null;
  const todayAmount = row ? (row.submission_id && row.status !== "draft" ? num(row.amount) : num(row.pos_live ?? 0)) : 0;
  const attainment = target ? Math.min(100, (todayAmount / target) * 100) : null;
  const queried = (recent?.items ?? []).filter((s) => s.status === "queried" || s.status === "returned");
  const monthAttain = data && target ? (num(data.month_to_date) / (target * new Date(today).getDate())) * 100 : null;
  const trend = useMemo(() => (data?.trend ?? []).map((t) => ({ group: "Net revenue", date: t.date, value: num(t.amount) })), [data]);

  const tasks: { done: boolean; label: string; href?: string; urgent?: boolean }[] = [];
  if (row) {
    const closed = !!row.submission_id && row.status !== "draft";
    tasks.push({ done: closed, label: closed ? `Today's return submitted (${row.reference})` : branch?.pos_enabled ? `Close today's day from the POS feed before ${data?.deadline}` : `Submit today's revenue before ${data?.deadline}`, href: closed ? `/submissions/${row.submission_id}` : "/submissions/new", urgent: !closed && !!data?.past_deadline });
  }
  for (const q of queried) tasks.push({ done: false, label: `${q.status === "queried" ? "Answer the query on" : "Correct and resubmit"} ${q.reference} (${fmtDate(q.reporting_date)})`, href: `/submissions/${q.id}`, urgent: true });
  if (incoming && incoming.length > 0) tasks.push({ done: false, label: `Receive ${incoming.length} delivery(ies) from Head Office (${incoming.map((t) => t.reference).join(", ")})`, href: "/inventory?tab=transfers" });
  if (outOfStock.length > 0) tasks.push({ done: false, label: `${outOfStock.length} product(s) out of stock: ${outOfStock.slice(0, 3).map((p) => p.name).join(", ")}${outOfStock.length > 3 ? "…" : ""}`, href: "/inventory", urgent: true });
  if (data && data.awaiting_review > 0 && tasks.every((t) => t.done)) tasks.push({ done: true, label: "Awaiting Head Office review", href: "/submissions" });

  const summary = data ? { branch: branch?.name, date: today, today_amount: todayAmount, status: row?.status, target, attainment, pos_live: live ? { sales: live.transactions, total: live.total_reporting, by_currency: live.by_currency } : null, week_to_date: data.week_to_date, month_to_date: data.month_to_date, month_attainment_pct: monthAttain, queried_or_returned: queried.length, deadline: data.deadline, past_deadline: data.past_deadline, out_of_stock: outOfStock.map((p) => p.name), short_stock: short.map((p) => `${p.name} (${p.days_cover} d)`), deliveries_to_receive: incoming?.length ?? 0 } : undefined;
  usePageContext({ route: "/dashboard", title: `${branch?.name ?? "Branch"} workspace`, description: "Branch user's own position for today", summary, suggestions: ["Am I on track for today's target?", "What should I do before the deadline?", "How did my branch do on this weekday last week?"] });

  return (
    <>
      <Letterhead title={`${branch?.name} · daily position ${fmtDate(today)}`} />
      <PageHeader
        eyebrow={`${branch?.name ?? "Branch"} · ${branch?.code ?? ""}`}
        title={`Good ${new Date().getHours() < 12 ? "morning" : new Date().getHours() < 17 ? "afternoon" : "evening"}, ${user?.full_name.split(" ")[0]}`}
        meta={data && <><span>{fmtDate(today, { weekday: "long", day: "2-digit", month: "long" })}</span><span>Deadline {data.deadline} CAT{data.past_deadline ? " · passed" : ""}</span><span>{state === "live" ? "Live" : "Reconnecting…"}</span></>}
        actions={
          <>
            <Button kind="tertiary" renderIcon={DocumentPdf} disabled={pdfBusy} onClick={async () => { setPdfBusy(true); try { await generateReport("branch", { branch_id: branch?.id }, true); } finally { setPdfBusy(false); } }}>{pdfBusy ? "Generating…" : "My branch report"}</Button>
            {canSubmit && <Button kind="tertiary" as={Link} href="/submissions/new" renderIcon={DocumentAdd}>Submit revenue</Button>}
            {canSubmit && <Button as={Link} href="/pos" renderIcon={ShoppingCart}>Open the till</Button>}
          </>
        }
      />
      <RoleBanner />
      {error && <InlineNotification kind="error" title="Could not load your position" subtitle={String(error.message)} lowContrast style={{ marginBottom: 16 }} />}

      <section className="brms-branch-hero">
        <div className="brms-branch-hero__today">
          <div className="brms-tile__label">Today so far</div>
          <div className="brms-branch-hero__amount">{data ? money(todayAmount, cur) : <SkeletonText heading />}</div>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            {row && <StatusTag status={row.status} />}
            {live && <Tag type="teal" size="sm"><span className="brms-pulse" />{live.transactions} POS sales · {Object.entries(live.by_currency).map(([c, v]) => `${c} ${Number(v).toLocaleString("en-US")}`).join(" · ")}</Tag>}
          </div>
          {target != null && (
            <div style={{ marginTop: 12 }}>
              <ProgressBar label={`Target ${money(target, cur)}`} value={attainment ?? 0} max={100} status={(attainment ?? 0) >= 100 ? "finished" : "active"} helperText={`${(attainment ?? 0).toFixed(0)}% of today's target${monthAttain != null ? ` · month ${monthAttain.toFixed(0)}%` : ""}`} />
            </div>
          )}
        </div>
        <div className="brms-branch-hero__tasks">
          <div className="brms-tile__label">What needs doing</div>
          {tasks.length === 0 && <p className="brms-muted">Nothing outstanding.</p>}
          <ul>
            {tasks.map((t, i) => (
              <li key={i} className={t.done ? "is-done" : t.urgent ? "is-urgent" : ""}>
                {t.done ? <Checkmark size={16} /> : <Warning size={16} />}
                {t.href ? <Link href={t.href}>{t.label}</Link> : <span>{t.label}</span>}
                {!t.done && t.href && <ArrowRight size={16} />}
              </li>
            ))}
          </ul>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <Button kind="ghost" size="sm" as={Link} href="/pos" renderIcon={ShoppingCart}>Point of sale</Button>
            <Button kind="ghost" size="sm" as={Link} href="/inventory">Stock &amp; deliveries{short.length ? ` · ${short.length} running low` : ""}</Button>
          </div>
        </div>
      </section>

      <AiSummary kind="branch_dashboard" payload={summary ?? null} title="Revi's read of your day" askPrompt="What should I do before the deadline today?" />

      <section className="brms-grid">
        <Tile className="brms-tile"><div className="brms-tile__label">Week to date</div><div className="brms-tile__value brms-tile__value--sm">{data ? money(data.week_to_date, cur) : <SkeletonText />}</div></Tile>
        <Tile className="brms-tile"><div className="brms-tile__label">Month to date</div><div className="brms-tile__value brms-tile__value--sm">{data ? money(data.month_to_date, cur) : <SkeletonText />}</div><div className="brms-tile__foot">{monthAttain != null && `${monthAttain.toFixed(0)}% of month-to-date target`}</div></Tile>
        <Tile className="brms-tile"><div className="brms-tile__label">Previous day</div><div className="brms-tile__value brms-tile__value--sm">{data ? money(data.previous_day_total, cur) : <SkeletonText />}</div></Tile>
        <Tile className="brms-tile"><div className="brms-tile__label">Open queries</div><div className="brms-tile__value brms-tile__value--sm" style={{ color: queried.length ? "#da1e28" : undefined }}>{queried.length}</div><div className="brms-tile__foot">{queried.length ? "Answer or correct to clear" : "None outstanding"}</div></Tile>
      </section>

      <section className="brms-two-col">
        <div className="brms-panel">
          <h3 className="brms-panel__title">My last 14 days</h3>
          <p className="brms-panel__subtitle">Net revenue per day in {cur}.</p>
          <div className="brms-chart">{data && <TrendLineChart data={trend} currency={cur} />}</div>
        </div>
        <div className="brms-panel">
          <h3 className="brms-panel__title">My recent returns <Link href="/submissions">All</Link></h3>
          <ul className="brms-feed">
            {(recent?.items ?? []).map((s) => (
              <li key={s.id} style={{ gridTemplateColumns: "5.5rem 1fr auto" }}>
                <span className="brms-feed__time">{fmtDate(s.reporting_date, { day: "2-digit", month: "short" })}</span>
                <span><Link href={`/submissions/${s.id}`} className="brms-feed__title">{money(s.total_reporting, s.reporting_currency)}</Link><div className="brms-feed__sub">{s.reference} · {fmtDateTime(s.submitted_at)}</div></span>
                <StatusTag status={s.status} size="sm" />
              </li>
            ))}
            {recent?.items.length === 0 && <li className="brms-feed__empty">No returns in the last 14 days.</li>}
          </ul>
        </div>
      </section>
    </>
  );
}
