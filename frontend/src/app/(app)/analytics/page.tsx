"use client";

import { useState } from "react";
import useSWR from "swr";
import { Button, DatePicker, DatePickerInput, InlineNotification, Select, SelectItem, SkeletonText, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Tag, TextArea, Tile } from "@carbon/react";
import { Download, DocumentPdf, MachineLearningModel, Printer, Renew, Send } from "@carbon/icons-react";
import { generateReport } from "@/lib/reports";
import { useAuth } from "@/lib/auth";
import { api, download, qs } from "@/lib/api";
import { fmtDate, isoToday, money, toIso } from "@/lib/format";
import type { Branch, Metrics, Narrative } from "@/lib/types";
import { PageHeader } from "@/components/PageHeader";
import { Letterhead } from "@/components/Letterhead";
import { Markdown } from "@/components/Markdown";
import { BacktestChart, ForecastChart } from "@/components/Charts";
import { usePageContext } from "@/lib/pagecontext";
import { ForecastInsight } from "@/components/assistant/ForecastInsight";
import { ScenarioLab, type Levers } from "@/components/assistant/ScenarioLab";
import { SupplyInsights } from "@/components/SupplyInsights";

function Delta({ v, suffix = "%" }: { v: number | null | undefined; suffix?: string }) {
  if (v == null) return <span className="brms-muted">—</span>;
  return <span className={`brms-delta ${v < 0 ? "brms-delta--down" : "brms-delta--up"}`}>{v > 0 ? "+" : ""}{v.toFixed(1)}{suffix}</span>;
}

function KPI({ label, value, foot }: { label: string; value: React.ReactNode; foot?: React.ReactNode }) {
  return (
    <div className="brms-tile">
      <div className="brms-tile__label">{label}</div>
      <div className="brms-tile__value brms-tile__value--sm">{value}</div>
      {foot && <div className="brms-tile__foot">{foot}</div>}
    </div>
  );
}

