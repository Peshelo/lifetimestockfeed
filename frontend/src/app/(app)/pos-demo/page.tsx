"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import useSWR, { useSWRConfig } from "swr";
import { ActionableNotification, Button, InlineNotification, PasswordInput, Select, SelectItem, Tag, TextInput, Toggle } from "@carbon/react";
import { Api } from "@carbon/icons-react";
import { IntegrationGuide } from "@/components/IntegrationGuide";
import { SideSheet } from "@/components/SideSheet";
import { Add, Checkmark, Receipt, Subtract, Undo } from "@carbon/icons-react";
import { useAuth } from "@/lib/auth";
import { api, qs } from "@/lib/api";
import { fmtDateTime, fmtTime, isoToday, money } from "@/lib/format";
import type { Branch, Config, PosSummary, PosTransaction, RateInfo, Submission } from "@/lib/types";
import { PageHeader } from "@/components/PageHeader";
import { usePageContext } from "@/lib/pagecontext";
import { AiSummary } from "@/components/assistant/AiSummary";

const PRODUCTS = [
  { sku: "GROC-01", name: "Groceries basket", usd: 18.5, img: "/pos/groceries.svg", category: "Retail sales" },
  { sku: "FUEL-20", name: "Fuel 20 L", usd: 31.0, img: "/pos/fuel.svg", category: "Retail sales" },
  { sku: "AIR-05", name: "Airtime bundle", usd: 5.0, img: "/pos/airtime.svg", category: "Services" },
  { sku: "HARD-01", name: "Hardware", usd: 42.0, img: "/pos/hardware.svg", category: "Retail sales" },
  { sku: "PHAR-01", name: "Pharmacy", usd: 12.0, img: "/pos/pharmacy.svg", category: "Retail sales" },
  { sku: "BEV-01", name: "Beverages", usd: 7.5, img: "/pos/beverages.svg", category: "Retail sales" },
  { sku: "STAT-01", name: "Stationery", usd: 9.0, img: "/pos/stationery.svg", category: "Retail sales" },
  { sku: "CLO-01", name: "Clothing", usd: 25.0, img: "/pos/clothing.svg", category: "Retail sales" },
];

