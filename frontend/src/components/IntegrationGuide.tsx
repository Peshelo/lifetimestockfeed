"use client";

import { useState } from "react";
import Link from "next/link";
import useSWR from "swr";
import { Accordion, AccordionItem, Button, CodeSnippet, ContentSwitcher, InlineNotification, Switch, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Tag } from "@carbon/react";
import { DocumentPdf, Launch } from "@carbon/icons-react";
import { useAuth } from "@/lib/auth";
import { generateReport } from "@/lib/reports";
import type { Config } from "@/lib/types";

const API = "http://127.0.0.1:8000";

function Flow() {
  const steps = [
    ["POS / till", "sale, tender, cashier"],
    ["HTTPS + X-API-Key", "POST /api/pos/transactions"],
    ["Revenue API", "validate · de-duplicate · convert"],
    ["Live dashboard", "WebSocket push < 1 s"],
    ["Day close", "lines → review → approve"],
  ];
  return (
    <svg viewBox="0 0 980 120" width="100%" role="img" aria-label="Production data flow from POS to Head Office">
      {steps.map(([t, s], i) => {
        const x = 10 + i * 196;
        return (
          <g key={t}>
            <rect x={x} y={20} width={176} height={72} rx={4} fill={i === 2 ? "#0f62fe" : "#f4f4f4"} stroke="#e0e0e0" />
            <text x={x + 88} y={50} textAnchor="middle" fontFamily="IBM Plex Sans, Arial" fontSize={14} fontWeight={600} fill={i === 2 ? "#fff" : "#161616"}>{t}</text>
            <text x={x + 88} y={72} textAnchor="middle" fontFamily="IBM Plex Sans, Arial" fontSize={11} fill={i === 2 ? "#d0e2ff" : "#525252"}>{s}</text>
            {i < steps.length - 1 && <path d={`M${x + 178} 56 L${x + 194} 56`} stroke="#8d8d8d" strokeWidth={2} markerEnd="url(#arr)" />}
          </g>
        );
      })}
      <defs><marker id="arr" markerWidth="8" markerHeight="8" refX="6" refY="4" orient="auto"><path d="M0 0 L8 4 L0 8 z" fill="#8d8d8d" /></marker></defs>
    </svg>
  );
}

