"use client";

import { useEffect, useState } from "react";
import useSWR from "swr";
import { Button, Checkbox, InlineNotification, NumberInput, Select, SelectItem, SkeletonText, Tag, TextInput, Toggle } from "@carbon/react";
import { DocumentPdf, Play, Reset } from "@carbon/icons-react";
import { api } from "@/lib/api";
import { generateReport } from "@/lib/reports";
import { useAssistant } from "@/lib/pagecontext";
import { money } from "@/lib/format";
import type { Branch, Config } from "@/lib/types";
import { Markdown } from "@/components/Markdown";
import { ChatChart } from "./ChatChart";

export interface Levers {
  branch_growth?: Record<string, number>;
  close_branches?: string[];
  new_branches?: { name: string; daily_revenue: number; ramp_days: number }[];
  fx?: Record<string, { rate_change_pct: number; pass_through_pct: number }>;
  price_change_pct?: number;
  elasticity?: number;
  refund_rate_change_pp?: number;
  weekday_uplift?: Record<string, number>;
  full_compliance?: boolean;
}

interface Result {
  ok: boolean;
  currency: string;
  horizon_days: number;
  notes: string[];
  assumptions: Record<string, any>;
  totals: Record<string, any>;
  by_branch: { branch: string; code: string; baseline: number; scenario: number; delta: number; delta_pct: number | null }[];
  daily: { date: string; baseline: number; scenario: number }[];
  narrative: string;
  model: string | null;
}

const num = (v: string) => (v === "" || Number.isNaN(Number(v)) ? 0 : Number(v));

