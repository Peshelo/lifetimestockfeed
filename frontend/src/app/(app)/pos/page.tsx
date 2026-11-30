"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import useSWR, { useSWRConfig } from "swr";
import { Button, InlineNotification, Modal, NumberInput, Search, Select, SelectItem, Tag, TextInput, Toggle } from "@carbon/react";
import { Add, Checkmark, DocumentPdf, Receipt, RequestQuote, Subtract, TrashCan, Undo, UserFollow, Warning } from "@carbon/icons-react";
import { download } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { api, qs } from "@/lib/api";
import { fmtDateTime, fmtTime, isoToday, money } from "@/lib/format";
import type { Branch, Submission } from "@/lib/types";
import { productImage, type Catalog, type Customer, type Product, type Sale, type TodaySummary } from "@/lib/inventory-types";
import { PageHeader } from "@/components/PageHeader";
import { usePageContext, useAssistant } from "@/lib/pagecontext";
import { AiSummary } from "@/components/assistant/AiSummary";

interface CartLine { product: Product; qty: number }

function StockBadge({ p }: { p: Product }) {
  const q = p.on_hand ?? 0;
  const min = Number(p.min_stock || 0);
  if (q <= 0) return <span className="brms-stockbadge brms-stockbadge--out">Out of stock</span>;
  if (q <= min) return <span className="brms-stockbadge brms-stockbadge--low">{q} left</span>;
  if (q <= min * 2) return <span className="brms-stockbadge brms-stockbadge--watch">{q} in stock</span>;
  return <span className="brms-stockbadge">{q} in stock</span>;
}

