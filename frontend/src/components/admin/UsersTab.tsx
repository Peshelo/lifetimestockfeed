"use client";

import { useState } from "react";
import useSWR from "swr";
import { Button, Checkbox, InlineNotification, Modal, PasswordInput, Select, SelectItem, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Tag, TextInput } from "@carbon/react";
import { Add, Edit } from "@carbon/icons-react";
import { api } from "@/lib/api";
import { fmtDateTime } from "@/lib/format";
import type { Branch, Role, User } from "@/lib/types";
import { ROLE_LABEL } from "@/lib/types";

const ROLES: Role[] = ["branch_user", "reviewer", "management", "admin"];

export function UsersTab() {
  const { data: users, mutate } = useSWR<User[]>("/api/users");
  const { data: branches } = useSWR<Branch[]>("/api/branches?include_inactive=true");
  const [open, setOpen] = useState(false);
  const [edit, setEdit] = useState<User | null>(null);
  const [form, setForm] = useState({ username: "", full_name: "", email: "", role: "branch_user" as Role, branch_id: "", password: "", active: true, must_change_password: true });
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const openModal = (u: User | null) => {
    setEdit(u);
    setForm({ username: u?.username ?? "", full_name: u?.full_name ?? "", email: u?.email ?? "", role: u?.role ?? "branch_user", branch_id: u?.branch_id ? String(u.branch_id) : "", password: "", active: u?.active ?? true, must_change_password: u ? !!u.must_change_password : true });
    setErr(null);
    setOpen(true);
  };
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      const body: Record<string, unknown> = { full_name: form.full_name, email: form.email || null, role: form.role, branch_id: form.role === "branch_user" ? Number(form.branch_id) : null, active: form.active, must_change_password: form.must_change_password };
      if (form.password) body.password = form.password;
      if (edit) await api(`/api/users/${edit.id}`, { method: "PATCH", body });
      else await api("/api/users", { method: "POST", body: { ...body, username: form.username.toLowerCase(), password: form.password } });
      setOpen(false);
      setOk(edit ? "User updated" : "User created");
      mutate();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  };
  const valid = form.full_name.trim().length >= 2 && (edit || (form.username.trim().length >= 3 && form.password.length >= 8)) && (form.role !== "branch_user" || form.branch_id !== "") && (!form.password || form.password.length >= 8);

  return (
    <>
      {ok && <InlineNotification kind="success" title={ok} lowContrast onCloseButtonClick={() => setOk(null)} style={{ marginBottom: 12, maxWidth: "none" }} />}
      <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 8 }}><Button renderIcon={Add} onClick={() => openModal(null)} size="md">Add user</Button></div>
      <div className="brms-table-wrap" style={{ border: "1px solid #e0e0e0" }}>
        <Table size="md">
          <TableHead><TableRow><TableHeader>Name</TableHeader><TableHeader>Username</TableHeader><TableHeader>Role</TableHeader><TableHeader>Branch</TableHeader><TableHeader>Status</TableHeader><TableHeader>Last sign-in</TableHeader><TableHeader /></TableRow></TableHead>
          <TableBody>
            {users?.map((u) => (
              <TableRow key={u.id}>
                <TableCell><strong>{u.full_name}</strong><br /><span className="brms-muted">{u.email}</span></TableCell>
                <TableCell className="brms-mono">{u.username}</TableCell>
                <TableCell>{ROLE_LABEL[u.role]}</TableCell>
                <TableCell>{u.branch?.name ?? "Head Office"}</TableCell>
                <TableCell><Tag type={u.active ? "green" : "gray"} size="sm">{u.active ? "Active" : "Deactivated"}</Tag>{u.must_change_password && <Tag type="warm-gray" size="sm">Must change password</Tag>}</TableCell>
                <TableCell className="brms-muted">{fmtDateTime(u.last_login_at)}</TableCell>
                <TableCell><Button kind="ghost" size="sm" renderIcon={Edit} onClick={() => openModal(u)}>Edit</Button></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <Modal open={open} modalHeading={edit ? `Edit ${edit.full_name}` : "Add user"} primaryButtonText={busy ? "Saving…" : "Save"} secondaryButtonText="Cancel" onRequestClose={() => setOpen(false)} onRequestSubmit={save} primaryButtonDisabled={busy || !valid} size="sm">
        {err && <InlineNotification kind="error" title={err} lowContrast hideCloseButton style={{ marginBottom: 16, maxWidth: "none" }} />}
        <div style={{ display: "grid", gap: 16 }}>
          <TextInput id="u-username" labelText="Username" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} disabled={!!edit} helperText="Lowercase letters, numbers, dots or dashes" />
          <TextInput id="u-name" labelText="Full name" value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} />
          <TextInput id="u-email" labelText="Email (optional)" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          <Select id="u-role" labelText="Role" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as Role })}>
            {ROLES.map((r) => <SelectItem key={r} value={r} text={ROLE_LABEL[r]} />)}
          </Select>
          {form.role === "branch_user" && (
            <Select id="u-branch" labelText="Branch" value={form.branch_id} onChange={(e) => setForm({ ...form, branch_id: e.target.value })}>
              <SelectItem value="" text="Choose a branch" />
              {branches?.filter((b) => b.active).map((b) => <SelectItem key={b.id} value={String(b.id)} text={b.name} />)}
            </Select>
          )}
          <PasswordInput id="u-password" labelText={edit ? "New password (leave blank to keep)" : "Initial password"} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} helperText="At least 8 characters" autoComplete="new-password" />
          <Checkbox id="u-mcp" labelText="Require password change at next sign-in" checked={form.must_change_password} onChange={(_e, { checked }) => setForm({ ...form, must_change_password: checked })} />
          {edit && <Checkbox id="u-active" labelText="Account active" checked={form.active} onChange={(_e, { checked }) => setForm({ ...form, active: checked })} />}
        </div>
      </Modal>
    </>
  );
}
