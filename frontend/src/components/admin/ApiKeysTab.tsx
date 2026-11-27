"use client";

import { useState } from "react";
import useSWR from "swr";
import { Button, Checkbox, CodeSnippet, InlineNotification, Modal, Select, SelectItem, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Tag, TextInput } from "@carbon/react";
import { Add } from "@carbon/icons-react";
import { api } from "@/lib/api";
import { fmtDateTime } from "@/lib/format";
import type { ApiKey, Branch } from "@/lib/types";

const SCOPE_HELP: Record<string, string> = { "pos:write": "Push POS sales and refunds", "submissions:read": "Read submissions", "reports:read": "Read reports", "rates:read": "Read exchange rates" };

export function ApiKeysTab() {
  const { data: keys, mutate } = useSWR<ApiKey[]>("/api/api-keys");
  const { data: branches } = useSWR<Branch[]>("/api/branches");
  const { data: scopes } = useSWR<{ scopes: string[] }>("/api/api-keys/scopes");
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [branchId, setBranchId] = useState("");
  const [sel, setSel] = useState<string[]>(["pos:write"]);
  const [expires, setExpires] = useState("");
  const [secret, setSecret] = useState<{ key: ApiKey; secret: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const create = async () => {
    setBusy(true);
    setErr(null);
    try {
      const res = await api<{ key: ApiKey; secret: string }>("/api/api-keys", { method: "POST", body: { name, branch_id: branchId ? Number(branchId) : null, scopes: sel, expires_in_days: expires ? Number(expires) : null } });
      setSecret(res);
      setOpen(false);
      setName("");
      mutate();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  };
  const revoke = async (id: number) => {
    await api(`/api/api-keys/${id}/revoke`, { method: "POST" });
    mutate();
  };
  const origin = typeof window !== "undefined" ? "http://127.0.0.1:8000" : "";
  const example = `curl -X POST ${origin}/api/pos/transactions \\
  -H "X-API-Key: ${secret?.secret ?? "<your-key>"}" \\
  -H "Content-Type: application/json" \\
  -d '{"external_id":"POS1-000123","amount":"45.50","currency":"USD","payment_channel":"Card","category":"Retail sales","terminal_id":"POS1","items":[{"sku":"FUEL-20","name":"Fuel 20 L","qty":1,"unit_price":45.50}]}'`;

  return (
    <>
      {secret && (
        <InlineNotification kind="success" title="API key created. Copy it now: it will not be shown again." lowContrast onCloseButtonClick={() => setSecret(null)} style={{ marginBottom: 12, maxWidth: "none" }}>
          <div style={{ marginTop: 8 }}><CodeSnippet type="single" feedback="Copied">{secret.secret}</CodeSnippet></div>
        </InlineNotification>
      )}
      <div className="brms-two-col">
        <div className="brms-panel">
          <h3 className="brms-panel__title">Integration keys <Button renderIcon={Add} size="sm" onClick={() => { setErr(null); setOpen(true); }}>Create key</Button></h3>
          <p className="brms-panel__subtitle">Keys let a POS, accounting or BI system call the API with an <code>X-API-Key</code> header. Only a hash is stored. Keys can be bound to one branch and scoped. Every call is counted and the last use recorded.</p>
          <Table size="sm">
            <TableHead><TableRow><TableHeader>Name</TableHeader><TableHeader>Prefix</TableHeader><TableHeader>Branch</TableHeader><TableHeader>Scopes</TableHeader><TableHeader style={{ textAlign: "right" }}>Calls</TableHeader><TableHeader>Last used</TableHeader><TableHeader>Status</TableHeader><TableHeader /></TableRow></TableHead>
            <TableBody>
              {keys?.length === 0 && <TableRow><TableCell colSpan={8} className="brms-muted">No keys yet.</TableCell></TableRow>}
              {keys?.map((k) => (
                <TableRow key={k.id}>
                  <TableCell><strong>{k.name}</strong></TableCell><TableCell className="brms-mono">{k.prefix}…</TableCell><TableCell>{k.branch?.name ?? "All branches"}</TableCell>
                  <TableCell>{k.scopes.map((s) => <Tag key={s} size="sm" type="gray">{s}</Tag>)}</TableCell><TableCell className="brms-amount">{k.request_count}</TableCell><TableCell className="brms-muted">{fmtDateTime(k.last_used_at)}</TableCell>
                  <TableCell>{k.revoked_at ? <Tag type="red" size="sm">Revoked</Tag> : k.expires_at && new Date(k.expires_at) < new Date() ? <Tag type="gray" size="sm">Expired</Tag> : <Tag type="green" size="sm">Active</Tag>}</TableCell>
                  <TableCell>{!k.revoked_at && <Button kind="danger--ghost" size="sm" onClick={() => revoke(k.id)}>Revoke</Button>}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        <div className="brms-panel">
          <h3 className="brms-panel__title">How integrations call the API</h3>
          <p className="brms-panel__subtitle">Push each sale as it happens (or in batches of up to 500 via <code>/api/pos/transactions/batch</code>). Refunds are negative amounts. <code>external_id</code> makes calls idempotent, so retries never double count. Full vendor documentation: <a href="/pos-demo">POS integration → Production integration guide</a> (also available as a PDF). Interactive reference: <a href={`${origin}/api/docs`} target="_blank" rel="noreferrer">{origin}/api/docs</a>.</p>
          <CodeSnippet type="multi" feedback="Copied" wrapText>{example}</CodeSnippet>
          <p className="brms-muted" style={{ fontSize: 12, marginTop: 8 }}>Response includes the branch&apos;s running total for the day in every currency and converted to the reporting currency. Keys bound to a branch do not need <code>branch_code</code>.</p>
        </div>
      </div>
      <Modal open={open} modalHeading="Create API key" primaryButtonText={busy ? "Creating…" : "Create"} secondaryButtonText="Cancel" onRequestClose={() => setOpen(false)} onRequestSubmit={create} primaryButtonDisabled={busy || name.trim().length < 2 || sel.length === 0} size="sm">
        {err && <InlineNotification kind="error" title={err} lowContrast hideCloseButton style={{ marginBottom: 16, maxWidth: "none" }} />}
        <div style={{ display: "grid", gap: 16 }}>
          <TextInput id="k-name" labelText="Name" placeholder="e.g. Harare POS terminals" value={name} onChange={(e) => setName(e.target.value)} />
          <Select id="k-branch" labelText="Bound to branch" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
            <SelectItem value="" text="All branches (branch_code required per call)" />
            {branches?.map((b) => <SelectItem key={b.id} value={String(b.id)} text={b.name} />)}
          </Select>
          <div>
            <div className="cds--label">Scopes</div>
            {(scopes?.scopes ?? ["pos:write"]).map((s) => <Checkbox key={s} id={`scope-${s}`} labelText={`${s} · ${SCOPE_HELP[s] ?? ""}`} checked={sel.includes(s)} onChange={(_e, { checked }) => setSel(checked ? [...sel, s] : sel.filter((x) => x !== s))} />)}
          </div>
          <TextInput id="k-exp" labelText="Expires in days (optional)" type="number" min={1} value={expires} onChange={(e) => setExpires(e.target.value)} />
        </div>
      </Modal>
    </>
  );
}
