"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import useSWR from "swr";
import { Button, InlineNotification, Modal, Search, Select, SelectItem, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Tag, TextArea, TextInput } from "@carbon/react";
import { Add, DocumentPdf, Edit, UserMultiple } from "@carbon/icons-react";
import { useAuth } from "@/lib/auth";
import { api, qs } from "@/lib/api";
import { fmtDate, money } from "@/lib/format";
import { generateReport } from "@/lib/reports";
import type { Branch, Config } from "@/lib/types";
import type { Customer, CustomerInsights } from "@/lib/inventory-types";
import { PageHeader } from "@/components/PageHeader";
import { SideSheet } from "@/components/SideSheet";
import { BreakdownDonut } from "@/components/Charts";
import { usePageContext, useAssistant } from "@/lib/pagecontext";
import { AiSummary } from "@/components/assistant/AiSummary";

function CustomersInner() {
  const { user, isHQ, can } = useAuth();
  const { ask } = useAssistant();
  const router = useRouter();
  const params = useSearchParams();
  const { data: cfg } = useSWR<Config>("/api/config");
  const cur = cfg?.reporting_currency ?? "USD";
  const { data: branches } = useSWR<Branch[]>(isHQ ? "/api/branches" : null);
  const [q, setQ] = useState("");
  const [type, setType] = useState("");
  const [branch, setBranch] = useState("");
  const [days, setDays] = useState("90");
  const { data: list, mutate } = useSWR<Customer[]>(`/api/customers${qs({ q, customer_type: type, branch_id: branch, limit: 200 })}`);
  const { data: ci } = useSWR<CustomerInsights>(`/api/customers/insights${qs({ branch_id: branch, days })}`);
  const selectedId = params.get("id");
  const { data: detail } = useSWR<Customer>(selectedId ? `/api/customers/${selectedId}` : null);
  const [open, setOpen] = useState(false);
  const [edit, setEdit] = useState<Customer | null>(null);
  const [form, setForm] = useState({ customer_type: "individual" as "individual" | "company", name: "", phone: "", email: "", reference_number: "", tax_number: "", address: "", city: "", notes: "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [pdfBusy, setPdfBusy] = useState(false);
  const select = (id: number | null) => router.replace(id ? `/customers?id=${id}` : "/customers");
  useEffect(() => { if (selectedId && !detail) return; }, [selectedId, detail]);

  const openModal = (c: Customer | null) => {
    setEdit(c);
    setForm(c ? { customer_type: c.customer_type, name: c.name, phone: c.phone ?? "", email: c.email ?? "", reference_number: c.reference_number ?? "", tax_number: c.tax_number ?? "", address: c.address ?? "", city: c.city ?? "", notes: c.notes ?? "" } : { customer_type: "individual", name: "", phone: "", email: "", reference_number: "", tax_number: "", address: "", city: "", notes: "" });
    setErr(null);
    setOpen(true);
  };
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      const body = Object.fromEntries(Object.entries(form).map(([k, v]) => [k, v === "" ? null : v]));
      body.customer_type = form.customer_type;
      body.name = form.name;
      if (edit) await api(`/api/customers/${edit.id}`, { method: "PATCH", body });
      else await api("/api/customers", { method: "POST", body });
      setOpen(false);
      mutate();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  };

  const summary = ci ? { scope: branch ? branches?.find((b) => String(b.id) === branch)?.name : isHQ ? "all branches" : user?.branch?.name, window_days: ci.window_days, total_revenue: ci.total_revenue, segments: ci.segments, identified_share_pct: ci.identified_share_pct, repeat_rate_pct: ci.repeat_rate_pct, active_customers: ci.active_customers, top_customers: ci.top_customers.slice(0, 8), at_risk: ci.at_risk.slice(0, 8), selected: detail ? { name: detail.name, type: detail.customer_type, purchases: detail.purchases, lifetime_revenue: detail.lifetime_revenue, favourite_products: detail.favourite_products?.slice(0, 4), last_purchase: detail.last_purchase, usual_gap_days: detail.usual_gap_days } : undefined } : undefined;
  usePageContext({ route: "/customers", title: "Customers", description: "Who buys what: companies and individuals, loyalty, at-risk regulars", summary, suggestions: ["Which company customers matter most and what do they buy?", "Which regulars have gone quiet?", "What share of sales is anonymous walk-in trade?", "Compare what companies and individuals buy"] });

  return (
    <>
      <PageHeader
        eyebrow={isHQ ? "Head Office · commercial" : `${user?.branch?.name ?? "Branch"} · customers`}
        title="Customers"
        meta={ci && <><span>{ci.active_customers} active in {ci.window_days} days</span><span>{ci.identified_share_pct}% of revenue attributed</span><span>{ci.new_customers_this_month} new this month</span></>}
        actions={
          <>
            <Button kind="tertiary" onClick={() => ask("Who are the customers I should call this week and why?")}>Ask Revi</Button>
            <Button kind="tertiary" renderIcon={DocumentPdf} disabled={pdfBusy} onClick={async () => { setPdfBusy(true); try { await generateReport("customers", { branch_id: branch ? Number(branch) : null, days: Number(days) }, true); } finally { setPdfBusy(false); } }}>{pdfBusy ? "Generating…" : "Customer report PDF"}</Button>
            {can("pos") && <Button renderIcon={Add} onClick={() => openModal(null)}>Register customer</Button>}
          </>
        }
      />
      {ci && (
        <div className="brms-kpistrip">
          {ci.segments.map((s) => (<div key={s.segment}><strong>{s.segment === "walk_in" ? "Walk-in (anonymous)" : s.segment === "company" ? "Companies and farms" : "Individuals"}</strong><span>{money(s.revenue, cur)}</span><small>{s.share_pct}% · {s.sales} sales · avg {money(s.avg_ticket, cur)}{s.segment !== "walk_in" ? ` · ${s.customers} customers` : ""}</small></div>))}
          <div><strong>Repeat rate</strong><span>{ci.repeat_rate_pct}%</span><small>of {ci.active_customers} customers bought twice or more</small></div>
          <div className={ci.at_risk.length ? "is-warn" : ""}><strong>Regulars gone quiet</strong><span>{ci.at_risk.length}</span><small>silent longer than twice their usual gap</small></div>
        </div>
      )}
      <AiSummary kind="customers" payload={summary ?? null} title="Revi's read of the customer base" askPrompt="Which customers should we focus on this month?" />

      <section className="brms-two-col">
        <div className="brms-panel">
          <h3 className="brms-panel__title"><span><UserMultiple size={16} style={{ verticalAlign: "-2px", marginRight: 6 }} />Customer register</span></h3>
          <div className="brms-filters" style={{ marginBottom: 8 }}>
            <Search id="c-q" labelText="Search" placeholder="Name, phone, ID or registration number" value={q} onChange={(e) => setQ(e.target.value)} size="sm" />
            <Select id="c-type" labelText="Type" value={type} onChange={(e) => setType(e.target.value)} size="sm"><SelectItem value="" text="All" /><SelectItem value="company" text="Companies" /><SelectItem value="individual" text="Individuals" /></Select>
            {isHQ && <Select id="c-branch" labelText="Home branch" value={branch} onChange={(e) => setBranch(e.target.value)} size="sm"><SelectItem value="" text="All" />{branches?.map((b) => <SelectItem key={b.id} value={String(b.id)} text={b.name} />)}</Select>}
            <Select id="c-days" labelText="Window" value={days} onChange={(e) => setDays(e.target.value)} size="sm"><SelectItem value="30" text="30 days" /><SelectItem value="90" text="90 days" /><SelectItem value="180" text="180 days" /></Select>
          </div>
          <div className="brms-table-wrap" style={{ maxHeight: "34rem", overflow: "auto" }}>
            <Table size="sm">
              <TableHead><TableRow><TableHeader>Customer</TableHeader><TableHeader>Type</TableHeader><TableHeader>Contact</TableHeader><TableHeader>Home branch</TableHeader><TableHeader style={{ textAlign: "right" }}>Purchases</TableHeader><TableHeader style={{ textAlign: "right" }}>Lifetime ({cur})</TableHeader><TableHeader>Last purchase</TableHeader></TableRow></TableHead>
              <TableBody>
                {(list ?? []).map((c) => (
                  <TableRow key={c.id} onClick={() => select(c.id)} style={{ cursor: "pointer", background: String(c.id) === selectedId ? "#edf5ff" : undefined }}>
                    <TableCell><strong>{c.name}</strong>{c.reference_number && <div className="brms-muted" style={{ fontSize: 11 }}>{c.reference_number}</div>}</TableCell>
                    <TableCell><Tag size="sm" type={c.customer_type === "company" ? "blue" : "gray"}>{c.customer_type}</Tag></TableCell>
                    <TableCell className="brms-muted">{c.phone}{c.email ? <><br />{c.email}</> : null}</TableCell>
                    <TableCell>{c.branch ?? "—"}</TableCell>
                    <TableCell className="brms-amount">{c.purchases ?? 0}</TableCell>
                    <TableCell className="brms-amount">{money(c.lifetime_revenue ?? 0, cur)}</TableCell>
                    <TableCell className="brms-muted">{c.last_purchase ? fmtDate(c.last_purchase) : "—"}</TableCell>
                  </TableRow>
                ))}
                {list?.length === 0 && <TableRow><TableCell colSpan={7} className="brms-muted">No customers match.</TableCell></TableRow>}
              </TableBody>
            </Table>
          </div>
        </div>
        <div className="brms-panel">
          <h3 className="brms-panel__title">Revenue by segment</h3>
          {ci && <BreakdownDonut data={ci.segments.map((s) => ({ group: s.segment === "walk_in" ? "Walk-in" : s.segment === "company" ? "Companies" : "Individuals", value: s.revenue }))} title="" currency={cur} height="220px" />}
          <h3 className="brms-panel__title" style={{ marginTop: 12 }}>Top customers</h3>
          <Table size="sm">
            <TableHead><TableRow><TableHeader>Customer</TableHeader><TableHeader style={{ textAlign: "right" }}>Revenue</TableHeader><TableHeader style={{ textAlign: "right" }}>Share</TableHeader><TableHeader style={{ textAlign: "right" }}>Buys</TableHeader></TableRow></TableHead>
            <TableBody>{(ci?.top_customers ?? []).slice(0, 8).map((c) => (<TableRow key={c.customer_id} onClick={() => select(c.customer_id)} style={{ cursor: "pointer" }}><TableCell><strong>{c.name}</strong> <span className="brms-muted">{c.customer_type}</span></TableCell><TableCell className="brms-amount">{money(c.revenue, cur)}</TableCell><TableCell className="brms-amount">{c.share_pct}%</TableCell><TableCell className="brms-amount">{c.purchases}</TableCell></TableRow>))}</TableBody>
          </Table>
          {ci && ci.at_risk.length > 0 && (
            <>
              <h3 className="brms-panel__title" style={{ marginTop: 12 }}>Regulars who have gone quiet</h3>
              <Table size="sm">
                <TableHead><TableRow><TableHeader>Customer</TableHeader><TableHeader style={{ textAlign: "right" }}>Usual gap</TableHeader><TableHeader style={{ textAlign: "right" }}>Silent</TableHeader><TableHeader style={{ textAlign: "right" }}>Revenue</TableHeader></TableRow></TableHead>
                <TableBody>{ci.at_risk.slice(0, 8).map((c) => (<TableRow key={c.customer_id} onClick={() => select(c.customer_id)} style={{ cursor: "pointer" }}><TableCell><strong>{c.name}</strong></TableCell><TableCell className="brms-amount">{c.usual_gap_days} d</TableCell><TableCell className="brms-amount" style={{ color: "#da1e28" }}>{c.days_silent} d</TableCell><TableCell className="brms-amount">{money(c.revenue, cur)}</TableCell></TableRow>))}</TableBody>
              </Table>
            </>
          )}
        </div>
      </section>

      <SideSheet open={!!selectedId} onClose={() => select(null)} title={detail?.name ?? "Customer"} subtitle={detail ? `${detail.customer_type === "company" ? "Company" : "Individual"} · ${detail.branch ?? "no home branch"}${detail.phone ? ` · ${detail.phone}` : ""}` : ""}>
        {detail && (
          <div className="brms-customer-card">
            <div style={{ display: "flex", gap: 8 }}>
              {can("pos") && <Button kind="tertiary" size="sm" renderIcon={Edit} onClick={() => openModal(detail)}>Edit details</Button>}
              <Button kind="ghost" size="sm" onClick={() => ask(`Tell me about customer ${detail.name}: what they buy, how often, and whether anything has changed.`)}>Ask Revi about this customer</Button>
            </div>
            <div className="brms-kpistrip" style={{ marginBottom: 0 }}>
              <div><strong>Purchases</strong><span>{detail.purchases ?? 0}</span></div>
              <div><strong>Lifetime</strong><span>{money(detail.lifetime_revenue ?? 0, cur)}</span></div>
              <div><strong>Average ticket</strong><span>{money(detail.avg_ticket ?? 0, cur)}</span></div>
              <div><strong>Usual gap</strong><span>{detail.usual_gap_days != null ? `${detail.usual_gap_days} d` : "—"}</span></div>
            </div>
            <dl>
              <dt>Reference</dt><dd>{detail.reference_number ?? "—"}</dd>
              <dt>Tax number</dt><dd>{detail.tax_number ?? "—"}</dd>
              <dt>Email</dt><dd>{detail.email ?? "—"}</dd>
              <dt>Address</dt><dd>{[detail.address, detail.city].filter(Boolean).join(", ") || "—"}</dd>
              <dt>First purchase</dt><dd>{detail.first_purchase ? fmtDate(detail.first_purchase) : "—"}</dd>
              <dt>Last purchase</dt><dd>{detail.last_purchase ? fmtDate(detail.last_purchase) : "—"}</dd>
              <dt>Notes</dt><dd>{detail.notes ?? "—"}</dd>
            </dl>
            {detail.favourite_products && detail.favourite_products.length > 0 && (
              <>
                <h4 className="brms-panel__title" style={{ fontSize: 14 }}>What they buy</h4>
                <Table size="sm"><TableHead><TableRow><TableHeader>Product</TableHeader><TableHeader style={{ textAlign: "right" }}>Units</TableHeader><TableHeader style={{ textAlign: "right" }}>Revenue</TableHeader></TableRow></TableHead>
                  <TableBody>{detail.favourite_products.map((p) => (<TableRow key={p.product}><TableCell>{p.product}</TableCell><TableCell className="brms-amount">{p.units}</TableCell><TableCell className="brms-amount">{money(p.revenue, cur)}</TableCell></TableRow>))}</TableBody></Table>
              </>
            )}
            <h4 className="brms-panel__title" style={{ fontSize: 14 }}>Recent receipts</h4>
            <ul className="brms-feed" style={{ maxHeight: "20rem" }}>
              {(detail.recent_sales ?? []).map((s) => (<li key={s.id}><span className="brms-feed__time">{fmtDate(s.business_date, { day: "2-digit", month: "short" })}</span><span><div className="brms-feed__title" style={{ textDecoration: s.status === "voided" ? "line-through" : undefined }}>{money(s.total, s.currency)} · {s.branch}</div><div className="brms-feed__sub">{s.receipt_no} · {s.items}</div></span></li>))}
              {detail.recent_sales?.length === 0 && <li className="brms-feed__empty">No purchases recorded.</li>}
            </ul>
          </div>
        )}
      </SideSheet>

      <Modal open={open} modalHeading={edit ? `Edit ${edit.name}` : "Register a customer"} primaryButtonText={busy ? "Saving…" : "Save"} secondaryButtonText="Cancel" onRequestClose={() => setOpen(false)} onRequestSubmit={save} primaryButtonDisabled={busy || form.name.trim().length < 2} size="md">
        {err && <InlineNotification kind="error" title={err} lowContrast hideCloseButton style={{ maxWidth: "none" }} />}
        <div style={{ display: "grid", gap: 12 }}>
          <Select id="cu-type" labelText="Customer type" value={form.customer_type} onChange={(e) => setForm({ ...form, customer_type: e.target.value as "individual" | "company" })}><SelectItem value="individual" text="Individual" /><SelectItem value="company" text="Company, farm or institution" /></Select>
          <TextInput id="cu-name" labelText={form.customer_type === "company" ? "Registered name" : "Full name"} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <div className="brms-form__row"><TextInput id="cu-phone" labelText="Phone" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /><TextInput id="cu-email" labelText="Email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></div>
          <div className="brms-form__row"><TextInput id="cu-ref" labelText={form.customer_type === "company" ? "Company registration number" : "National ID"} value={form.reference_number} onChange={(e) => setForm({ ...form, reference_number: e.target.value })} /><TextInput id="cu-tax" labelText="Tax / VAT number" value={form.tax_number} onChange={(e) => setForm({ ...form, tax_number: e.target.value })} /></div>
          <div className="brms-form__row"><TextInput id="cu-addr" labelText="Address" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} /><TextInput id="cu-city" labelText="Town / city" value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} /></div>
          <TextArea id="cu-notes" labelText="Notes" rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
        </div>
      </Modal>
    </>
  );
}

export default function CustomersPage() {
  return (
    <Suspense fallback={null}>
      <CustomersInner />
    </Suspense>
  );
}
