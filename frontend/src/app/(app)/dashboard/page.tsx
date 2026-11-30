"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import useSWR from "swr";
import { Button, DatePicker, DatePickerInput, InlineNotification, ProgressBar, SkeletonText, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@carbon/react";
import { ArrowLeft, ArrowRight, DocumentAdd, DocumentPdf, Printer, Renew } from "@carbon/icons-react";
import { generateReport } from "@/lib/reports";
import { useAuth } from "@/lib/auth";
import { useRealtime } from "@/lib/realtime";
import { fmtDate, fmtDateTime, isoToday, money, num, pct, shiftDays, toIso } from "@/lib/format";
import type { Dashboard } from "@/lib/types";
import { PageHeader } from "@/components/PageHeader";
import { StatusTag } from "@/components/StatusTag";
import { LiveFeed } from "@/components/LiveFeed";
import { Letterhead } from "@/components/Letterhead";
import { BranchBarChart, TrendLineChart } from "@/components/Charts";
import { usePageContext } from "@/lib/pagecontext";
import { AiSummary } from "@/components/assistant/AiSummary";
import { RoleBanner } from "@/components/RoleBanner";
import { BranchDashboard } from "@/components/BranchDashboard";

function Tile({ label, value, foot, className = "", small }: { label: React.ReactNode; value: React.ReactNode; foot?: React.ReactNode; className?: string; small?: boolean }) {
  return (
    <div className={`brms-tile ${className}`}>
      <div className="brms-tile__label">{label}</div>
      <div className={`brms-tile__value ${small ? "brms-tile__value--sm" : ""}`}>{value}</div>
      {foot !== undefined && <div className="brms-tile__foot">{foot}</div>}
    </div>
  );
}

export default function DashboardPage() {
  const { isHQ } = useAuth();
  if (!isHQ) return <BranchDashboard />;
  return <HeadOfficeDashboard />;
}

function HeadOfficeDashboard() {
  const { user, isHQ, canSubmit } = useAuth();
  const executive = user?.role === "management";
  const { lastEventAt, state } = useRealtime();
  const [date, setDate] = useState<string>(isoToday());
  const [pdfBusy, setPdfBusy] = useState(false);
  const [pdfErr, setPdfErr] = useState<string | null>(null);
  const { data, error, isLoading, mutate } = useSWR<Dashboard>(`/api/dashboard?for_date=${date}`, { refreshInterval: 60000 });
  const dailyPdf = async () => {
    setPdfBusy(true);
    setPdfErr(null);
    try {
      await generateReport("daily", { date }, true);
    } catch (e) {
      setPdfErr(e instanceof Error ? e.message : "Report failed");
    } finally {
      setPdfBusy(false);
    }
  };

  const barData = useMemo(() => (data?.rows ?? []).map((r) => ({ group: r.branch.name, value: num(r.amount) || num(r.pos_live ?? 0) })).filter((r) => r.value > 0), [data]);
  const trendData = useMemo(() => (data?.trend ?? []).flatMap((t) => [{ group: "Submitted", date: t.date, value: num(t.amount) }, { group: "Approved", date: t.date, value: num(t.approved_amount) }]), [data]);

  const isToday = date === isoToday();
  const delta = data ? pct(num(data.total), num(data.previous_day_total)) : null;
  const myRow = !isHQ && data ? data.rows[0] : null;
  const cur = data?.currency ?? "USD";
  const otherCurrencies = Object.entries(data?.rates ?? {}).filter(([c]) => c !== cur);
  const pageSummary = data
    ? {
        date: data.date, currency: cur, total: data.total, approved_total: data.approved_total, pos_live_total: data.pos_live_total, previous_day_total: data.previous_day_total,
        week_to_date: data.week_to_date, month_to_date: data.month_to_date, target_total: data.target_total, deadline: data.deadline, past_deadline: data.past_deadline,
        branches_reported: `${data.branches_reported} of ${data.branches_total}`, overdue: data.overdue, awaiting_review: data.awaiting_review, queried: data.queried, by_currency: data.by_currency,
        rates: Object.fromEntries(Object.entries(data.rates).map(([c, r]) => [c, r.rate])),
        rows: data.rows.map((r) => ({ branch: r.branch.name, code: r.branch.code, status: r.status, amount: r.amount, pos_live: r.pos_live, pos_transactions: r.pos_transactions, target: r.target, attainment: r.attainment == null ? null : Math.round(r.attainment) })),
      }
    : undefined;
  usePageContext({
    route: "/dashboard",
    title: isHQ ? "Revenue dashboard" : `${user?.branch?.name ?? "Branch"} overview`,
    description: `Live position for ${date}`,
    summary: pageSummary,
    suggestions: isHQ
      ? ["Which branch should I call first today?", "Compare today with the same weekday last week", "Who is behind target this month?", "Show the 14-day trend by branch"]
      : ["How is my branch tracking against target?", "What did we take on this weekday last week?", "What should I check before closing today?"],
  });

  return (
    <>
      <Letterhead title={`Revenue dashboard · ${fmtDate(date)}`} subtitle={`Reporting currency ${cur}`} />
      <PageHeader
        eyebrow={executive ? "Executive overview" : user?.role === "admin" ? "Head Office · Administration" : "Head Office · Finance"}
        title={executive ? "Group revenue overview" : "Revenue control dashboard"}
        meta={
          data && (
            <>
              <span>{isToday ? "Today" : fmtDate(date, { weekday: "long", day: "2-digit", month: "long", year: "numeric" })}</span>
              <span>Deadline {data.deadline} CAT{data.past_deadline ? " · passed" : ""}</span>
              <span>{state === "live" ? `Live${lastEventAt ? ` · last update ${new Date(lastEventAt).toLocaleTimeString("en-GB")}` : ""}` : "Reconnecting…"}</span>
              {otherCurrencies.map(([c, r]) => (
                <span key={c} className="brms-chip" title={`${r.source ?? ""} ${r.rate_date ?? ""}`}>{c} <strong>{r.rate ? Number(r.rate).toLocaleString("en-US", { maximumFractionDigits: 4 }) : "no rate"}</strong> / {cur}</span>
              ))}
            </>
          )
        }
        actions={
          <>
            <Button kind="ghost" hasIconOnly iconDescription="Previous day" renderIcon={ArrowLeft} onClick={() => setDate(shiftDays(date, -1))} />
            <DatePicker datePickerType="single" dateFormat="d M Y" value={new Date(`${date}T00:00:00`)} maxDate={new Date(`${isoToday()}T23:59:59`)} onChange={(dates: Date[]) => dates[0] && setDate(toIso(dates[0]))}>
              <DatePickerInput id="dash-date" labelText="" hideLabel placeholder="dd mm yyyy" size="md" />
            </DatePicker>
            <Button kind="ghost" hasIconOnly iconDescription="Next day" renderIcon={ArrowRight} disabled={isToday} onClick={() => setDate(shiftDays(date, 1))} />
            {!isToday && <Button kind="tertiary" onClick={() => setDate(isoToday())}>Today</Button>}
            <Button kind="ghost" hasIconOnly iconDescription="Refresh" renderIcon={Renew} onClick={() => mutate()} />
            <Button kind="ghost" hasIconOnly iconDescription="Print page" renderIcon={Printer} onClick={() => window.print()} />
            <Button kind="tertiary" renderIcon={DocumentPdf} onClick={dailyPdf} disabled={pdfBusy}>{pdfBusy ? "Generating…" : "Daily report PDF"}</Button>
            {!isHQ && canSubmit && <Button as={Link} href="/submissions/new" renderIcon={DocumentAdd}>Submit revenue</Button>}
          </>
        }
      />

      {error && <InlineNotification kind="error" title="Could not load dashboard" subtitle={String(error.message)} lowContrast style={{ marginBottom: 16 }} />}
      {pdfErr && <InlineNotification kind="error" title="Report failed" subtitle={pdfErr} lowContrast onCloseButtonClick={() => setPdfErr(null)} style={{ marginBottom: 16 }} />}
      <RoleBanner />
      {executive && data && (
        <section className="brms-exec-strip">
          <div>
            <div className="brms-tile__label">Leading today</div>
            <ol>{[...data.rows].sort((a, b) => (num(b.amount) || num(b.pos_live ?? 0)) - (num(a.amount) || num(a.pos_live ?? 0))).slice(0, 3).map((r) => <li key={r.branch.id}><strong>{r.branch.name}</strong> {money(num(r.amount) || num(r.pos_live ?? 0), cur)}{r.attainment != null && <span className="brms-muted"> · {r.attainment.toFixed(0)}% of target</span>}</li>)}</ol>
          </div>
          <div>
            <div className="brms-tile__label">Needs attention</div>
            <ol>{data.rows.filter((r) => r.status === "overdue" || r.status === "pending" || r.status === "queried" || r.status === "returned" || (r.attainment != null && r.attainment < 90)).slice(0, 3).map((r) => <li key={r.branch.id}><strong>{r.branch.name}</strong> <span className="brms-muted">{r.status === "pending" ? (r.pos_live != null ? "trading on POS, not yet closed" : "not yet submitted") : r.status === "overdue" ? "overdue" : r.status === "queried" || r.status === "returned" ? r.status : `${r.attainment?.toFixed(0)}% of target`}</span></li>)}{data.rows.every((r) => r.status === "approved" || r.status === "submitted") && <li className="brms-muted">All branches reported.</li>}</ol>
          </div>
        </section>
      )}
      <AiSummary kind={isHQ ? "dashboard" : "branch_dashboard"} payload={pageSummary ?? null} title={isHQ ? "Revi's read of today" : "Revi's read of your day"} askPrompt={isHQ ? "Which branch should I call first today and why?" : "What should I do before the deadline today?"} />
      {myRow && (myRow.status === "pending" || myRow.status === "overdue") && isToday && (
        <InlineNotification
          kind={myRow.status === "overdue" ? "error" : "info"}
          title={myRow.status === "overdue" ? "Submission overdue" : "Not yet submitted"}
          subtitle={`${user?.branch?.name} has not closed today. ${myRow.pos_live != null ? `POS feed so far ${money(myRow.pos_live, cur)} from ${myRow.pos_transactions} sales. ` : ""}Deadline ${data?.deadline} CAT.`}
          lowContrast hideCloseButton style={{ marginBottom: 16, maxWidth: "none" }}
        />
      )}

      <section className="brms-grid" aria-label="Key figures">
        <Tile
          label="Total revenue received"
          value={isLoading && !data ? <SkeletonText heading /> : money(data?.total, cur)}
          foot={data && (
            <>
              <span>Approved {money(data.approved_total, cur)}</span>
              {delta && <span className={`brms-delta ${delta.startsWith("-") ? "brms-delta--down" : "brms-delta--up"}`}>{delta} vs previous day</span>}
            </>
          )}
        />
        <Tile
          label="Branches reporting"
          value={data ? `${data.branches_reported} of ${data.branches_total}` : <SkeletonText heading />}
          foot={data && <div style={{ width: "100%" }}><ProgressBar label="Reporting progress" hideLabel value={data.branches_reported} max={data.branches_total} size="small" status={data.branches_reported === data.branches_total ? "finished" : "active"} /></div>}
        />
        <Tile
          label={<><span className="brms-pulse" />POS live, not yet closed</>}
          value={data ? money(data.pos_live_total, cur) : <SkeletonText heading />}
          foot={data && <span>{data.rows.filter((r) => r.pos_live != null).length} branch{data.rows.filter((r) => r.pos_live != null).length === 1 ? "" : "es"} trading on the POS feed · auto-closes at {data.deadline}</span>}
        />
        <Tile
          label="Overdue branches"
          value={data ? <span style={{ color: data.overdue > 0 ? "#da1e28" : undefined }}>{data.overdue}</span> : <SkeletonText heading />}
          foot={data && <span>{data.awaiting_review} awaiting review · {data.queried} queried or returned</span>}
        />
        <Tile small label={`By currency (native)`} value={data ? <span style={{ display: "grid", gap: 2, fontSize: "1rem" }}>{Object.entries(data.by_currency).length ? Object.entries(data.by_currency).map(([c, v]) => <span key={c}>{money(v, c)}</span>) : "—"}</span> : <SkeletonText />} foot={data && <span>Consolidated {money(data.total, cur)}</span>} />
        <Tile small label="Week to date" value={data ? money(data.week_to_date, cur) : <SkeletonText />} />
        <Tile small label="Month to date" value={data ? money(data.month_to_date, cur) : <SkeletonText />} foot={data?.target_total && <span>Daily target {money(data.target_total, cur)} across branches</span>} />
        <Tile small label="Connected now" value={data ? `${data.presence.connections}` : <SkeletonText />} foot={data && <span>{data.presence.branches_online.length} branches · {data.presence.head_office_online} Head Office</span>} />
      </section>

      {data?.feeds && (
        <section className="brms-grid" aria-label="Feed flow" style={{ marginTop: -16 }}>
          <Tile small label={`Feeds produced · ${data.feeds.period}`} value={`${Math.round(data.feeds.produced).toLocaleString()} units`} foot={<span>made in-house at the Ruwa plant</span>} />
          <Tile small label="Feeds bought in" value={`${Math.round(data.feeds.bought).toLocaleString()} units`} foot={<span>{data.feeds.bought_share_pct}% of intake · {money(data.feeds.bought_value, cur)} at cost</span>} />
          <Tile small label="Distributed to branches" value={`${Math.round(data.feeds.distributed).toLocaleString()} units`} foot={<span>dispatched from the warehouse{data.feeds.top_categories[0] ? ` · most: ${data.feeds.top_categories[0].category}` : ""}</span>} />
          <Tile small label="Sold at branches" value={`${Math.round(data.feeds.sold).toLocaleString()} units`} foot={<span>{money(data.feeds.sold_value, cur)} · <Link href="/inventory">stock position</Link></span>} />
        </section>
      )}

      <section className="brms-two-col">
        <div className="brms-panel">
          <h3 className="brms-panel__title">Branch submissions · {fmtDate(date)}</h3>
          <p className="brms-panel__subtitle">Status of each branch for the selected reporting date. POS-fed branches show their running total until the day is closed.</p>
          <Table size="md">
            <TableHead>
              <TableRow>
                <TableHeader>Branch</TableHeader>
                <TableHeader>Status</TableHeader>
                <TableHeader>Submitted</TableHeader>
                <TableHeader style={{ textAlign: "right" }}>Daily revenue ({cur})</TableHeader>
                <TableHeader>Target</TableHeader>
                <TableHeader></TableHeader>
              </TableRow>
            </TableHead>
            <TableBody>
              {(data?.rows ?? []).map((r) => (
                <TableRow key={r.branch.id}>
                  <TableCell>
                    <span className={`brms-online-dot ${r.online ? "" : "brms-online-dot--off"}`} title={r.online ? "Branch user online" : "Branch offline"} />
                    <strong>{r.branch.name}</strong> <span className="brms-muted brms-mono">{r.branch.code}</span>
                    {r.branch.pos_enabled && <span className="brms-muted" style={{ fontSize: 11 }}> · POS</span>}
                  </TableCell>
                  <TableCell><StatusTag status={r.status} size="sm" /></TableCell>
                  <TableCell className="brms-muted">{r.submitted_at ? `${fmtDateTime(r.submitted_at)} · ${r.submitted_by}` : r.pos_live != null ? <span><span className="brms-pulse" />{r.pos_transactions} POS sales so far</span> : "—"}</TableCell>
                  <TableCell className="brms-amount">
                    {r.submission_id && r.status !== "draft" ? (
                      <>
                        {money(r.amount, cur)}
                        {Object.keys(r.by_currency).length > 1 && <div className="brms-muted" style={{ fontSize: 11 }}>{Object.entries(r.by_currency).map(([c, v]) => `${c} ${Number(v).toLocaleString("en-US")}`).join(" + ")}</div>}
                      </>
                    ) : r.pos_live != null ? (
                      <span className="brms-muted">{money(r.pos_live, cur)} live</span>
                    ) : (
                      <span className="brms-muted">—</span>
                    )}
                  </TableCell>
                  <TableCell style={{ minWidth: 110 }}>
                    {r.attainment != null ? (
                      <div title={`Target ${money(r.target, cur)}`}>
                        <ProgressBar label="Target attainment" hideLabel size="small" value={Math.min(r.attainment, 100)} max={100} status={r.attainment >= 100 ? "finished" : "active"} />
                        <span className="brms-muted" style={{ fontSize: 11 }}>{r.attainment.toFixed(0)}% of {money(r.target, cur)}</span>
                      </div>
                    ) : r.target ? <span className="brms-muted" style={{ fontSize: 11 }}>Target {money(r.target, cur)}</span> : <span className="brms-muted">—</span>}
                  </TableCell>
                  <TableCell>
                    {r.submission_id && r.status !== "draft" ? (
                      <Link href={`/submissions/${r.submission_id}`}>{!executive && r.status === "submitted" ? "Review" : "Open"}</Link>
                    ) : !isHQ && canSubmit ? (
                      <Link href={`/submissions/new?date=${date}`}>{r.pos_live != null ? "Close day" : "Submit"}</Link>
                    ) : r.pos_live != null && isHQ ? (
                      <Link href="/pos-demo">POS</Link>
                    ) : null}
                  </TableCell>
                </TableRow>
              ))}
              {data && (
                <TableRow>
                  <TableCell><strong>Total</strong></TableCell>
                  <TableCell className="brms-muted">{data.branches_reported} of {data.branches_total} submitted</TableCell>
                  <TableCell />
                  <TableCell className="brms-amount"><strong>{money(data.total, cur)}</strong>{num(data.pos_live_total) > 0 && <div className="brms-muted" style={{ fontSize: 11 }}>+ {money(data.pos_live_total, cur)} POS live</div>}</TableCell>
                  <TableCell colSpan={2} />
                </TableRow>
              )}
            </TableBody>
          </Table>
        </div>
        <div className="brms-panel">
          <h3 className="brms-panel__title">Branch comparison</h3>
          <p className="brms-panel__subtitle">Revenue per branch for {fmtDate(date)} in {cur} (POS running totals included).</p>
          <div className="brms-chart">{barData.length > 0 ? <BranchBarChart data={barData} currency={cur} /> : <p className="brms-muted">No submissions yet for this date.</p>}</div>
        </div>
      </section>

      <section className="brms-two-col">
        <div className="brms-panel">
          <h3 className="brms-panel__title">14-day trend</h3>
          <p className="brms-panel__subtitle">Daily totals submitted versus approved, ending {fmtDate(date)}.</p>
          <div className="brms-chart">{data && <TrendLineChart data={trendData} currency={cur} />}</div>
        </div>
        <LiveFeed />
      </section>
    </>
  );
}