export function ScenarioLab({ branchId, requested }: { branchId: number | null; requested?: { levers: Levers; label?: string } | null }) {
  const { ask } = useAssistant();
  const { data: cfg } = useSWR<Config>("/api/config");
  const { data: branches } = useSWR<Branch[]>("/api/branches");
  const { data: presets } = useSWR<{ presets: { id: string; label: string; levers: Levers }[] }>("/api/ai/scenario/presets");
  const [horizon, setHorizon] = useState(30);
  const [growthAll, setGrowthAll] = useState("");
  const [growthBranch, setGrowthBranch] = useState("");
  const [growthBranchPct, setGrowthBranchPct] = useState("");
  const [fxCur, setFxCur] = useState("ZWG");
  const [fxChange, setFxChange] = useState("");
  const [fxPass, setFxPass] = useState("50");
  const [price, setPrice] = useState("");
  const [elasticity, setElasticity] = useState("-0.8");
  const [refundPp, setRefundPp] = useState("");
  const [satUplift, setSatUplift] = useState("");
  const [fullComp, setFullComp] = useState(false);
  const [closed, setClosed] = useState<string[]>([]);
  const [newName, setNewName] = useState("");
  const [newDaily, setNewDaily] = useState("");
  const [newRamp, setNewRamp] = useState("30");
  const [label, setLabel] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const cur = cfg?.reporting_currency ?? "USD";
  const others = (cfg?.currencies ?? []).filter((c) => c !== cur);

  const buildLevers = (): Levers => {
    const l: Levers = {};
    const g: Record<string, number> = {};
    if (growthAll !== "") g.all = num(growthAll);
    if (growthBranch && growthBranchPct !== "") g[growthBranch] = num(growthBranchPct);
    if (Object.keys(g).length) l.branch_growth = g;
    if (fxChange !== "" && fxCur) l.fx = { [fxCur]: { rate_change_pct: num(fxChange), pass_through_pct: num(fxPass) } };
    if (price !== "") { l.price_change_pct = num(price); l.elasticity = num(elasticity); }
    if (refundPp !== "") l.refund_rate_change_pp = num(refundPp);
    if (satUplift !== "") l.weekday_uplift = { Sat: num(satUplift) };
    if (fullComp) l.full_compliance = true;
    if (closed.length) l.close_branches = closed;
    if (newName && newDaily !== "") l.new_branches = [{ name: newName, daily_revenue: num(newDaily), ramp_days: num(newRamp) }];
    return l;
  };

  const applyLevers = (l: Levers) => {
    setGrowthAll(l.branch_growth?.all != null ? String(l.branch_growth.all) : "");
    const other = Object.entries(l.branch_growth ?? {}).find(([k]) => k !== "all");
    setGrowthBranch(other ? other[0].toUpperCase() : "");
    setGrowthBranchPct(other ? String(other[1]) : "");
    const fx = Object.entries(l.fx ?? {})[0];
    setFxCur(fx ? fx[0] : others[0] ?? "ZWG");
    setFxChange(fx ? String(fx[1].rate_change_pct) : "");
    setFxPass(fx ? String(fx[1].pass_through_pct ?? 50) : "50");
    setPrice(l.price_change_pct != null ? String(l.price_change_pct) : "");
    setElasticity(l.elasticity != null ? String(l.elasticity) : "-0.8");
    setRefundPp(l.refund_rate_change_pp != null ? String(l.refund_rate_change_pp) : "");
    setSatUplift(l.weekday_uplift?.Sat != null ? String(l.weekday_uplift.Sat) : "");
    setFullComp(!!l.full_compliance);
    setClosed((l.close_branches ?? []).map((c) => c.toUpperCase()));
    const nb = l.new_branches?.[0];
    setNewName(nb?.name ?? "");
    setNewDaily(nb ? String(nb.daily_revenue) : "");
    setNewRamp(nb ? String(nb.ramp_days ?? 30) : "30");
  };

  const run = async (levers?: Levers) => {
    const l = levers ?? buildLevers();
    if (Object.keys(l).length === 0) {
      setErr("Set at least one lever.");
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      setResult(await api<Result>("/api/ai/scenario", { method: "POST", body: { levers: l, horizon_days: horizon, branch_id: branchId, narrate: true } }));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Scenario failed");
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (requested?.levers) {
      applyLevers(requested.levers);
      setLabel(requested.label ?? null);
      void run(requested.levers);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requested]);

  const reset = () => {
    applyLevers({});
    setResult(null);
    setLabel(null);
  };

  const t = result?.totals;
  return (
    <section className="brms-panel brms-panel--bordered revi-scenario">
      <h3 className="brms-panel__title">What-if scenario lab {label && <Tag type="purple" size="sm">{label}</Tag>}
        <span style={{ display: "flex", gap: 8 }}>
          <Select id="sc-preset" labelText="" hideLabel inline size="sm" value="" onChange={(e) => { const p = presets?.presets.find((x) => x.id === e.target.value); if (p) { applyLevers(p.levers); setLabel(p.label); void run(p.levers); } }}>
            <SelectItem value="" text="Load a preset…" />
            {presets?.presets.map((p) => <SelectItem key={p.id} value={p.id} text={p.label} />)}
          </Select>
          <Button kind="ghost" size="sm" renderIcon={Reset} onClick={reset}>Reset</Button>
          {result && <Button kind="tertiary" size="sm" renderIcon={DocumentPdf} onClick={async () => { setBusy(true); try { await generateReport("scenario", { levers: buildLevers(), horizon_days: horizon, branch_id: branchId, label: label ?? undefined }, true); } catch (e) { setErr(e instanceof Error ? e.message : "Report failed"); } finally { setBusy(false); } }} disabled={busy}>Scenario PDF</Button>}
          <Button size="sm" renderIcon={Play} onClick={() => { setLabel(null); void run(); }} disabled={busy}>{busy ? "Simulating…" : "Run scenario"}</Button>
        </span>
      </h3>
      <p className="brms-panel__subtitle">Levers are applied on top of the per-branch seasonal forecast, so every change is traceable to an assumption. Revi explains the result and you can ask follow-ups.</p>
      <div className="revi-scenario__levers">
        <NumberInput id="sc-growth" label="Volume growth, all branches (%)" value={growthAll === "" ? "" : Number(growthAll)} onChange={(_e: unknown, s: { value: number | string }) => setGrowthAll(String(s.value ?? ""))} allowEmpty hideSteppers step={1} />
        <div>
          <Select id="sc-gb" labelText="Growth for one branch" value={growthBranch} onChange={(e) => setGrowthBranch(e.target.value)} size="md">
            <SelectItem value="" text="None" />
            {branches?.map((b) => <SelectItem key={b.code} value={b.code} text={b.name} />)}
          </Select>
          <TextInput id="sc-gbp" labelText="" hideLabel type="number" placeholder="%" value={growthBranchPct} onChange={(e) => setGrowthBranchPct(e.target.value)} size="md" />
        </div>
        <div>
          <Select id="sc-fx" labelText="Currency depreciation vs reporting" value={fxCur} onChange={(e) => setFxCur(e.target.value)} size="md">
            {others.map((c) => <SelectItem key={c} value={c} text={c} />)}
          </Select>
          <div style={{ display: "flex", gap: 8 }}>
            <TextInput id="sc-fxc" labelText="" hideLabel type="number" placeholder="rate change %" value={fxChange} onChange={(e) => setFxChange(e.target.value)} size="md" />
            <TextInput id="sc-fxp" labelText="" hideLabel type="number" placeholder="pass-through %" value={fxPass} onChange={(e) => setFxPass(e.target.value)} size="md" />
          </div>
        </div>
        <div>
          <TextInput id="sc-price" labelText="Price change (%)" type="number" value={price} onChange={(e) => setPrice(e.target.value)} size="md" />
          <TextInput id="sc-el" labelText="" hideLabel type="number" placeholder="elasticity (e.g. -0.8)" value={elasticity} onChange={(e) => setElasticity(e.target.value)} size="md" />
        </div>
        <TextInput id="sc-refund" labelText="Refund rate change (pp)" type="number" value={refundPp} onChange={(e) => setRefundPp(e.target.value)} size="md" />
        <TextInput id="sc-sat" labelText="Saturday uplift (%)" type="number" value={satUplift} onChange={(e) => setSatUplift(e.target.value)} size="md" />
        <div>
          <div className="cds--label">Close branches</div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            {branches?.map((b) => <Checkbox key={b.code} id={`sc-close-${b.code}`} labelText={b.code} checked={closed.includes(b.code)} onChange={(_e, { checked }) => setClosed(checked ? [...closed, b.code] : closed.filter((c) => c !== b.code))} />)}
          </div>
        </div>
        <div>
          <TextInput id="sc-nb" labelText="New branch" placeholder="name" value={newName} onChange={(e) => setNewName(e.target.value)} size="md" />
          <div style={{ display: "flex", gap: 8 }}>
            <TextInput id="sc-nbd" labelText="" hideLabel type="number" placeholder={`${cur}/day`} value={newDaily} onChange={(e) => setNewDaily(e.target.value)} size="md" />
            <TextInput id="sc-nbr" labelText="" hideLabel type="number" placeholder="ramp days" value={newRamp} onChange={(e) => setNewRamp(e.target.value)} size="md" />
          </div>
        </div>
        <div>
          <Toggle id="sc-comp" labelText="Full compliance" labelA="As reported" labelB="Every branch reports every day" toggled={fullComp} onToggle={(v: boolean) => setFullComp(v)} size="sm" />
          <NumberInput id="sc-h" label="Horizon (days)" min={7} max={120} value={horizon} onChange={(_e: unknown, s: { value: number | string }) => setHorizon(Number(s.value) || 30)} />
        </div>
      </div>
      {err && <InlineNotification kind="error" title={err} lowContrast onCloseButtonClick={() => setErr(null)} style={{ maxWidth: "none" }} />}
      {busy && !result && <SkeletonText paragraph lineCount={4} />}
      {result && t && (
        <>
          <div className="revi-scenario__results">
            <div className="brms-tile"><div className="brms-tile__label">Baseline, next {result.horizon_days} days</div><div className="brms-tile__value brms-tile__value--sm">{money(t.baseline, result.currency)}</div><div className="brms-tile__foot">{money(t.avg_daily_baseline, result.currency)} per day</div></div>
            <div className="brms-tile"><div className="brms-tile__label">Scenario</div><div className="brms-tile__value brms-tile__value--sm">{money(t.scenario, result.currency)}</div><div className="brms-tile__foot"><span className={`brms-delta ${t.delta < 0 ? "brms-delta--down" : "brms-delta--up"}`}>{t.delta >= 0 ? "+" : ""}{money(t.delta, result.currency)} ({t.delta_pct != null ? `${t.delta_pct > 0 ? "+" : ""}${t.delta_pct}%` : "—"})</span></div></div>
            <div className="brms-tile"><div className="brms-tile__label">{t.month} month end</div><div className="brms-tile__value brms-tile__value--sm">{money(t.month_end_scenario, result.currency)}</div><div className="brms-tile__foot">baseline {money(t.month_end_baseline, result.currency)} · MTD {money(t.month_to_date, result.currency)}</div></div>
            <div className="brms-tile"><div className="brms-tile__label">Biggest mover</div><div className="brms-tile__value brms-tile__value--sm">{result.by_branch[0]?.branch ?? "—"}</div><div className="brms-tile__foot">{result.by_branch[0] ? `${result.by_branch[0].delta >= 0 ? "+" : ""}${money(result.by_branch[0].delta, result.currency)}` : ""}</div></div>
          </div>
          <div className="brms-two-col--even" style={{ display: "grid", gap: 16 }}>
            <div className="brms-panel" style={{ padding: 0 }}>
              <ChatChart spec={{ type: "line", title: `Baseline vs scenario (${result.currency})`, series: [{ name: "Baseline", points: result.daily.map((d) => ({ x: d.date, y: d.baseline })) }, { name: "Scenario", points: result.daily.map((d) => ({ x: d.date, y: d.scenario })) }] }} height="260px" />
            </div>
            <div className="brms-panel" style={{ padding: 0 }}>
              <ChatChart spec={{ type: "bar", title: `Delta by branch (${result.currency})`, series: [{ name: "Delta", points: result.by_branch.map((b) => ({ x: b.branch, y: b.delta })) }] }} height="260px" />
            </div>
          </div>
          {result.notes.length > 0 && <p className="brms-muted" style={{ fontSize: 12, marginTop: 8 }}>{result.notes.join(" ")}</p>}
          {result.narrative && (
            <div className="revi-summary" style={{ marginTop: 12 }}>
              <div className="revi-summary__head"><strong>Revi&apos;s read of this scenario</strong><span className="revi-summary__model">{result.model}</span></div>
              <Markdown>{result.narrative}</Markdown>
              <button type="button" className="revi-chip" onClick={() => ask(`About the scenario I just ran (${label ?? JSON.stringify(buildLevers())}): what would make this assumption wrong, and what should we watch to know early?`)}>Ask Revi what could go wrong</button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
