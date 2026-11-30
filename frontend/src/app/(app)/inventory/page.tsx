"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import useSWR, { useSWRConfig } from "swr";
import { Button, InlineNotification, Modal, NumberInput, Select, SelectItem, Tab, TabList, TabPanel, TabPanels, Tabs, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Tag, TextInput, Checkbox, Search } from "@carbon/react";
import { Add, Checkmark, DocumentPdf, Delivery, Industry, Renew, Edit, WarningAlt } from "@carbon/icons-react";
import { useAuth } from "@/lib/auth";
import { api, qs } from "@/lib/api";
import { fmtDate, fmtDateTime, money } from "@/lib/format";
import { generateReport } from "@/lib/reports";
import type { Branch, Config } from "@/lib/types";
import { STOCK_STATUS_LABEL, STOCK_STATUS_TAG, productImage, type InventoryOverview, type Product, type ReplenishmentPlan, type ReplenishmentRow, type StockStatus, type Transfer } from "@/lib/inventory-types";
import { PageHeader } from "@/components/PageHeader";
import { RoleBanner } from "@/components/RoleBanner";
import { usePageContext, useAssistant } from "@/lib/pagecontext";
import { AiSummary } from "@/components/assistant/AiSummary";
import { BranchBarChart } from "@/components/Charts";

const HQ_TABS = ["overview", "replenishment", "transfers", "production", "products", "stockouts", "movements"];
const BR_TABS = ["overview", "transfers", "stockouts", "movements"];
const TAB_LABEL: Record<"hq" | "branch", Record<string, string>> = {
  hq: { overview: "Stock position", replenishment: "Replenishment", transfers: "Dispatches", production: "Production", products: "Products", stockouts: "Unmet demand", movements: "Movements" },
  branch: { overview: "My stock", transfers: "Deliveries", stockouts: "Unmet demand", movements: "Movements" },
};

function Kpi({ label, value, foot, tone }: { label: string; value: React.ReactNode; foot?: React.ReactNode; tone?: "bad" | "warn" | "good" }) {
  return <div className={tone ? `is-${tone}` : ""}><strong>{label}</strong><span>{value}</span>{foot && <small>{foot}</small>}</div>;
}

function InventoryInner() {
  const { user, isHQ, can } = useAuth();
  const { ask } = useAssistant();
  const router = useRouter();
  const params = useSearchParams();
  const { mutate } = useSWRConfig();
  const TABS = isHQ ? HQ_TABS : BR_TABS;
  const [index, setIndex] = useState(Math.max(0, TABS.indexOf(params.get("tab") ?? "overview")));
  useEffect(() => { const i = TABS.indexOf(params.get("tab") ?? "overview"); if (i >= 0 && i !== index) setIndex(i); }, [params, TABS, index]);
  const { data: cfg } = useSWR<Config>("/api/config");
  const cur = cfg?.reporting_currency ?? "USD";
  const { data: ov, error } = useSWR<InventoryOverview>("/api/inventory/overview", { refreshInterval: 60000 });
  const { data: plan } = useSWR<ReplenishmentPlan>("/api/inventory/replenishment");
  const { data: branches } = useSWR<Branch[]>(isHQ ? "/api/branches" : null);
  const { data: products } = useSWR<Product[]>("/api/inventory/products?include_inactive=true");
  const { data: transfers } = useSWR<Transfer[]>("/api/inventory/transfers?limit=100");
  const { data: ownStock } = useSWR<{ location: string; rows: Product[] }>(!isHQ ? "/api/inventory/stock" : null);
  const { data: hqStock } = useSWR<{ location: string; rows: Product[] }>(isHQ ? "/api/inventory/stock?branch_id=0" : null);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const refresh = () => mutate((k) => typeof k === "string" && /^\/api\/(inventory|pos|sales|dashboard)/.test(k), undefined, { revalidate: true });

  const k = ov?.kpis ?? {};
  const summary = ov ? { as_of: ov.as_of, scope: isHQ ? "all branches" : user?.branch?.name, kpis: k, by_branch: ov.plan_by_branch, urgent: (plan?.rows ?? []).filter((r) => r.status === "stockout" || r.status === "shortage").slice(0, 12).map((r) => ({ branch: r.branch, product: r.product, on_hand: r.on_hand, days_cover: r.days_cover, suggested: r.suggested_dispatch, unmet_28d: r.unmet_28d })), oversupply: (plan?.rows ?? []).filter((r) => r.status === "oversupply").slice(0, 8).map((r) => ({ branch: r.branch, product: r.product, days_cover: r.days_cover, excess_value: r.excess_value })), warehouse_shortfalls: (ov.warehouse ?? []).filter((w) => w.shortfall > 0).slice(0, 8) } : undefined;
  usePageContext({ route: "/inventory", title: isHQ ? "Inventory and supply" : `Stock · ${user?.branch?.name ?? ""}`, description: "Stock position, replenishment plan, dispatches, production", summary, suggestions: isHQ ? ["Which branch needs stock most urgently and what should we send?", "Where are we oversupplied and what is it worth?", "What should the warehouse produce this fortnight?", "Which products are running out across the network?"] : ["Which products am I about to run out of?", "What is on the way from Head Office?", "What have customers asked for that I could not supply?"] });

  return (
    <>
      <PageHeader
        eyebrow={isHQ ? "Head Office · operations" : `${user?.branch?.name ?? "Branch"} · stock`}
        title={isHQ ? "Inventory and supply" : "Stock and deliveries"}
        meta={ov && <><span>As of {fmtDate(ov.as_of)}</span><span>{ov.products} products</span><span>{isHQ ? `${ov.branches.length} active branches` : ov.branches[0]?.name}</span></>}
        actions={
          <>
            <Button kind="ghost" onClick={refresh} renderIcon={Renew}>Refresh</Button>
            <Button kind="tertiary" onClick={() => ask(isHQ ? "Give me today's replenishment brief: who needs what, how many units, and what to produce." : "What stock do I need to ask Head Office for this week?")}>Ask Revi</Button>
            <Button renderIcon={DocumentPdf} disabled={pdfBusy} onClick={async () => { setPdfBusy(true); setMsg(null); try { const r = await generateReport("supply", {}, true); setMsg({ kind: "success", text: `${r.title} generated (${r.pages} pages).` }); } catch (e) { setMsg({ kind: "error", text: e instanceof Error ? e.message : "Report failed" }); } finally { setPdfBusy(false); } }}>{pdfBusy ? "Generating…" : "Supply report PDF"}</Button>
          </>
        }
      />
      <RoleBanner title={isHQ ? undefined : `${user?.branch?.name} stock`} />
      {error && <InlineNotification kind="error" title="Could not load the stock position" subtitle={String(error.message)} lowContrast style={{ maxWidth: "none" }} />}
      {msg && <InlineNotification kind={msg.kind} title={msg.text} lowContrast onCloseButtonClick={() => setMsg(null)} style={{ maxWidth: "none", marginBottom: 12 }} />}

      {ov && (
        <div className="brms-kpistrip">
          <Kpi label="Out of stock" value={k.stockout ?? 0} foot="branch × product lines" tone={k.stockout ? "bad" : "good"} />
          <Kpi label="Shortage (< 7 days)" value={k.shortage ?? 0} foot="lines" tone={k.shortage ? "warn" : undefined} />
          <Kpi label="Oversupplied" value={k.oversupply ?? 0} foot={`excess ${money(k.excess_value ?? 0, cur)}`} />
          <Kpi label="Unmet demand, 7 d" value={k.stockouts_7d ?? 0} foot="requests recorded at tills" tone={k.stockouts_7d ? "warn" : undefined} />
          <Kpi label="Lost revenue, 28 d" value={money(k.lost_revenue_28d ?? 0, cur)} foot="from unmet demand" tone={k.lost_revenue_28d ? "bad" : "good"} />
          <Kpi label="Units to dispatch" value={(k.units_to_dispatch ?? 0).toLocaleString()} foot="to reach target cover" />
          {isHQ && <Kpi label="Warehouse stock" value={money(k.hq_stock_value ?? 0, cur)} foot={`${k.production_shortfall_skus ?? 0} SKUs need production`} tone={k.production_shortfall_skus ? "warn" : undefined} />}
          <Kpi label={isHQ ? "Branch stock value" : "Stock value"} value={money(k.branch_stock_value ?? 0, cur)} foot={`${k.transfers_in_transit ?? 0} dispatch(es) in transit`} />
        </div>
      )}
      <AiSummary kind="inventory" payload={summary ?? null} title={isHQ ? "Revi's supply read" : "Revi's read of your stock"} askPrompt={isHQ ? "Who needs stock first and how much should we send?" : "What should I ask Head Office to send this week?"} />

      <Tabs selectedIndex={index} onChange={({ selectedIndex }) => { setIndex(selectedIndex); router.replace(`/inventory?tab=${TABS[selectedIndex]}`); }}>
        <TabList aria-label="Inventory sections" contained>
          {TABS.map((t) => <Tab key={t}>{TAB_LABEL[isHQ ? "hq" : "branch"][t]}</Tab>)}
        </TabList>
        <TabPanels>
          {TABS.map((t) => (
            <TabPanel key={t}>
              {t === "overview" && (isHQ ? <MatrixTab ov={ov} cur={cur} hq={hqStock?.rows ?? []} onDispatch={() => { setIndex(TABS.indexOf("transfers")); router.replace("/inventory?tab=transfers&new=1"); }} /> : <BranchStockTab rows={ownStock?.rows ?? []} cur={cur} onAdjusted={refresh} />)}
              {t === "replenishment" && <ReplenishmentTab plan={plan} cur={cur} branches={branches ?? []} products={products ?? []} onDispatched={() => { refresh(); setMsg({ kind: "success", text: "Dispatch created. The branch has been notified and can receive it under Deliveries." }); }} />}
              {t === "transfers" && <TransfersTab transfers={transfers ?? []} isHQ={isHQ} canDispatch={can("dispatch")} branches={branches ?? []} products={products ?? []} cur={cur} onChange={refresh} openNew={params.get("new") === "1"} />}
              {t === "production" && <ProductionTab products={products ?? []} canProduce={can("production")} onChange={refresh} />}
              {t === "products" && <ProductsTab products={products ?? []} cur={cur} canEdit={can("production")} categories={cfg?.product_categories ?? []} revenueCategories={(cfg?.categories ?? []).filter((c) => c !== "Mixed")} onChange={refresh} />}
              {t === "stockouts" && <StockoutsTab isHQ={isHQ} cur={cur} />}
              {t === "movements" && <MovementsTab isHQ={isHQ} branches={branches ?? []} />}
            </TabPanel>
          ))}
        </TabPanels>
      </Tabs>
    </>
  );
}