export default function PosDemoPage() {
  const { user, isHQ } = useAuth();
  const router = useRouter();
  const { mutate } = useSWRConfig();
  const { data: cfg } = useSWR<Config>("/api/config");
  const { data: branches } = useSWR<Branch[]>(isHQ ? "/api/branches" : null);
  const posBranches = useMemo(() => (branches ?? []).filter((b) => b.pos_enabled), [branches]);
  const [branchId, setBranchId] = useState("");
  const branch = isHQ ? posBranches.find((b) => String(b.id) === branchId) : user?.branch;
  useEffect(() => {
    if (isHQ && !branchId && posBranches.length) setBranchId(String(posBranches[0].id));
  }, [isHQ, branchId, posBranches]);

  const [useKey, setUseKey] = useState(false);
  const [apiKey, setApiKey] = useState("");
  const [currency, setCurrency] = useState("USD");
  const [channel, setChannel] = useState("Cash");
  const [cashier, setCashier] = useState(user?.full_name ?? "");
  const [cart, setCart] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<string | null>(null);
  const [lastSale, setLastSale] = useState<{ external_id: string; amount: number; currency: string; channel: string } | null>(null);
  const [docsOpen, setDocsOpen] = useState(false);

  const reporting = cfg?.reporting_currency ?? "USD";
  const { data: ratesRes } = useSWR<{ rates: Record<string, RateInfo> }>("/api/rates/latest");
  const rate = currency === reporting ? 1 : Number(ratesRes?.rates?.[currency]?.rate ?? 0);
  const today = isoToday();
  const { data: summaries } = useSWR<PosSummary[]>(branch ? `/api/pos/summary${qs({ business_date: today, branch_id: isHQ ? branch.id : undefined })}` : null, { refreshInterval: 10000 });
  const summary = summaries?.[0];
  const { data: recent } = useSWR<PosTransaction[]>(branch ? `/api/pos/transactions${qs({ business_date: today, branch_id: isHQ ? branch.id : undefined, limit: 12 })}` : null, { refreshInterval: 10000 });

  const items = PRODUCTS.filter((p) => cart[p.sku]).map((p) => ({ ...p, qty: cart[p.sku] }));
  const totalUsd = items.reduce((a, p) => a + p.usd * p.qty, 0);
  const totalLocal = rate ? totalUsd * rate : 0;
  const posSummary = summary
    ? { branch: summary.branch.name, code: summary.branch.code, daily_target: summary.branch.daily_target, business_date: summary.business_date, sales: summary.transactions, refunds: summary.refunds, by_currency: summary.by_currency, total_reporting: summary.total_reporting, last_transaction_at: summary.last_transaction_at, day_closed: !!summary.submission_id, submission_status: summary.submission_status, recent: (recent ?? []).slice(0, 8).map((t) => ({ at: t.occurred_at, amount: t.amount, currency: t.currency, channel: t.payment_channel })) }
    : undefined;
  usePageContext({
    route: "/pos-demo",
    title: `POS terminal · ${branch?.name ?? ""}`,
    description: "Live point-of-sale feed for today",
    summary: posSummary,
    suggestions: ["How is today's POS pace versus target?", "What is the cash versus card split today?", "Should this branch close the day now?"],
  });

  const refresh = () => mutate((k) => typeof k === "string" && (k.startsWith("/api/pos") || k.startsWith("/api/dashboard")), undefined, { revalidate: true });

  const post = async (amount: number, cur: string, ch: string, lineItems: { sku: string; name: string; qty: number; unit_price: number }[], suffix = "") => {
    if (!branch) return;
    const external_id = `${branch.code}-WEB-${Date.now()}${suffix}`;
    const headers = useKey && apiKey ? { "X-API-Key": apiKey.trim() } : undefined;
    await api("/api/pos/transactions", { method: "POST", headers, body: { external_id, amount: amount.toFixed(2), currency: cur, payment_channel: ch, category: lineItems[0]?.sku.startsWith("AIR") ? "Services" : "Retail sales", terminal_id: "WEB-DEMO-01", cashier: cashier || null, items: lineItems, branch_code: branch.code } });
    return external_id;
  };

  const charge = async () => {
    if (!branch || items.length === 0 || !rate) return;
    setBusy(true);
    setErr(null);
    try {
      const amount = Math.round(totalLocal * 100) / 100;
      const lineItems = items.map((p) => ({ sku: p.sku, name: p.name, qty: p.qty, unit_price: Math.round(p.usd * rate * 100) / 100 }));
      const id = await post(amount, currency, channel, lineItems);
      setLastSale({ external_id: id!, amount, currency, channel });
      setReceipt([`${cfg?.organisation_name ?? "Head Office"} · ${branch.name}`, `Terminal WEB-DEMO-01 · ${new Date().toLocaleString("en-GB")}`, `Cashier ${cashier || "—"}`, "-".repeat(36), ...lineItems.map((l) => `${l.qty} x ${l.name.padEnd(20)} ${money(l.unit_price * l.qty, currency)}`), "-".repeat(36), `TOTAL ${money(amount, currency)}  (${channel})`, currency !== reporting ? `Rate ${rate} ${currency}/${reporting} → ${money(amount / rate, reporting)}` : "", `Ref ${id}`].filter(Boolean).join("\n"));
      setCart({});
      refresh();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Sale failed");
    } finally {
      setBusy(false);
    }
  };

  const refund = async () => {
    if (!lastSale || !branch) return;
    setBusy(true);
    setErr(null);
    try {
      await post(-lastSale.amount, lastSale.currency, lastSale.channel, [{ sku: "REFUND", name: `Refund ${lastSale.external_id}`, qty: 1, unit_price: -lastSale.amount }], "-R");
      setReceipt(`REFUND ${money(lastSale.amount, lastSale.currency)} against ${lastSale.external_id}`);
      setLastSale(null);
      refresh();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Refund failed");
    } finally {
      setBusy(false);
    }
  };

  const closeDay = async () => {
    if (!branch) return;
    setBusy(true);
    setErr(null);
    try {
      const sub = await api<Submission>("/api/submissions/from-pos", { method: "POST", body: { reporting_date: today, branch_id: isHQ ? branch.id : null } });
      refresh();
      router.push(`/submissions/${sub.id}?created=1`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not close the day");
    } finally {
      setBusy(false);
    }
  };

  if (!isHQ && !user?.branch?.pos_enabled) {
    return <InlineNotification kind="info" title="POS integration is not enabled for your branch" subtitle="Ask the administrator to enable the POS feed under Administration → Branches." lowContrast hideCloseButton style={{ maxWidth: "none" }} />;
  }

  return (
    <>
      <PageHeader
        eyebrow="POS integration"
        title="Point-of-sale integration"
        meta={<span>Branches sell on the built-in <Link href="/pos">point of sale</Link>, which updates Head Office in real time. Where a branch runs third-party till software instead, that software posts each sale directly to the same API with an API key. The demonstration terminal below exercises that API; open the API documentation for the specification and copyable code.</span>}
        actions={
          <>
            {isHQ && (
              <Select id="pos-branch" labelText="Branch" value={branchId} onChange={(e) => setBranchId(e.target.value)} size="md" inline>
                {posBranches.map((b) => <SelectItem key={b.id} value={String(b.id)} text={`${b.name} (${b.code})`} />)}
                {posBranches.length === 0 && <SelectItem value="" text="No POS-enabled branches" />}
              </Select>
            )}
            <Button kind="ghost" as={Link} href="/dashboard">Open Head Office dashboard</Button>
            <Button kind="tertiary" renderIcon={Api} onClick={() => setDocsOpen(true)}>API documentation</Button>
          </>
        }
      />
      <SideSheet open={docsOpen} onClose={() => setDocsOpen(false)} title="POS and accounting integration" subtitle="Production specification: authentication, endpoints, payload, retries, day close, errors and sample code you can copy.">
        <IntegrationGuide />
      </SideSheet>

      <ActionableNotification kind="warning" lowContrast hideCloseButton inline style={{ maxWidth: "none", marginBottom: 12 }} title="Demonstration only" subtitle="This screen stands in for a real till so the live data flow can be shown with pictures. Production branches integrate their POS directly with the API; nothing is keyed here." actionButtonLabel="API documentation" onActionButtonClick={() => setDocsOpen(true)} />
      <div className="brms-steps">
        <div><strong>1 · Sale at the till</strong>Items, currency and payment method captured by the POS.</div>
        <div><strong>2 · Secure API call</strong>POST /api/pos/transactions with an X-API-Key (or the signed-in branch user).</div>
        <div><strong>3 · Conversion</strong>Amount converted to {reporting} at the rate effective today ({ratesRes?.rates?.ZWG?.rate ? `ZWG ${Number(ratesRes.rates.ZWG.rate).toFixed(2)} per ${reporting}` : "rates captured by Finance"}).</div>
        <div><strong>4 · Live total</strong>Running total per currency updates on the dashboard in real time via WebSocket.</div>
        <div><strong>5 · Day close</strong>Transactions are aggregated into currency, category and channel lines and submitted for review.</div>
      </div>

      {err && <InlineNotification kind="error" title="POS error" subtitle={err} lowContrast onCloseButtonClick={() => setErr(null)} style={{ marginBottom: 16, maxWidth: "none" }} />}
      {summary && summary.transactions > 0 && <AiSummary kind="pos" payload={posSummary ?? null} title="Revi's read of today's trading" askPrompt="How is today's POS pace versus this branch's target and typical day?" />}

      <div className="brms-pos">
        <div>
          <div className="brms-filters" style={{ marginBottom: 12 }}>
            <Select id="pos-cur" labelText="Tender currency" value={currency} onChange={(e) => setCurrency(e.target.value)} size="md">
              {(cfg?.currencies ?? ["USD"]).map((c) => <SelectItem key={c} value={c} text={c} />)}
            </Select>
            <Select id="pos-ch" labelText="Payment method" value={channel} onChange={(e) => setChannel(e.target.value)} size="md">
              {(cfg?.channels ?? ["Cash"]).filter((c) => c !== "Mixed").map((c) => <SelectItem key={c} value={c} text={c} />)}
            </Select>
            <TextInput id="pos-cashier" labelText="Cashier" value={cashier} onChange={(e) => setCashier(e.target.value)} size="md" />
            <div>
              <Toggle id="pos-key" labelText="Authentication" labelA="Signed-in user" labelB="API key" toggled={useKey} onToggle={(v: boolean) => setUseKey(v)} size="sm" />
            </div>
            {useKey && <PasswordInput id="pos-apikey" labelText="X-API-Key" helperText="Create one under Administration → API keys" value={apiKey} onChange={(e) => setApiKey(e.target.value)} size="md" />}
          </div>
          <div className="brms-pos__products">
            {PRODUCTS.map((p) => (
              <button key={p.sku} type="button" className="brms-pos__product" onClick={() => setCart({ ...cart, [p.sku]: (cart[p.sku] ?? 0) + 1 })}>
                <img src={p.img} alt="" />
                <strong>{p.name}</strong>
                <span>{rate ? money(p.usd * rate, currency) : money(p.usd, "USD")}{cart[p.sku] ? ` · in cart ×${cart[p.sku]}` : ""}</span>
              </button>
            ))}
          </div>
        </div>

        <aside className="brms-pos__cart">
          <h3 className="brms-panel__title">Current sale <Tag size="sm" type="blue">{branch?.name ?? "—"}</Tag></h3>
          {items.length === 0 && <p className="brms-muted">Tap products to add them.</p>}
          {items.map((p) => (
            <div key={p.sku} className="brms-pos__line">
              <span>{p.name}<br /><span className="brms-muted">{money(p.usd * (rate || 1), rate ? currency : "USD")} each</span></span>
              <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                <Button kind="ghost" size="sm" hasIconOnly iconDescription="Less" renderIcon={Subtract} onClick={() => setCart({ ...cart, [p.sku]: Math.max(0, p.qty - 1) })} />
                {p.qty}
                <Button kind="ghost" size="sm" hasIconOnly iconDescription="More" renderIcon={Add} onClick={() => setCart({ ...cart, [p.sku]: p.qty + 1 })} />
              </span>
              <strong className="brms-amount">{money(p.usd * p.qty * (rate || 1), rate ? currency : "USD")}</strong>
            </div>
          ))}
          <div className="brms-pos__total"><span>Total</span><span>{rate ? money(totalLocal, currency) : "no rate"}</span></div>
          {currency !== reporting && rate > 0 && <div className="brms-muted" style={{ fontSize: 12 }}>≈ {money(totalUsd, reporting)} at {rate} {currency}/{reporting}</div>}
          {!rate && <InlineNotification kind="warning" title={`No ${currency} rate captured today`} lowContrast hideCloseButton style={{ maxWidth: "none" }} />}
          <Button renderIcon={Checkmark} onClick={charge} disabled={busy || items.length === 0 || !rate || !branch || (useKey && !apiKey)}>{busy ? "Posting…" : `Charge ${rate ? money(totalLocal, currency) : ""}`}</Button>
          <div style={{ display: "flex", gap: 8 }}>
            <Button kind="secondary" size="sm" onClick={() => setCart({})} disabled={items.length === 0}>Clear</Button>
            <Button kind="danger--tertiary" size="sm" renderIcon={Undo} onClick={refund} disabled={busy || !lastSale}>Refund last sale</Button>
          </div>
          {receipt && <pre className="brms-pos__receipt">{receipt}</pre>}

          <h3 className="brms-panel__title" style={{ marginTop: 8 }}><span><Receipt size={16} style={{ verticalAlign: "-2px", marginRight: 6 }} />Today at {branch?.name}</span><span className="brms-pulse" /></h3>
          {summary ? (
            <>
              <div className="brms-steps" style={{ margin: 0 }}>
                <div><strong>Sales</strong>{summary.transactions}{summary.refunds ? ` (${summary.refunds} refunds)` : ""}</div>
                <div><strong>Running total</strong>{money(summary.total_reporting, reporting)}</div>
                {Object.entries(summary.by_currency).map(([c, v]) => <div key={c}><strong>{c} tendered</strong>{money(v, c)}</div>)}
                <div><strong>Last sale</strong>{summary.last_transaction_at ? fmtDateTime(summary.last_transaction_at) : "—"}</div>
              </div>
              {summary.submission_id ? (
                <>
                  <InlineNotification kind="success" title={`Day closed (${summary.submission_status})`} lowContrast hideCloseButton style={{ maxWidth: "none" }} />
                  <Button kind="tertiary" size="sm" onClick={() => router.push(`/submissions/${summary.submission_id}`)}>Open submission</Button>
                </>
              ) : (
                <Button kind="tertiary" onClick={closeDay} disabled={busy || summary.transactions === 0 || useKey}>Close the day from POS</Button>
              )}
              {useKey && !summary.submission_id && <p className="brms-muted" style={{ fontSize: 12 }}>Day close uses the signed-in user; switch authentication back to close.</p>}
            </>
          ) : <p className="brms-muted">No sales yet today.</p>}
          {recent && recent.length > 0 && (
            <ul className="brms-feed" style={{ maxHeight: "14rem" }}>
              {recent.map((t) => (
                <li key={t.id}>
                  <span className="brms-feed__time">{fmtTime(t.occurred_at)}</span>
                  <span><div className="brms-feed__title" style={{ color: Number(t.amount) < 0 ? "#da1e28" : undefined }}>{money(t.amount, t.currency)} · {t.payment_channel}</div><div className="brms-feed__sub">{t.items?.map((i) => `${i.qty ?? 1}× ${i.name}`).join(", ") || t.category} · {t.terminal_id ?? ""}</div></span>
                </li>
              ))}
            </ul>
          )}
        </aside>
      </div>
    </>
  );
}