/** Production integration documentation shown beside the demonstration terminal. */
export function IntegrationGuide() {
  const { isHQ } = useAuth();
  const { data: cfg } = useSWR<Config>("/api/config");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [lang, setLang] = useState(0);
  const currencies = cfg?.currencies.join(", ") ?? "USD, ZWG, ZAR";
  const channels = (cfg?.channels ?? []).filter((c) => c !== "Mixed").join(", ");
  const categories = (cfg?.categories ?? []).filter((c) => c !== "Mixed").join(", ");

  const sample = `curl -X POST ${API}/api/pos/transactions \\
  -H "X-API-Key: brms_xxxxxxxxxxxxxxxxxxxxxxxx" \\
  -H "Content-Type: application/json" \\
  -d '{"external_id":"HRE-POS1-000123","amount":"45.50","currency":"USD","payment_channel":"Card",
       "category":"Retail sales","occurred_at":"2026-11-26T10:42:11+02:00","terminal_id":"POS1",
       "cashier":"T. Chari","items":[{"sku":"FUEL-20","name":"Fuel 20 L","qty":1,"unit_price":45.50}]}'`;
  const python = `import requests, time
API = "https://revenue.example.co.zw/api"; KEY = "brms_..."
def post_sale(tx, attempts=5):
    for i in range(attempts):
        try:
            r = requests.post(f"{API}/pos/transactions", json=tx, headers={"X-API-Key": KEY}, timeout=10)
            if r.status_code < 500:
                return r.json()          # 201 accepted, or 4xx to fix (never retry unchanged)
        except requests.RequestException:
            pass
        time.sleep(2 ** i)               # 1, 2, 4, 8, 16 s; same external_id, so safe
    queue_for_later(tx)`;
  const node = `const res = await fetch(\`\${API}/pos/transactions\`, {
  method: "POST",
  headers: { "X-API-Key": KEY, "Content-Type": "application/json" },
  body: JSON.stringify(tx),
});
if (!res.ok && res.status >= 500) queue(tx); // retry later with the same external_id`;
  const csharp = `var client = new HttpClient { BaseAddress = new Uri("https://revenue.example.co.zw/api/") };
client.DefaultRequestHeaders.Add("X-API-Key", key);
var tx = new { external_id = receiptNo, amount = total.ToString("F2"), currency = "USD",
               payment_channel = "Card", category = "Retail sales", terminal_id = "POS1" };
var resp = await client.PostAsJsonAsync("pos/transactions", tx);
if ((int)resp.StatusCode >= 500) Queue(tx);   // retry later; same external_id is safe`;
  const php = `$ch = curl_init("https://revenue.example.co.zw/api/pos/transactions");
curl_setopt_array($ch, [CURLOPT_POST => true, CURLOPT_RETURNTRANSFER => true,
  CURLOPT_HTTPHEADER => ["X-API-Key: $key", "Content-Type: application/json"],
  CURLOPT_POSTFIELDS => json_encode(["external_id" => $receipt, "amount" => number_format($total, 2, ".", ""),
    "currency" => "USD", "payment_channel" => "Cash", "category" => "Retail sales"])]);
$body = curl_exec($ch); $code = curl_getinfo($ch, CURLINFO_HTTP_CODE);
if ($code >= 500 || $body === false) queue_for_retry($receipt);`;
  const samples = [["curl", sample], ["Python", python], ["Node.js", node], ["C#", csharp], ["PHP", php]];

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <InlineNotification kind="info" lowContrast hideCloseButton style={{ maxWidth: "none" }} title="The terminal on the other tab is a demonstration only." subtitle="In production the branch point-of-sale (or accounting system) posts every sale straight to the API with an API key. Nothing is keyed by hand, and the day closes itself at the deadline." />
      <div className="brms-panel brms-panel--bordered" style={{ marginBottom: 0 }}>
        <h3 className="brms-panel__title">Production data flow
          <span style={{ display: "flex", gap: 8 }}>
            <Button kind="ghost" size="sm" renderIcon={Launch} href={`${API}/api/docs`} target="_blank" rel="noreferrer">OpenAPI reference</Button>
            {isHQ && <Button size="sm" renderIcon={DocumentPdf} disabled={busy} onClick={async () => { setBusy(true); setErr(null); try { await generateReport("integration", {}, false); } catch (e) { setErr(e instanceof Error ? e.message : "Failed"); } finally { setBusy(false); } }}>{busy ? "Generating…" : "Vendor guide PDF"}</Button>}
          </span>
        </h3>
        {err && <InlineNotification kind="error" title={err} lowContrast onCloseButtonClick={() => setErr(null)} style={{ maxWidth: "none" }} />}
        <Flow />
        <ol style={{ margin: "8px 0 0 18px", fontSize: 14, lineHeight: 1.5 }}>
          <li><strong>Sale at the till.</strong> Items, tender currency, payment method, terminal and cashier are captured by the POS.</li>
          <li><strong>Direct API call.</strong> The POS posts the sale immediately, or in batches of up to 500 when the link was down, authenticated with the branch&apos;s API key.</li>
          <li><strong>Validation and conversion.</strong> Key, scope and branch are checked, unknown currencies rejected, duplicates ignored by <code>external_id</code>, the business date set in Africa/Harare time, and the amount converted to {cfg?.reporting_currency ?? "USD"} at the day&apos;s bank rate.</li>
          <li><strong>Live consolidation.</strong> Running totals per currency reach Head Office and branch dashboards over WebSocket within a second.</li>
          <li><strong>Day close.</strong> One action by the branch, or automatic at {cfg?.deadline_time ?? "17:00"}, aggregates the feed into currency × category × channel lines and submits them for Finance review, approval and reconciliation.</li>
        </ol>
      </div>

      <Accordion align="start" size="lg">
        <AccordionItem title="Authentication and scope" open>
          <ul className="brms-md" style={{ paddingLeft: 18 }}>
            <li>Head Office creates keys under <Link href="/admin?tab=keys">Administration → API keys</Link>. The secret is shown once; only a SHA-256 hash is stored.</li>
            <li>Bind each key to one branch (recommended). Organisation-wide keys must send <code>branch_code</code> on every call.</li>
            <li>Scopes: <Tag size="sm" type="gray">pos:write</Tag> <Tag size="sm" type="gray">submissions:read</Tag> <Tag size="sm" type="gray">reports:read</Tag> <Tag size="sm" type="gray">rates:read</Tag>. Request the minimum.</li>
            <li>Keys carry an optional expiry, are revocable instantly, and record usage count and last use. Rotate on staff change or suspected exposure. Never ship the key in client-side code.</li>
          </ul>
        </AccordionItem>
        <AccordionItem title="Endpoints">
          <Table size="sm">
            <TableHead><TableRow><TableHeader>Method and path</TableHeader><TableHeader>Purpose</TableHeader><TableHeader>Auth</TableHeader></TableRow></TableHead>
            <TableBody>
              {[["POST /api/pos/transactions", "Record one sale or refund", "API key (pos:write) or signed-in branch user"], ["POST /api/pos/transactions/batch", "Up to 500 transactions for one branch (offline flush)", "API key (pos:write)"], ["GET /api/pos/summary?business_date=", "Running totals: sales, refunds, by currency, converted total, last sale, close status", "Signed-in user"], ["GET /api/pos/transactions?business_date=", "Recent transactions for the day", "Signed-in user"], ["POST /api/submissions/from-pos", "Close the day from the feed", "Branch user or Head Office"], ["GET /api/rates/latest", "Rates in force", "Signed-in user or key (rates:read)"]].map((r) => <TableRow key={r[0]}><TableCell className="brms-mono">{r[0]}</TableCell><TableCell>{r[1]}</TableCell><TableCell className="brms-muted">{r[2]}</TableCell></TableRow>)}
            </TableBody>
          </Table>
        </AccordionItem>
        <AccordionItem title="Transaction payload">
          <Table size="sm">
            <TableHead><TableRow><TableHeader>Field</TableHeader><TableHeader>Type</TableHeader><TableHeader>Required</TableHeader><TableHeader>Notes</TableHeader></TableRow></TableHead>
            <TableBody>
              {[["external_id", "string ≤ 64", "yes", "POS receipt or transaction id, unique per branch. Idempotency key."], ["amount", "decimal string, 2 dp", "yes", "Positive for sales, negative for refunds. Zero is rejected."], ["currency", "ISO code", "yes", `One of ${currencies}. Others rejected (400).`], ["occurred_at", "ISO 8601 datetime", "no", "Defaults to server time. Naive times read as Africa/Harare. Future dates rejected."], ["payment_channel", "string", "no", `One of ${channels}. Default Cash.`], ["category", "string", "no", `One of ${categories}. Default Retail sales.`], ["terminal_id", "string ≤ 64", "no", "Till or lane identifier."], ["cashier", "string ≤ 120", "no", "Operator name or code."], ["items", "array", "no", "Line items {sku, name, qty, unit_price}; stored for audit, not summed."], ["branch_code", "string", "conditional", "Only for organisation-wide keys."]].map((r) => <TableRow key={r[0]}><TableCell className="brms-mono">{r[0]}</TableCell><TableCell>{r[1]}</TableCell><TableCell>{r[2]}</TableCell><TableCell className="brms-muted">{r[3]}</TableCell></TableRow>)}
            </TableBody>
          </Table>
          <div style={{ marginTop: 12 }}><CodeSnippet type="multi" feedback="Copied" wrapText>{sample}</CodeSnippet></div>
          <p className="brms-muted" style={{ fontSize: 13 }}>Response 201: <code>{`{"accepted":1,"duplicates":0,"summary":{"transactions":137,"refunds":3,"by_currency":{"USD":"2647.41","ZWG":"30512.15"},"total_reporting":"3710.57",…}}`}</code>. A repeated <code>external_id</code> returns <code>accepted: 0, duplicates: 1</code> and changes nothing.</p>
        </AccordionItem>
        <AccordionItem title="Behavioural rules: retries, offline, refunds, day close">
          <ul className="brms-md" style={{ paddingLeft: 18 }}>
            <li><strong>Idempotency and retries.</strong> Retry network errors and 5xx with exponential back-off (1, 2, 4, 8, 16 s). Keep the same <code>external_id</code>; the server ignores duplicates.</li>
            <li><strong>Offline queue.</strong> Buffer sales locally while the link is down; flush in order with <code>/batch</code>. Business date comes from <code>occurred_at</code>, so late uploads land on the right day.</li>
            <li><strong>Refunds.</strong> Separate transaction, negative amount, its own id (for example the original id with <code>-R</code>).</li>
            <li><strong>Currencies and rates.</strong> Finance captures the daily bank rate. Sales in a currency with no rate are accepted into the feed, but the day cannot close until the rate exists; the dashboard flags it.</li>
            <li><strong>Day close.</strong> Branch action or automatic at the deadline. Sales after close go to the next business day; corrections to a closed day are versioned amendments on the submission with a reason, visible in the audit trail. POS transactions themselves are immutable.</li>
            <li><strong>Rate limits.</strong> One call per sale or a batch every 30 to 60 seconds; bursts above 20 requests per second per key may be throttled (429).</li>
          </ul>
        </AccordionItem>
        <AccordionItem title="Errors">
          <Table size="sm">
            <TableHead><TableRow><TableHeader>HTTP</TableHeader><TableHeader>Meaning</TableHeader><TableHeader>What to do</TableHeader></TableRow></TableHead>
            <TableBody>
              {[["400", "Validation: unknown currency, zero amount, future date, missing branch_code, branch not POS-enabled", "Fix the payload; do not retry unchanged"], ["401", "Missing, invalid, expired or revoked key", "Stop and alert branch IT; obtain a new key"], ["403", "Key lacks pos:write", "Request the scope from Head Office"], ["404", "Branch code unknown or inactive", "Check the code with Head Office"], ["409", "Day already closed (close endpoint)", "Amend the submission instead"], ["422", "Malformed JSON or types", "Fix the client"], ["429", "Throttled", "Back off and retry"], ["5xx / timeout", "Server or network fault", "Retry with back-off; the call is idempotent"]].map((r) => <TableRow key={r[0]}><TableCell className="brms-mono">{r[0]}</TableCell><TableCell>{r[1]}</TableCell><TableCell className="brms-muted">{r[2]}</TableCell></TableRow>)}
            </TableBody>
          </Table>
        </AccordionItem>
        <AccordionItem title="Sample code (copy and adapt)" open>
          <ContentSwitcher selectedIndex={lang} onChange={({ index }) => setLang(index ?? 0)} size="sm" style={{ maxWidth: 420, marginBottom: 12 }}>
            {samples.map(([name]) => <Switch key={name} name={name} text={name} />)}
          </ContentSwitcher>
          <CodeSnippet type="multi" feedback="Copied to clipboard" wrapText maxCollapsedNumberOfRows={30}>{samples[lang][1]}</CodeSnippet>
          <p className="brms-muted" style={{ fontSize: 12, marginTop: 8 }}>Replace the base URL and key with the values issued by Head Office. All samples retry on 5xx or network failure with the same <code>external_id</code>.</p>
        </AccordionItem>
        <AccordionItem title="Go-live checklist">
          <ol className="brms-md" style={{ paddingLeft: 18 }}>
            <li>Branch created and <strong>POS enabled</strong> under Administration → Branches; daily target set.</li>
            <li>API key issued, bound to the branch, scope <code>pos:write</code>, expiry agreed; secret stored in the POS configuration vault.</li>
            <li>Vendor maps POS tender types to payment channels and departments to revenue categories.</li>
            <li>Sandbox test: 20 sales, 2 refunds, 1 duplicate retry, 1 offline batch flush; dashboard total and <code>/pos/summary</code> match the POS Z-report.</li>
            <li>Parallel run for five trading days: POS feed versus manual return; variances explained.</li>
            <li>Switch the branch to POS source; keep manual capture as fallback only.</li>
            <li>Day-two checks: close-of-day aggregation equals the Z-report, local-currency rate applied, audit trail complete.</li>
          </ol>
        </AccordionItem>
      </Accordion>
    </div>
  );
}