/* ------------------------------------------------------------------ HQ stock matrix */
function MatrixTab({ ov, cur, hq, onDispatch }: { ov?: InventoryOverview; cur: string; hq: Product[]; onDispatch: () => void }) {
  const [q, setQ] = useState("");
  if (!ov) return null;
  const rows = ov.matrix.filter((r) => !q || `${r.product} ${r.sku} ${r.category}`.toLowerCase().includes(q.toLowerCase()));
  const hqBy = Object.fromEntries(hq.map((p) => [p.id, p]));
  return (
    <section className="brms-panel brms-panel--bordered" style={{ marginTop: 16 }}>
      <h3 className="brms-panel__title">Stock position by branch and product <Button size="sm" renderIcon={Delivery} onClick={onDispatch}>New dispatch</Button></h3>
      <p className="brms-panel__subtitle">Units on hand with days of cover at current demand. Colour shows the replenishment status; demand includes requests the branch could not supply.</p>
      <div className="brms-legend"><span className="l-stockout">Out of stock</span><span className="l-shortage">Shortage &lt; 7 days</span><span className="l-watch">Watch &lt; 14 days</span><span className="l-optimal">Optimal</span><span className="l-oversupply">Oversupplied</span><span className="l-dormant">Dormant</span></div>
      <Search id="mx-q" labelText="Filter" placeholder="Filter products" value={q} onChange={(e) => setQ(e.target.value)} size="sm" style={{ marginBottom: 8, maxWidth: 360 }} />
      <div className="brms-table-wrap" style={{ maxHeight: "32rem", overflow: "auto" }}>
        <table className="brms-matrix">
          <thead><tr><th>Product</th><th>Warehouse</th>{ov.branches.map((b) => <th key={b.id}>{b.name}</th>)}<th>Price</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.product_id}>
                <td><strong>{r.product}</strong><span className="brms-cell__days">{r.sku} · {r.category}</span></td>
                <td className={`brms-cell ${hqBy[r.product_id]?.on_hand !== undefined && (hqBy[r.product_id].on_hand ?? 0) <= 0 ? "is-stockout" : ""}`}>{r.hq.toLocaleString()}<span className="brms-cell__days">{r.unit}s</span></td>
                {ov.branches.map((b) => { const c = r.branches[String(b.id)]; return <td key={b.id} className={`brms-cell is-${c?.status ?? "none"}`} title={c ? `${STOCK_STATUS_LABEL[c.status]} · suggested dispatch ${c.suggested}` : ""}>{c?.on_hand.toLocaleString() ?? "—"}{c?.in_transit ? <span className="brms-cell__days">+{c.in_transit} in transit</span> : null}<span className="brms-cell__days">{c?.days_cover != null ? (c.days_cover >= 999 ? "no demand" : `${c.days_cover} d cover`) : ""}</span></td>; })}
                <td>{money(r.price, cur)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {ov.plan_by_branch.length > 0 && (
        <div className="brms-two-col--even" style={{ display: "grid", gap: 16, marginTop: 16 }}>
          <div><h4 className="brms-panel__title" style={{ fontSize: 14 }}>Lost revenue from unmet demand · 28 days ({cur})</h4><BranchBarChart data={ov.plan_by_branch.map((b) => ({ group: b.branch, value: b.lost_revenue_28d }))} currency={cur} height="220px" color="#da1e28" /></div>
          <div><h4 className="brms-panel__title" style={{ fontSize: 14 }}>Stock value held at branches ({cur})</h4><BranchBarChart data={ov.plan_by_branch.map((b) => ({ group: b.branch, value: b.stock_value }))} currency={cur} height="220px" color="#8a3ffc" /></div>
        </div>
      )}
    </section>
  );
}

