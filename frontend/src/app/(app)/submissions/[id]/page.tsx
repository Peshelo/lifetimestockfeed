"use client";

import { Suspense, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import useSWR, { useSWRConfig } from "swr";
import { Button, InlineNotification, Modal, SkeletonText, StructuredListBody, StructuredListCell, StructuredListHead, StructuredListRow, StructuredListWrapper, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Tag, TextArea, TextInput } from "@carbon/react";
import { ArrowLeft, Checkmark, Compare, DocumentPdf, Edit, Help, Printer, Reset, Undo } from "@carbon/icons-react";
import { generateReport } from "@/lib/reports";
import { useAuth } from "@/lib/auth";
import { api } from "@/lib/api";
import { fmtDate, fmtDateTime, money, titleCase } from "@/lib/format";
import type { AuditEntry, Config, LineInput, RateInfo, SubmissionDetail } from "@/lib/types";
import type { Sale } from "@/lib/inventory-types";
import { download } from "@/lib/api";
import { PageHeader } from "@/components/PageHeader";
import { StatusTag } from "@/components/StatusTag";
import { LinesEditor, lineTotals } from "@/components/LinesEditor";
import { Letterhead } from "@/components/Letterhead";
import { usePageContext } from "@/lib/pagecontext";
import { AiSummary } from "@/components/assistant/AiSummary";

type Action = "approve" | "query" | "return" | "reopen" | "respond" | "amend" | "reconcile" | null;

const ACTION_COPY: Record<Exclude<Action, null>, { heading: string; button: string; danger?: boolean; noteLabel: string; noteRequired: boolean }> = {
  approve: { heading: "Approve submission", button: "Approve", noteLabel: "Note (optional)", noteRequired: false },
  query: { heading: "Raise a query", button: "Send query", noteLabel: "What needs clarification?", noteRequired: true },
  return: { heading: "Return for correction", button: "Return", danger: true, noteLabel: "What must be corrected?", noteRequired: true },
  reopen: { heading: "Reopen approved submission", button: "Reopen", danger: true, noteLabel: "Reason for reopening", noteRequired: true },
  respond: { heading: "Respond to query", button: "Send response", noteLabel: "Your response", noteRequired: true },
  amend: { heading: "Amend submission", button: "Save amendment", noteLabel: "Reason for the change", noteRequired: true },
  reconcile: { heading: "Reconcile to source records", button: "Mark reconciled", noteLabel: "Note (optional)", noteRequired: false },
};

function Detail() {
  const { id } = useParams<{ id: string }>();
  const params = useSearchParams();
  const router = useRouter();
  const { user, isHQ, canReview, isAdmin, canSubmit } = useAuth();
  const { mutate: globalMutate } = useSWRConfig();
  const { data: s, error, mutate } = useSWR<SubmissionDetail>(`/api/submissions/${id}`);
  const { data: trail } = useSWR<AuditEntry[]>(s ? `/api/audit?q=${encodeURIComponent(s.reference)}&limit=50` : null);
  const { data: cfg } = useSWR<Config>("/api/config");
  const { data: ratesRes } = useSWR<{ rates: Record<string, RateInfo> }>(s ? `/api/rates/latest?on=${s.reporting_date}` : null);
  const { data: tillSales } = useSWR<Sale[]>(s ? `/api/sales?branch_id=${s.branch.id}&business_date=${s.reporting_date}&limit=500` : null);

  const [action, setAction] = useState<Action>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(params.get("created") ? "Submission received by Head Office." : null);
  const [lines, setLines] = useState<LineInput[]>([]);
  const [header, setHeader] = useState({ transaction_count: "", customer_count: "", staff_on_duty: "", trading_hours: "", source_reference: "", comments: "" });
  const [recAmount, setRecAmount] = useState("");
  const [recRef, setRecRef] = useState("");

  const open = (a: Exclude<Action, null>) => {
    if (!s) return;
    setNote("");
    setErr(null);
    setLines(s.lines.map((l) => ({ currency: l.currency, category: l.category, payment_channel: l.payment_channel, gross_amount: l.gross_amount, refunds: l.refunds, transaction_count: l.transaction_count == null ? "" : String(l.transaction_count) })));
    setHeader({ transaction_count: s.transaction_count == null ? "" : String(s.transaction_count), customer_count: s.customer_count == null ? "" : String(s.customer_count), staff_on_duty: s.staff_on_duty == null ? "" : String(s.staff_on_duty), trading_hours: s.trading_hours ?? "", source_reference: s.source_reference ?? "", comments: s.comments ?? "" });
    setRecAmount(s.total_reporting);
    setRecRef("");
    setAction(a);
  };

  const refreshAll = () => {
    mutate();
    globalMutate((k) => typeof k === "string" && /^\/api\/(dashboard|submissions|audit|notifications|analytics|reports)/.test(k), undefined, { revalidate: true });
  };

  const run = async () => {
    if (!s || !action) return;
    setBusy(true);
    setErr(null);
    try {
      if (action === "amend") {
        await api(`/api/submissions/${s.id}`, {
          method: "PUT",
          body: {
            lines: lines.filter((l) => Number(l.gross_amount) > 0 || Number(l.refunds) > 0).map((l) => ({ currency: l.currency, category: l.category, payment_channel: l.payment_channel, gross_amount: Number(l.gross_amount || 0).toFixed(2), refunds: Number(l.refunds || 0).toFixed(2), transaction_count: l.transaction_count === "" ? null : Number(l.transaction_count) })),
            transaction_count: header.transaction_count === "" ? null : Number(header.transaction_count),
            customer_count: header.customer_count === "" ? null : Number(header.customer_count),
            staff_on_duty: header.staff_on_duty === "" ? null : Number(header.staff_on_duty),
            trading_hours: header.trading_hours === "" ? null : Number(header.trading_hours).toFixed(1),
            source_reference: header.source_reference || null,
            comments: header.comments || null,
            reason: note,
          },
        });
        setFlash(`Amendment saved as version ${s.version + 1}. The submission is back with Head Office for review.`);
      } else if (action === "reconcile") {
        await api(`/api/submissions/${s.id}/reconcile`, { method: "POST", body: { reconciled_amount: Number(recAmount).toFixed(2), reconciliation_reference: recRef, note: note || null } });
        setFlash("Submission reconciled.");
      } else {
        await api(`/api/submissions/${s.id}/${action}`, { method: "POST", body: { note: note || null } });
        setFlash(`Submission ${action === "respond" ? "response sent" : action === "reopen" ? "reopened" : `${action}${action.endsWith("e") ? "d" : "ed"}`}.`);
      }
      setAction(null);
      refreshAll();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Action failed");
    } finally {
      setBusy(false);
    }
  };

  const subSummary = s
    ? { reference: s.reference, branch: s.branch.name, code: s.branch.code, daily_target: s.branch.daily_target, reporting_date: s.reporting_date, status: s.status, source: s.source, version: s.version, currency: s.reporting_currency, total: s.total_reporting, gross: s.gross_reporting, refunds: s.refunds_reporting, by_currency: s.totals_by_currency, transactions: s.transaction_count, customers: s.customer_count, staff: s.staff_on_duty, trading_hours: s.trading_hours, review_note: s.review_note, reconciled_amount: s.reconciled_amount, lines: s.lines.map((l) => ({ currency: l.currency, category: l.category, channel: l.payment_channel, gross: l.gross_amount, refunds: l.refunds, rate: l.fx_rate, reporting: l.reporting_amount, transactions: l.transaction_count })), revisions: s.revisions.length, submitted_by: s.submitted_by.full_name }
    : undefined;
  usePageContext(s ? { route: `/submissions/${s.id}`, title: `Submission ${s.reference}`, description: `${s.branch.name}, ${s.reporting_date}, ${s.status}`, summary: subSummary, suggestions: ["Is this figure normal for this branch on this weekday?", "Should I approve this or query it?", "Compare this with the branch's last 7 returns"] } : null);

  if (error) return <InlineNotification kind="error" title="Submission unavailable" subtitle={String(error.message)} lowContrast />;
  if (!s) return <SkeletonText paragraph lineCount={6} />;

  const editable = s.status !== "approved";
  const ownBranch = user?.branch_id === s.branch.id;
  const copy = action ? ACTION_COPY[action] : null;
  const noteOk = !copy?.noteRequired || note.trim().length >= 3;
  const amendTotals = lineTotals(lines, ratesRes?.rates, s.reporting_currency);
  const amendOk = action !== "amend" || (lines.some((l) => Number(l.gross_amount) > 0) && !amendTotals.missingRate);
  const recOk = action !== "reconcile" || (Number(recAmount) >= 0 && recRef.trim().length > 0);
  const variance = s.reconciled_amount != null ? Number(s.reconciled_amount) - Number(s.total_reporting) : null;
  const cur = s.reporting_currency;

  return (
    <>
      <Letterhead title={`Revenue submission ${s.reference}`} subtitle={`${s.branch.name} · ${fmtDate(s.reporting_date)} · ${titleCase(s.status)}`} />
      <PageHeader
        eyebrow={`${s.branch.name} · ${fmtDate(s.reporting_date, { weekday: "long", day: "2-digit", month: "long", year: "numeric" })}`}
        title={s.reference}
        meta={
          <>
            <StatusTag status={s.status} />
            <Tag size="sm" type={s.source === "pos" ? "teal" : s.source === "import" ? "purple" : "gray"}>{s.source === "pos" ? "POS feed" : s.source === "import" ? "Excel import" : "Manual entry"}</Tag>
            <span>Version {s.version}</span>
            <span>Submitted {fmtDateTime(s.submitted_at)} by {s.submitted_by.full_name}</span>
            {s.reviewed_by && <span>{titleCase(s.status === "submitted" ? "reopened" : s.status)} {fmtDateTime(s.reviewed_at)} by {s.reviewed_by.full_name}</span>}
          </>
        }
        actions={
          <>
            <Button kind="ghost" renderIcon={ArrowLeft} onClick={() => router.back()}>Back</Button>
            <Button kind="ghost" hasIconOnly iconDescription="Print page" renderIcon={Printer} onClick={() => window.print()} />
            <Button kind="tertiary" renderIcon={DocumentPdf} onClick={async () => { setBusy(true); try { await generateReport("submission", { submission_id: s.id }, isHQ); } catch (e) { setErr(e instanceof Error ? e.message : "Report failed"); } finally { setBusy(false); } }} disabled={busy}>Statement PDF</Button>
            {canReview && s.status !== "approved" && s.status !== "returned" && s.submitted_by.id !== user?.id && <Button renderIcon={Checkmark} onClick={() => open("approve")}>Approve</Button>}
            {canReview && s.status !== "approved" && <Button kind="tertiary" renderIcon={Help} onClick={() => open("query")}>Query</Button>}
            {canReview && s.status !== "approved" && <Button kind="danger--tertiary" renderIcon={Undo} onClick={() => open("return")}>Return</Button>}
            {canReview && s.status === "approved" && !s.reconciled_at && <Button kind="tertiary" renderIcon={Compare} onClick={() => open("reconcile")}>Reconcile</Button>}
            {isAdmin && s.status === "approved" && <Button kind="danger--ghost" renderIcon={Reset} onClick={() => open("reopen")}>Reopen</Button>}
            {canSubmit && editable && (ownBranch || isHQ) && <Button kind="secondary" renderIcon={Edit} onClick={() => open("amend")}>Amend</Button>}
            {canSubmit && s.status === "queried" && (ownBranch || isHQ) && <Button kind="tertiary" onClick={() => open("respond")}>Respond to query</Button>}
          </>
        }
      />

      {flash && <InlineNotification kind="success" title={flash} lowContrast onCloseButtonClick={() => setFlash(null)} style={{ marginBottom: 16, maxWidth: "none" }} />}
      {(isHQ || canSubmit) && <AiSummary kind="submission" payload={subSummary ?? null} title="Revi's review notes" askPrompt="Is this submission normal for this branch on this weekday, and should it be approved?" />}
      {s.review_note && (s.status === "queried" || s.status === "returned") && (
        <InlineNotification kind={s.status === "returned" ? "error" : "warning"} title={s.status === "returned" ? "Returned for correction" : "Query from Head Office"} subtitle={`${s.review_note} — ${s.reviewed_by?.full_name}, ${fmtDateTime(s.reviewed_at)}`} lowContrast hideCloseButton style={{ marginBottom: 16, maxWidth: "none" }} />
      )}

      <section className="brms-grid">
        <div className="brms-tile"><div className="brms-tile__label">Net revenue ({cur})</div><div className="brms-tile__value">{money(s.total_reporting, cur)}</div><div className="brms-tile__foot">Gross {money(s.gross_reporting, cur)} · refunds {money(s.refunds_reporting, cur)}</div></div>
        <div className="brms-tile"><div className="brms-tile__label">By currency (native)</div><div className="brms-tile__value brms-tile__value--sm" style={{ display: "grid", gap: 2 }}>{Object.entries(s.totals_by_currency ?? {}).map(([c, v]) => <span key={c}>{money(v, c)}</span>)}</div></div>
        <div className="brms-tile"><div className="brms-tile__label">Operations</div><div className="brms-tile__value brms-tile__value--sm">{s.transaction_count ?? "—"} <span className="brms-muted" style={{ fontSize: 14 }}>transactions</span></div><div className="brms-tile__foot">{s.customer_count != null && <span>{s.customer_count} customers</span>}{s.staff_on_duty != null && <span>{s.staff_on_duty} staff</span>}{s.trading_hours && <span>{s.trading_hours} h{s.opening_time ? ` (${s.opening_time}–${s.closing_time ?? ""})` : ""}</span>}</div></div>
        <div className="brms-tile"><div className="brms-tile__label">Unit economics</div><div className="brms-tile__value brms-tile__value--sm">{s.transaction_count ? money(Number(s.total_reporting) / s.transaction_count, cur) : "—"} <span className="brms-muted" style={{ fontSize: 14 }}>per txn</span></div><div className="brms-tile__foot">{s.customer_count ? <span>{money(Number(s.total_reporting) / s.customer_count, cur)} per customer</span> : null}{s.staff_on_duty ? <span>{money(Number(s.total_reporting) / s.staff_on_duty, cur)} per staff</span> : null}</div></div>
      </section>

      <section className="brms-two-col">
        <div className="brms-panel">
          <h3 className="brms-panel__title">Revenue lines</h3>
          <p className="brms-panel__subtitle">Each line is converted at the bank rate effective on {fmtDate(s.reporting_date)}.</p>
          <Table size="sm">
            <TableHead>
              <TableRow>
                <TableHeader>Currency</TableHeader><TableHeader>Category</TableHeader><TableHeader>Channel</TableHeader>
                <TableHeader style={{ textAlign: "right" }}>Gross</TableHeader><TableHeader style={{ textAlign: "right" }}>Refunds</TableHeader><TableHeader style={{ textAlign: "right" }}>Net</TableHeader>
                <TableHeader style={{ textAlign: "right" }}>Rate</TableHeader><TableHeader style={{ textAlign: "right" }}>{cur}</TableHeader><TableHeader style={{ textAlign: "right" }}>Txns</TableHeader>
              </TableRow>
            </TableHead>
            <TableBody>
              {s.lines.map((l) => (
                <TableRow key={l.id}>
                  <TableCell className="brms-mono">{l.currency}</TableCell><TableCell>{l.category}</TableCell><TableCell>{l.payment_channel}</TableCell>
                  <TableCell className="brms-amount">{Number(l.gross_amount).toLocaleString("en-US", { minimumFractionDigits: 2 })}</TableCell>
                  <TableCell className="brms-amount brms-muted">{Number(l.refunds).toLocaleString("en-US", { minimumFractionDigits: 2 })}</TableCell>
                  <TableCell className="brms-amount">{Number(l.net_amount).toLocaleString("en-US", { minimumFractionDigits: 2 })}</TableCell>
                  <TableCell className="brms-amount brms-muted">{Number(l.fx_rate).toLocaleString("en-US", { maximumFractionDigits: 4 })}</TableCell>
                  <TableCell className="brms-amount"><strong>{Number(l.reporting_amount).toLocaleString("en-US", { minimumFractionDigits: 2 })}</strong></TableCell>
                  <TableCell className="brms-amount brms-muted">{l.transaction_count ?? "—"}</TableCell>
                </TableRow>
              ))}
              <TableRow>
                <TableCell colSpan={7}><strong>Total</strong></TableCell>
                <TableCell className="brms-amount"><strong>{money(s.total_reporting, cur)}</strong></TableCell>
                <TableCell className="brms-amount">{s.transaction_count ?? ""}</TableCell>
              </TableRow>
            </TableBody>
          </Table>
          <dl className="brms-detail-grid">
            <div><dt>Source reference</dt><dd className="brms-mono">{s.source_reference ?? "—"}</dd></div>
            <div><dt>Comments</dt><dd>{s.comments ?? "—"}</dd></div>
            <div><dt>Branch</dt><dd>{s.branch.name} ({s.branch.code}){s.branch.region ? ` · ${s.branch.region}` : ""}</dd></div>
            <div><dt>Last updated</dt><dd>{fmtDateTime(s.updated_at)}</dd></div>
          </dl>
          <h3 className="brms-panel__title" style={{ marginTop: 16 }}>Reconciliation</h3>
          {s.reconciled_at ? (
            <dl className="brms-detail-grid">
              <div><dt>Reconciled amount</dt><dd>{money(s.reconciled_amount, cur)}</dd></div>
              <div><dt>Variance</dt><dd className={variance ? "brms-delta--down" : "brms-delta--up"}>{variance === 0 ? "None" : money(variance ?? 0, cur)}</dd></div>
              <div><dt>Reference</dt><dd className="brms-mono">{s.reconciliation_reference}</dd></div>
              <div><dt>Reconciled on</dt><dd>{fmtDateTime(s.reconciled_at)}</dd></div>
            </dl>
          ) : (
            <p className="brms-muted">{s.status === "approved" ? "Approved, not yet reconciled to bank deposits or till records." : "Reconciliation follows approval."}</p>
          )}
        </div>

        <div className="brms-panel">
          <h3 className="brms-panel__title">Version history</h3>
          <p className="brms-panel__subtitle">Original values are retained; each amendment records who, when and why.</p>
          <StructuredListWrapper isCondensed>
            <StructuredListHead>
              <StructuredListRow head>
                <StructuredListCell head>v</StructuredListCell><StructuredListCell head>Net ({cur})</StructuredListCell><StructuredListCell head>Changed</StructuredListCell><StructuredListCell head>Reason</StructuredListCell>
              </StructuredListRow>
            </StructuredListHead>
            <StructuredListBody>
              {[...s.revisions].reverse().map((r) => (
                <StructuredListRow key={r.version}>
                  <StructuredListCell>{r.version}</StructuredListCell>
                  <StructuredListCell className="brms-amount">{money(r.total_reporting, cur)}<div className="brms-muted" style={{ fontSize: 11 }}>{Object.entries(r.snapshot.totals_by_currency ?? {}).map(([c, v]) => `${c} ${Number(v).toLocaleString("en-US")}`).join(" · ")}</div></StructuredListCell>
                  <StructuredListCell className="brms-muted">{fmtDateTime(r.changed_at)}<br />{r.changed_by.full_name}</StructuredListCell>
                  <StructuredListCell>{r.reason}</StructuredListCell>
                </StructuredListRow>
              ))}
            </StructuredListBody>
          </StructuredListWrapper>
        </div>
      </section>

      {tillSales && tillSales.length > 0 && (
        <section className="brms-panel brms-panel--bordered">
          <h3 className="brms-panel__title">Till sales by client · {tillSales.filter((x) => x.status === "completed").length} receipts</h3>
          <p className="brms-panel__subtitle">The receipts rung up at the {s.branch.name} point of sale on {fmtDate(s.reporting_date)}. The revenue lines above are the aggregate of these sales by currency, category and payment method.</p>
          <div className="brms-table-wrap" style={{ maxHeight: "28rem", overflow: "auto" }}>
            <Table size="sm">
              <TableHead><TableRow><TableHeader>Currency</TableHeader><TableHeader>Client</TableHeader><TableHeader>Type of feed / product</TableHeader><TableHeader style={{ textAlign: "right" }}>Number</TableHeader><TableHeader style={{ textAlign: "right" }}>Unit price</TableHeader><TableHeader style={{ textAlign: "right" }}>Total</TableHeader><TableHeader>Paid by</TableHeader><TableHeader>Receipt</TableHeader></TableRow></TableHead>
              <TableBody>
                {tillSales.flatMap((sale) => sale.lines.map((l, i) => (
                  <TableRow key={`${sale.id}-${l.id}`} style={{ textDecoration: sale.status === "voided" ? "line-through" : undefined }}>
                    <TableCell className="brms-mono">{i === 0 ? sale.currency : ""}</TableCell>
                    <TableCell>{i === 0 ? (sale.customer ? <><strong>{sale.customer.name}</strong> <span className="brms-muted">{sale.customer.customer_type}</span></> : <span className="brms-muted">Walk-in</span>) : ""}</TableCell>
                    <TableCell>{l.name}</TableCell>
                    <TableCell className="brms-amount">{Number(l.quantity)}</TableCell>
                    <TableCell className="brms-amount">{money(l.unit_price, sale.currency)}</TableCell>
                    <TableCell className="brms-amount"><strong>{money(l.line_total, sale.currency)}</strong></TableCell>
                    <TableCell className="brms-muted">{i === 0 ? sale.payment_channel : ""}</TableCell>
                    <TableCell>{i === 0 ? <Button kind="ghost" size="sm" renderIcon={DocumentPdf} onClick={() => download(`/api/sales/${sale.id}/receipt.pdf`, `receipt-${sale.receipt_no}.pdf`)}>{sale.receipt_no}</Button> : ""}</TableCell>
                  </TableRow>
                )))}
              </TableBody>
            </Table>
          </div>
        </section>
      )}

      <section className="brms-panel brms-panel--bordered">
        <h3 className="brms-panel__title">Audit trail for {s.reference}</h3>
        {!trail && <SkeletonText paragraph lineCount={3} />}
        {trail && trail.length === 0 && <p className="brms-muted">No entries.</p>}
        {trail && trail.length > 0 && (
          <ul className="brms-feed" style={{ maxHeight: "none" }}>
            {trail.map((a) => (
              <li key={a.id} style={{ gridTemplateColumns: "9rem 1fr" }}>
                <span className="brms-feed__time">{fmtDateTime(a.at)}</span>
                <span><div className="brms-feed__title">{titleCase(a.action.split(".")[1] ?? a.action)} · {a.actor_name}</div><div className="brms-feed__sub">{a.summary}</div></span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <Modal open={action !== null} modalHeading={copy?.heading} modalLabel={s.reference} primaryButtonText={busy ? "Working…" : copy?.button} secondaryButtonText="Cancel" danger={copy?.danger} primaryButtonDisabled={busy || !noteOk || !amendOk || !recOk} onRequestClose={() => setAction(null)} onRequestSubmit={run} size={action === "amend" ? "lg" : "sm"}>
        {err && <InlineNotification kind="error" title={err} lowContrast hideCloseButton style={{ marginBottom: 16, maxWidth: "none" }} />}
        {action === "approve" && <p style={{ marginBottom: 16 }}>Approving locks {money(s.total_reporting, cur)} for {s.branch.name} on {fmtDate(s.reporting_date)} and includes it in approved totals.</p>}
        {action === "amend" && cfg && (
          <div style={{ display: "grid", gap: 16, marginBottom: 16 }}>
            <LinesEditor lines={lines} onChange={setLines} currencies={cfg.currencies} categories={cfg.categories} channels={cfg.channels} rates={ratesRes?.rates} reporting={cur} />
            <div className="brms-form__row brms-form__row--4">
              <TextInput id="am-tx" labelText="Transactions" type="number" value={header.transaction_count} onChange={(e) => setHeader({ ...header, transaction_count: e.target.value })} />
              <TextInput id="am-cust" labelText="Customers" type="number" value={header.customer_count} onChange={(e) => setHeader({ ...header, customer_count: e.target.value })} />
              <TextInput id="am-staff" labelText="Staff on duty" type="number" value={header.staff_on_duty} onChange={(e) => setHeader({ ...header, staff_on_duty: e.target.value })} />
              <TextInput id="am-hours" labelText="Trading hours" type="number" step="0.5" value={header.trading_hours} onChange={(e) => setHeader({ ...header, trading_hours: e.target.value })} />
            </div>
            <TextInput id="am-ref" labelText="Source reference" value={header.source_reference} onChange={(e) => setHeader({ ...header, source_reference: e.target.value })} />
            <TextInput id="am-comments" labelText="Comments" value={header.comments} onChange={(e) => setHeader({ ...header, comments: e.target.value })} />
          </div>
        )}
        {action === "reconcile" && (
          <div style={{ display: "grid", gap: 16, marginBottom: 16 }}>
            <TextInput id="rec-amount" labelText={`Amount per bank deposit / till records (${cur})`} type="number" step="0.01" value={recAmount} onChange={(e) => setRecAmount(e.target.value)} helperText={recAmount !== "" ? `Variance ${money(Number(recAmount) - Number(s.total_reporting), cur)}` : undefined} />
            <TextInput id="rec-ref" labelText="Deposit slip / statement reference" value={recRef} onChange={(e) => setRecRef(e.target.value)} invalid={recRef.trim() === ""} invalidText="Reference required" />
          </div>
        )}
        {copy && <TextArea id="note" labelText={copy.noteLabel} value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxCount={1000} enableCounter invalid={copy.noteRequired && note !== "" && note.trim().length < 3} invalidText="Please enter at least a few words" />}
      </Modal>
    </>
  );
}

export default function SubmissionDetailPage() {
  return (
    <Suspense fallback={null}>
      <Detail />
    </Suspense>
  );
}
