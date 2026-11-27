"use client";

import { useRef, useState } from "react";
import useSWR, { useSWRConfig } from "swr";
import { Button, InlineNotification, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Tag, Tile } from "@carbon/react";
import { Checkmark, Download, Upload } from "@carbon/icons-react";
import { api, download, upload } from "@/lib/api";
import { fmtDateTime } from "@/lib/format";
import type { ImportHistory, ImportPreview } from "@/lib/types";

const KINDS = [
  { kind: "branches", title: "Branches", desc: "Create or update branches: code, name, region, manager, daily target, POS flag.", order: 1 },
  { kind: "users", title: "Users", desc: "Create accounts with roles and branch assignment. Users must change the initial password.", order: 2 },
  { kind: "rates", title: "Exchange rates", desc: "Historic daily bank rates per currency, required before importing figures in that currency.", order: 3 },
  { kind: "submissions", title: "Revenue submissions", desc: "Historic daily revenue, one row per currency/category/channel line. Rows for the same branch and date form one submission.", order: 4 },
];

export function ImportsTab() {
  const { data: history, mutate } = useSWR<ImportHistory[]>("/api/imports");
  const { mutate: globalMutate } = useSWRConfig();
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const inputs = useRef<Record<string, HTMLInputElement | null>>({});

  const pick = (kind: string) => inputs.current[kind]?.click();
  const onFile = async (kind: string, files: FileList | null) => {
    const f = files?.[0];
    if (!f) return;
    setBusy(kind);
    setMsg(null);
    setPreview(null);
    try {
      const fd = new FormData();
      fd.append("file", f);
      setPreview(await upload<ImportPreview>(`/api/imports/${kind}`, fd));
      mutate();
    } catch (e) {
      setMsg({ kind: "error", text: e instanceof Error ? e.message : "Upload failed" });
    } finally {
      setBusy(null);
      if (inputs.current[kind]) inputs.current[kind]!.value = "";
    }
  };
  const commit = async () => {
    if (!preview) return;
    setBusy("commit");
    try {
      const res = await api<{ result: Record<string, unknown> }>(`/api/imports/${preview.batch_id}/commit`, { method: "POST" });
      setMsg({ kind: "success", text: `${preview.kind} import committed: ${JSON.stringify(res.result)}` });
      setPreview(null);
      mutate();
      globalMutate((k) => typeof k === "string" && /^\/api\/(branches|users|rates|dashboard|submissions|reports|analytics|config)/.test(k), undefined, { revalidate: true });
    } catch (e) {
      setMsg({ kind: "error", text: e instanceof Error ? e.message : "Commit failed" });
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      {msg && <InlineNotification kind={msg.kind} title={msg.text} lowContrast onCloseButtonClick={() => setMsg(null)} style={{ marginBottom: 12, maxWidth: "none" }} />}
      <p className="brms-muted" style={{ marginTop: 0 }}>Recommended order for a fresh system: branches → users → exchange rates → revenue. Download the template, fill it in Excel, upload it to validate, then commit. Nothing is written until the file passes validation and you commit.</p>
      <div className="brms-grid">
        {KINDS.map((k) => (
          <Tile key={k.kind} style={{ display: "grid", gap: 8, alignContent: "start" }}>
            <strong>{k.order}. {k.title}</strong>
            <span className="brms-muted" style={{ fontSize: 13 }}>{k.desc}</span>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 4 }}>
              <Button kind="tertiary" size="sm" renderIcon={Download} onClick={() => download(`/api/imports/templates/${k.kind}`, `brms-${k.kind}-template.xlsx`)}>Template</Button>
              <Button size="sm" renderIcon={Upload} onClick={() => pick(k.kind)} disabled={busy !== null}>{busy === k.kind ? "Validating…" : "Upload"}</Button>
              <input ref={(el) => { inputs.current[k.kind] = el; }} type="file" accept=".xlsx" style={{ display: "none" }} onChange={(e) => onFile(k.kind, e.target.files)} />
            </div>
          </Tile>
        ))}
      </div>

      {preview && (
        <div className="brms-panel brms-panel--bordered">
          <h3 className="brms-panel__title">
            <span>Preview · {preview.kind} · {preview.filename}</span>
            <span style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <Tag type="green" size="sm">{preview.rows_valid} valid</Tag>
              {preview.rows_invalid > 0 && <Tag type="red" size="sm">{preview.rows_invalid} rows with errors</Tag>}
              <Button size="sm" renderIcon={Checkmark} onClick={commit} disabled={busy !== null || preview.errors.length > 0}>{busy === "commit" ? "Committing…" : "Commit import"}</Button>
              <Button size="sm" kind="ghost" onClick={() => setPreview(null)}>Discard</Button>
            </span>
          </h3>
          <p className="brms-panel__subtitle">{Object.entries(preview.summary).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(", ") : String(v)}`).join(" · ")}</p>
          {preview.errors.length > 0 && (
            <>
              <InlineNotification kind="error" title="Fix these rows in the spreadsheet and upload again. Only error-free files can be committed." lowContrast hideCloseButton style={{ maxWidth: "none" }} />
              <Table size="sm">
                <TableHead><TableRow><TableHeader>Row</TableHeader><TableHeader>Column</TableHeader><TableHeader>Problem</TableHeader></TableRow></TableHead>
                <TableBody>{preview.errors.map((e, i) => <TableRow key={i}><TableCell>{e.row}</TableCell><TableCell>{e.field}</TableCell><TableCell>{e.message}</TableCell></TableRow>)}</TableBody>
              </Table>
            </>
          )}
          {preview.errors.length === 0 && preview.sample.length > 0 && (
            <div className="brms-table-wrap">
              <Table size="sm">
                <TableHead><TableRow>{Object.keys(preview.sample[0]).filter((k) => k !== "lines").map((k) => <TableHeader key={k}>{k}</TableHeader>)}</TableRow></TableHead>
                <TableBody>
                  {preview.sample.map((r, i) => (
                    <TableRow key={i}>{Object.entries(r).filter(([k]) => k !== "lines").map(([k, v]) => <TableCell key={k}>{typeof v === "object" && v !== null ? JSON.stringify(v) : String(v ?? "")}</TableCell>)}</TableRow>
                  ))}
                </TableBody>
              </Table>
              <p className="brms-muted" style={{ fontSize: 12, padding: 8 }}>Showing the first {preview.sample.length} parsed records.</p>
            </div>
          )}
        </div>
      )}

      <div className="brms-panel brms-panel--bordered">
        <h3 className="brms-panel__title">Import history</h3>
        <Table size="sm">
          <TableHead><TableRow><TableHeader>When</TableHeader><TableHeader>Kind</TableHeader><TableHeader>File</TableHeader><TableHeader>Status</TableHeader><TableHeader style={{ textAlign: "right" }}>Rows</TableHeader><TableHeader>Result</TableHeader></TableRow></TableHead>
          <TableBody>
            {history?.length === 0 && <TableRow><TableCell colSpan={6} className="brms-muted">No imports yet.</TableCell></TableRow>}
            {history?.map((h) => (
              <TableRow key={h.id}>
                <TableCell className="brms-muted">{fmtDateTime(h.created_at)}</TableCell><TableCell>{h.kind}</TableCell><TableCell>{h.filename}</TableCell>
                <TableCell><Tag size="sm" type={h.status === "committed" ? "green" : h.status === "previewed" ? "blue" : "gray"}>{h.status}</Tag></TableCell>
                <TableCell className="brms-amount">{h.rows_valid}{h.rows_invalid ? ` (+${h.rows_invalid} invalid)` : ""}</TableCell><TableCell className="brms-muted">{h.result ? JSON.stringify(h.result) : ""}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </>
  );
}
