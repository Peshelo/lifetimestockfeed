"use client";

import { useState } from "react";
import useSWR from "swr";
import { Button, Checkbox, InlineNotification, Modal, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Tag, TextInput } from "@carbon/react";
import { Add, Edit, Power, Renew } from "@carbon/icons-react";
import { api } from "@/lib/api";
import { money } from "@/lib/format";
import type { Branch, Config, User } from "@/lib/types";

export function BranchesTab() {
  const { data: branches, mutate } = useSWR<Branch[]>("/api/branches?include_inactive=true");
  const { data: users } = useSWR<User[]>("/api/users");
  const { data: cfg } = useSWR<Config>("/api/config");
  const [open, setOpen] = useState(false);
  const [edit, setEdit] = useState<Branch | null>(null);
  const [form, setForm] = useState({ code: "", name: "", region: "", address: "", manager_name: "", phone: "", daily_target: "", pos_enabled: false, active: true });
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [retire, setRetire] = useState<Branch | null>(null);
  const [retireReason, setRetireReason] = useState("");
  const doRetire = async () => {
    if (!retire) return;
    setBusy(true);
    setErr(null);
    try {
      await api(`/api/branches/${retire.id}/retire`, { method: "POST", body: { reason: retireReason } });
      setOk(`${retire.name} retired: remaining stock returned to the warehouse, in-transit dispatches cancelled, its accounts deactivated.`);
      setRetire(null);
      setRetireReason("");
      mutate();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  };
  const reactivate = async (b: Branch) => {
    setBusy(true);
    try {
      await api(`/api/branches/${b.id}/reactivate`, { method: "POST" });
      setOk(`${b.name} reactivated. Re-enable its user accounts under Users and dispatch opening stock.`);
      mutate();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  };

  const openModal = (b: Branch | null) => {
    setEdit(b);
    setForm({ code: b?.code ?? "", name: b?.name ?? "", region: b?.region ?? "", address: b?.address ?? "", manager_name: b?.manager_name ?? "", phone: b?.phone ?? "", daily_target: b?.daily_target ?? "", pos_enabled: b?.pos_enabled ?? false, active: b?.active ?? true });
    setErr(null);
    setOpen(true);
  };
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      const body = { name: form.name, region: form.region || null, address: form.address || null, manager_name: form.manager_name || null, phone: form.phone || null, daily_target: form.daily_target ? Number(form.daily_target).toFixed(2) : null, pos_enabled: form.pos_enabled, active: form.active };
      if (edit) await api(`/api/branches/${edit.id}`, { method: "PATCH", body });
      else await api("/api/branches", { method: "POST", body: { ...body, code: form.code } });
      setOpen(false);
      setOk(edit ? "Branch updated" : "Branch created");
      mutate();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  };
  const cur = cfg?.reporting_currency ?? "USD";

  return (
    <>
      {ok && <InlineNotification kind="success" title={ok} lowContrast onCloseButtonClick={() => setOk(null)} style={{ marginBottom: 12, maxWidth: "none" }} />}
      <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 8 }}><Button renderIcon={Add} onClick={() => openModal(null)} size="md">Add branch</Button></div>
      <div className="brms-table-wrap" style={{ border: "1px solid #e0e0e0" }}>
        <Table size="md">
          <TableHead><TableRow><TableHeader>Code</TableHeader><TableHeader>Branch</TableHeader><TableHeader>Region</TableHeader><TableHeader>Manager</TableHeader><TableHeader style={{ textAlign: "right" }}>Daily target</TableHeader><TableHeader>POS</TableHeader><TableHeader>Status</TableHeader><TableHeader>Users</TableHeader><TableHeader /></TableRow></TableHead>
          <TableBody>
            {branches?.map((b) => (
              <TableRow key={b.id}>
                <TableCell className="brms-mono">{b.code}</TableCell>
                <TableCell><strong>{b.name}</strong><br /><span className="brms-muted" style={{ fontSize: 12 }}>{b.address}</span></TableCell>
                <TableCell>{b.region ?? "—"}</TableCell>
                <TableCell>{b.manager_name ?? "—"}<br /><span className="brms-muted" style={{ fontSize: 12 }}>{b.phone}</span></TableCell>
                <TableCell className="brms-amount">{b.daily_target ? money(b.daily_target, cur) : "—"}</TableCell>
                <TableCell>{b.pos_enabled ? <Tag type="teal" size="sm">POS feed</Tag> : <span className="brms-muted">Manual</span>}</TableCell>
                <TableCell><Tag type={b.active ? "green" : "gray"} size="sm">{b.active ? "Active" : "Retired"}</Tag>{!b.active && b.retired_on && <div className="brms-muted" style={{ fontSize: 11 }}>{b.retired_on}{b.retire_reason ? ` · ${b.retire_reason}` : ""}</div>}</TableCell>
                <TableCell className="brms-muted">{users?.filter((u) => u.branch_id === b.id).map((u) => u.full_name).join(", ") || "—"}</TableCell>
                <TableCell style={{ whiteSpace: "nowrap" }}><Button kind="ghost" size="sm" renderIcon={Edit} onClick={() => openModal(b)}>Edit</Button>{b.active ? <Button kind="danger--ghost" size="sm" renderIcon={Power} onClick={() => { setRetire(b); setRetireReason(""); }}>Retire</Button> : <Button kind="ghost" size="sm" renderIcon={Renew} onClick={() => reactivate(b)} disabled={busy}>Reactivate</Button>}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <Modal open={open} modalHeading={edit ? `Edit ${edit.name}` : "Add branch"} primaryButtonText={busy ? "Saving…" : "Save"} secondaryButtonText="Cancel" onRequestClose={() => setOpen(false)} onRequestSubmit={save} primaryButtonDisabled={busy || form.name.trim().length < 2 || (!edit && form.code.trim().length < 2)} size="md">
        {err && <InlineNotification kind="error" title={err} lowContrast hideCloseButton style={{ marginBottom: 16, maxWidth: "none" }} />}
        <div style={{ display: "grid", gap: 16 }}>
          <div className="brms-form__row">
            <TextInput id="b-code" labelText="Branch code" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })} disabled={!!edit} maxLength={16} helperText="Used in submission references, e.g. HRE" />
            <TextInput id="b-name" labelText="Branch name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </div>
          <div className="brms-form__row">
            <TextInput id="b-region" labelText="Region" value={form.region} onChange={(e) => setForm({ ...form, region: e.target.value })} />
            <TextInput id="b-target" labelText={`Daily revenue target (${cur})`} type="number" min={0} value={form.daily_target} onChange={(e) => setForm({ ...form, daily_target: e.target.value })} helperText="Used for attainment on the dashboard and analytics" />
          </div>
          <TextInput id="b-address" labelText="Address" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
          <div className="brms-form__row">
            <TextInput id="b-manager" labelText="Branch manager" value={form.manager_name} onChange={(e) => setForm({ ...form, manager_name: e.target.value })} />
            <TextInput id="b-phone" labelText="Phone" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
          </div>
          <Checkbox id="b-pos" labelText="POS integration enabled (accepts transactions from the POS API and auto-closes at the deadline)" checked={form.pos_enabled} onChange={(_e, { checked }) => setForm({ ...form, pos_enabled: checked })} />
          <Checkbox id="b-active" labelText="Active (accepts submissions)" checked={form.active} onChange={(_e, { checked }) => setForm({ ...form, active: checked })} />
        </div>
      </Modal>
      <Modal open={!!retire} modalHeading={`Retire ${retire?.name ?? ""}`} primaryButtonText={busy ? "Retiring…" : "Retire branch"} secondaryButtonText="Cancel" onRequestClose={() => setRetire(null)} onRequestSubmit={doRetire} primaryButtonDisabled={busy || retireReason.trim().length < 3} size="sm" danger>
        <p style={{ marginBottom: 12 }}>Retiring a branch keeps all of its history but: returns every unit of its stock to the Head Office warehouse, cancels dispatches still in transit, deactivates its user accounts and signs them out, and removes it from dashboards, the deadline monitor and the point of sale. It can be reactivated later.</p>
        <TextInput id="retire-reason" labelText="Reason (recorded in the audit trail)" value={retireReason} onChange={(e) => setRetireReason(e.target.value)} placeholder="e.g. lease ended, consolidated into Gweru" />
      </Modal>
    </>
  );
}