export default function AnalyticsPage() {
  const { isHQ } = useAuth();
  const [branch, setBranch] = useState("");
  const [asOf, setAsOf] = useState(isoToday());
  const { data: branches } = useSWR<Branch[]>(isHQ ? "/api/branches" : null);
  const key = `/api/analytics/overview${qs({ branch_id: branch, as_of: asOf })}`;
  const { data: m, error, isLoading } = useSWR<Metrics>(key);
  const { data: aiStatus } = useSWR<{ ai_enabled: boolean; model: string | null }>("/api/analytics/status");

  const [brief, setBrief] = useState<Narrative | null>(null);
  const [briefBusy, setBriefBusy] = useState(false);
  const [briefErr, setBriefErr] = useState<string | null>(null);
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState<Narrative | null>(null);
  const [askBusy, setAskBusy] = useState(false);
  const [scenarioReq, setScenarioReq] = useState<{ levers: Levers; label?: string } | null>(null);
  const [pdfBusy, setPdfBusy] = useState(false);
  const makePdf = async () => {
    setPdfBusy(true);
    setBriefErr(null);
    try {
      if (isHQ && !branch) await generateReport("board", { month: asOf.slice(0, 7), as_of: asOf }, true);
      else await generateReport("branch", { branch_id: branch ? Number(branch) : null, as_of: asOf }, true);
    } catch (e) {
      setBriefErr(e instanceof Error ? e.message : "Report failed");
    } finally {
      setPdfBusy(false);
    }
  };

  const getBrief = async (regenerate: boolean) => {
    setBriefBusy(true);
    setBriefErr(null);
    try {
      setBrief(await api<Narrative>("/api/analytics/brief", { method: "POST", body: { branch_id: branch ? Number(branch) : null, as_of: asOf, regenerate } }));
    } catch (e) {
      setBriefErr(e instanceof Error ? e.message : "Failed");
    } finally {
      setBriefBusy(false);
    }
  };
  const ask = async () => {
    if (question.trim().length < 3) return;
    setAskBusy(true);
    setBriefErr(null);
    try {
      setAnswer(await api<Narrative>("/api/analytics/ask", { method: "POST", body: { question, branch_id: branch ? Number(branch) : null, as_of: asOf } }));
    } catch (e) {
      setBriefErr(e instanceof Error ? e.message : "Failed");
    } finally {
      setAskBusy(false);
    }
  };

  const cur = m?.currency ?? "USD";
  const h = m?.headline ?? {};
  const p = m?.periods ?? {};
  const mp = m?.month_projection ?? {};
  const fc = m?.forecast;
  const bt = fc?.backtest ?? {};
  const c = m?.compliance ?? {};
  const conc = m?.concentration ?? {};
  const integ = m?.integrity ?? {};
  usePageContext({
    route: "/analytics",
    title: `Analytics · ${m?.scope ?? "all branches"}`,
    description: `${m?.window_days ?? ""}-day window as of ${asOf}`,
    summary: m
      ? { as_of: m.as_of, scope: m.scope, currency: cur, headline: h, periods: p, month_projection: mp, concentration: conc, compliance: c, forecast: { trend_pct_per_week: fc?.trend_pct_per_week, next_7_days_point: fc?.next_7_days_point, backtest_mape: bt.mape_pct, skill_vs_naive: bt.skill_vs_naive_pct }, top_branches: m.branches.slice(0, 5).map((b) => ({ branch: b.branch, code: b.code, total: b.total, share_pct: b.share_pct, growth_28d_pct: b.growth_28d_pct, target_attainment_pct: b.target_attainment_pct })), anomalies: m.anomalies.slice(0, 5), fx_rate_moves: m.fx.rate_moves }
      : undefined,
    suggestions: ["Explain the month-end projection and its risks", "Which branch is most volatile and why?", "How much of the ZWG growth is just the exchange rate?", "What if we open a new branch at 2,000 a day?"],
  });

  return (
    <>
      <Letterhead title={`Revenue analytics · ${m?.scope ?? ""}`} subtitle={m ? `As of ${fmtDate(m.as_of)} · ${m.window_days}-day window · ${cur}` : undefined} />
      <PageHeader
        eyebrow={isHQ ? "Head Office · financial analysis" : "Branch analysis"}
        title="Analytics and projections"
        meta={m && <><span>{m.scope}</span><span>{m.window_days}-day window from {fmtDate(m.window_start)}</span><span>{m.submissions_in_window} returns analysed</span>{aiStatus?.ai_enabled ? <Tag type="purple" size="sm" renderIcon={MachineLearningModel}>AI analyst · {aiStatus.model}</Tag> : <Tag type="gray" size="sm">AI narrative not configured</Tag>}</>}
        actions={
          <>
            {isHQ && (
              <Select id="a-branch" labelText="Scope" value={branch} onChange={(e) => { setBranch(e.target.value); setBrief(null); setAnswer(null); }} size="md" inline>
                <SelectItem value="" text="All branches" />
                {branches?.map((b) => <SelectItem key={b.id} value={String(b.id)} text={b.name} />)}
              </Select>
            )}
            <DatePicker datePickerType="single" dateFormat="d M Y" value={new Date(`${asOf}T00:00:00`)} maxDate={new Date(`${isoToday()}T23:59:59`)} onChange={(d: Date[]) => { if (d[0]) { setAsOf(toIso(d[0])); setBrief(null); setAnswer(null); } }}>
              <DatePickerInput id="a-date" labelText="" hideLabel placeholder="As of" size="md" />
            </DatePicker>
            <Button kind="ghost" hasIconOnly iconDescription="Print page" renderIcon={Printer} onClick={() => window.print()} />
            <Button kind="tertiary" renderIcon={Download} onClick={() => download(`/api/analytics/brief/export${qs({ branch_id: branch, as_of: asOf })}`, "analyst-brief.pdf")}>Brief PDF</Button>
            <Button renderIcon={DocumentPdf} onClick={makePdf} disabled={pdfBusy}>{pdfBusy ? "Generating…" : isHQ && !branch ? "Board pack PDF" : "Branch report PDF"}</Button>
          </>
        }
      />
      {error && <InlineNotification kind="error" title="Could not compute analytics" subtitle={String(error.message)} lowContrast style={{ marginBottom: 16 }} />}
      {isLoading && !m && <SkeletonText paragraph lineCount={6} />}

      {m && m.submissions_in_window === 0 && <InlineNotification kind="info" title="No submissions in the analysis window" subtitle="Import historic figures or wait for branches to report." lowContrast hideCloseButton style={{ maxWidth: "none" }} />}

      {m && m.submissions_in_window > 0 && (
        <>
          <section className="brms-grid">
            <KPI label={`Window total (${m.window_days} days)`} value={money(h.window_total, cur)} foot={<><Delta v={h.window_change_pct} /> vs prior {m.window_days} days · avg {money(h.avg_per_day, cur)}/day</>} />
            <KPI label="Last 7 days" value={money(p.last_7_days, cur)} foot={<><Delta v={p.wow_change_pct} /> week on week · prior {money(p.previous_7_days, cur)}</>} />
            <KPI label="Month to date" value={money(p.month_to_date, cur)} foot={<><Delta v={p.mtd_vs_prior_month_pct} /> vs prior month same {p.days_elapsed} days</>} />
            <KPI label={`Projected ${mp.month ?? "month end"}`} value={mp.projected_month_end != null ? money(mp.projected_month_end, cur) : "—"} foot={mp.low80 != null && <>80% interval {money(mp.low80, cur)} to {money(mp.high80, cur)}{mp.projected_target_attainment_pct != null && <> · {mp.projected_target_attainment_pct}% of target</>}</>} />
            <KPI label="Refund rate" value={h.refund_rate_pct != null ? `${h.refund_rate_pct}%` : "—"} foot={<>Refunds {money(h.refunds, cur)} on gross {money(h.gross, cur)}</>} />
            <KPI label="Average ticket" value={h.avg_ticket != null ? money(h.avg_ticket, cur) : "—"} foot={<>{(h.transactions ?? 0).toLocaleString()} transactions{h.revenue_per_customer ? ` · ${money(h.revenue_per_customer, cur)} per customer` : ""}</>} />
            <KPI label="Reporting compliance" value={c.coverage_pct != null ? `${c.coverage_pct}%` : "—"} foot={<>{c.received_returns} of {c.expected_returns} returns · {c.on_time_pct}% on time · approval lag {c.median_approval_lag_h ?? "—"} h median</>} />
            <KPI label="Concentration (HHI)" value={conc.hhi ?? "—"} foot={<>{conc.hhi_band} · {conc.top_branch} {conc.top_branch_share_pct}% · {conc.branches_for_80pct} branches make 80%</>} />
          </section>

          <section className="brms-two-col">
            <div className="brms-panel">
              <h3 className="brms-panel__title">Forecast · next {fc?.horizon_days} days <span className="brms-muted" style={{ fontWeight: 400, fontSize: 12 }}>{fc?.method}</span></h3>
              <p className="brms-panel__subtitle">
                Trend {fc?.trend_pct_per_week != null ? `${fc.trend_pct_per_week > 0 ? "+" : ""}${fc.trend_pct_per_week}% per week` : "n/a"} · next 7 days {money(fc?.next_7_days_point, cur)} (<Delta v={fc?.next_7_days_vs_last_7_pct} /> vs last 7) · residual σ {money(fc?.sigma, cur)} · seasonal index {fc?.seasonal_index && Object.entries(fc.seasonal_index).map(([d, v]) => `${d} ${v}`).join(", ")}
              </p>
              <div className="brms-chart">{fc?.ok && fc.history && fc.forecast ? <ForecastChart history={fc.history} forecast={fc.forecast} currency={cur} /> : <p className="brms-muted">{fc?.reason ?? "Not enough history to forecast."}</p>}</div>
              {fc?.ok && <ForecastInsight branchId={branch} asOf={asOf} onRunScenario={(s) => { setScenarioReq(s); window.setTimeout(() => document.getElementById("scenario-lab")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50); }} />}
            </div>
            <div className="brms-panel">
              <h3 className="brms-panel__title">Model validation · {bt.holdout_days ?? 14}-day hold-out</h3>
              <p className="brms-panel__subtitle">Trained on all but the last {bt.holdout_days ?? 14} days, then compared with what actually happened.</p>
              {bt.ok ? (
                <>
                  <div className="brms-steps" style={{ margin: "0 0 12px" }}>
                    <div><strong>MAPE</strong>{bt.mape_pct}%</div>
                    <div><strong>Seasonal naive</strong>{bt.naive_mape_pct}%</div>
                    <div><strong>Skill vs naive</strong><Delta v={bt.skill_vs_naive_pct} /></div>
                    <div><strong>80% band coverage</strong>{bt.interval_coverage_pct}%</div>
                  </div>
                  <BacktestChart points={bt.points ?? []} currency={cur} height="220px" />
                  <p className="brms-muted" style={{ fontSize: 12, marginTop: 8 }}>Simple run-rate for the month: {money(mp.simple_run_rate, cur)} · prior month {money(mp.prior_month_full, cur)} (<Delta v={mp.projected_vs_prior_month_pct} /> projected). {String(m.data_quality?.note ?? "")} Imputed branch-days in training: {String(m.data_quality?.imputed_branch_days_in_training ?? 0)}.</p>
                </>
              ) : <p className="brms-muted">{bt.reason ?? "Backtest unavailable."}</p>}
            </div>
          </section>

          <section className="brms-two-col">
            <div className="brms-panel">
              <h3 className="brms-panel__title"><span><MachineLearningModel size={16} style={{ verticalAlign: "-2px", marginRight: 6 }} />Analyst brief</span>
                <span style={{ display: "flex", gap: 8 }}>
                  {brief && <Button kind="ghost" size="sm" renderIcon={Renew} onClick={() => getBrief(true)} disabled={briefBusy}>Regenerate</Button>}
                  {!brief && <Button size="sm" onClick={() => getBrief(false)} disabled={briefBusy}>{briefBusy ? "Analysing…" : "Generate brief"}</Button>}
                </span>
              </h3>
              <p className="brms-panel__subtitle">{aiStatus?.ai_enabled ? `The model receives only the aggregated metrics on this page and writes a CFO brief: performance, branch analysis, anomalies, currency exposure, projection and recommendations. Briefs are cached per day and scope.` : "Set BRMS_OPENAI_API_KEY on the server to enable the narrative. A statistical summary is shown instead."}</p>
              {briefErr && <InlineNotification kind="error" title={briefErr} lowContrast onCloseButtonClick={() => setBriefErr(null)} style={{ maxWidth: "none" }} />}
              {briefBusy && !brief && <SkeletonText paragraph lineCount={8} />}
              {brief && (
                <>
                  <Markdown>{brief.narrative}</Markdown>
                  <p className="brms-muted" style={{ fontSize: 12 }}>{brief.model ? `Generated by ${brief.model}` : "Statistical summary"} · {new Date(brief.generated_at).toLocaleString("en-GB")}{brief.cached ? " · cached" : ""}. Analysis support, not audited fact: verify anomalies against source records.</p>
                </>
              )}
            </div>
            <div className="brms-panel">
              <h3 className="brms-panel__title">Ask the analyst</h3>
              <p className="brms-panel__subtitle">Questions are answered from the same metrics pack, e.g. &quot;Which branch is most volatile and why?&quot;, &quot;Are we on track for target this month?&quot;, &quot;How much of the ZWG growth is just the exchange rate?&quot;</p>
              <TextArea id="question" labelText="" hideLabel value={question} onChange={(e) => setQuestion(e.target.value)} rows={3} placeholder="Type a question for the financial analyst" disabled={!aiStatus?.ai_enabled} />
              <div style={{ marginTop: 8 }}><Button size="sm" renderIcon={Send} onClick={ask} disabled={askBusy || !aiStatus?.ai_enabled || question.trim().length < 3}>{askBusy ? "Thinking…" : "Ask"}</Button></div>
              {askBusy && <SkeletonText paragraph lineCount={4} />}
              {answer && <div style={{ marginTop: 16 }}><Markdown>{answer.narrative}</Markdown><p className="brms-muted" style={{ fontSize: 12 }}>{answer.model} · {new Date(answer.generated_at).toLocaleString("en-GB")}</p></div>}
            </div>
          </section>

          <div id="scenario-lab">
            <ScenarioLab branchId={branch ? Number(branch) : null} requested={scenarioReq} />
          </div>

          <section className="brms-panel brms-panel--bordered">
            <h3 className="brms-panel__title">Branch league table</h3>
            <p className="brms-panel__subtitle">Ranked by net revenue in the window. Growth compares the last 28 days with the 28 before. CV is the coefficient of variation of daily revenue (higher = less predictable).</p>
            <div className="brms-table-wrap">
              <Table size="sm" className="brms-league">
                <TableHead>
                  <TableRow>
                    <TableHeader>#</TableHeader><TableHeader>Branch</TableHeader><TableHeader style={{ textAlign: "right" }}>Total {cur}</TableHeader><TableHeader style={{ textAlign: "right" }}>Share</TableHeader><TableHeader style={{ textAlign: "right" }}>Avg/day</TableHeader>
                    <TableHeader style={{ textAlign: "right" }}>28d growth</TableHeader><TableHeader style={{ textAlign: "right" }}>CV</TableHeader><TableHeader style={{ textAlign: "right" }}>Target</TableHeader><TableHeader style={{ textAlign: "right" }}>Avg ticket</TableHeader>
                    <TableHeader style={{ textAlign: "right" }}>Refunds</TableHeader><TableHeader style={{ textAlign: "right" }}>Coverage</TableHeader><TableHeader style={{ textAlign: "right" }}>On time</TableHeader><TableHeader style={{ textAlign: "right" }}>Approval lag</TableHeader><TableHeader style={{ textAlign: "right" }}>Amended</TableHeader><TableHeader style={{ textAlign: "right" }}>POS</TableHeader>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {m.branches.map((b) => (
                    <TableRow key={b.branch_id}>
                      <TableCell>{b.rank}</TableCell>
                      <TableCell><strong>{b.branch}</strong> <span className="brms-muted brms-mono">{b.code}</span>{b.note && <div className="brms-muted" style={{ fontSize: 11 }}>{b.note}</div>}</TableCell>
                      <TableCell className="brms-amount">{money(b.total, cur)}</TableCell>
                      <TableCell className="brms-amount">{b.share_pct}%</TableCell>
                      <TableCell className="brms-amount">{b.avg_per_day != null ? money(b.avg_per_day, cur) : "—"}</TableCell>
                      <TableCell className="brms-amount"><Delta v={b.growth_28d_pct} /></TableCell>
                      <TableCell className="brms-amount">{b.volatility_cv_pct != null ? `${b.volatility_cv_pct}%` : "—"}</TableCell>
                      <TableCell className="brms-amount">{b.target_attainment_pct != null ? <span className={b.target_attainment_pct >= 100 ? "brms-delta--up" : b.target_attainment_pct < 90 ? "brms-delta--down" : ""}>{b.target_attainment_pct}%</span> : "—"}</TableCell>
                      <TableCell className="brms-amount">{b.avg_ticket != null ? money(b.avg_ticket, cur) : "—"}</TableCell>
                      <TableCell className="brms-amount">{b.refund_rate_pct != null ? `${b.refund_rate_pct}%` : "—"}</TableCell>
                      <TableCell className="brms-amount">{b.coverage_pct}%</TableCell>
                      <TableCell className="brms-amount">{b.on_time_pct != null ? `${b.on_time_pct}%` : "—"}</TableCell>
                      <TableCell className="brms-amount">{b.avg_approval_lag_h != null ? `${b.avg_approval_lag_h} h` : "—"}</TableCell>
                      <TableCell className="brms-amount">{b.amendment_rate_pct != null ? `${b.amendment_rate_pct}%` : "—"}</TableCell>
                      <TableCell className="brms-amount">{b.pos_share_pct != null ? `${b.pos_share_pct}%` : "—"}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </section>

          <SupplyInsights branchId={branch} currency={cur} />

          <section className="brms-two-col brms-two-col--even">
            <div className="brms-panel">
              <h3 className="brms-panel__title">Anomalies · last 28 days</h3>
              <p className="brms-panel__subtitle">Robust z-score of each branch-day against that branch&apos;s same-weekday history (median and MAD). |z| ≥ 3 is flagged. Treat as leads for verification.</p>
              {m.anomalies.length === 0 ? <p className="brms-muted">No anomalies flagged.</p> : (
                <Table size="sm">
                  <TableHead><TableRow><TableHeader>Branch</TableHeader><TableHeader>Date</TableHeader><TableHeader style={{ textAlign: "right" }}>Actual</TableHeader><TableHeader style={{ textAlign: "right" }}>Expected</TableHeader><TableHeader style={{ textAlign: "right" }}>Deviation</TableHeader><TableHeader style={{ textAlign: "right" }}>z</TableHeader></TableRow></TableHead>
                  <TableBody>
                    {m.anomalies.map((a) => (
                      <TableRow key={`${a.branch_id}-${a.date}`}>
                        <TableCell><strong>{a.branch}</strong></TableCell><TableCell>{fmtDate(a.date)} <span className="brms-muted">{a.weekday}</span></TableCell>
                        <TableCell className="brms-amount">{money(a.amount, cur)}</TableCell><TableCell className="brms-amount brms-muted">{money(a.expected, cur)}</TableCell>
                        <TableCell className="brms-amount"><Delta v={a.deviation_pct} /></TableCell><TableCell className="brms-amount"><Tag size="sm" type={a.direction === "spike" ? "magenta" : "red"}>{a.robust_z > 0 ? "+" : ""}{a.robust_z}</Tag></TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
              <h3 className="brms-panel__title" style={{ marginTop: 16 }}>Integrity indicators</h3>
              <div className="brms-steps" style={{ margin: 0 }}>
                <div><strong>Round-hundred totals</strong>{integ.round_hundreds_pct}%</div>
                <div><strong>Amended returns</strong>{integ.amendment_rate_pct}%</div>
                <div><strong>POS-sourced</strong>{integ.pos_sourced_pct}%</div>
                <div><strong>Imported</strong>{integ.imported_pct}%</div>
                <div><strong>Queried / returned</strong>{c.queried_or_returned}</div>
                <div><strong>Awaiting review</strong>{c.awaiting_review}</div>
              </div>
            </div>
            <div className="brms-panel">
              <h3 className="brms-panel__title">Currency exposure</h3>
              <p className="brms-panel__subtitle">Share of revenue by currency and how the exchange rate moved across the window. Growth in local currency can be rate-driven rather than volume-driven.</p>
              <Table size="sm">
                <TableHead><TableRow><TableHeader>Currency</TableHeader><TableHeader style={{ textAlign: "right" }}>Native total</TableHeader><TableHeader style={{ textAlign: "right" }}>In {cur}</TableHeader><TableHeader style={{ textAlign: "right" }}>Share</TableHeader><TableHeader style={{ textAlign: "right" }}>Avg rate used</TableHeader></TableRow></TableHead>
                <TableBody>
                  {m.fx.currencies.map((f) => (
                    <TableRow key={f.currency}><TableCell className="brms-mono">{f.currency}</TableCell><TableCell className="brms-amount">{money(f.native_total, f.currency)}</TableCell><TableCell className="brms-amount">{money(f.reporting_total, cur)}</TableCell><TableCell className="brms-amount">{f.share_pct}%</TableCell><TableCell className="brms-amount brms-muted">{f.avg_rate_used}</TableCell></TableRow>
                  ))}
                </TableBody>
              </Table>
              {m.fx.rate_moves && Object.entries(m.fx.rate_moves).map(([ccy, r]: [string, any]) => (
                <Tile key={ccy} style={{ marginTop: 12 }}>
                  <strong>{ccy}</strong>: {r.from} → {r.to} per {cur} ({fmtDate(r.from_date)} to {fmtDate(r.to_date)}), local depreciation <Delta v={r.local_depreciation_pct} />.
                  Second half vs first half of window: native growth <Delta v={r.native_growth_h2_vs_h1_pct} />, in {cur} <Delta v={r.reporting_growth_h2_vs_h1_pct} />.
                </Tile>
              ))}
              <h3 className="brms-panel__title" style={{ marginTop: 16 }}>Mix shift</h3>
              <div className="brms-two-col--even" style={{ display: "grid", gap: 16 }}>
                {(["category", "channel"] as const).map((k) => (
                  <Table key={k} size="sm">
                    <TableHead><TableRow><TableHeader>{k === "category" ? "Category" : "Channel"}</TableHeader><TableHeader style={{ textAlign: "right" }}>Share</TableHeader><TableHeader style={{ textAlign: "right" }}>Shift</TableHeader></TableRow></TableHead>
                    <TableBody>
                      {(m.mix[k] ?? []).slice(0, 6).map((r) => (
                        <TableRow key={r.group}><TableCell>{r.group}</TableCell><TableCell className="brms-amount">{r.share_pct}%</TableCell><TableCell className="brms-amount"><Delta v={r.shift_pp} suffix=" pp" /></TableCell></TableRow>
                      ))}
                    </TableBody>
                  </Table>
                ))}
              </div>
            </div>
          </section>
        </>
      )}
    </>
  );
}
