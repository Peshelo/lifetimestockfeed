"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import useSWR, { useSWRConfig } from "swr";
import { Button, InlineNotification, Modal, Select, SelectItem, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Tag, TextInput, Checkbox } from "@carbon/react";
import { Checkmark, Close, DocumentPdf, Renew, Undo } from "@carbon/icons-react";
import { useAuth } from "@/lib/auth";
import { api, download, qs } from "@/lib/api";
import { fmtDate, fmtDateTime, money } from "@/lib/format";
import type { Branch, Config } from "@/lib/types";
import type { Quotation, QuotationAnalytics } from "@/lib/inventory-types";
import { PageHeader } from "@/components/PageHeader";
import { BranchBarChart } from "@/components/Charts";
import { usePageContext, useAssistant } from "@/lib/pagecontext";
import { AiSummary } from "@/components/assistant/AiSummary";

const STATUS_TAG: Record<string, "blue" | "green" | "red" | "gray"> = { open: "blue", converted: "green", declined: "red", expired: "gray" };

function QuotationsInner() {
  const { user, isHQ, can } = useAuth();
  const { ask } = useAssistant();
  const { mutate } = useSWRConfig();
  const params = useSearchParams();
  const { data: cfg } = useSWR<Config>("/api/config");
  const cur = cfg?.reporting_currency ?? "USD";
  const { data: branches } = useSWR<Branch[]>(isHQ ? "/api/branches" : null);
  const [branch, setBranch] = useState("");
  const [status, setStatus] = useState(params.get("status") ?? "");
  const [days, setDays] = useState("90");
  const { data: list, mutate: refetch } = useSWR<Quotation[]>(`/api/quotations${qs({ branch_id: branch, status, limit: 200 })}`);
  const { data: an } = useSWR<QuotationAnalytics>(`/api/quotations/analytics${qs({ branch_id: branch, days })}`);
  const [convert, setConvert] = useState<Quotation | null>(null);
  const [channel, setChannel] = useState("Cash");
  const [payRef, setPayRef] = useState("");
  const [register, setRegister] = useState(true);
  const [decline, setDecline] = useState<Quotation | null>(null);
  const [reason, setReason] = useState("Price too high");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const refresh = () => { refetch(); mutate((k) => typeof k === "string" && /^\/api\/(quotations|sales|pos|inventory|dashboard)/.test(k), undefined, { revalidate: true }); };

  const doConvert = async () => {
    if (!convert) return;
    setBusy(true);
    setMsg(null);
    try {
      const r = await api<{ sale: { receipt_no: string; id: number } }>(`/api/quotations/${convert.id}/convert`, { method: "POST", body: { payment_channel: channel, payment_reference: payRef || null, register_customer: register && !convert.customer, customer_type: "individual" } });
      setMsg({ kind: "success", text: `${convert.quote_no} converted to sale ${r.sale.receipt_no}. Stock and today's revenue are updated.` });
      setConvert(null);
      setPayRef("");
      refresh();
    } catch (e) {
      setMsg({ kind: "error", text: e instanceof Error ? e.message : "Could not convert" });
    } finally {
      setBusy(false);
    }
  };
  const doOutcome = async (q: Quotation, st: "declined" | "expired" | "open", why?: string) => {
    setBusy(true);
    setMsg(null);
    try {
      await api(`/api/quotations/${q.id}/outcome`, { method: "POST", body: { status: st, reason: why ?? null } });
      setDecline(null);
      refresh();
    } catch (e) {
      setMsg({ kind: "error", text: e instanceof Error ? e.message : "Failed" });
    } finally {
      setBusy(false);
    }
  };

  const ctx = an ? { scope: branch ? branches?.find((b) => String(b.id) === branch)?.name : isHQ ? "all branches" : user?.branch?.name, ...an, products: an.products.slice(0, 10), by_branch: an.by_branch, most_requested_not_bought: an.most_requested_not_bought.slice(0, 8) } : undefined;
  usePageContext({ route: "/quotations", title: "Quotations", description: "What customers ask for, whether they buy, and why not", summary: ctx, suggestions: ["What are customers asking for that we do not convert?", "How much quoted value did we lose because stock was short?", "Which branch converts quotations best?", "What are the main reasons customers decline?"] });

  return (
    <>
      <PageHeader
        eyebrow={isHQ ? "Head Office · commercial" : `${user?.branch?.name ?? "Branch"} · quotations`}
        title="Quotations"
        meta={an && <><span>{an.quotes} quotes in {an.window_days} days</span><span>{an.conversion_pct}% converted</span><span>{money(an.value_quoted, cur)} quoted · {money(an.value_won, cur)} won</span></>}
        actions={<><Button kind="ghost" renderIcon={Renew} onClick={refresh}>Refresh</Button><Button kind="tertiary" onClick={() => ask("What are customers asking for in quotations that we are not converting, and why?")}>Ask Revi</Button>{can("pos") && <Button as={Link} href="/pos">New quotation at the till</Button>}</>}
      />
      {msg && <InlineNotification kind={msg.kind} title={msg.text} lowContrast onCloseButtonClick={() => setMsg(null)} style={{ maxWidth: "none", marginBottom: 12 }} />}
      {an && (
        <div className="brms-kpistrip">
          <div><strong>Quotations</strong><span>{an.quotes}</span><small>{an.open} open · {an.declined} declined · {an.expired} expired</small></div>
          <div className={an.conversion_pct >= 50 ? "is-good" : "is-warn"}><strong>Conversion</strong><span>{an.conversion_pct}%</span><small>{an.converted} became sales</small></div>
          <div><strong>Value quoted</strong><span>{money(an.value_quoted, cur)}</span><small>avg {money(an.avg_quote, cur)}</small></div>
          <div className="is-good"><strong>Value won</strong><span>{money(an.value_won, cur)}</span></div>
          <div className={an.value_lost_stock ? "is-bad" : ""}><strong>Lost for lack of stock</strong><span>{money(an.value_lost_stock, cur)}</span><small>quotes with a short line, not converted</small></div>
          <div><strong>Top decline reason</strong><span style={{ fontSize: 15 }}>{an.decline_reasons[0]?.reason ?? "—"}</span><small>{an.decline_reasons[0] ? `${an.decline_reasons[0].count} quotes` : ""}</small></div>
        </div>
      )}
      <AiSummary kind="quotations" payload={ctx ?? null} title="Revi's read of what customers want" askPrompt="Which products should we stock or re-price based on quotations?" />

      <section className="brms-two-col">
        <div className="brms-panel">
          <h3 className="brms-panel__title">Most requested products <Select id="q-days" labelText="" hideLabel inline size="sm" value={days} onChange={(e) => setDays(e.target.value)}><SelectItem value="28" text="28 days" /><SelectItem value="90" text="90 days" /><SelectItem value="180" text="180 days" /></Select></h3>
          <p className="brms-panel__subtitle">Units quoted versus units that became sales. A big gap means demand we are not converting: stock, price or terms.</p>
          <div className="brms-table-wrap">
            <Table size="sm">
              <TableHead><TableRow><TableHeader>Product</TableHeader><TableHeader style={{ textAlign: "right" }}>Quotes</TableHeader><TableHeader style={{ textAlign: "right" }}>Units quoted</TableHeader><TableHeader style={{ textAlign: "right" }}>Units won</TableHeader><TableHeader style={{ textAlign: "right" }}>Conversion</TableHeader><TableHeader style={{ textAlign: "right" }}>Short at quote</TableHeader><TableHeader style={{ textAlign: "right" }}>Value quoted</TableHeader></TableRow></TableHead>
              <TableBody>{(an?.products ?? []).slice(0, 15).map((p) => (<TableRow key={p.product_id}><TableCell><strong>{p.product}</strong></TableCell><TableCell className="brms-amount">{p.quotes}</TableCell><TableCell className="brms-amount">{p.units_quoted.toLocaleString()}</TableCell><TableCell className="brms-amount">{p.units_won.toLocaleString()}</TableCell><TableCell className="brms-amount"><span className={p.conversion_pct >= 50 ? "brms-delta--up" : "brms-delta--down"}>{p.conversion_pct}%</span></TableCell><TableCell className="brms-amount">{p.short_quotes || "—"}</TableCell><TableCell className="brms-amount">{money(p.value_quoted, cur)}</TableCell></TableRow>))}</TableBody>
            </Table>
          </div>
        </div>
        <div className="brms-panel">
          <h3 className="brms-panel__title">Quoted value by branch ({cur})</h3>
          {an && an.by_branch.length > 0 && <BranchBarChart data={an.by_branch.map((b) => ({ group: b.branch, value: b.value }))} currency={cur} height="200px" />}
          <h3 className="brms-panel__title" style={{ marginTop: 12 }}>Why customers decline</h3>
          <Table size="sm"><TableBody>{(an?.decline_reasons ?? []).map((r) => (<TableRow key={r.reason}><TableCell>{r.reason}</TableCell><TableCell className="brms-amount">{r.count}</TableCell></TableRow>))}{an?.decline_reasons.length === 0 && <TableRow><TableCell className="brms-muted">No declines recorded.</TableCell></TableRow>}</TableBody></Table>
          <h3 className="brms-panel__title" style={{ marginTop: 12 }}>By customer type</h3>
          <Table size="sm"><TableHead><TableRow><TableHeader>Segment</TableHeader><TableHeader style={{ textAlign: "right" }}>Quotes</TableHeader><TableHeader style={{ textAlign: "right" }}>Converted</TableHeader><TableHeader style={{ textAlign: "right" }}>Value</TableHeader></TableRow></TableHead><TableBody>{(an?.by_customer_type ?? []).map((r) => (<TableRow key={r.segment}><TableCell>{r.segment.replace("_", " ")}</TableCell><TableCell className="brms-amount">{r.quotes}</TableCell><TableCell className="brms-amount">{r.converted}</TableCell><TableCell className="brms-amount">{money(r.value, cur)}</TableCell></TableRow>))}</TableBody></Table>
        </div>
      </section>

      <section className="brms-panel brms-panel--bordered">
        <h3 className="brms-panel__title">Quotation register</h3>
        <div className="brms-filters" style={{ marginBottom: 8 }}>
          {isHQ && <Select id="q-branch" labelText="Branch" value={branch} onChange={(e) => setBranch(e.target.value)} size="sm"><SelectItem value="" text="All" />{branches?.map((b) => <SelectItem key={b.id} value={String(b.id)} text={b.name} />)}</Select>}
          <Select id="q-status" labelText="Status" value={status} onChange={(e) => setStatus(e.target.value)} size="sm"><SelectItem value="" text="All" /><SelectItem value="open" text="Open" /><SelectItem value="converted" text="Converted" /><SelectItem value="declined" text="Declined" /><SelectItem value="expired" text="Expired" /></Select>
        </div>
        <div className="brms-table-wrap" style={{ maxHeight: "32rem", overflow: "auto" }}>
          <Table size="sm">
            <TableHead><TableRow><TableHeader>Quote</TableHeader>{isHQ && <TableHeader>Branch</TableHeader>}<TableHeader>Date</TableHeader><TableHeader>Customer</TableHeader><TableHeader>Items</TableHeader><TableHeader style={{ textAlign: "right" }}>Total</TableHeader><TableHeader>Status</TableHeader><TableHeader /></TableRow></TableHead>
            <TableBody>
              {(list ?? []).map((q) => (
                <TableRow key={q.id}>
                  <TableCell className="brms-mono">{q.quote_no}{q.stock_short && <Tag size="sm" type="magenta" style={{ marginLeft: 6 }}>stock short</Tag>}</TableCell>
                  {isHQ && <TableCell>{q.branch?.name}</TableCell>}
                  <TableCell className="brms-muted">{fmtDateTime(q.created_at)}<br /><span style={{ fontSize: 11 }}>valid to {q.valid_until ? fmtDate(q.valid_until) : "—"}</span></TableCell>
                  <TableCell>{q.customer_name ?? <span className="brms-muted">walk-in</span>}{q.customer && <Tag size="sm" type={q.customer.customer_type === "company" ? "blue" : "gray"} style={{ marginLeft: 6 }}>{q.customer.customer_type}</Tag>}</TableCell>
                  <TableCell style={{ maxWidth: 360, whiteSpace: "normal" }}>{q.lines.map((l) => `${Number(l.quantity)}× ${l.name}`).join(", ")}</TableCell>
                  <TableCell className="brms-amount">{money(q.total, q.currency)}</TableCell>
                  <TableCell><Tag size="sm" type={STATUS_TAG[q.status] ?? "gray"}>{q.status}</Tag>{q.outcome_reason && <div className="brms-muted" style={{ fontSize: 11 }}>{q.outcome_reason}</div>}</TableCell>
                  <TableCell style={{ whiteSpace: "nowrap" }}>
                    <Button kind="ghost" size="sm" renderIcon={DocumentPdf} onClick={() => download(q.pdf, `${q.quote_no}.pdf`)}>PDF</Button>
                    {q.status === "open" && can("pos") && <Button kind="ghost" size="sm" renderIcon={Checkmark} onClick={() => { setConvert(q); setChannel("Cash"); }}>Convert to sale</Button>}
                    {q.status === "open" && can("pos") && <Button kind="ghost" size="sm" renderIcon={Close} onClick={() => { setDecline(q); setReason("Price too high"); }}>Declined</Button>}
                    {(q.status === "declined" || q.status === "expired") && can("pos") && <Button kind="ghost" size="sm" renderIcon={Undo} onClick={() => doOutcome(q, "open")}>Reopen</Button>}
                    {q.converted_sale_id && <Button kind="ghost" size="sm" onClick={() => download(`/api/sales/${q.converted_sale_id}/receipt.pdf`, "receipt.pdf")}>Receipt</Button>}
                  </TableCell>
                </TableRow>
              ))}
              {list?.length === 0 && <TableRow><TableCell colSpan={8} className="brms-muted">No quotations match.</TableCell></TableRow>}
            </TableBody>
          </Table>
        </div>
      </section>

      <Modal open={!!convert} modalHeading={`Convert ${convert?.quote_no ?? ""} to a sale`} primaryButtonText={busy ? "Converting…" : "Complete sale"} secondaryButtonText="Cancel" onRequestClose={() => setConvert(null)} onRequestSubmit={doConvert} primaryButtonDisabled={busy} size="sm">
        <p className="brms-muted" style={{ marginBottom: 12 }}>The quoted prices are honoured. Stock is deducted now; if a line is no longer in stock the conversion is refused and you can edit the sale at the till instead.</p>
        <Select id="cv-ch" labelText="Payment method" value={channel} onChange={(e) => setChannel(e.target.value)}>{(cfg?.channels ?? ["Cash"]).filter((c) => c !== "Mixed").map((c) => <SelectItem key={c} value={c} text={c} />)}</Select>
        <TextInput id="cv-ref" labelText="Payment reference (optional)" value={payRef} onChange={(e) => setPayRef(e.target.value)} style={{ marginTop: 12 }} />
        {convert && !convert.customer && convert.customer_name && <Checkbox id="cv-reg" labelText={`Register ${convert.customer_name} as a customer`} checked={register} onChange={(_e, { checked }) => setRegister(checked)} />}
      </Modal>
      <Modal open={!!decline} modalHeading={`${decline?.quote_no ?? ""}: customer did not buy`} primaryButtonText={busy ? "Saving…" : "Record"} secondaryButtonText="Cancel" onRequestClose={() => setDecline(null)} onRequestSubmit={() => decline && doOutcome(decline, "declined", reason)} primaryButtonDisabled={busy || reason.trim().length < 3} size="sm">
        <Select id="dc-reason" labelText="Reason" value={reason} onChange={(e) => setReason(e.target.value)}>{["Price too high", "Found cheaper elsewhere", "Needed stock we did not have", "Will buy next month", "Wanted credit terms", "Transport not available", "Other"].map((r) => <SelectItem key={r} value={r} text={r} />)}</Select>
        {reason === "Other" && <TextInput id="dc-other" labelText="Say why" value="" onChange={(e) => setReason(e.target.value)} style={{ marginTop: 12 }} />}
      </Modal>
    </>
  );
}

export default function QuotationsPage() {
  return (
    <Suspense fallback={null}>
      <QuotationsInner />
    </Suspense>
  );
}
