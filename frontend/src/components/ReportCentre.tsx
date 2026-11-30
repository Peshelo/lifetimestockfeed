"use client";

import { useState } from "react";
import useSWR from "swr";
import { Button, DatePicker, DatePickerInput, InlineNotification, Select, SelectItem, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Tag, Toggle } from "@carbon/react";
import { DocumentPdf, Download } from "@carbon/icons-react";
import { download } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { fmtDateTime, isoToday, shiftDays, toIso } from "@/lib/format";
import { generateReport, type GeneratedReportInfo, type ReportKind } from "@/lib/reports";
import type { Branch } from "@/lib/types";
import { useAssistant } from "@/lib/pagecontext";

/** Generate formal PDF reports (server-rendered, letterheaded, with charts and AI commentary) and see recent ones. */
export function ReportCentre({ defaults }: { defaults?: { granularity?: string; date_from?: string; date_to?: string; branch_id?: string; approved_only?: boolean } }) {
  const { isHQ } = useAuth();
  const { ask } = useAssistant();
  const { data: kinds } = useSWR<{ kinds: ReportKind[] }>("/api/reports/kinds");
  const { data: files, mutate } = useSWR<GeneratedReportInfo[]>("/api/reports/files");
  const { data: branches } = useSWR<Branch[]>(isHQ ? "/api/branches" : null);
  const [kind, setKind] = useState(isHQ ? "board" : "branch");
  const [withAi, setWithAi] = useState(true);
  const [date, setDate] = useState(isoToday());
  const [from, setFrom] = useState(defaults?.date_from ?? shiftDays(isoToday(), -29));
  const [to, setTo] = useState(defaults?.date_to ?? isoToday());
  const [granularity, setGranularity] = useState(defaults?.granularity ?? "daily");
  const [branch, setBranch] = useState(defaults?.branch_id ?? "");
  const [month, setMonth] = useState(isoToday().slice(0, 7));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "success" | "error"; text: string } | null>(null);

  const run = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const params: Record<string, unknown> =
        kind === "daily" ? { date } :
        kind === "period" ? { granularity, date_from: from, date_to: to, branch_id: branch ? Number(branch) : null, approved_only: !!defaults?.approved_only } :
        kind === "branch" ? { branch_id: branch ? Number(branch) : null, as_of: date } :
        kind === "board" ? { month, as_of: isoToday() } :
        kind === "supply" ? { branch_id: branch ? Number(branch) : null, as_of: date } :
        kind === "customers" ? { branch_id: branch ? Number(branch) : null, as_of: date, days: 90 } :
        kind === "audit" ? { date_from: from, date_to: to } : {};
      const rec = await generateReport(kind, params, withAi);
      setMsg({ kind: "success", text: `${rec.title} generated (${rec.pages} pages${rec.ai_used ? ", with AI commentary" : ""}) and downloaded.` });
      mutate();
    } catch (e) {
      setMsg({ kind: "error", text: e instanceof Error ? e.message : "Report failed" });
    } finally {
      setBusy(false);
    }
  };

  const needsBranch = kind === "branch" && isHQ && !branch;
  return (
    <section className="brms-panel brms-panel--bordered">
      <h3 className="brms-panel__title"><span><DocumentPdf size={16} style={{ verticalAlign: "-2px", marginRight: 6 }} />Report centre</span>
        <button type="button" className="revi-chip" onClick={() => ask("Generate the board pack for this month as a PDF and summarise what it says.")}>Ask Revi to prepare a report</button>
      </h3>
      <p className="brms-panel__subtitle">Reports are generated on the server as formal PDF documents: cover page, letterhead, page numbers, charts, tables and, when enabled, AI-written commentary. They are not browser print-outs.</p>
      {msg && <InlineNotification kind={msg.kind} title={msg.text} lowContrast onCloseButtonClick={() => setMsg(null)} style={{ maxWidth: "none", marginBottom: 12 }} />}
      <div className="brms-filters" style={{ marginBottom: 12 }}>
        <Select id="rc-kind" labelText="Report" value={kind} onChange={(e) => setKind(e.target.value)} size="md">
          {kinds?.kinds.filter((k) => k.kind !== "submission" && k.kind !== "scenario").map((k) => <SelectItem key={k.kind} value={k.kind} text={k.title} />)}
        </Select>
        {kind === "daily" && (
          <DatePicker datePickerType="single" dateFormat="d M Y" value={new Date(`${date}T00:00:00`)} maxDate={new Date(`${isoToday()}T23:59:59`)} onChange={(d: Date[]) => d[0] && setDate(toIso(d[0]))}>
            <DatePickerInput id="rc-date" labelText="Reporting date" placeholder="dd mm yyyy" size="md" pattern=".*" />
          </DatePicker>
        )}
        {kind === "period" && (
          <>
            <Select id="rc-gran" labelText="Granularity" value={granularity} onChange={(e) => setGranularity(e.target.value)} size="md">
              <SelectItem value="daily" text="Daily" /><SelectItem value="weekly" text="Weekly" /><SelectItem value="monthly" text="Monthly" /><SelectItem value="annual" text="Annual" />
            </Select>
            <DatePicker datePickerType="range" dateFormat="d M Y" value={[new Date(`${from}T00:00:00`), new Date(`${to}T00:00:00`)]} onChange={(d: Date[]) => { if (d[0]) setFrom(toIso(d[0])); if (d[1]) setTo(toIso(d[1])); }}>
              <DatePickerInput id="rc-from" labelText="From" placeholder="dd mm yyyy" size="md" pattern=".*" />
              <DatePickerInput id="rc-to" labelText="To" placeholder="dd mm yyyy" size="md" pattern=".*" />
            </DatePicker>
          </>
        )}
        {kind === "audit" && (
          <DatePicker datePickerType="range" dateFormat="d M Y" value={[new Date(`${from}T00:00:00`), new Date(`${to}T00:00:00`)]} onChange={(d: Date[]) => { if (d[0]) setFrom(toIso(d[0])); if (d[1]) setTo(toIso(d[1])); }}>
            <DatePickerInput id="rc-afrom" labelText="From" placeholder="dd mm yyyy" size="md" pattern=".*" />
            <DatePickerInput id="rc-ato" labelText="To" placeholder="dd mm yyyy" size="md" pattern=".*" />
          </DatePicker>
        )}
        {(kind === "period" || kind === "branch" || kind === "supply" || kind === "customers") && isHQ && (
          <Select id="rc-branch" labelText="Branch" value={branch} onChange={(e) => setBranch(e.target.value)} size="md">
            <SelectItem value="" text={kind === "branch" ? "Choose a branch" : "All branches"} />
            {branches?.map((b) => <SelectItem key={b.id} value={String(b.id)} text={b.name} />)}
          </Select>
        )}
        {kind === "branch" && (
          <DatePicker datePickerType="single" dateFormat="d M Y" value={new Date(`${date}T00:00:00`)} maxDate={new Date(`${isoToday()}T23:59:59`)} onChange={(d: Date[]) => d[0] && setDate(toIso(d[0]))}>
            <DatePickerInput id="rc-asof" labelText="As of" placeholder="dd mm yyyy" size="md" pattern=".*" />
          </DatePicker>
        )}
        {kind === "board" && (
          <Select id="rc-month" labelText="Month" value={month} onChange={(e) => setMonth(e.target.value)} size="md">
            {Array.from({ length: 6 }).map((_, i) => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - i); const v = toIso(d).slice(0, 7); return <SelectItem key={v} value={v} text={d.toLocaleDateString("en-GB", { month: "long", year: "numeric" })} />; })}
          </Select>
        )}
        <Toggle id="rc-ai" labelText="Commentary" labelA="Figures only" labelB="Include AI commentary" toggled={withAi} onToggle={(v: boolean) => setWithAi(v)} size="sm" />
        <Button renderIcon={DocumentPdf} onClick={run} disabled={busy || needsBranch}>{busy ? "Generating…" : "Generate PDF"}</Button>
      </div>
      <p className="brms-muted" style={{ fontSize: 12, marginTop: 0 }}>{kinds?.kinds.find((k) => k.kind === kind)?.desc}{withAi ? " AI commentary typically adds 10 to 30 seconds." : ""}</p>
      <h3 className="brms-panel__title" style={{ marginTop: 12 }}>Recent reports</h3>
      <div className="brms-table-wrap">
        <Table size="sm">
          <TableHead><TableRow><TableHeader>Generated</TableHeader><TableHeader>Report</TableHeader><TableHeader>Pages</TableHeader><TableHeader>Source</TableHeader><TableHeader /></TableRow></TableHead>
          <TableBody>
            {files?.length === 0 && <TableRow><TableCell colSpan={5} className="brms-muted">No reports yet.</TableCell></TableRow>}
            {files?.slice(0, 12).map((f) => (
              <TableRow key={f.id}>
                <TableCell className="brms-muted">{fmtDateTime(f.created_at)}</TableCell>
                <TableCell><strong>{f.title}</strong>{f.ai_used && <Tag size="sm" type="purple" style={{ marginLeft: 6 }}>AI</Tag>}</TableCell>
                <TableCell>{f.pages}</TableCell>
                <TableCell className="brms-muted">{f.source === "assistant" ? "Revi" : f.source === "api" ? "Export" : "Report centre"}</TableCell>
                <TableCell><Button kind="ghost" size="sm" renderIcon={Download} onClick={() => download(f.href, f.filename)}>Download</Button></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </section>
  );
}
