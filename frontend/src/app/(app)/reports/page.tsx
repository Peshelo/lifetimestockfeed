"use client";

import { useMemo, useState } from "react";
import useSWR from "swr";
import { Button, ContentSwitcher, DatePicker, DatePickerInput, InlineNotification, Select, SelectItem, SkeletonText, Switch, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Toggle } from "@carbon/react";
import { Download, Printer } from "@carbon/icons-react";
import { useAuth } from "@/lib/auth";
import { download, qs } from "@/lib/api";
import { fmtDate, isoToday, money, shiftDays, toIso } from "@/lib/format";
import type { Branch, Report } from "@/lib/types";
import { PageHeader } from "@/components/PageHeader";
import { Letterhead } from "@/components/Letterhead";
import { BranchBarChart, BreakdownDonut } from "@/components/Charts";
import { usePageContext } from "@/lib/pagecontext";
import { AiSummary } from "@/components/assistant/AiSummary";
import { ReportCentre } from "@/components/ReportCentre";
import { generateReport } from "@/lib/reports";

const GRANULARITIES = ["daily", "weekly", "monthly", "annual"] as const;

export default function ReportsPage() {
  const { isHQ } = useAuth();
  const [granularity, setGranularity] = useState<(typeof GRANULARITIES)[number]>("daily");
  const [from, setFrom] = useState(shiftDays(isoToday(), -29));
  const [to, setTo] = useState(isoToday());
  const [branch, setBranch] = useState("");
  const [approvedOnly, setApprovedOnly] = useState(false);
  const [exporting, setExporting] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  const { data: branches } = useSWR<Branch[]>(isHQ ? "/api/branches" : null);
  const params = { granularity, date_from: from, date_to: to, branch_id: branch, approved_only: approvedOnly };
  const { data, isLoading, error } = useSWR<Report>(`/api/reports${qs(params)}`);
  const cur = data?.currency ?? "USD";

  const pivot = useMemo(() => {
    if (!data) return { periods: [] as { label: string; start: string; cells: Record<string, number>; total: number; approved: number; tx: number; byCur: Record<string, number> }[], branches: [] as string[] };
    const names = Array.from(new Set(data.rows.map((r) => r.branch?.name ?? "All"))).sort();
    const map = new Map<string, { label: string; start: string; cells: Record<string, number>; total: number; approved: number; tx: number; byCur: Record<string, number> }>();
    for (const r of data.rows) {
      const p = map.get(r.period_start) ?? { label: r.period, start: r.period_start, cells: {}, total: 0, approved: 0, tx: 0, byCur: {} };
      const n = r.branch?.name ?? "All";
      p.cells[n] = (p.cells[n] ?? 0) + Number(r.amount);
      p.total += Number(r.amount);
      p.approved += Number(r.approved_amount);
      p.tx += r.transactions;
      for (const [c, v] of Object.entries(r.by_currency)) p.byCur[c] = (p.byCur[c] ?? 0) + Number(v);
      map.set(r.period_start, p);
    }
    return { periods: Array.from(map.values()).sort((a, b) => b.start.localeCompare(a.start)), branches: names };
  }, [data]);

  const byBranch = useMemo(() => {
    if (!data) return [];
    const agg = new Map<string, number>();
    for (const r of data.rows) agg.set(r.branch?.name ?? "All", (agg.get(r.branch?.name ?? "All") ?? 0) + Number(r.amount));
    return Array.from(agg.entries()).map(([group, value]) => ({ group, value })).sort((a, b) => b.value - a.value);
  }, [data]);
  const currencies = useMemo(() => (data ? data.by_currency.map((c) => c.group) : []), [data]);
  const pageSummary = data
    ? { granularity, date_from: data.date_from, date_to: data.date_to, currency: cur, approved_only: approvedOnly, grand_total: data.grand_total, grand_approved: data.grand_approved, grand_gross: data.grand_gross, grand_refunds: data.grand_refunds, transactions: data.grand_transactions, by_currency: data.by_currency, by_category: data.by_category.slice(0, 6), by_channel: data.by_channel.slice(0, 6), by_branch: byBranch, periods: pivot.periods.slice(0, 14).map((p) => ({ period: p.label, total: Math.round(p.total), approved: Math.round(p.approved), transactions: p.tx })) }
    : undefined;
  usePageContext({
    route: "/reports",
    title: `${granularity} revenue report`,
    description: data ? `${data.date_from} to ${data.date_to}` : undefined,
    summary: pageSummary,
    suggestions: ["Summarise this report for the board", "Which period was the weakest and why?", "Show this report as a chart by branch", "Export-ready commentary for this period"],
  });

  const doExport = async (format: "xlsx" | "csv" | "pdf") => {
    setExporting(format);
    setExportError(null);
    try {
      if (format === "pdf") {
        await generateReport("period", { granularity, date_from: from, date_to: to, branch_id: branch ? Number(branch) : null, approved_only: approvedOnly }, true);
        return;
      }
      await download(`/api/reports/export${qs({ ...params, format })}`, `revenue-report.${format}`);
    } catch (e) {
      setExportError(e instanceof Error ? e.message : "Export failed");
    } finally {
      setExporting(null);
    }
  };

  return (
    <>
      <Letterhead title={`Branch revenue report (${granularity})`} subtitle={data ? `${fmtDate(data.date_from)} to ${fmtDate(data.date_to)} · reporting currency ${cur}${approvedOnly ? " · approved figures only" : ""}` : undefined} />
      <PageHeader
        eyebrow={isHQ ? "Head Office" : "Branch"}
        title="Reports"
        meta={data && <span>{fmtDate(data.date_from)} to {fmtDate(data.date_to)} · {data.rows.length} rows · all figures in {cur} unless marked native · updates live</span>}
        actions={
          <>
            <Button kind="ghost" hasIconOnly iconDescription="Print page" renderIcon={Printer} onClick={() => window.print()} />
            <Button kind="tertiary" renderIcon={Download} onClick={() => doExport("xlsx")} disabled={!!exporting}>{exporting === "xlsx" ? "Preparing…" : "Excel"}</Button>
            <Button kind="tertiary" renderIcon={Download} onClick={() => doExport("csv")} disabled={!!exporting}>CSV</Button>
            <Button renderIcon={Download} onClick={() => doExport("pdf")} disabled={!!exporting}>{exporting === "pdf" ? "Generating report…" : "PDF report"}</Button>
          </>
        }
      />
      {exportError && <InlineNotification kind="error" title="Export failed" subtitle={exportError} lowContrast style={{ marginBottom: 16 }} />}
      {error && <InlineNotification kind="error" title="Could not load report" subtitle={String(error.message)} lowContrast style={{ marginBottom: 16 }} />}
      <AiSummary kind="reports" payload={pageSummary ?? null} title="Revi's read of this report" askPrompt="Write two paragraphs of board commentary for this report" />
      <ReportCentre defaults={{ granularity, date_from: from, date_to: to, branch_id: branch, approved_only: approvedOnly }} />

      <div className="brms-filters">
        <div style={{ minWidth: "24rem" }}>
          <span className="cds--label">Period</span>
          <ContentSwitcher selectedIndex={GRANULARITIES.indexOf(granularity)} onChange={({ index }) => setGranularity(GRANULARITIES[index ?? 0])} size="md">
            <Switch name="daily" text="Daily" /><Switch name="weekly" text="Weekly" /><Switch name="monthly" text="Monthly" /><Switch name="annual" text="Annual" />
          </ContentSwitcher>
        </div>
        <DatePicker datePickerType="range" dateFormat="d M Y" value={[new Date(`${from}T00:00:00`), new Date(`${to}T00:00:00`)]} onChange={(dates: Date[]) => { if (dates[0]) setFrom(toIso(dates[0])); if (dates[1]) setTo(toIso(dates[1])); }}>
          <DatePickerInput id="r-from" labelText="From" placeholder="dd mm yyyy" size="md" />
          <DatePickerInput id="r-to" labelText="To" placeholder="dd mm yyyy" size="md" />
        </DatePicker>
        {isHQ && (
          <Select id="r-branch" labelText="Branch" value={branch} onChange={(e) => setBranch(e.target.value)} size="md">
            <SelectItem value="" text="All branches" />
            {branches?.map((b) => <SelectItem key={b.id} value={String(b.id)} text={b.name} />)}
          </Select>
        )}
        <Toggle id="approved-only" labelText="Figures" labelA="All submissions" labelB="Approved only" toggled={approvedOnly} onToggle={(v: boolean) => setApprovedOnly(v)} size="sm" />
      </div>

      <section className="brms-grid">
        <div className="brms-tile"><div className="brms-tile__label">Net revenue</div><div className="brms-tile__value">{data ? money(data.grand_total, cur) : <SkeletonText heading />}</div><div className="brms-tile__foot">{data && `Gross ${money(data.grand_gross, cur)} · refunds ${money(data.grand_refunds, cur)}`}</div></div>
        <div className="brms-tile"><div className="brms-tile__label">Approved revenue</div><div className="brms-tile__value">{data ? money(data.grand_approved, cur) : <SkeletonText heading />}</div><div className="brms-tile__foot">{data && Number(data.grand_total) > 0 && `${((Number(data.grand_approved) / Number(data.grand_total)) * 100).toFixed(0)}% of submitted`}</div></div>
        <div className="brms-tile"><div className="brms-tile__label">Transactions</div><div className="brms-tile__value">{data ? data.grand_transactions.toLocaleString() : <SkeletonText heading />}</div><div className="brms-tile__foot">{data && data.grand_transactions > 0 && `Average ticket ${money(Number(data.grand_total) / data.grand_transactions, cur)}`}</div></div>
        <div className="brms-tile"><div className="brms-tile__label">Currency mix</div><div className="brms-tile__value brms-tile__value--sm" style={{ display: "grid", gap: 2 }}>{data ? data.by_currency.map((c) => <span key={c.group} style={{ fontSize: 15 }}>{c.group} {c.share.toFixed(1)}% <span className="brms-muted" style={{ fontSize: 12 }}>({money(c.native, c.group)} native)</span></span>) : <SkeletonText />}</div></div>
      </section>

      <section className="brms-two-col">
        <div className="brms-panel">
          <h3 className="brms-panel__title">Revenue by branch</h3>
          <div className="brms-chart">{data && byBranch.length > 0 ? <BranchBarChart data={byBranch} currency={cur} /> : <p className="brms-muted">No data for this selection.</p>}</div>
        </div>
        <div className="brms-panel" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
          {data && data.by_category.length > 0 ? (
            <>
              <BreakdownDonut data={data.by_category} title="By category" currency={cur} />
              <BreakdownDonut data={data.by_channel} title="By payment channel" currency={cur} />
            </>
          ) : <p className="brms-muted">No breakdown available.</p>}
        </div>
      </section>

      <div className="brms-table-wrap" style={{ border: "1px solid #e0e0e0" }}>
        <Table size="md">
          <TableHead>
            <TableRow>
              <TableHeader>{granularity === "daily" ? "Date" : "Period"}</TableHeader>
              {pivot.branches.map((b) => <TableHeader key={b} style={{ textAlign: "right" }}>{b}</TableHeader>)}
              {currencies.map((c) => <TableHeader key={c} style={{ textAlign: "right" }}>{c} native</TableHeader>)}
              <TableHeader style={{ textAlign: "right" }}>Txns</TableHeader>
              <TableHeader style={{ textAlign: "right" }}>Total {cur}</TableHeader>
              <TableHeader style={{ textAlign: "right" }}>Approved</TableHeader>
            </TableRow>
          </TableHead>
          <TableBody>
            {isLoading && !data && <TableRow><TableCell colSpan={4}><SkeletonText paragraph lineCount={4} /></TableCell></TableRow>}
            {pivot.periods.length === 0 && data && <TableRow><TableCell colSpan={4 + pivot.branches.length + currencies.length} className="brms-muted">No submissions in this range.</TableCell></TableRow>}
            {pivot.periods.map((p) => (
              <TableRow key={p.start}>
                <TableCell>{p.label}</TableCell>
                {pivot.branches.map((b) => <TableCell key={b} className="brms-amount">{p.cells[b] != null ? money(p.cells[b], cur) : <span className="brms-muted">—</span>}</TableCell>)}
                {currencies.map((c) => <TableCell key={c} className="brms-amount brms-muted">{p.byCur[c] ? Number(p.byCur[c]).toLocaleString("en-US", { minimumFractionDigits: 2 }) : "—"}</TableCell>)}
                <TableCell className="brms-amount brms-muted">{p.tx || "—"}</TableCell>
                <TableCell className="brms-amount"><strong>{money(p.total, cur)}</strong></TableCell>
                <TableCell className="brms-amount brms-muted">{money(p.approved, cur)}</TableCell>
              </TableRow>
            ))}
            {data && pivot.periods.length > 0 && (
              <TableRow>
                <TableCell><strong>Grand total</strong></TableCell>
                {pivot.branches.map((b) => <TableCell key={b} className="brms-amount"><strong>{money(pivot.periods.reduce((a, p) => a + (p.cells[b] ?? 0), 0), cur)}</strong></TableCell>)}
                {currencies.map((c) => <TableCell key={c} className="brms-amount"><strong>{data.by_currency.find((x) => x.group === c)?.native.toLocaleString("en-US", { minimumFractionDigits: 2 })}</strong></TableCell>)}
                <TableCell className="brms-amount"><strong>{data.grand_transactions.toLocaleString()}</strong></TableCell>
                <TableCell className="brms-amount"><strong>{money(data.grand_total, cur)}</strong></TableCell>
                <TableCell className="brms-amount"><strong>{money(data.grand_approved, cur)}</strong></TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>
    </>
  );
}
