"use client";

import { Button, Select, SelectItem, TextInput } from "@carbon/react";
import { Add, TrashCan } from "@carbon/icons-react";
import { money } from "@/lib/format";
import type { LineInput, RateInfo } from "@/lib/types";

export function emptyLine(currency: string): LineInput {
  return { currency, category: "Mixed", payment_channel: "Mixed", gross_amount: "", refunds: "", transaction_count: "" };
}

export function lineTotals(lines: LineInput[], rates: Record<string, RateInfo> | undefined, reporting: string) {
  const byCurrency: Record<string, number> = {};
  let converted = 0;
  let missingRate: string | null = null;
  let tx = 0;
  for (const l of lines) {
    const net = (Number(l.gross_amount) || 0) - (Number(l.refunds) || 0);
    byCurrency[l.currency] = (byCurrency[l.currency] ?? 0) + net;
    tx += Number(l.transaction_count) || 0;
    const rate = l.currency === reporting ? 1 : Number(rates?.[l.currency]?.rate ?? 0);
    if (rate > 0) converted += net / rate;
    else if (net) missingRate = l.currency;
  }
  return { byCurrency, converted, missingRate, tx };
}

export function LinesEditor({
  lines,
  onChange,
  currencies,
  categories,
  channels,
  rates,
  reporting,
}: {
  lines: LineInput[];
  onChange: (lines: LineInput[]) => void;
  currencies: string[];
  categories: string[];
  channels: string[];
  rates?: Record<string, RateInfo>;
  reporting: string;
}) {
  const update = (i: number, patch: Partial<LineInput>) => onChange(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const remove = (i: number) => onChange(lines.filter((_, j) => j !== i));
  const totals = lineTotals(lines, rates, reporting);

  return (
    <div className="brms-lines">
      <table>
        <thead>
          <tr>
            <th>Currency</th>
            <th>Category</th>
            <th>Payment channel</th>
            <th className="brms-amount">Gross</th>
            <th className="brms-amount">Refunds</th>
            <th className="brms-amount">Net</th>
            <th className="brms-amount">≈ {reporting}</th>
            <th className="brms-amount">Txns</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {lines.map((l, i) => {
            const net = (Number(l.gross_amount) || 0) - (Number(l.refunds) || 0);
            const rate = l.currency === reporting ? 1 : Number(rates?.[l.currency]?.rate ?? 0);
            const bad = Number(l.refunds) > Number(l.gross_amount);
            return (
              <tr key={i}>
                <td>
                  <Select id={`cur-${i}`} labelText="" hideLabel size="sm" value={l.currency} onChange={(e) => update(i, { currency: e.target.value })}>
                    {currencies.map((c) => <SelectItem key={c} value={c} text={c} />)}
                  </Select>
                </td>
                <td>
                  <Select id={`cat-${i}`} labelText="" hideLabel size="sm" value={l.category} onChange={(e) => update(i, { category: e.target.value })}>
                    {categories.map((c) => <SelectItem key={c} value={c} text={c} />)}
                  </Select>
                </td>
                <td>
                  <Select id={`ch-${i}`} labelText="" hideLabel size="sm" value={l.payment_channel} onChange={(e) => update(i, { payment_channel: e.target.value })}>
                    {channels.map((c) => <SelectItem key={c} value={c} text={c} />)}
                  </Select>
                </td>
                <td><TextInput id={`g-${i}`} labelText="" hideLabel size="sm" type="number" inputMode="decimal" min={0} step="0.01" value={l.gross_amount} onChange={(e) => update(i, { gross_amount: e.target.value })} className="brms-amount-input" /></td>
                <td><TextInput id={`r-${i}`} labelText="" hideLabel size="sm" type="number" inputMode="decimal" min={0} step="0.01" value={l.refunds} onChange={(e) => update(i, { refunds: e.target.value })} invalid={bad} className="brms-amount-input" /></td>
                <td className="brms-amount">{net ? net.toLocaleString("en-US", { minimumFractionDigits: 2 }) : "—"}</td>
                <td className="brms-amount brms-muted">{rate > 0 ? (net / rate).toLocaleString("en-US", { minimumFractionDigits: 2 }) : <span style={{ color: "#da1e28" }}>no rate</span>}</td>
                <td><TextInput id={`t-${i}`} labelText="" hideLabel size="sm" type="number" inputMode="numeric" min={0} step="1" value={l.transaction_count} onChange={(e) => update(i, { transaction_count: e.target.value })} className="brms-amount-input" /></td>
                <td><Button kind="ghost" size="sm" hasIconOnly iconDescription="Remove line" renderIcon={TrashCan} onClick={() => remove(i)} disabled={lines.length === 1} /></td>
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr>
            <td colSpan={3}>
              <Button kind="tertiary" size="sm" renderIcon={Add} onClick={() => onChange([...lines, emptyLine(lines[lines.length - 1]?.currency ?? reporting)])}>Add line</Button>
            </td>
            <td colSpan={3} className="brms-amount">
              {Object.entries(totals.byCurrency).filter(([, v]) => v).map(([c, v]) => <div key={c}>{money(v, c)}</div>)}
            </td>
            <td className="brms-amount"><strong>{money(totals.converted, reporting)}</strong></td>
            <td className="brms-amount">{totals.tx || "—"}</td>
            <td />
          </tr>
        </tfoot>
      </table>
      {totals.missingRate && <p style={{ color: "#da1e28", fontSize: 12, marginTop: 8 }}>No exchange rate captured for {totals.missingRate} on this date. Head Office must capture it under Administration → Exchange rates before this line can be submitted.</p>}
      <p className="brms-muted" style={{ fontSize: 12, marginTop: 8 }}>
        Rates used: {Object.entries(rates ?? {}).map(([c, r]) => `${c} ${r.rate ?? "—"}${r.rate_date ? ` (${r.rate_date})` : ""}`).join(" · ")}. Converted figures are indicative; the server applies the rate effective on the reporting date.
      </p>
    </div>
  );
}