/* ------------------------------------------------------------------ branch stock */
function BranchStockTab({ rows, cur, onAdjusted }: { rows: Product[]; cur: string; onAdjusted: () => void }) {
  const [adj, setAdj] = useState<Product | null>(null);
  const [delta, setDelta] = useState(0);
  const [reason, setReason] = useState("");
  const [writeOff, setWriteOff] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const save = async () => {
    if (!adj) return;
    setBusy(true);
    setErr(null);
    try {
      await api("/api/inventory/adjustments", { method: "POST", body: { product_id: adj.id, delta: writeOff ? -Math.abs(delta) : delta, reason, write_off: writeOff } });
      setAdj(null);
      setDelta(0);
      setReason("");
      onAdjusted();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  };
  const order = { stockout: 0, shortage: 1, watch: 2, optimal: 3, oversupply: 4, dormant: 5, none: 6 } as Record<string, number>;
  const sorted = [...rows].sort((a, b) => (order[a.status ?? "none"] ?? 9) - (order[b.status ?? "none"] ?? 9));
  return (
    <section className="brms-panel brms-panel--bordered" style={{ marginTop: 16 }}>
      <h3 className="brms-panel__title">What is on the shelf</h3>
      <p className="brms-panel__subtitle">Days of cover use your branch&apos;s own recent demand (sales plus requests you could not supply). Record a stock count correction or write-off with a reason; Head Office is told of large changes.</p>
      <div className="brms-table-wrap">
        <Table size="sm">
          <TableHead><TableRow><TableHeader>Product</TableHeader><TableHeader style={{ textAlign: "right" }}>On hand</TableHeader><TableHeader style={{ textAlign: "right" }}>On the way</TableHeader><TableHeader style={{ textAlign: "right" }}>Demand / day</TableHeader><TableHeader style={{ textAlign: "right" }}>Days cover</TableHeader><TableHeader>Status</TableHeader><TableHeader style={{ textAlign: "right" }}>Value</TableHeader><TableHeader /></TableRow></TableHead>
          <TableBody>
            {sorted.map((p) => (
              <TableRow key={p.id}>
                <TableCell><div style={{ display: "flex", gap: 8, alignItems: "center" }}><img src={productImage(p)} alt="" width={36} height={27} style={{ border: "1px solid #e0e0e0" }} /><span><strong>{p.name}</strong><br /><span className="brms-muted">{p.sku} · {p.category}</span></span></div></TableCell>
                <TableCell className="brms-amount"><strong>{p.on_hand}</strong> {p.unit}</TableCell>
                <TableCell className="brms-amount">{p.in_transit ? `+${p.in_transit}` : "—"}</TableCell>
                <TableCell className="brms-amount">{p.daily_rate ?? "—"}</TableCell>
                <TableCell className="brms-amount">{p.days_cover != null ? (p.days_cover >= 999 ? "—" : p.days_cover) : "—"}</TableCell>
                <TableCell>{p.status ? <Tag size="sm" type={STOCK_STATUS_TAG[p.status]}>{STOCK_STATUS_LABEL[p.status]}</Tag> : null}</TableCell>
                <TableCell className="brms-amount">{money(p.stock_value ?? 0, cur)}</TableCell>
                <TableCell><Button kind="ghost" size="sm" renderIcon={Edit} onClick={() => { setAdj(p); setDelta(0); setWriteOff(false); setReason(""); }}>Adjust</Button></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <Modal open={!!adj} modalHeading={`Stock correction · ${adj?.name ?? ""}`} primaryButtonText={busy ? "Saving…" : "Record"} secondaryButtonText="Cancel" onRequestClose={() => setAdj(null)} onRequestSubmit={save} primaryButtonDisabled={busy || delta === 0 || reason.trim().length < 3} size="sm">
        {err && <InlineNotification kind="error" title={err} lowContrast hideCloseButton style={{ maxWidth: "none" }} />}
        <p className="brms-muted">Currently {adj?.on_hand} {adj?.unit}(s) on hand.</p>
        <NumberInput id="adj-delta" label={writeOff ? `Units to write off (${adj?.unit})` : `Change in units (+ found, − missing)`} value={delta} onChange={(_e: unknown, { value }: { value: number | string }) => setDelta(Number(value) || 0)} />
        <Checkbox id="adj-wo" labelText="Write-off (damaged, expired, spoilt)" checked={writeOff} onChange={(_e, { checked }) => setWriteOff(checked)} />
        <TextInput id="adj-reason" labelText="Reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. month-end count, 2 bags torn" />
      </Modal>
    </section>
  );
}

/* ------------------------------------------------------------------ replenishment */
function ReplenishmentTab({ plan, cur, branches, products, onDispatched }: { plan?: ReplenishmentPlan; cur: string; branches: Branch[]; products: Product[]; onDispatched: () => void }) {
  const [status, setStatus] = useState("");
  const [branch, setBranch] = useState("");
  const [picked, setPicked] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (!plan) return null;
  const rows = plan.rows.filter((r) => (!status || r.status === status) && (!branch || String(r.branch_id) === branch));
  const key = (r: ReplenishmentRow) => `${r.branch_id}:${r.product_id}`;
  const dispatchSelected = async () => {
    const byBranch: Record<number, { product_id: number; quantity: number }[]> = {};
    for (const [k2, q] of Object.entries(picked)) {
      if (q <= 0) continue;
      const [b, p] = k2.split(":").map(Number);
      (byBranch[b] ??= []).push({ product_id: p, quantity: q });
    }
    if (!Object.keys(byBranch).length) return;
    setBusy(true);
    setErr(null);
    try {
      for (const [b, lines] of Object.entries(byBranch)) await api("/api/inventory/transfers", { method: "POST", body: { branch_id: Number(b), lines, note: "From replenishment plan" } });
      setPicked({});
      onDispatched();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Dispatch failed");
    } finally {
      setBusy(false);
    }
  };
  const selectedUnits = Object.values(picked).reduce((a, b) => a + b, 0);
  return (
    <section className="brms-panel brms-panel--bordered" style={{ marginTop: 16 }}>
      <h3 className="brms-panel__title">Replenishment plan <span className="brms-muted" style={{ fontWeight: 400, fontSize: 12 }}>EWMA demand incl. unmet · {plan.lead_time_days}-day lead · {Math.round(plan.service_level * 100)}% service level · as of {fmtDate(plan.as_of)}</span></h3>
      <p className="brms-panel__subtitle">Suggested dispatch = demand × (lead time + cover days) + safety stock − on hand − in transit. Tick lines to build dispatches; quantities can be edited before sending.</p>
      {err && <InlineNotification kind="error" title={err} lowContrast onCloseButtonClick={() => setErr(null)} style={{ maxWidth: "none" }} />}
      <div className="brms-filters" style={{ marginBottom: 8 }}>
        <Select id="rp-status" labelText="Status" value={status} onChange={(e) => setStatus(e.target.value)} size="sm">
          <SelectItem value="" text="All" />{(["stockout", "shortage", "watch", "optimal", "oversupply", "dormant"] as StockStatus[]).map((s) => <SelectItem key={s} value={s} text={STOCK_STATUS_LABEL[s]} />)}
        </Select>
        <Select id="rp-branch" labelText="Branch" value={branch} onChange={(e) => setBranch(e.target.value)} size="sm">
          <SelectItem value="" text="All branches" />{branches.map((b) => <SelectItem key={b.id} value={String(b.id)} text={b.name} />)}
        </Select>
        <Button size="sm" renderIcon={Delivery} onClick={dispatchSelected} disabled={busy || selectedUnits === 0}>{busy ? "Dispatching…" : `Dispatch selected (${selectedUnits.toLocaleString()} units)`}</Button>
        <Button size="sm" kind="ghost" onClick={() => setPicked(Object.fromEntries(rows.filter((r) => r.suggested_dispatch > 0 && ["stockout", "shortage"].includes(r.status)).map((r) => [key(r), r.suggested_dispatch])))}>Select all urgent</Button>
      </div>
      <div className="brms-table-wrap" style={{ maxHeight: "30rem", overflow: "auto" }}>
        <Table size="sm">
          <TableHead><TableRow><TableHeader /><TableHeader>Branch</TableHeader><TableHeader>Product</TableHeader><TableHeader>Status</TableHeader><TableHeader style={{ textAlign: "right" }}>On hand</TableHeader><TableHeader style={{ textAlign: "right" }}>In transit</TableHeader><TableHeader style={{ textAlign: "right" }}>Demand/day</TableHeader><TableHeader style={{ textAlign: "right" }}>Trend 14d</TableHeader><TableHeader style={{ textAlign: "right" }}>Days cover</TableHeader><TableHeader style={{ textAlign: "right" }}>Unmet 28d</TableHeader><TableHeader style={{ textAlign: "right" }}>Lost rev.</TableHeader><TableHeader style={{ textAlign: "right" }}>Target</TableHeader><TableHeader style={{ textAlign: "right" }}>Dispatch</TableHeader></TableRow></TableHead>
          <TableBody>
            {rows.slice(0, 200).map((r) => (
              <TableRow key={key(r)}>
                <TableCell><Checkbox id={`pk-${key(r)}`} labelText="" hideLabel checked={picked[key(r)] !== undefined} onChange={(_e, { checked }) => setPicked((p) => { const n = { ...p }; if (checked) n[key(r)] = r.suggested_dispatch || 1; else delete n[key(r)]; return n; })} disabled={r.status === "oversupply" || r.status === "dormant"} /></TableCell>
                <TableCell>{r.branch}</TableCell>
                <TableCell><strong>{r.product}</strong><br /><span className="brms-muted">{r.sku}</span></TableCell>
                <TableCell><Tag size="sm" type={STOCK_STATUS_TAG[r.status]}>{STOCK_STATUS_LABEL[r.status]}</Tag></TableCell>
                <TableCell className="brms-amount">{r.on_hand}</TableCell>
                <TableCell className="brms-amount">{r.in_transit || "—"}</TableCell>
                <TableCell className="brms-amount">{r.daily_rate}</TableCell>
                <TableCell className="brms-amount"><span className={r.trend_pct > 10 ? "brms-delta--up" : r.trend_pct < -10 ? "brms-delta--down" : ""}>{r.trend_pct > 0 ? "+" : ""}{r.trend_pct}%</span></TableCell>
                <TableCell className="brms-amount">{r.days_cover >= 999 ? "—" : r.days_cover}</TableCell>
                <TableCell className="brms-amount">{r.unmet_28d || "—"}</TableCell>
                <TableCell className="brms-amount">{r.lost_revenue_28d ? money(r.lost_revenue_28d, cur) : "—"}</TableCell>
                <TableCell className="brms-amount brms-muted">{r.target_stock}</TableCell>
                <TableCell className="brms-amount">{picked[key(r)] !== undefined ? <input aria-label="Dispatch quantity" type="number" min={0} value={picked[key(r)]} onChange={(e) => setPicked((p) => ({ ...p, [key(r)]: Math.max(0, Number(e.target.value) || 0) }))} style={{ width: "4.5rem", textAlign: "right", font: "inherit", border: "1px solid #c6c6c6", padding: 2 }} /> : r.status === "oversupply" ? <span className="brms-muted">hold · {r.excess_units} excess</span> : r.suggested_dispatch || "—"}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <h3 className="brms-panel__title" style={{ marginTop: 16 }}><span><Industry size={16} style={{ verticalAlign: "-2px", marginRight: 6 }} />Warehouse and production needs</span></h3>
      <div className="brms-table-wrap">
        <Table size="sm">
          <TableHead><TableRow><TableHeader>Product</TableHeader><TableHeader style={{ textAlign: "right" }}>Warehouse on hand</TableHeader><TableHeader style={{ textAlign: "right" }}>Network demand/day</TableHeader><TableHeader style={{ textAlign: "right" }}>Warehouse cover</TableHeader><TableHeader style={{ textAlign: "right" }}>Dispatch requested</TableHeader><TableHeader style={{ textAlign: "right" }}>Shortfall</TableHeader><TableHeader style={{ textAlign: "right" }}>Produce (14 d)</TableHeader></TableRow></TableHead>
          <TableBody>
            {plan.warehouse.map((w) => (
              <TableRow key={w.product_id}>
                <TableCell><strong>{w.product}</strong> <span className="brms-muted">{w.sku}</span></TableCell>
                <TableCell className="brms-amount">{w.hq_on_hand}</TableCell>
                <TableCell className="brms-amount">{w.network_daily_rate}</TableCell>
                <TableCell className="brms-amount">{w.hq_days_cover >= 999 ? "—" : `${w.hq_days_cover} d`}</TableCell>
                <TableCell className="brms-amount">{w.suggested_dispatch_total}</TableCell>
                <TableCell className="brms-amount" style={{ color: w.shortfall ? "#da1e28" : undefined }}>{w.shortfall || "—"}</TableCell>
                <TableCell className="brms-amount"><strong>{w.production_needed_14d || "—"}</strong></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ transfers */
function TransfersTab({ transfers, isHQ, canDispatch, branches, products, cur, onChange, openNew }: { transfers: Transfer[]; isHQ: boolean; canDispatch: boolean; branches: Branch[]; products: Product[]; cur: string; onChange: () => void; openNew: boolean }) {
  const [open, setOpen] = useState(openNew && canDispatch);
  const [branch, setBranch] = useState("");
  const [lines, setLines] = useState<{ product_id: string; quantity: string }[]>([{ product_id: "", quantity: "" }]);
  const [note, setNote] = useState("");
  const [autoReceive, setAutoReceive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [receiving, setReceiving] = useState<Transfer | null>(null);
  const [recvQty, setRecvQty] = useState<Record<number, string>>({});
  const [cancelling, setCancelling] = useState<Transfer | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const pending = transfers.filter((t) => t.status === "dispatched");

  const submit = async () => {
    setBusy(true);
    setErr(null);
    try {
      await api("/api/inventory/transfers", { method: "POST", body: { branch_id: Number(branch), lines: lines.filter((l) => l.product_id && Number(l.quantity) > 0).map((l) => ({ product_id: Number(l.product_id), quantity: Number(l.quantity) })), note: note || null, auto_receive: autoReceive } });
      setOpen(false);
      setLines([{ product_id: "", quantity: "" }]);
      setNote("");
      onChange();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Dispatch failed");
    } finally {
      setBusy(false);
    }
  };
  const receive = async () => {
    if (!receiving) return;
    setBusy(true);
    setErr(null);
    try {
      const received: Record<number, number> = {};
      for (const [pid, v] of Object.entries(recvQty)) if (v !== "") received[Number(pid)] = Number(v);
      await api(`/api/inventory/transfers/${receiving.id}/receive`, { method: "POST", body: { received: Object.keys(received).length ? received : null } });
      setReceiving(null);
      setRecvQty({});
      onChange();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not receive");
    } finally {
      setBusy(false);
    }
  };
  const cancel = async () => {
    if (!cancelling) return;
    setBusy(true);
    try {
      await api(`/api/inventory/transfers/${cancelling.id}/cancel`, { method: "POST", body: { reason: cancelReason } });
      setCancelling(null);
      setCancelReason("");
      onChange();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not cancel");
    } finally {
      setBusy(false);
    }
  };
  const valid = branch && lines.some((l) => l.product_id && Number(l.quantity) > 0);
  return (
    <section className="brms-panel brms-panel--bordered" style={{ marginTop: 16 }}>
      <h3 className="brms-panel__title">{isHQ ? "Dispatches to branches" : "Deliveries from Head Office"}{canDispatch && <Button size="sm" renderIcon={Add} onClick={() => setOpen(true)}>New dispatch</Button>}</h3>
      {err && <InlineNotification kind="error" title={err} lowContrast onCloseButtonClick={() => setErr(null)} style={{ maxWidth: "none" }} />}
      {pending.length > 0 && !isHQ && <InlineNotification kind="info" lowContrast hideCloseButton title={`${pending.length} delivery(ies) on the way`} subtitle="Check the quantities when the truck arrives, then receive to book the stock in." style={{ maxWidth: "none", marginBottom: 12 }} />}
      <div className="brms-table-wrap">
        <Table size="sm">
          <TableHead><TableRow><TableHeader>Reference</TableHeader>{isHQ && <TableHeader>Branch</TableHeader>}<TableHeader>Dispatched</TableHeader><TableHeader>Items</TableHeader><TableHeader style={{ textAlign: "right" }}>Units</TableHeader><TableHeader style={{ textAlign: "right" }}>Value</TableHeader><TableHeader>Status</TableHeader><TableHeader /></TableRow></TableHead>
          <TableBody>
            {transfers.length === 0 && <TableRow><TableCell colSpan={8} className="brms-muted">No dispatches yet.</TableCell></TableRow>}
            {transfers.map((t) => (
              <TableRow key={t.id}>
                <TableCell className="brms-mono">{t.reference}</TableCell>
                {isHQ && <TableCell>{t.branch?.name}</TableCell>}
                <TableCell className="brms-muted">{fmtDateTime(t.dispatched_at)}</TableCell>
                <TableCell style={{ maxWidth: 360, whiteSpace: "normal" }}>{t.lines.map((l) => `${Number(l.quantity)}× ${l.name}${l.quantity_received != null && Number(l.quantity_received) !== Number(l.quantity) ? ` (received ${Number(l.quantity_received)})` : ""}`).join(", ")}</TableCell>
                <TableCell className="brms-amount">{t.units.toLocaleString()}</TableCell>
                <TableCell className="brms-amount">{money(t.value, cur)}</TableCell>
                <TableCell><Tag size="sm" type={t.status === "received" ? "green" : t.status === "cancelled" ? "gray" : "blue"}>{t.status === "dispatched" ? "In transit" : t.status}</Tag>{t.received_at && <div className="brms-muted" style={{ fontSize: 11 }}>{fmtDateTime(t.received_at)}</div>}</TableCell>
                <TableCell style={{ whiteSpace: "nowrap" }}>
                  {t.status === "dispatched" && (!isHQ || canDispatch) && <Button kind="ghost" size="sm" renderIcon={Checkmark} onClick={() => { setReceiving(t); setRecvQty({}); }}>Receive</Button>}
                  {t.status === "dispatched" && canDispatch && <Button kind="ghost" size="sm" onClick={() => setCancelling(t)}>Cancel</Button>}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      <Modal open={open} modalHeading="Dispatch stock to a branch" primaryButtonText={busy ? "Dispatching…" : "Dispatch"} secondaryButtonText="Cancel" onRequestClose={() => setOpen(false)} onRequestSubmit={submit} primaryButtonDisabled={busy || !valid} size="md">
        <div style={{ display: "grid", gap: 12 }}>
          <Select id="tr-branch" labelText="Branch" value={branch} onChange={(e) => setBranch(e.target.value)}><SelectItem value="" text="Choose a branch" />{branches.map((b) => <SelectItem key={b.id} value={String(b.id)} text={b.name} />)}</Select>
          {lines.map((l, i) => (
            <div key={i} style={{ display: "grid", gridTemplateColumns: "1fr 8rem auto", gap: 8, alignItems: "end" }}>
              <Select id={`tr-p-${i}`} labelText={i === 0 ? "Product" : ""} value={l.product_id} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, product_id: e.target.value } : x)))}>
                <SelectItem value="" text="Choose a product" />{products.filter((p) => p.active).map((p) => <SelectItem key={p.id} value={String(p.id)} text={`${p.name} (warehouse ${p.hq_on_hand ?? 0})`} />)}
              </Select>
              <TextInput id={`tr-q-${i}`} labelText={i === 0 ? "Units" : ""} type="number" min={1} value={l.quantity} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, quantity: e.target.value } : x)))} />
              <Button kind="ghost" size="md" onClick={() => setLines(lines.length > 1 ? lines.filter((_x, j) => j !== i) : lines)}>Remove</Button>
            </div>
          ))}
          <div><Button kind="tertiary" size="sm" renderIcon={Add} onClick={() => setLines([...lines, { product_id: "", quantity: "" }])}>Add product</Button></div>
          <TextInput id="tr-note" labelText="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. urgent, truck leaves 06:00" />
          <Checkbox id="tr-auto" labelText="Book straight into the branch (no separate receipt step)" checked={autoReceive} onChange={(_e, { checked }) => setAutoReceive(checked)} />
        </div>
      </Modal>

      <Modal open={!!receiving} modalHeading={`Receive ${receiving?.reference ?? ""}`} primaryButtonText={busy ? "Booking in…" : "Receive into stock"} secondaryButtonText="Cancel" onRequestClose={() => setReceiving(null)} onRequestSubmit={receive} primaryButtonDisabled={busy} size="sm">
        <p className="brms-muted">Confirm what actually arrived. Leave a quantity blank to accept the dispatched amount; a short delivery is recorded and the difference stays on the warehouse balance.</p>
        {receiving?.lines.map((l) => (
          <div key={l.product_id} style={{ display: "grid", gridTemplateColumns: "1fr 7rem", gap: 8, alignItems: "center", marginTop: 8 }}>
            <span>{l.name} <span className="brms-muted">dispatched {Number(l.quantity)}</span></span>
            <TextInput id={`rc-${l.product_id}`} labelText="" hideLabel size="sm" type="number" min={0} max={Number(l.quantity)} placeholder={String(Number(l.quantity))} value={recvQty[l.product_id] ?? ""} onChange={(e) => setRecvQty({ ...recvQty, [l.product_id]: e.target.value })} />
          </div>
        ))}
      </Modal>

      <Modal open={!!cancelling} modalHeading={`Cancel ${cancelling?.reference ?? ""}`} primaryButtonText={busy ? "Cancelling…" : "Cancel dispatch"} secondaryButtonText="Keep" onRequestClose={() => setCancelling(null)} onRequestSubmit={cancel} primaryButtonDisabled={busy || cancelReason.trim().length < 3} size="sm" danger>
        <p className="brms-muted">The units return to the warehouse balance.</p>
        <TextInput id="cn-reason" labelText="Reason" value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} />
      </Modal>
    </section>
  );
}

/* ------------------------------------------------------------------ production */
function ProductionTab({ products, canProduce, onChange }: { products: Product[]; canProduce: boolean; onChange: () => void }) {
  const { data: batches, mutate } = useSWR<{ id: number; batch_no: string; product: string; sku: string; unit: string; quantity: string; unit_cost: string | null; produced_on: string; source: string; supplier: string | null; reference: string | null; note: string | null }[]>("/api/inventory/production?limit=100");
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ product_id: "", quantity: "", unit_cost: "", batch_no: "", note: "", source: "produced", supplier: "", reference: "" });
  const chosen = products.find((p) => String(p.id) === form.product_id);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      await api("/api/inventory/production", { method: "POST", body: { product_id: Number(form.product_id), quantity: Number(form.quantity), unit_cost: form.unit_cost ? Number(form.unit_cost) : null, batch_no: form.batch_no || null, note: form.note || null, source: form.source, supplier: form.supplier || null, reference: form.reference || null } });
      setOpen(false);
      setForm({ product_id: "", quantity: "", unit_cost: "", batch_no: "", note: "", source: "produced", supplier: "", reference: "" });
      mutate();
      onChange();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="brms-panel brms-panel--bordered" style={{ marginTop: 16 }}>
      <h3 className="brms-panel__title">Stock intake: production runs and purchases{canProduce && <Button size="sm" renderIcon={Industry} onClick={() => setOpen(true)}>Record intake</Button>}</h3>
      <p className="brms-panel__subtitle">Feed made in-house is booked as a production run; lines bought in for resale (chicks, pet feed, medicines, equipment) are booked as purchases from the supplier. Both add to the Head Office warehouse at the recorded unit cost. The replenishment tab shows what to produce or order next.</p>
      {err && <InlineNotification kind="error" title={err} lowContrast onCloseButtonClick={() => setErr(null)} style={{ maxWidth: "none" }} />}
      <div className="brms-table-wrap">
        <Table size="sm">
          <TableHead><TableRow><TableHeader>Reference</TableHeader><TableHeader>Date</TableHeader><TableHeader>Source</TableHeader><TableHeader>Product</TableHeader><TableHeader style={{ textAlign: "right" }}>Quantity</TableHeader><TableHeader style={{ textAlign: "right" }}>Unit cost</TableHeader><TableHeader>Supplier / note</TableHeader></TableRow></TableHead>
          <TableBody>
            {(batches ?? []).map((b) => (<TableRow key={b.id}><TableCell className="brms-mono">{b.batch_no}</TableCell><TableCell>{fmtDate(b.produced_on)}</TableCell><TableCell><Tag size="sm" type={b.source === "bought" ? "purple" : "green"}>{b.source === "bought" ? "Bought" : "Produced"}</Tag></TableCell><TableCell><strong>{b.product}</strong> <span className="brms-muted">{b.sku}</span></TableCell><TableCell className="brms-amount">{Number(b.quantity).toLocaleString()} {b.unit}</TableCell><TableCell className="brms-amount">{b.unit_cost ?? "—"}</TableCell><TableCell className="brms-muted">{b.source === "bought" ? `${b.supplier ?? ""}${b.reference ? ` · ${b.reference}` : ""}` : b.note}</TableCell></TableRow>))}
          </TableBody>
        </Table>
      </div>
      <Modal open={open} modalHeading={form.source === "bought" ? "Record a purchase into the warehouse" : "Record a production run"} primaryButtonText={busy ? "Saving…" : "Add to warehouse"} secondaryButtonText="Cancel" onRequestClose={() => setOpen(false)} onRequestSubmit={save} primaryButtonDisabled={busy || !form.product_id || Number(form.quantity) <= 0 || (form.source === "bought" && !(form.supplier || chosen?.supplier))} size="sm">
        <div style={{ display: "grid", gap: 12 }}>
          <Select id="pr-src" labelText="Source" value={form.source} onChange={(e) => setForm({ ...form, source: e.target.value })}><SelectItem value="produced" text="Produced in-house" /><SelectItem value="bought" text="Bought from a supplier" /></Select>
          <Select id="pr-p" labelText="Product" value={form.product_id} onChange={(e) => { const p = products.find((x) => String(x.id) === e.target.value); setForm({ ...form, product_id: e.target.value, source: p?.sourcing ?? form.source, supplier: p?.supplier ?? form.supplier }); }}><SelectItem value="" text="Choose a product" />{products.filter((p) => p.active).map((p) => <SelectItem key={p.id} value={String(p.id)} text={`${p.name}${p.sourcing === "bought" ? " (bought in)" : ""}`} />)}</Select>
          {form.source === "bought" && <><TextInput id="pr-sup" labelText="Supplier" value={form.supplier} onChange={(e) => setForm({ ...form, supplier: e.target.value })} placeholder={chosen?.supplier ?? ""} /><TextInput id="pr-ref" labelText="Supplier invoice / GRN" value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} /></>}
          <TextInput id="pr-q" labelText="Quantity produced" type="number" min={1} value={form.quantity} onChange={(e) => setForm({ ...form, quantity: e.target.value })} />
          <TextInput id="pr-c" labelText="Unit cost (optional, defaults to the product cost)" type="number" min={0} value={form.unit_cost} onChange={(e) => setForm({ ...form, unit_cost: e.target.value })} />
          <TextInput id="pr-b" labelText="Batch number (optional)" value={form.batch_no} onChange={(e) => setForm({ ...form, batch_no: e.target.value })} />
          <TextInput id="pr-n" labelText="Note" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
        </div>
      </Modal>
    </section>
  );
}

/* ------------------------------------------------------------------ products */
function ProductsTab({ products, cur, canEdit, categories, revenueCategories, onChange }: { products: Product[]; cur: string; canEdit: boolean; categories: string[]; revenueCategories: string[]; onChange: () => void }) {
  const empty = { sku: "", name: "", category: categories[0] ?? "Broiler feed", unit: "bag", pack_size: "", price: "", cost: "", revenue_category: revenueCategories[0] ?? "Feed sales", reorder_days_cover: "14", min_stock: "0", icon: "", description: "", sourcing: "produced", supplier: "", active: true };
  const [open, setOpen] = useState(false);
  const [edit, setEdit] = useState<Product | null>(null);
  const [form, setForm] = useState(empty);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const openModal = (p: Product | null) => {
    setEdit(p);
    setForm(p ? { sku: p.sku, name: p.name, category: p.category, unit: p.unit, pack_size: p.pack_size ?? "", price: p.price, cost: p.cost, revenue_category: p.revenue_category, reorder_days_cover: String(p.reorder_days_cover), min_stock: p.min_stock, icon: p.icon ?? "", description: p.description ?? "", sourcing: p.sourcing ?? "produced", supplier: p.supplier ?? "", active: p.active } : empty);
    setErr(null);
    setOpen(true);
  };
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      const body = { ...form, price: Number(form.price), cost: Number(form.cost || 0), reorder_days_cover: Number(form.reorder_days_cover || 14), min_stock: Number(form.min_stock || 0), pack_size: form.pack_size || null, icon: form.icon || null, description: form.description || null, supplier: form.supplier || null };
      if (edit) { const { sku: _s, ...patch } = body; await api(`/api/inventory/products/${edit.id}`, { method: "PATCH", body: patch }); }
      else await api("/api/inventory/products", { method: "POST", body });
      setOpen(false);
      onChange();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="brms-panel brms-panel--bordered" style={{ marginTop: 16 }}>
      <h3 className="brms-panel__title">Product catalogue{canEdit && <Button size="sm" renderIcon={Add} onClick={() => openModal(null)}>Add product</Button>}</h3>
      <p className="brms-panel__subtitle">Prices are held in {cur} and converted at the till to the tender currency at the rate in force. The revenue category decides how sales appear on the daily return.</p>
      <div className="brms-table-wrap">
        <Table size="sm">
          <TableHead><TableRow><TableHeader>Product</TableHeader><TableHeader>Category</TableHeader><TableHeader>Source</TableHeader><TableHeader>Unit</TableHeader><TableHeader style={{ textAlign: "right" }}>Price</TableHeader><TableHeader style={{ textAlign: "right" }}>Cost</TableHeader><TableHeader style={{ textAlign: "right" }}>Margin</TableHeader><TableHeader>Revenue category</TableHeader><TableHeader style={{ textAlign: "right" }}>Cover days</TableHeader><TableHeader style={{ textAlign: "right" }}>Min stock</TableHeader><TableHeader style={{ textAlign: "right" }}>Warehouse</TableHeader><TableHeader style={{ textAlign: "right" }}>Branches</TableHeader><TableHeader>Status</TableHeader><TableHeader /></TableRow></TableHead>
          <TableBody>
            {products.map((p) => (
              <TableRow key={p.id}>
                <TableCell><div style={{ display: "flex", gap: 8, alignItems: "center" }}><img src={productImage(p)} alt="" width={36} height={27} style={{ border: "1px solid #e0e0e0" }} /><span><strong>{p.name}</strong><br /><span className="brms-muted brms-mono">{p.sku}</span></span></div></TableCell>
                <TableCell>{p.category}</TableCell><TableCell>{p.sourcing === "bought" ? <Tag size="sm" type="purple">Bought · {p.supplier ?? ""}</Tag> : <Tag size="sm" type="green">Produced</Tag>}</TableCell><TableCell>{p.unit}{p.pack_size ? ` · ${p.pack_size}` : ""}</TableCell>
                <TableCell className="brms-amount">{money(p.price, cur)}</TableCell><TableCell className="brms-amount brms-muted">{money(p.cost, cur)}</TableCell>
                <TableCell className="brms-amount">{Number(p.price) ? `${(((Number(p.price) - Number(p.cost)) / Number(p.price)) * 100).toFixed(0)}%` : "—"}</TableCell>
                <TableCell>{p.revenue_category}</TableCell><TableCell className="brms-amount">{p.reorder_days_cover}</TableCell><TableCell className="brms-amount">{Number(p.min_stock)}</TableCell>
                <TableCell className="brms-amount">{p.hq_on_hand ?? "—"}</TableCell><TableCell className="brms-amount">{p.network_on_hand ?? "—"}</TableCell>
                <TableCell><Tag size="sm" type={p.active ? "green" : "gray"}>{p.active ? "Active" : "Retired"}</Tag></TableCell>
                <TableCell>{canEdit && <Button kind="ghost" size="sm" renderIcon={Edit} onClick={() => openModal(p)}>Edit</Button>}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <Modal open={open} modalHeading={edit ? `Edit ${edit.name}` : "Add product"} primaryButtonText={busy ? "Saving…" : "Save"} secondaryButtonText="Cancel" onRequestClose={() => setOpen(false)} onRequestSubmit={save} primaryButtonDisabled={busy || form.name.trim().length < 2 || (!edit && form.sku.trim().length < 2) || !form.price} size="md">
        {err && <InlineNotification kind="error" title={err} lowContrast hideCloseButton style={{ maxWidth: "none" }} />}
        <div style={{ display: "grid", gap: 12 }}>
          <div className="brms-form__row"><TextInput id="p-sku" labelText="SKU" value={form.sku} onChange={(e) => setForm({ ...form, sku: e.target.value.toUpperCase() })} disabled={!!edit} /><TextInput id="p-name" labelText="Product name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
          <div className="brms-form__row">
            <Select id="p-cat" labelText="Category" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>{[...new Set([...categories, form.category])].map((c) => <SelectItem key={c} value={c} text={c} />)}</Select>
            <Select id="p-rc" labelText="Revenue category (daily return)" value={form.revenue_category} onChange={(e) => setForm({ ...form, revenue_category: e.target.value })}>{[...new Set([...revenueCategories, form.revenue_category])].map((c) => <SelectItem key={c} value={c} text={c} />)}</Select>
          </div>
          <div className="brms-form__row">
            <Select id="p-unit" labelText="Unit" value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })}>{["bag", "kg", "litre", "unit", "chick"].map((u) => <SelectItem key={u} value={u} text={u} />)}</Select>
            <TextInput id="p-pack" labelText="Pack size (e.g. 50 kg)" value={form.pack_size} onChange={(e) => setForm({ ...form, pack_size: e.target.value })} />
          </div>
          <div className="brms-form__row"><TextInput id="p-price" labelText={`Selling price (${cur})`} type="number" min={0} value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} /><TextInput id="p-cost" labelText={`Unit cost (${cur})`} type="number" min={0} value={form.cost} onChange={(e) => setForm({ ...form, cost: e.target.value })} /></div>
          <div className="brms-form__row"><TextInput id="p-cover" labelText="Target cover (days)" type="number" min={1} value={form.reorder_days_cover} onChange={(e) => setForm({ ...form, reorder_days_cover: e.target.value })} /><TextInput id="p-min" labelText="Minimum stock per branch" type="number" min={0} value={form.min_stock} onChange={(e) => setForm({ ...form, min_stock: e.target.value })} /></div>
          <div className="brms-form__row">
            <Select id="p-src" labelText="Sourcing" value={form.sourcing} onChange={(e) => setForm({ ...form, sourcing: e.target.value })}><SelectItem value="produced" text="Produced in-house" /><SelectItem value="bought" text="Bought in for resale" /></Select>
            <TextInput id="p-supplier" labelText="Usual supplier (bought-in lines)" value={form.supplier} onChange={(e) => setForm({ ...form, supplier: e.target.value })} disabled={form.sourcing !== "bought"} />
          </div>
          <Select id="p-icon" labelText="Picture" value={form.icon} onChange={(e) => setForm({ ...form, icon: e.target.value })}><SelectItem value="" text="Automatic from category" />{["poultry", "cattle", "pig", "goat", "dog", "horse", "medicine", "supplement", "equipment"].map((i) => <SelectItem key={i} value={i} text={i} />)}</Select>
          <TextInput id="p-desc" labelText="Description" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          {edit && <Checkbox id="p-active" labelText="Active (sold at the till)" checked={form.active} onChange={(_e, { checked }) => setForm({ ...form, active: checked })} />}
        </div>
      </Modal>
    </section>
  );
}