export default function PosPage() {
  const { user, isHQ } = useAuth();
  const { ask } = useAssistant();
  const router = useRouter();
  const { mutate } = useSWRConfig();
  const { data: branches } = useSWR<Branch[]>(isHQ ? "/api/branches" : null);
  const [branchId, setBranchId] = useState("");
  useEffect(() => {
    if (isHQ && !branchId && branches?.length) setBranchId(String(branches[0].id));
  }, [isHQ, branchId, branches]);
  const bq = isHQ ? (branchId ? `?branch_id=${branchId}` : null) : "";
  const { data: cat, error: catErr } = useSWR<Catalog>(bq === null ? null : `/api/pos/catalog${bq}`);
  const { data: today } = useSWR<TodaySummary>(bq === null ? null : `/api/sales/today${bq}`, { refreshInterval: 15000 });
  const { data: recent } = useSWR<Sale[]>(bq === null ? null : `/api/sales${qs({ branch_id: isHQ ? branchId : undefined, business_date: isoToday(), limit: 10 })}`);
  const branch = cat?.branch;
  const reporting = cat?.reporting_currency ?? "USD";

  const [currency, setCurrency] = useState("USD");
  const [channel, setChannel] = useState("Cash");
  const [payRef, setPayRef] = useState("");
  const [discount, setDiscount] = useState("");
  const [note, setNote] = useState("");
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [cart, setCart] = useState<CartLine[]>([]);
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [custQuery, setCustQuery] = useState("");
  const [custOpen, setCustOpen] = useState(false);
  const [newCust, setNewCust] = useState({ customer_type: "individual" as "individual" | "company", name: "", phone: "", reference_number: "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [lastSale, setLastSale] = useState<Sale | null>(null);
  const [stockoutFor, setStockoutFor] = useState<Product | null>(null);
  const [stockoutQty, setStockoutQty] = useState(1);
  const [voidFor, setVoidFor] = useState<Sale | null>(null);
  const [voidReason, setVoidReason] = useState("");
  const [showReceipt, setShowReceipt] = useState(true);
  const [quoteName, setQuoteName] = useState("");
  const [quotePhone, setQuotePhone] = useState("");
  const [lastQuote, setLastQuote] = useState<{ id: number; quote_no: string; pdf: string } | null>(null);

  const { data: custHits } = useSWR<Customer[]>(custQuery.trim().length >= 2 ? `/api/customers${qs({ q: custQuery.trim(), limit: 8 })}` : null);
  const rate = currency === reporting ? 1 : Number(cat?.rates?.[currency]?.rate ?? 0);
  const products = useMemo(() => (cat?.products ?? []).filter((p) => (!category || p.category === category) && (!search || `${p.name} ${p.sku} ${p.category}`.toLowerCase().includes(search.toLowerCase()))), [cat, category, search]);
  const priceOf = (p: Product) => Number(p.prices?.[currency] ?? Number(p.price) * rate);
  const subtotal = cart.reduce((a, l) => a + priceOf(l.product) * l.qty, 0);
  const disc = Math.min(subtotal, Math.max(0, Number(discount) || 0));
  const total = Math.max(0, subtotal - disc);
  const totalRep = rate ? total / rate : 0;

  const add = (p: Product, n = 1) => {
    if ((p.on_hand ?? 0) <= 0) { setStockoutFor(p); setStockoutQty(1); return; }
    setCart((c) => {
      const i = c.findIndex((l) => l.product.id === p.id);
      const have = p.on_hand ?? 0;
      if (i >= 0) {
        const q = Math.min(have, c[i].qty + n);
        if (q === c[i].qty) setErr(`Only ${have} ${p.unit}(s) of ${p.name} on hand`);
        return c.map((l, j) => (j === i ? { ...l, qty: q } : l));
      }
      return [...c, { product: p, qty: Math.min(have, n) }];
    });
  };
  const setQty = (p: Product, q: number) => setCart((c) => (q <= 0 ? c.filter((l) => l.product.id !== p.id) : c.map((l) => (l.product.id === p.id ? { ...l, qty: Math.min(p.on_hand ?? q, q) } : l))));
  const refresh = () => mutate((k) => typeof k === "string" && /^\/api\/(pos|sales|inventory|dashboard|customers)/.test(k), undefined, { revalidate: true });

  const charge = async () => {
    if (!branch || cart.length === 0 || !rate) return;
    setBusy(true);
    setErr(null);
    try {
      const body: Record<string, unknown> = { branch_id: isHQ ? Number(branchId) : null, currency, payment_channel: channel, payment_reference: payRef || null, discount: disc ? disc.toFixed(2) : null, note: note || null, lines: cart.map((l) => ({ product_id: l.product.id, quantity: l.qty })) };
      if (customer) body.customer_id = customer.id;
      else if (newCust.name.trim().length >= 2) body.new_customer = { ...newCust, phone: newCust.phone || null, reference_number: newCust.reference_number || null };
      const sale = await api<Sale>("/api/sales", { method: "POST", body });
      setLastSale(sale);
      setShowReceipt(true);
      setCart([]);
      setDiscount("");
      setPayRef("");
      setNote("");
      setCustomer(null);
      setNewCust({ customer_type: "individual", name: "", phone: "", reference_number: "" });
      refresh();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Sale failed");
      refresh();
    } finally {
      setBusy(false);
    }
  };
  const saveQuote = async () => {
    if (!branch || cart.length === 0 || !rate) return;
    setBusy(true);
    setErr(null);
    try {
      const body: Record<string, unknown> = { branch_id: isHQ ? Number(branchId) : null, currency, discount: disc ? disc.toFixed(2) : null, note: note || null, lines: cart.map((l) => ({ product_id: l.product.id, quantity: l.qty })) };
      if (customer) body.customer_id = customer.id;
      else { body.customer_name = (newCust.name || quoteName) || null; body.customer_phone = (newCust.phone || quotePhone) || null; }
      const q = await api<{ id: number; quote_no: string; pdf: string }>("/api/quotations", { method: "POST", body });
      setLastQuote(q);
      setLastSale(null);
      setCart([]);
      setDiscount("");
      setQuoteName("");
      setQuotePhone("");
      await download(q.pdf, `${q.quote_no}.pdf`);
      refresh();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not save the quotation");
    } finally {
      setBusy(false);
    }
  };
  const recordStockout = async () => {
    if (!stockoutFor || !branch) return;
    setBusy(true);
    try {
      await api("/api/stockouts", { method: "POST", body: { branch_id: isHQ ? Number(branchId) : null, product_id: stockoutFor.id, quantity_requested: stockoutQty, customer_id: customer?.id ?? null, note: "Asked for at the till" } });
      setStockoutFor(null);
      refresh();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not record");
    } finally {
      setBusy(false);
    }
  };
  const doVoid = async () => {
    if (!voidFor) return;
    setBusy(true);
    try {
      await api(`/api/sales/${voidFor.id}/void`, { method: "POST", body: { reason: voidReason } });
      setVoidFor(null);
      setVoidReason("");
      if (lastSale?.id === voidFor.id) setLastSale(null);
      refresh();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not void");
    } finally {
      setBusy(false);
    }
  };
  const closeDay = async () => {
    if (!branch) return;
    setBusy(true);
    setErr(null);
    try {
      const sub = await api<Submission>("/api/submissions/from-pos", { method: "POST", body: { reporting_date: isoToday(), branch_id: isHQ ? Number(branchId) : null } });
      refresh();
      router.push(`/submissions/${sub.id}?created=1`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not close the day");
    } finally {
      setBusy(false);
    }
  };

  const ctx = today ? { branch: branch?.name, code: branch?.code, date: today.business_date, sales: today.sales, voided: today.voided, revenue: today.total_reporting, margin: today.margin_reporting, units: today.units, target: today.target, attainment_pct: today.attainment_pct, by_category: today.by_category, by_channel: today.by_channel, top_products: today.top_products, customers_identified: today.customers_identified, companies: today.companies, stockouts_today: today.stockouts_today, out_of_stock: (cat?.products ?? []).filter((p) => (p.on_hand ?? 0) <= 0).map((p) => p.name), low_stock: (cat?.products ?? []).filter((p) => (p.on_hand ?? 0) > 0 && (p.on_hand ?? 0) <= Number(p.min_stock)).map((p) => `${p.name} (${p.on_hand})`), day_closed: !!today.pos?.submission_id } : undefined;
  usePageContext({ route: "/pos", title: `Point of sale · ${branch?.name ?? ""}`, description: "Branch till: sell from stock, register customers, record unmet demand", summary: ctx, suggestions: ["What is selling best today?", "Which products am I about to run out of?", "How am I tracking against today's target?", "Who are my regular company customers?"] });

  if (isHQ && user?.role === "management") return <InlineNotification kind="info" title="Management accounts are read-only" subtitle="The point of sale is for branch staff and Head Office operators." lowContrast hideCloseButton style={{ maxWidth: "none" }} />;

  return (
    <>
      <PageHeader
        eyebrow={branch ? `${branch.name} · ${branch.code}` : "Point of sale"}
        title="Point of sale"
        meta={<span>Sell straight from the branch stock. Every sale updates Head Office, the day's revenue and the stock position in real time. Out-of-stock requests are recorded so Head Office can see unmet demand.</span>}
        actions={
          <>
            {isHQ && (
              <Select id="pos-branch" labelText="Selling for" value={branchId} onChange={(e) => { setBranchId(e.target.value); setCart([]); }} size="md" inline>
                {(branches ?? []).map((b) => <SelectItem key={b.id} value={String(b.id)} text={`${b.name} (${b.code})`} />)}
              </Select>
            )}
            <Button kind="ghost" as={Link} href="/inventory">Stock &amp; deliveries</Button>
            <Button kind="ghost" as={Link} href="/quotations">Quotations</Button>
            <Button kind="tertiary" onClick={() => ask("Which products should I push today and which am I about to run out of?")}>Ask Revi</Button>
          </>
        }
      />
      {catErr && <InlineNotification kind="error" title="Could not load the catalogue" subtitle={String(catErr.message)} lowContrast style={{ maxWidth: "none" }} />}
      {err && <InlineNotification kind="error" title="Point of sale" subtitle={err} lowContrast onCloseButtonClick={() => setErr(null)} style={{ marginBottom: 12, maxWidth: "none" }} />}

      {today && (
        <div className="brms-pos__today" style={{ marginBottom: 16 }}>
          <div><strong>Sales today</strong><span>{today.sales}</span></div>
          <div><strong>Revenue ({reporting})</strong><span>{money(today.total_reporting, reporting)}</span></div>
          <div><strong>Target</strong><span>{today.attainment_pct != null ? `${today.attainment_pct}%` : "—"}</span></div>
          <div><strong>Units sold</strong><span>{Number(today.units).toLocaleString()}</span></div>
          <div><strong>Customers identified</strong><span>{today.customers_identified}<small style={{ fontSize: 12, color: "#6f6f6f" }}> · {today.companies} companies</small></span></div>
          <div><strong>Unmet requests</strong><span style={{ color: today.stockouts_today.length ? "#da1e28" : undefined }}>{today.stockouts_today.length}</span></div>
          <div><strong>Margin</strong><span>{money(today.margin_reporting, reporting)}</span></div>
        </div>
      )}
      {today && today.sales > 0 && <AiSummary kind="pos_till" payload={ctx ?? null} title="Revi's read of today's trading" askPrompt="What should I push for the rest of the day and what should I ask Head Office for?" />}

      <div className="brms-pos">
        <div>
          <div className="brms-pos__toolbar">
            <Search id="pos-search" labelText="Find a product" placeholder="Search by name, SKU or category" value={search} onChange={(e) => setSearch(e.target.value)} size="md" />
            <Select id="pos-cur" labelText="Tender currency" value={currency} onChange={(e) => setCurrency(e.target.value)} size="md">
              {(cat?.currencies ?? ["USD"]).map((c) => <SelectItem key={c} value={c} text={c} />)}
            </Select>
            <Select id="pos-ch" labelText="Payment method" value={channel} onChange={(e) => setChannel(e.target.value)} size="md">
              {(cat?.channels ?? ["Cash"]).map((c) => <SelectItem key={c} value={c} text={c} />)}
            </Select>
          </div>
          <div className="brms-pos__cats">
            <button type="button" className={!category ? "is-active" : ""} onClick={() => setCategory("")}>All</button>
            {(cat?.categories ?? []).map((c) => <button key={c} type="button" className={category === c ? "is-active" : ""} onClick={() => setCategory(c)}>{c}</button>)}
          </div>
          {currency !== reporting && !rate && <InlineNotification kind="warning" title={`No ${currency} rate captured for today`} subtitle="Ask Finance to capture the rate, or tender in another currency." lowContrast hideCloseButton style={{ maxWidth: "none", marginBottom: 12 }} />}
          <div className="brms-pos__products">
            {products.map((p) => {
              const inCart = cart.find((l) => l.product.id === p.id)?.qty;
              const out = (p.on_hand ?? 0) <= 0;
              return (
                <button key={p.id} type="button" className={`brms-pos__product ${out ? "is-out" : ""}`} onClick={() => add(p)} title={out ? "Out of stock: click to record the request" : `Add ${p.name}`}>
                  <img src={productImage(p)} alt="" />
                  <StockBadge p={p} />
                  <strong>{p.name}</strong>
                  <span className="brms-pos__price">{rate ? money(priceOf(p), currency) : money(p.price, reporting)} <span className="brms-muted" style={{ fontWeight: 400 }}>/ {p.unit}</span></span>
                  <span>{p.category}{p.pack_size ? ` · ${p.pack_size}` : ""}{inCart ? ` · in cart ×${inCart}` : ""}{(p.in_transit ?? 0) > 0 ? ` · ${p.in_transit} on the way` : ""}</span>
                </button>
              );
            })}
            {cat && products.length === 0 && <p className="brms-muted">No products match.</p>}
          </div>
        </div>

        <aside className="brms-pos__cart">
          <h3 className="brms-panel__title">Current sale <Tag size="sm" type="teal">{branch?.name ?? "—"}</Tag></h3>
          {cart.length === 0 && <p className="brms-muted">Tap products to add them. Out-of-stock items open a request record instead.</p>}
          {cart.map((l) => (
            <div key={l.product.id} className="brms-pos__line">
              <span>{l.product.name}<br /><span className="brms-muted">{money(priceOf(l.product), rate ? currency : reporting)} per {l.product.unit} · {l.product.on_hand} on hand</span></span>
              <span style={{ display: "inline-flex", alignItems: "center", gap: 2 }}>
                <Button kind="ghost" size="sm" hasIconOnly iconDescription="Less" renderIcon={Subtract} onClick={() => setQty(l.product, l.qty - 1)} />
                <input aria-label="Quantity" type="number" min={1} max={l.product.on_hand} value={l.qty} onChange={(e) => setQty(l.product, Math.max(1, Number(e.target.value) || 1))} style={{ width: "3.2rem", textAlign: "center", font: "inherit", border: "1px solid #c6c6c6", padding: "2px" }} />
                <Button kind="ghost" size="sm" hasIconOnly iconDescription="More" renderIcon={Add} onClick={() => add(l.product)} />
              </span>
              <strong className="brms-amount">{money(priceOf(l.product) * l.qty, rate ? currency : reporting)}</strong>
            </div>
          ))}

          <div className="brms-pos__customer">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <strong style={{ fontSize: 13 }}>Customer</strong>
              <Toggle id="pos-cust" size="sm" labelText="" hideLabel labelA="Walk-in" labelB="Record customer" toggled={custOpen} onToggle={(v: boolean) => { setCustOpen(v); if (!v) { setCustomer(null); setNewCust({ customer_type: "individual", name: "", phone: "", reference_number: "" }); } }} />
            </div>
            {customer && (
              <div className="brms-pos__customer-hit">
                <span><strong>{customer.name}</strong> <Tag size="sm" type={customer.customer_type === "company" ? "blue" : "gray"}>{customer.customer_type}</Tag><br /><span className="brms-muted">{customer.phone ?? ""}{customer.purchases ? ` · ${customer.purchases} purchases` : ""}</span></span>
                <Button kind="ghost" size="sm" hasIconOnly iconDescription="Remove" renderIcon={TrashCan} onClick={() => setCustomer(null)} />
              </div>
            )}
            {custOpen && !customer && (
              <>
                <Search id="pos-cust-q" labelText="Find customer" placeholder="Name, phone or ID / registration number" value={custQuery} onChange={(e) => setCustQuery(e.target.value)} size="sm" />
                {custHits && custHits.length > 0 && custQuery.trim().length >= 2 && (
                  <div>
                    {custHits.map((c) => (
                      <div key={c.id} className="brms-pos__customer-hit">
                        <span><strong>{c.name}</strong> <span className="brms-muted">{c.customer_type} · {c.phone ?? "no phone"}{c.purchases ? ` · ${c.purchases} purchases` : ""}</span></span>
                        <Button kind="ghost" size="sm" onClick={() => { setCustomer(c); setCustQuery(""); }}>Select</Button>
                      </div>
                    ))}
                  </div>
                )}
                {custQuery.trim().length >= 2 && custHits && custHits.length === 0 && <p className="brms-muted" style={{ margin: 0, fontSize: 12 }}>No match. Register below; the sale will create the customer.</p>}
                <div style={{ display: "grid", gap: 8 }}>
                  <Select id="pos-nc-type" labelText="" hideLabel size="sm" value={newCust.customer_type} onChange={(e) => setNewCust({ ...newCust, customer_type: e.target.value as "individual" | "company" })}>
                    <SelectItem value="individual" text="New individual" /><SelectItem value="company" text="New company / farm" />
                  </Select>
                  <TextInput id="pos-nc-name" labelText="" hideLabel size="sm" placeholder={newCust.customer_type === "company" ? "Company or farm name" : "Full name"} value={newCust.name} onChange={(e) => setNewCust({ ...newCust, name: e.target.value })} />
                  <TextInput id="pos-nc-phone" labelText="" hideLabel size="sm" placeholder="Phone" value={newCust.phone} onChange={(e) => setNewCust({ ...newCust, phone: e.target.value })} />
                  <TextInput id="pos-nc-ref" labelText="" hideLabel size="sm" placeholder={newCust.customer_type === "company" ? "Company registration number" : "National ID (optional)"} value={newCust.reference_number} onChange={(e) => setNewCust({ ...newCust, reference_number: e.target.value })} />
                </div>
              </>
            )}
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
            <TextInput id="pos-disc" labelText={`Discount (${currency})`} size="sm" type="number" min={0} value={discount} onChange={(e) => setDiscount(e.target.value)} />
            <TextInput id="pos-ref" labelText="Payment reference" size="sm" value={payRef} onChange={(e) => setPayRef(e.target.value)} placeholder={channel === "Cash" ? "optional" : "transaction ref"} />
          </div>
          <TextInput id="pos-note" labelText="Note (optional)" size="sm" value={note} onChange={(e) => setNote(e.target.value)} />
          <div className="brms-pos__total"><span>Total</span><span>{rate ? money(total, currency) : "no rate"}</span></div>
          {currency !== reporting && rate > 0 && <div className="brms-muted" style={{ fontSize: 12 }}>≈ {money(totalRep, reporting)} at {rate} {currency}/{reporting}{disc ? ` · discount ${money(disc, currency)}` : ""}</div>}
          <Button renderIcon={Checkmark} onClick={charge} disabled={busy || cart.length === 0 || !rate || !branch}>{busy ? "Posting…" : `Complete sale ${rate ? money(total, currency) : ""}`}</Button>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <Button kind="tertiary" size="sm" renderIcon={RequestQuote} onClick={saveQuote} disabled={busy || cart.length === 0 || !rate || !branch} title="Save a priced quotation for the customer; converts to a sale later">Quotation PDF</Button>
            <Button kind="secondary" size="sm" onClick={() => setCart([])} disabled={cart.length === 0}>Clear</Button>
            {lastSale && lastSale.status === "completed" && <Button kind="danger--tertiary" size="sm" renderIcon={Undo} onClick={() => setVoidFor(lastSale)} disabled={busy}>Void last sale</Button>}
          </div>
          {cart.length > 0 && !customer && !custOpen && (
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              <TextInput id="q-name" labelText="Quote for (name, optional)" size="sm" value={quoteName} onChange={(e) => setQuoteName(e.target.value)} />
              <TextInput id="q-phone" labelText="Phone (optional)" size="sm" value={quotePhone} onChange={(e) => setQuotePhone(e.target.value)} />
            </div>
          )}
          {lastQuote && <InlineNotification kind="info" lowContrast title={`Quotation ${lastQuote.quote_no} saved`} subtitle="Convert it to a sale under Quotations when the customer returns." onCloseButtonClick={() => setLastQuote(null)} style={{ maxWidth: "none" }} />}
          {lastSale && <Button kind="tertiary" size="sm" renderIcon={DocumentPdf} onClick={() => download(`/api/sales/${lastSale.id}/receipt.pdf`, `receipt-${lastSale.receipt_no}.pdf`)}>Print receipt (PDF)</Button>}
          {lastSale && showReceipt && (
            <pre className="brms-pos__receipt">{[
              `${branch?.name ?? ""} · ${lastSale.receipt_no}`, `${fmtDateTime(lastSale.occurred_at)} · ${lastSale.cashier ?? ""}`, lastSale.customer ? `Customer: ${lastSale.customer.name}` : "Walk-in customer", "-".repeat(38),
              ...lastSale.lines.map((l) => `${Number(l.quantity)} x ${l.name.slice(0, 24).padEnd(24)} ${money(l.line_total, lastSale.currency)}`), "-".repeat(38),
              Number(lastSale.discount) > 0 ? `Discount ${money(lastSale.discount, lastSale.currency)}` : "", `TOTAL ${money(lastSale.total, lastSale.currency)}  (${lastSale.payment_channel})`, lastSale.currency !== reporting ? `Rate ${Number(lastSale.fx_rate)} ${lastSale.currency}/${reporting} → ${money(lastSale.total_reporting, reporting)}` : "", lastSale.status === "voided" ? "*** VOIDED ***" : "",
            ].filter(Boolean).join("\n")}</pre>
          )}

          <h3 className="brms-panel__title" style={{ marginTop: 8 }}><span><Receipt size={16} style={{ verticalAlign: "-2px", marginRight: 6 }} />Today at {branch?.name}</span><span className="brms-pulse" /></h3>
          {today?.pos?.submission_id ? (
            <>
              <InlineNotification kind="success" title={`Day closed (${today.pos.submission_status})`} lowContrast hideCloseButton style={{ maxWidth: "none" }} />
              <Button kind="tertiary" size="sm" onClick={() => router.push(`/submissions/${today.pos!.submission_id}`)}>Open submission</Button>
            </>
          ) : (
            <Button kind="tertiary" onClick={closeDay} disabled={busy || !today || today.sales === 0}>Close the day and submit revenue</Button>
          )}
          {today && today.top_products.length > 0 && <div className="brms-muted" style={{ fontSize: 12 }}>Best sellers: {today.top_products.slice(0, 3).map((t) => `${t.product} (${Number(t.units)})`).join(", ")}</div>}
          {recent && recent.length > 0 && (
            <ul className="brms-feed" style={{ maxHeight: "16rem" }}>
              {recent.map((s) => (
                <li key={s.id}>
                  <span className="brms-feed__time">{fmtTime(s.occurred_at)}</span>
                  <span>
                    <div className="brms-feed__title" style={{ textDecoration: s.status === "voided" ? "line-through" : undefined }}>{money(s.total, s.currency)} · {s.payment_channel}{s.customer ? ` · ${s.customer.name}` : ""}</div>
                    <div className="brms-feed__sub">{s.receipt_no} · {s.lines.map((l) => `${Number(l.quantity)}× ${l.name}`).join(", ")}</div>
                  </span>
                  <span style={{ display: "inline-flex" }}>
                    <Button kind="ghost" size="sm" hasIconOnly iconDescription="Receipt PDF" renderIcon={DocumentPdf} onClick={() => download(`/api/sales/${s.id}/receipt.pdf`, `receipt-${s.receipt_no}.pdf`)} />
                    {s.status === "completed" && <Button kind="ghost" size="sm" hasIconOnly iconDescription="Void" renderIcon={Undo} onClick={() => setVoidFor(s)} />}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </aside>
      </div>

      <Modal open={!!stockoutFor} modalHeading={`${stockoutFor?.name ?? ""} is out of stock`} primaryButtonText={busy ? "Recording…" : "Record the request"} secondaryButtonText="Cancel" onRequestClose={() => setStockoutFor(null)} onRequestSubmit={recordStockout} primaryButtonDisabled={busy} size="sm" danger>
        <p style={{ marginBottom: 12 }}><Warning size={16} style={{ verticalAlign: "-3px" }} /> Record what the customer asked for. Head Office sees unmet demand per branch and product and uses it to plan dispatches; the lost sale counts towards the replenishment case for your branch.</p>
        <NumberInput id="so-qty" label={`Quantity requested (${stockoutFor?.unit ?? "units"})`} min={1} value={stockoutQty} onChange={(_e: unknown, { value }: { value: number | string }) => setStockoutQty(Math.max(1, Number(value) || 1))} />
        {stockoutFor && (stockoutFor.in_transit ?? 0) > 0 && <p className="brms-muted" style={{ marginTop: 8 }}>{stockoutFor.in_transit} {stockoutFor.unit}(s) are already on the way from Head Office.</p>}
        {customer && <p className="brms-muted" style={{ marginTop: 8 }}>Will be linked to {customer.name}.</p>}
      </Modal>

      <Modal open={!!voidFor} modalHeading={`Void receipt ${voidFor?.receipt_no ?? ""}`} primaryButtonText={busy ? "Voiding…" : "Void sale"} secondaryButtonText="Keep" onRequestClose={() => setVoidFor(null)} onRequestSubmit={doVoid} primaryButtonDisabled={busy || voidReason.trim().length < 3} size="sm" danger>
        <p style={{ marginBottom: 12 }}>Stock goes back on the shelf and the amount is reversed in today&apos;s revenue. Head Office is notified; voids are reviewed in the audit trail.</p>
        <TextInput id="void-reason" labelText="Reason" value={voidReason} onChange={(e) => setVoidReason(e.target.value)} placeholder="e.g. customer changed order" />
      </Modal>

      <p className="brms-muted" style={{ fontSize: 12, marginTop: 16 }}><UserFollow size={14} style={{ verticalAlign: "-2px" }} /> Recording the customer on each sale lets Head Office analyse company versus individual demand and spot regulars who stop buying.</p>
    </>
  );
}
