"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import useSWR from "swr";
import { Button, Select, SelectItem, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Tag } from "@carbon/react";
import { DocumentPdf } from "@carbon/icons-react";
import { qs } from "@/lib/api";
import { money } from "@/lib/format";
import { generateReport } from "@/lib/reports";
import type { CustomerInsights, FeedFlow, ProductPerformance, QuotationAnalytics, ReplenishmentPlan } from "@/lib/inventory-types";
import { shiftDays, isoToday } from "@/lib/format";
import { StackedBars } from "@/components/Charts";
import { STOCK_STATUS_LABEL, STOCK_STATUS_TAG } from "@/lib/inventory-types";
import { BranchBarChart, BreakdownDonut } from "@/components/Charts";
import { AiSummary } from "@/components/assistant/AiSummary";

/** Product, supply and customer analytics block shared by the analytics page. */
export function SupplyInsights({ branchId, currency }: { branchId: string; currency: string }) {
  const [days, setDays] = useState("90");
  const { data: perf } = useSWR<ProductPerformance>(`/api/inventory/performance${qs({ branch_id: branchId, days })}`);
  const { data: plan } = useSWR<ReplenishmentPlan>(`/api/inventory/replenishment${qs({ branch_id: branchId })}`);
  const { data: ci } = useSWR<CustomerInsights>(`/api/customers/insights${qs({ branch_id: branchId, days })}`);
  const { data: flow } = useSWR<FeedFlow>(`/api/inventory/flow${qs({ date_from: shiftDays(isoToday(), -(Number(days) - 1)), date_to: isoToday() })}`);
  const { data: quotes } = useSWR<QuotationAnalytics>(`/api/quotations/analytics${qs({ branch_id: branchId, days })}`);
  const [pdfBusy, setPdfBusy] = useState(false);
  const heat = useMemo(() => {
    if (!perf) return { branches: [] as string[], products: [] as { product: string; cells: Record<string, { units: number; index: number }> }[] };
    const branches = Array.from(new Set(perf.matrix.map((m) => m.branch)));
    const top = perf.products.slice(0, 12).map((p) => p.product);
    const products = top.map((product) => ({ product, cells: Object.fromEntries(perf.matrix.filter((m) => m.product === product).map((m) => [m.branch, { units: m.units, index: m.affinity_index }])) }));
    return { branches, products };
  }, [perf]);
  const ctx = perf && plan && ci ? { feed_flow: flow ? { ...flow.totals, by_category: flow.by_category.slice(0, 6) } : undefined, quotations: quotes ? { quotes: quotes.quotes, conversion_pct: quotes.conversion_pct, value_lost_stock: quotes.value_lost_stock, most_requested_not_bought: quotes.most_requested_not_bought.slice(0, 5), decline_reasons: quotes.decline_reasons.slice(0, 4) } : undefined, window_days: perf.window_days, total_revenue: perf.total_revenue, top_products: perf.products.slice(0, 8), category_mix: perf.category_mix, leaders: perf.product_leaders.slice(0, 8), stockouts: perf.stockouts.slice(0, 6), lost_revenue: perf.lost_revenue, slow_movers: perf.slow_movers.slice(0, 5), replenishment: plan.summary, urgent: plan.rows.filter((r) => ["stockout", "shortage"].includes(r.status)).slice(0, 8).map((r) => ({ branch: r.branch, product: r.product, on_hand: r.on_hand, suggested: r.suggested_dispatch })), customers: { segments: ci.segments, repeat_rate_pct: ci.repeat_rate_pct, identified_share_pct: ci.identified_share_pct, at_risk: ci.at_risk.length } } : null;
  const heatColor = (idx: number) => (idx >= 1.5 ? "#0f62fe" : idx >= 1.15 ? "#78a9ff" : idx >= 0.85 ? "#e5f0ff" : idx > 0 ? "#fff1f1" : "transparent");
  const heatText = (idx: number) => (idx >= 1.5 ? "#fff" : "#161616");

  return (
    <>
      <section className="brms-panel brms-panel--bordered">
        <h3 className="brms-panel__title"><span>Products, supply and customers</span>
          <span style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <Select id="si-days" labelText="" hideLabel inline size="sm" value={days} onChange={(e) => setDays(e.target.value)}><SelectItem value="28" text="28 days" /><SelectItem value="90" text="90 days" /><SelectItem value="180" text="180 days" /></Select>
            <Button kind="tertiary" size="sm" renderIcon={DocumentPdf} disabled={pdfBusy} onClick={async () => { setPdfBusy(true); try { await generateReport("supply", { branch_id: branchId ? Number(branchId) : null, days: Number(days) }, true); } finally { setPdfBusy(false); } }}>{pdfBusy ? "Generating…" : "Supply report PDF"}</Button>
            <Button kind="ghost" size="sm" as={Link} href="/inventory?tab=replenishment">Open replenishment</Button>
          </span>
        </h3>
        <p className="brms-panel__subtitle">What sells where, who buys it, and whether each branch is supplied in line with its demand. Demand includes requests branches could not meet, so chronic stock-outs do not look like weak demand.</p>
        <AiSummary kind="products" payload={ctx} title="Revi's product and supply read" askPrompt="Which branches need more of which products, and where are we oversupplying?" />
        {perf && plan && (
          <div className="brms-kpistrip">
            <div><strong>Product revenue ({perf.window_days} d)</strong><span>{money(perf.total_revenue, currency)}</span><small>{perf.total_units.toLocaleString()} units</small></div>
            <div><strong>Best seller</strong><span style={{ fontSize: 15 }}>{perf.products[0]?.product ?? "—"}</span><small>{perf.products[0] ? `${perf.products[0].share_pct}% of product revenue` : ""}</small></div>
            <div className={perf.lost_revenue ? "is-bad" : "is-good"}><strong>Lost to stock-outs</strong><span>{money(perf.lost_revenue, currency)}</span><small>{perf.stockouts.reduce((a, s) => a + s.events, 0)} recorded requests</small></div>
            <div className={plan.summary.stockout || plan.summary.shortage ? "is-warn" : "is-good"}><strong>Lines short now</strong><span>{(plan.summary.stockout ?? 0) + (plan.summary.shortage ?? 0)}</span><small>{plan.summary.units_to_dispatch?.toLocaleString()} units to dispatch</small></div>
            <div><strong>Oversupplied</strong><span>{plan.summary.oversupply ?? 0}</span><small>{money(plan.summary.excess_value ?? 0, currency)} excess</small></div>
            {ci && <div><strong>Company share</strong><span>{ci.segments.find((s) => s.segment === "company")?.share_pct ?? 0}%</span><small>{ci.repeat_rate_pct}% repeat · {ci.identified_share_pct}% identified</small></div>}
          </div>
        )}
        <div className="brms-two-col--even" style={{ display: "grid", gap: 16 }}>
          <div>
            <h4 className="brms-panel__title" style={{ fontSize: 14 }}>Revenue by product ({currency})</h4>
            {perf && <BranchBarChart data={perf.products.slice(0, 10).map((p) => ({ group: p.product.replace(/ \d+ (kg|L|g)$/, ""), value: p.revenue }))} currency={currency} height="260px" />}
          </div>
          <div>
            <h4 className="brms-panel__title" style={{ fontSize: 14 }}>Category mix and customer segments</h4>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              {perf && <BreakdownDonut data={perf.category_mix.map((c) => ({ group: c.category, value: c.revenue }))} title="By category" currency={currency} height="240px" />}
              {ci && <BreakdownDonut data={ci.segments.map((s) => ({ group: s.segment === "walk_in" ? "Walk-in" : s.segment === "company" ? "Companies" : "Individuals", value: s.revenue }))} title="By customer" currency={currency} height="240px" />}
            </div>
          </div>
        </div>
        {!branchId && heat.branches.length > 1 && (
          <>
            <h4 className="brms-panel__title" style={{ fontSize: 14, marginTop: 16 }}>Which branch sells which product · affinity index</h4>
            <p className="brms-panel__subtitle">Units sold with the affinity index in brackets: the branch&apos;s share of this product divided by its share of all revenue. Above 1.0 (blue) means the branch sells proportionally more of it than the network; below 0.85 (pink) proportionally less.</p>
            <div className="brms-table-wrap">
              <table className="brms-matrix">
                <thead><tr><th>Product</th>{heat.branches.map((b) => <th key={b}>{b}</th>)}</tr></thead>
                <tbody>
                  {heat.products.map((r) => (
                    <tr key={r.product}><td><strong>{r.product}</strong></td>{heat.branches.map((b) => { const c = r.cells[b]; return <td key={b}>{c ? <span className="brms-heat" style={{ background: heatColor(c.index), color: heatText(c.index) }}>{c.units.toLocaleString()} <small>({c.index.toFixed(2)})</small></span> : <span className="brms-muted">—</span>}</td>; })}</tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
        <div className="brms-two-col--even" style={{ display: "grid", gap: 16, marginTop: 16 }}>
          <div>
            <h4 className="brms-panel__title" style={{ fontSize: 14 }}>Supply position · most urgent lines</h4>
            <Table size="sm">
              <TableHead><TableRow><TableHeader>Branch</TableHeader><TableHeader>Product</TableHeader><TableHeader>Status</TableHeader><TableHeader style={{ textAlign: "right" }}>On hand</TableHeader><TableHeader style={{ textAlign: "right" }}>Cover</TableHeader><TableHeader style={{ textAlign: "right" }}>Send</TableHeader></TableRow></TableHead>
              <TableBody>
                {(plan?.rows ?? []).filter((r) => ["stockout", "shortage", "oversupply"].includes(r.status)).slice(0, 10).map((r) => (<TableRow key={`${r.branch_id}-${r.product_id}`}><TableCell>{r.branch}</TableCell><TableCell>{r.product}</TableCell><TableCell><Tag size="sm" type={STOCK_STATUS_TAG[r.status]}>{STOCK_STATUS_LABEL[r.status]}</Tag></TableCell><TableCell className="brms-amount">{r.on_hand}</TableCell><TableCell className="brms-amount">{r.days_cover >= 999 ? "—" : `${r.days_cover} d`}</TableCell><TableCell className="brms-amount">{r.status === "oversupply" ? <span className="brms-muted">hold</span> : r.suggested_dispatch}</TableCell></TableRow>))}
              </TableBody>
            </Table>
          </div>
          <div>
            <h4 className="brms-panel__title" style={{ fontSize: 14 }}>Where each product sells best</h4>
            <Table size="sm">
              <TableHead><TableRow><TableHeader>Product</TableHeader><TableHeader>Leading branch</TableHeader><TableHeader style={{ textAlign: "right" }}>Share</TableHeader><TableHeader>Strongest affinity</TableHeader></TableRow></TableHead>
              <TableBody>
                {(perf?.product_leaders ?? []).slice(0, 10).map((l) => (<TableRow key={l.sku}><TableCell><strong>{l.product}</strong></TableCell><TableCell>{l.leading_branch}</TableCell><TableCell className="brms-amount">{l.share_of_product_pct}%</TableCell><TableCell>{l.strongest_affinity} <span className="brms-muted">×{l.affinity_index}</span></TableCell></TableRow>))}
              </TableBody>
            </Table>
          </div>
        </div>
        {flow && (
          <>
            <h4 className="brms-panel__title" style={{ fontSize: 14, marginTop: 16 }}>Feed flow · produced vs bought vs distributed vs sold ({flow.date_from} to {flow.date_to})</h4>
            <p className="brms-panel__subtitle">Units by product type. Produced = made at the Ruwa plant; bought = purchased from suppliers for resale; distributed = dispatched to branches; sold = rung up at branch tills.</p>
            <div className="brms-kpistrip" style={{ marginBottom: 12 }}>
              <div><strong>Produced</strong><span>{Math.round(flow.totals.produced).toLocaleString()}</span><small>units</small></div>
              <div><strong>Bought in</strong><span>{Math.round(flow.totals.bought).toLocaleString()}</span><small>{flow.totals.bought_share_pct}% of intake · {money(flow.totals.bought_value, currency)}</small></div>
              <div><strong>Distributed</strong><span>{Math.round(flow.totals.distributed).toLocaleString()}</span><small>units to branches</small></div>
              <div><strong>Sold</strong><span>{Math.round(flow.totals.sold).toLocaleString()}</span><small>{money(flow.totals.sold_value, currency)}</small></div>
            </div>
            <StackedBars data={flow.by_category.slice(0, 8).flatMap((c) => [{ group: "Produced", key: c.category, value: c.produced }, { group: "Bought", key: c.category, value: c.bought }, { group: "Distributed", key: c.category, value: c.distributed }, { group: "Sold", key: c.category, value: c.sold }])} height="260px" unit="units" />
          </>
        )}
        {quotes && quotes.quotes > 0 && (
          <>
            <h4 className="brms-panel__title" style={{ fontSize: 14, marginTop: 16 }}>What customers ask for · quotations <Link href="/quotations">Open quotations</Link></h4>
            <div className="brms-kpistrip" style={{ marginBottom: 12 }}>
              <div><strong>Quotations</strong><span>{quotes.quotes}</span><small>{quotes.conversion_pct}% converted</small></div>
              <div className={quotes.value_lost_stock ? "is-bad" : ""}><strong>Lost for lack of stock</strong><span>{money(quotes.value_lost_stock, currency)}</span></div>
              <div><strong>Most requested, not bought</strong><span style={{ fontSize: 15 }}>{quotes.most_requested_not_bought[0]?.product ?? "—"}</span><small>{quotes.most_requested_not_bought[0] ? `${quotes.most_requested_not_bought[0].unconverted_units} units unconverted` : ""}</small></div>
              <div><strong>Top decline reason</strong><span style={{ fontSize: 15 }}>{quotes.decline_reasons[0]?.reason ?? "—"}</span></div>
            </div>
          </>
        )}
        {perf && perf.slow_movers.length > 0 && <p className="brms-muted" style={{ fontSize: 12, marginTop: 12 }}>Slow movers holding stock: {perf.slow_movers.slice(0, 4).map((s) => `${s.product} (${s.branch_stock} at branches, ${money(s.stock_value, currency)})`).join("; ")}.</p>}
      </section>
    </>
  );
}