/* ------------------------------------------------------------------ stock-outs */
function StockoutsTab({ isHQ, cur }: { isHQ: boolean; cur: string }) {
  const [days, setDays] = useState("28");
  const { data } = useSWR<{ id: number; at: string; business_date: string; branch: string; product: string; unit: string; quantity_requested: string; lost_revenue: string; customer: string | null; note: string | null }[]>(`/api/stockouts${qs({ days })}`);
  const total = (data ?? []).reduce((a, r) => a + Number(r.lost_revenue), 0);
  const byProduct = useMemo(() => { const m: Record<string, number> = {}; for (const r of data ?? []) m[r.product] = (m[r.product] ?? 0) + Number(r.lost_revenue); return Object.entries(m).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([group, value]) => ({ group, value })); }, [data]);
  return (
    <section className="brms-panel brms-panel--bordered" style={{ marginTop: 16 }}>
      <h3 className="brms-panel__title"><span><WarningAlt size={16} style={{ verticalAlign: "-2px", marginRight: 6 }} />Unmet demand · requests recorded at the till</span>
        <Select id="so-days" labelText="" hideLabel inline size="sm" value={days} onChange={(e) => setDays(e.target.value)}><SelectItem value="7" text="Last 7 days" /><SelectItem value="28" text="Last 28 days" /><SelectItem value="90" text="Last 90 days" /></Select>
      </h3>
      <p className="brms-panel__subtitle">{data?.length ?? 0} record(s), lost revenue {money(total, cur)} at list price. These requests feed the demand estimate so a branch that keeps running out is not planned as if it had no demand.</p>
      {byProduct.length > 0 && <div style={{ marginBottom: 12 }}><BranchBarChart data={byProduct} currency={cur} height="200px" color="#da1e28" /></div>}
      <div className="brms-table-wrap" style={{ maxHeight: "28rem", overflow: "auto" }}>
        <Table size="sm">
          <TableHead><TableRow><TableHeader>When</TableHeader>{isHQ && <TableHeader>Branch</TableHeader>}<TableHeader>Product</TableHeader><TableHeader style={{ textAlign: "right" }}>Requested</TableHeader><TableHeader style={{ textAlign: "right" }}>Lost revenue</TableHeader><TableHeader>Customer</TableHeader><TableHeader>Note</TableHeader></TableRow></TableHead>
          <TableBody>
            {(data ?? []).map((r) => (<TableRow key={r.id}><TableCell className="brms-muted">{fmtDateTime(r.at)}</TableCell>{isHQ && <TableCell>{r.branch}</TableCell>}<TableCell><strong>{r.product}</strong></TableCell><TableCell className="brms-amount">{Number(r.quantity_requested)} {r.unit}</TableCell><TableCell className="brms-amount">{money(r.lost_revenue, cur)}</TableCell><TableCell>{r.customer ?? <span className="brms-muted">walk-in</span>}</TableCell><TableCell className="brms-muted">{r.note}</TableCell></TableRow>))}
          </TableBody>
        </Table>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ movements */
function MovementsTab({ isHQ, branches }: { isHQ: boolean; branches: Branch[] }) {
  const [branch, setBranch] = useState("");
  const [type, setType] = useState("");
  const { data } = useSWR<{ id: number; at: string; sku: string; product: string; unit: string; location: string; movement_type: string; quantity: string; balance_after: string; reference: string | null; note: string | null }[]>(`/api/inventory/movements${qs({ branch_id: branch, movement_type: type, limit: 300 })}`);
  return (
    <section className="brms-panel brms-panel--bordered" style={{ marginTop: 16 }}>
      <h3 className="brms-panel__title">Stock ledger</h3>
      <p className="brms-panel__subtitle">Every change of a balance with the balance after it: production, dispatch, receipt, sale, void, adjustment, write-off and returns.</p>
      <div className="brms-filters" style={{ marginBottom: 8 }}>
        {isHQ && <Select id="mv-b" labelText="Location" value={branch} onChange={(e) => setBranch(e.target.value)} size="sm"><SelectItem value="" text="All" /><SelectItem value="0" text="Head Office warehouse" />{branches.map((b) => <SelectItem key={b.id} value={String(b.id)} text={b.name} />)}</Select>}
        <Select id="mv-t" labelText="Type" value={type} onChange={(e) => setType(e.target.value)} size="sm"><SelectItem value="" text="All" />{["production", "dispatch", "receipt", "sale", "sale_void", "adjustment", "write_off", "return_to_hq", "opening"].map((t) => <SelectItem key={t} value={t} text={t.replace("_", " ")} />)}</Select>
      </div>
      <div className="brms-table-wrap" style={{ maxHeight: "30rem", overflow: "auto" }}>
        <Table size="sm">
          <TableHead><TableRow><TableHeader>When</TableHeader><TableHeader>Location</TableHeader><TableHeader>Product</TableHeader><TableHeader>Type</TableHeader><TableHeader style={{ textAlign: "right" }}>Qty</TableHeader><TableHeader style={{ textAlign: "right" }}>Balance after</TableHeader><TableHeader>Reference</TableHeader><TableHeader>Note</TableHeader></TableRow></TableHead>
          <TableBody>
            {(data ?? []).map((m) => (<TableRow key={m.id}><TableCell className="brms-muted">{fmtDateTime(m.at)}</TableCell><TableCell>{m.location}</TableCell><TableCell><strong>{m.product}</strong></TableCell><TableCell>{m.movement_type.replace("_", " ")}</TableCell><TableCell className="brms-amount" style={{ color: Number(m.quantity) < 0 ? "#da1e28" : "#198038" }}>{Number(m.quantity) > 0 ? "+" : ""}{Number(m.quantity)}</TableCell><TableCell className="brms-amount">{Number(m.balance_after)}</TableCell><TableCell className="brms-mono">{m.reference}</TableCell><TableCell className="brms-muted">{m.note}</TableCell></TableRow>))}
          </TableBody>
        </Table>
      </div>
    </section>
  );
}

export default function InventoryPage() {
  return (
    <Suspense fallback={null}>
      <InventoryInner />
    </Suspense>
  );
}
