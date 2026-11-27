"use client";

import { useEffect, useState } from "react";
import useSWR from "swr";
import { Button, DismissibleTag, InlineNotification, NumberInput, TextInput, TimePicker, Toggle } from "@carbon/react";
import { Add } from "@carbon/icons-react";
import { api } from "@/lib/api";
import type { Config } from "@/lib/types";

function ListEditor({ label, items, onChange, locked, helper }: { label: string; items: string[]; onChange: (v: string[]) => void; locked?: string[]; helper?: string }) {
  const [draft, setDraft] = useState("");
  const add = () => {
    const v = draft.trim();
    if (v && !items.includes(v)) onChange([...items, v]);
    setDraft("");
  };
  return (
    <div>
      <div className="cds--label">{label}</div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 4, margin: "6px 0" }}>
        {items.map((it) => (locked?.includes(it) ? <DismissibleTag key={it} text={`${it} (reporting)`} type="blue" disabled /> : <DismissibleTag key={it} text={it} type="gray" onClose={() => onChange(items.filter((x) => x !== it))} />))}
      </div>
      <div style={{ display: "flex", gap: 8, alignItems: "flex-end", maxWidth: 420 }}>
        <TextInput id={`add-${label}`} labelText="" hideLabel size="sm" placeholder={`Add ${label.toLowerCase()}`} value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }} />
        <Button kind="tertiary" size="sm" renderIcon={Add} onClick={add} disabled={!draft.trim()}>Add</Button>
      </div>
      {helper && <p className="brms-muted" style={{ fontSize: 12, marginTop: 4 }}>{helper}</p>}
    </div>
  );
}

export function ConfigTab() {
  const { data: cfg, mutate } = useSWR<Config>("/api/config");
  const [currencies, setCurrencies] = useState<string[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [channels, setChannels] = useState<string[]>([]);
  const [deadline, setDeadline] = useState("17:00");
  const [autoClose, setAutoClose] = useState(true);
  const [requireRef, setRequireRef] = useState(false);
  const [window, setWindowDays] = useState(90);
  const [horizon, setHorizon] = useState(30);
  const [msg, setMsg] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!cfg) return;
    setCurrencies(cfg.currencies);
    setCategories(cfg.categories);
    setChannels(cfg.channels);
    setDeadline(cfg.deadline_time);
    setAutoClose(cfg.pos_auto_close);
    setRequireRef(cfg.require_source_reference);
    setWindowDays(cfg.analytics_window_days);
    setHorizon(cfg.forecast_horizon_days);
  }, [cfg]);

  const save = async () => {
    setBusy(true);
    setMsg(null);
    try {
      await api("/api/config", { method: "PATCH", body: { currencies: currencies.map((c) => c.toUpperCase()), categories, channels, deadline_time: deadline, pos_auto_close: autoClose, require_source_reference: requireRef, analytics_window_days: window, forecast_horizon_days: horizon } });
      setMsg({ kind: "success", text: "Configuration saved and pushed to connected users." });
      mutate();
    } catch (e) {
      setMsg({ kind: "error", text: e instanceof Error ? e.message : "Failed" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="brms-form" style={{ maxWidth: "none" }}>
      {msg && <InlineNotification kind={msg.kind} title={msg.text} lowContrast onCloseButtonClick={() => setMsg(null)} style={{ maxWidth: "none" }} />}
      <ListEditor label="Currencies" items={currencies} onChange={(v) => setCurrencies(v.map((c) => c.toUpperCase().slice(0, 3)))} locked={cfg ? [cfg.reporting_currency] : []} helper="ISO codes. Each non-reporting currency needs daily bank rates captured under Exchange rates." />
      <ListEditor label="Revenue categories" items={categories} onChange={setCategories} helper="Used on submission lines, POS feeds, Excel templates and analytics mix." />
      <ListEditor label="Payment channels" items={channels} onChange={setChannels} />
      <div className="brms-form__row brms-form__row--4">
        <TimePicker id="deadline" labelText={`Daily submission deadline (${cfg?.timezone ?? "local"}, 24-hour)`} value={deadline} onChange={(e) => setDeadline(e.target.value)} invalid={!/^([01]\d|2[0-3]):[0-5]\d$/.test(deadline)} invalidText="Use HH:MM" />
        <NumberInput id="window" label="Analytics window (days)" min={28} max={730} value={window} onChange={(_e: unknown, s: { value: number | string }) => setWindowDays(Number(s.value) || 90)} />
        <NumberInput id="horizon" label="Forecast horizon (days)" min={7} max={120} value={horizon} onChange={(_e: unknown, s: { value: number | string }) => setHorizon(Number(s.value) || 30)} />
      </div>
      <div style={{ display: "grid", gap: 12 }}>
        <Toggle id="auto-close" labelText="POS auto-close" labelA="Off" labelB="Branches with a POS feed are submitted automatically at the deadline" toggled={autoClose} onToggle={(v: boolean) => setAutoClose(v)} size="sm" />
        <Toggle id="require-ref" labelText="Source reference" labelA="Optional" labelB="Required on every manual submission" toggled={requireRef} onToggle={(v: boolean) => setRequireRef(v)} size="sm" />
      </div>
      <p className="brms-muted" style={{ fontSize: 13 }}>AI analyst: {cfg?.ai_enabled ? `enabled (${cfg.ai_model}). The key is held on the server in BRMS_OPENAI_API_KEY and never sent to browsers.` : "disabled. Set BRMS_OPENAI_API_KEY on the server to enable narrative briefs."}</p>
      <div><Button onClick={save} disabled={busy}>Save configuration</Button></div>
    </div>
  );
}
