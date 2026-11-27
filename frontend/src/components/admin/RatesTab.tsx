"use client";

import { useMemo, useState } from "react";
import useSWR from "swr";
import { Button, DatePicker, DatePickerInput, InlineNotification, Select, SelectItem, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, TextInput } from "@carbon/react";
import { Add, TrashCan } from "@carbon/icons-react";
import { api, qs } from "@/lib/api";
import { fmtDate, isoToday, shiftDays, toIso } from "@/lib/format";
import type { Config, Rate, RateInfo } from "@/lib/types";
import { RateLineChart } from "@/components/Charts";

export function RatesTab() {
  const { data: cfg } = useSWR<Config>("/api/config");
  const reporting = cfg?.reporting_currency ?? "USD";
  const others = (cfg?.currencies ?? []).filter((c) => c !== reporting);
  const [currency, setCurrency] = useState("");
  const [date, setDate] = useState(isoToday());
  const [rate, setRate] = useState("");
  const [source, setSource] = useState("RBZ interbank");
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [chartCur, setChartCur] = useState("");
  const { data: latest, mutate: mutateLatest } = useSWR<{ rates: Record<string, RateInfo> }>("/api/rates/latest");
  const { data: rates, mutate } = useSWR<Rate[]>(`/api/rates${qs({ date_from: shiftDays(isoToday(), -120), limit: 1000 })}`);
  const sel = currency || others[0] || "";
  const chart = chartCur || others[0] || "";
  const series = useMemo(() => (rates ?? []).filter((r) => r.currency === chart).map((r) => ({ date: r.rate_date, rate: Number(r.rate) })).sort((a, b) => a.date.localeCompare(b.date)), [rates, chart]);

  const save = async () => {
    setBusy(true);
    setMsg(null);
    try {
      await api("/api/rates", { method: "POST", body: { currency: sel, rate_date: date, rate: Number(rate).toFixed(6), source, note: note || null } });
      setMsg({ kind: "success", text: `${sel} rate for ${fmtDate(date)} captured. Submissions dated on or after this date use it until a newer rate is captured.` });
      setRate("");
      mutate();
      mutateLatest();
    } catch (e) {
      setMsg({ kind: "error", text: e instanceof Error ? e.message : "Failed" });
    } finally {
      setBusy(false);
    }
  };
  const remove = async (id: number) => {
    await api(`/api/rates/${id}`, { method: "DELETE" });
    mutate();
    mutateLatest();
  };

  return (
    <>
      {msg && <InlineNotification kind={msg.kind} title={msg.text} lowContrast onCloseButtonClick={() => setMsg(null)} style={{ marginBottom: 12, maxWidth: "none" }} />}
      <section className="brms-grid">
        {Object.entries(latest?.rates ?? {}).filter(([c]) => c !== reporting).map(([c, r]) => (
          <div key={c} className="brms-tile">
            <div className="brms-tile__label">{c} per {reporting}</div>
            <div className="brms-tile__value brms-tile__value--sm">{r.rate ? Number(r.rate).toLocaleString("en-US", { maximumFractionDigits: 4 }) : "Not captured"}</div>
            <div className="brms-tile__foot">{r.rate_date ? `${r.source} · effective ${fmtDate(r.rate_date)}${r.rate_date !== isoToday() ? " · capture today's rate" : ""}` : "Branches cannot report in this currency until a rate exists"}</div>
          </div>
        ))}
        {others.length === 0 && <div className="brms-tile"><div className="brms-tile__label">Single currency</div><div className="brms-tile__foot">Add currencies under Configuration to enable multi-currency reporting.</div></div>}
      </section>

      <div className="brms-two-col">
        <div className="brms-panel">
          <h3 className="brms-panel__title">Capture bank rate</h3>
          <p className="brms-panel__subtitle">Enter the Reserve Bank interbank mid-rate (or your treasury rate) as units of the currency per 1 {reporting}. Rates are effective from their date forward and recorded in the audit trail. Historic rates can be bulk-loaded from the Import centre.</p>
          <div className="brms-form__row brms-form__row--4" style={{ alignItems: "end" }}>
            <Select id="rate-cur" labelText="Currency" value={sel} onChange={(e) => setCurrency(e.target.value)}>
              {others.map((c) => <SelectItem key={c} value={c} text={c} />)}
            </Select>
            <DatePicker datePickerType="single" dateFormat="d M Y" value={new Date(`${date}T00:00:00`)} maxDate={new Date(`${isoToday()}T23:59:59`)} onChange={(d: Date[]) => d[0] && setDate(toIso(d[0]))}>
              <DatePickerInput id="rate-date" labelText="Effective date" placeholder="dd mm yyyy" pattern=".*" />
            </DatePicker>
            <TextInput id="rate-val" labelText={`${sel} per 1 ${reporting}`} type="number" step="0.0001" min={0} value={rate} onChange={(e) => setRate(e.target.value)} />
            <Select id="rate-src" labelText="Source" value={source} onChange={(e) => setSource(e.target.value)}>
              <SelectItem value="RBZ interbank" text="RBZ interbank" /><SelectItem value="RBZ auction" text="RBZ auction" /><SelectItem value="Bank quote" text="Bank quote" /><SelectItem value="Treasury rate" text="Treasury rate" /><SelectItem value="Market" text="Market" />
            </Select>
          </div>
          <div style={{ display: "flex", gap: 8, alignItems: "flex-end", marginTop: 12 }}>
            <TextInput id="rate-note" labelText="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
            <Button renderIcon={Add} onClick={save} disabled={busy || !sel || !(Number(rate) > 0)}>Capture rate</Button>
          </div>
        </div>
        <div className="brms-panel">
          <h3 className="brms-panel__title">Rate history
            <Select id="chart-cur" labelText="" hideLabel size="sm" inline value={chart} onChange={(e) => setChartCur(e.target.value)}>
              {others.map((c) => <SelectItem key={c} value={c} text={c} />)}
            </Select>
          </h3>
          <div style={{ minHeight: 240 }}>{series.length > 1 ? <RateLineChart data={series} currency={chart} reporting={reporting} /> : <p className="brms-muted">Capture at least two rates to see the trend.</p>}</div>
          {series.length > 1 && <p className="brms-muted" style={{ fontSize: 12 }}>{chart} moved from {series[0].rate} to {series[series.length - 1].rate} ({(((series[series.length - 1].rate / series[0].rate) - 1) * 100).toFixed(1)}%) between {fmtDate(series[0].date)} and {fmtDate(series[series.length - 1].date)}.</p>}
        </div>
      </div>

      <div className="brms-table-wrap" style={{ border: "1px solid #e0e0e0" }}>
        <Table size="sm">
          <TableHead><TableRow><TableHeader>Date</TableHeader><TableHeader>Currency</TableHeader><TableHeader style={{ textAlign: "right" }}>Rate per {reporting}</TableHeader><TableHeader>Source</TableHeader><TableHeader>Note</TableHeader><TableHeader /></TableRow></TableHead>
          <TableBody>
            {(rates ?? []).slice(0, 60).map((r) => (
              <TableRow key={r.id}>
                <TableCell>{fmtDate(r.rate_date)}</TableCell><TableCell className="brms-mono">{r.currency}</TableCell><TableCell className="brms-amount">{Number(r.rate).toLocaleString("en-US", { maximumFractionDigits: 6 })}</TableCell><TableCell>{r.source}</TableCell><TableCell className="brms-muted">{r.note ?? ""}</TableCell>
                <TableCell><Button kind="ghost" size="sm" hasIconOnly iconDescription="Delete" renderIcon={TrashCan} onClick={() => remove(r.id)} /></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </>
  );
}
