"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import useSWR, { useSWRConfig } from "swr";
import { Button, DatePicker, DatePickerInput, Form, InlineNotification, Select, SelectItem, TextArea, TextInput, Tile } from "@carbon/react";
import { Send, ShoppingCart } from "@carbon/icons-react";
import { useAuth } from "@/lib/auth";
import { api, ApiError, qs } from "@/lib/api";
import { fmtDate, fmtDateTime, isoToday, money, toIso } from "@/lib/format";
import type { Branch, Config, LineInput, PosSummary, RateInfo, Submission } from "@/lib/types";
import { PageHeader } from "@/components/PageHeader";
import { LinesEditor, emptyLine, lineTotals } from "@/components/LinesEditor";

function NewSubmissionForm() {
  const { user, isHQ, canSubmit } = useAuth();
  const router = useRouter();
  const params = useSearchParams();
  const { mutate } = useSWRConfig();
  const { data: cfg } = useSWR<Config>("/api/config");
  const { data: branches } = useSWR<Branch[]>(isHQ ? "/api/branches" : null);

  const [date, setDate] = useState(params.get("date") ?? isoToday());
  const [branchId, setBranchId] = useState("");
  const [lines, setLines] = useState<LineInput[]>([]);
  const [header, setHeader] = useState({ transaction_count: "", customer_count: "", staff_on_duty: "", trading_hours: "", opening_time: "", closing_time: "", source_reference: "", comments: "" });
  const [error, setError] = useState<{ title: string; message: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const reporting = cfg?.reporting_currency ?? "USD";
  const { data: ratesRes } = useSWR<{ rates: Record<string, RateInfo> }>(`/api/rates/latest?on=${date}`);
  const rates = ratesRes?.rates;
  const effectiveBranchId = isHQ ? Number(branchId) || null : user?.branch_id ?? null;
  const branch = isHQ ? branches?.find((b) => b.id === effectiveBranchId) : user?.branch;
  const { data: posSummaries } = useSWR<PosSummary[]>(branch?.pos_enabled ? `/api/pos/summary${qs({ business_date: date, branch_id: isHQ ? effectiveBranchId : undefined })}` : null, { refreshInterval: 15000 });
  const pos = posSummaries?.[0];

  useEffect(() => {
    if (cfg && lines.length === 0) setLines([emptyLine(cfg.reporting_currency)]);
  }, [cfg, lines.length]);
  useEffect(() => {
    if (!canSubmit) router.replace("/dashboard");
  }, [canSubmit, router]);

  const totals = useMemo(() => lineTotals(lines, rates, reporting), [lines, rates, reporting]);
  const valid = lines.some((l) => Number(l.gross_amount) > 0) && lines.every((l) => Number(l.refunds || 0) <= Number(l.gross_amount || 0)) && !totals.missingRate && (!isHQ || branchId !== "") && (!cfg?.require_source_reference || header.source_reference.trim() !== "");

  const afterCreate = (created: Submission) => {
    mutate((k) => typeof k === "string" && /^\/api\/(dashboard|submissions|pos|analytics)/.test(k), undefined, { revalidate: true });
    router.replace(`/submissions/${created.id}?created=1`);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    setBusy(true);
    setError(null);
    try {
      const created = await api<Submission>("/api/submissions", {
        method: "POST",
        body: {
          reporting_date: date,
          lines: lines.filter((l) => Number(l.gross_amount) > 0 || Number(l.refunds) > 0).map((l) => ({ currency: l.currency, category: l.category, payment_channel: l.payment_channel, gross_amount: Number(l.gross_amount || 0).toFixed(2), refunds: Number(l.refunds || 0).toFixed(2), transaction_count: l.transaction_count === "" ? null : Number(l.transaction_count) })),
          transaction_count: header.transaction_count === "" ? (totals.tx || null) : Number(header.transaction_count),
          customer_count: header.customer_count === "" ? null : Number(header.customer_count),
          staff_on_duty: header.staff_on_duty === "" ? null : Number(header.staff_on_duty),
          trading_hours: header.trading_hours === "" ? null : Number(header.trading_hours).toFixed(1),
          opening_time: header.opening_time || null,
          closing_time: header.closing_time || null,
          source_reference: header.source_reference || null,
          comments: header.comments || null,
          branch_id: isHQ ? Number(branchId) : null,
        },
      });
      afterCreate(created);
    } catch (err) {
      setError(err instanceof ApiError && err.status === 409 ? { title: "Duplicate submission prevented", message: err.message } : { title: "Submission failed", message: err instanceof Error ? err.message : "Unknown error" });
    } finally {
      setBusy(false);
    }
  };

  const closeFromPos = async () => {
    setBusy(true);
    setError(null);
    try {
      const created = await api<Submission>("/api/submissions/from-pos", { method: "POST", body: { reporting_date: date, branch_id: isHQ ? Number(branchId) : null, customer_count: header.customer_count === "" ? null : Number(header.customer_count), staff_on_duty: header.staff_on_duty === "" ? null : Number(header.staff_on_duty), comments: header.comments || null } });
      afterCreate(created);
    } catch (err) {
      setError({ title: "Could not close the day from POS", message: err instanceof Error ? err.message : "Unknown error" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader
        eyebrow={isHQ ? "Head Office · capture on behalf of a branch" : user?.branch?.name}
        title="Submit daily revenue"
        meta={<span>One return per branch per reporting date. Enter one line per currency, category and payment channel; the system converts to {reporting} at the bank rate effective on the reporting date.</span>}
      />
      <Form onSubmit={submit} className="brms-form">
        {error && <InlineNotification kind="error" title={error.title} subtitle={error.message} lowContrast hideCloseButton style={{ maxWidth: "none" }} />}

        <div className="brms-form__row">
          <DatePicker datePickerType="single" dateFormat="d M Y" value={new Date(`${date}T00:00:00`)} maxDate={new Date(`${isoToday()}T23:59:59`)} onChange={(dates: Date[]) => dates[0] && setDate(toIso(dates[0]))}>
            <DatePickerInput id="reporting-date" labelText="Reporting date" placeholder="dd mm yyyy" pattern=".*" helperText={date === isoToday() ? "Today" : fmtDate(date, { weekday: "long", day: "2-digit", month: "long" })} />
          </DatePicker>
          {isHQ ? (
            <Select id="branch" labelText="Branch" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
              <SelectItem value="" text="Choose a branch" />
              {branches?.map((b) => <SelectItem key={b.id} value={String(b.id)} text={`${b.name} (${b.code})${b.pos_enabled ? " · POS" : ""}`} />)}
            </Select>
          ) : (
            <TextInput id="branch-ro" labelText="Branch" value={`${user?.branch?.name ?? ""} (${user?.branch?.code ?? ""})`} readOnly />
          )}
        </div>

        {pos && pos.transactions > 0 && !pos.submission_id && (
          <Tile style={{ borderLeft: "3px solid #0f62fe" }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 16, flexWrap: "wrap", alignItems: "center" }}>
              <div>
                <strong><span className="brms-pulse" />POS feed for {fmtDate(date)}: {pos.transactions} sales, {pos.refunds} refunds · {money(pos.total_reporting, reporting)}</strong>
                <div className="brms-muted" style={{ fontSize: 13, marginTop: 4 }}>
                  {Object.entries(pos.by_currency).map(([c, v]) => money(v, c)).join(" · ")} · last sale {fmtDateTime(pos.last_transaction_at)}. Closing from the feed aggregates every transaction into currency, category and channel lines automatically.
                </div>
              </div>
              <Button kind="primary" renderIcon={ShoppingCart} onClick={closeFromPos} disabled={busy}>Close the day from POS</Button>
            </div>
          </Tile>
        )}

        <div>
          <div className="cds--label">Revenue lines</div>
          {cfg && <LinesEditor lines={lines} onChange={setLines} currencies={cfg.currencies} categories={cfg.categories} channels={cfg.channels} rates={rates} reporting={reporting} />}
        </div>

        <div className="brms-form__row brms-form__row--4">
          <TextInput id="tx" labelText="Transactions" type="number" min={0} value={header.transaction_count} placeholder={totals.tx ? String(totals.tx) : ""} helperText="Defaults to the sum of line transactions" onChange={(e) => setHeader({ ...header, transaction_count: e.target.value })} />
          <TextInput id="cust" labelText="Customers served" type="number" min={0} value={header.customer_count} onChange={(e) => setHeader({ ...header, customer_count: e.target.value })} />
          <TextInput id="staff" labelText="Staff on duty" type="number" min={0} value={header.staff_on_duty} onChange={(e) => setHeader({ ...header, staff_on_duty: e.target.value })} />
          <TextInput id="hours" labelText="Trading hours" type="number" min={0} max={24} step="0.5" value={header.trading_hours} onChange={(e) => setHeader({ ...header, trading_hours: e.target.value })} />
        </div>
        <div className="brms-form__row brms-form__row--4">
          <TextInput id="open" labelText="Opened at" placeholder="08:00" value={header.opening_time} onChange={(e) => setHeader({ ...header, opening_time: e.target.value })} />
          <TextInput id="close" labelText="Closed at" placeholder="17:30" value={header.closing_time} onChange={(e) => setHeader({ ...header, closing_time: e.target.value })} />
          <div style={{ gridColumn: "span 2" }}>
            <TextInput id="source-ref" labelText={`Source reference${cfg?.require_source_reference ? "" : " (optional)"}`} helperText="Till report, deposit slip or batch number used for reconciliation" value={header.source_reference} onChange={(e) => setHeader({ ...header, source_reference: e.target.value })} maxLength={120} />
          </div>
        </div>
        <TextArea id="comments" labelText="Comments (optional)" value={header.comments} onChange={(e) => setHeader({ ...header, comments: e.target.value })} rows={3} maxCount={2000} enableCounter />

        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <Button type="submit" renderIcon={Send} disabled={!valid || busy}>{busy ? "Submitting…" : `Submit ${money(totals.converted, reporting)} to Head Office`}</Button>
          <Button kind="secondary" onClick={() => router.back()} disabled={busy}>Cancel</Button>
          {totals.missingRate && isHQ && <Link href="/admin?tab=rates">Capture the missing rate</Link>}
        </div>
      </Form>
    </>
  );
}

export default function NewSubmissionPage() {
  return (
    <Suspense fallback={null}>
      <NewSubmissionForm />
    </Suspense>
  );
}
