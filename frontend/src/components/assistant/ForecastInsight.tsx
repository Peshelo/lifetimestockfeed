"use client";

import useSWR from "swr";
import { Button, SkeletonText, Tag } from "@carbon/react";
import { Play } from "@carbon/icons-react";
import { qs } from "@/lib/api";
import { useAssistant } from "@/lib/pagecontext";
import { Markdown } from "@/components/Markdown";
import { Mascot } from "./Mascot";
import type { Levers } from "./ScenarioLab";

interface Insight {
  insight: string;
  risks?: string[];
  scenarios: { id?: string; label: string; why?: string; levers: Levers }[];
  model?: string | null;
  ai_enabled: boolean;
}

/** AI interpretation of the predictive chart plus one-click scenarios the model proposes. */
export function ForecastInsight({ branchId, asOf, onRunScenario }: { branchId: string; asOf: string; onRunScenario: (s: { levers: Levers; label?: string }) => void }) {
  const { ask } = useAssistant();
  const { data, isLoading, error } = useSWR<Insight>(`/api/ai/forecast-insight${qs({ branch_id: branchId, as_of: asOf })}`, { revalidateOnFocus: false });
  if (error) return <p className="brms-muted" style={{ fontSize: 12 }}>AI insight unavailable: {String(error.message)}</p>;
  if (isLoading && !data) return <div className="revi-summary"><div className="revi-summary__head"><Mascot mood="thinking" size={34} /><strong>Revi is reading the forecast…</strong></div><SkeletonText paragraph lineCount={4} /></div>;
  if (!data?.ai_enabled) return null;
  return (
    <div className="revi-summary">
      <div className="revi-summary__head"><Mascot size={34} /><strong>Revi&apos;s read of the forecast</strong><span className="revi-summary__model">{data.model}</span></div>
      <Markdown>{data.insight}</Markdown>
      {!!data.risks?.length && <div style={{ display: "flex", gap: 6, flexWrap: "wrap", margin: "4px 0 8px" }}>{data.risks.map((r, i) => <Tag key={i} type="red" size="sm">{r}</Tag>)}</div>}
      <div className="cds--label" style={{ marginTop: 4 }}>Scenarios Revi suggests testing</div>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        {data.scenarios.map((s, i) => (
          <Button key={i} kind="tertiary" size="sm" renderIcon={Play} onClick={() => onRunScenario({ levers: s.levers, label: s.label })} title={s.why}>{s.label}</Button>
        ))}
      </div>
      <button type="button" className="revi-chip" onClick={() => ask("Explain the forecast on this page: what drives the trend, how confident should I be, and what should management do about it?")}>Ask Revi to walk me through this forecast</button>
    </div>
  );
}
