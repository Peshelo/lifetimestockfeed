"use client";

import { useEffect, useRef, useState } from "react";
import { Button, SkeletonText } from "@carbon/react";
import { MachineLearningModel, Renew } from "@carbon/icons-react";
import { api } from "@/lib/api";
import { useAssistant } from "@/lib/pagecontext";
import { Markdown } from "@/components/Markdown";
import { Mascot } from "./Mascot";

/**
 * Compact AI summary tile for a page. `payload` is the data already on screen (kept small by the caller).
 * Re-generates when the payload changes (debounced), cached server-side for 10 minutes.
 */
export function AiSummary({ kind, payload, title = "Revi's read", askPrompt, className = "" }: { kind: string; payload: Record<string, unknown> | null | undefined; title?: string; askPrompt?: string; className?: string }) {
  const { ask } = useAssistant();
  const [text, setText] = useState<string | null>(null);
  const [model, setModel] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [enabled, setEnabled] = useState(true);
  const key = payload ? JSON.stringify(payload) : "";
  const lastKey = useRef("");

  const run = async (force = false) => {
    if (!payload) return;
    if (!force && key === lastKey.current) return;
    lastKey.current = key;
    setBusy(true);
    setErr(null);
    try {
      const res = await api<{ summary: string; model: string | null; ai_enabled: boolean }>("/api/ai/summary", { method: "POST", body: { kind, payload } });
      setEnabled(res.ai_enabled);
      setText(res.summary);
      setModel(res.model);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Summary unavailable");
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!key) return;
    const t = window.setTimeout(() => void run(), 600);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  if (!enabled) return null;
  return (
    <section className={`revi-summary ${className}`}>
      <div className="revi-summary__head">
        <Mascot mood={busy ? "thinking" : "idle"} size={34} />
        <strong><MachineLearningModel size={14} style={{ verticalAlign: "-2px", marginRight: 4 }} />{title}</strong>
        <span className="revi-summary__model">{model ?? ""}</span>
        <Button kind="ghost" size="sm" hasIconOnly iconDescription="Regenerate" renderIcon={Renew} onClick={() => run(true)} disabled={busy} />
      </div>
      {busy && !text && <SkeletonText paragraph lineCount={3} />}
      {err && <p className="brms-muted" style={{ fontSize: 12 }}>{err}</p>}
      {text && <Markdown>{text}</Markdown>}
      {askPrompt && <button type="button" className="revi-chip" onClick={() => ask(askPrompt)}>Ask Revi: {askPrompt}</button>}
    </section>
  );
}
