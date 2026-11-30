"use client";

import { useState } from "react";
import useSWR from "swr";
import { Button, InlineNotification, Modal, PasswordInput, Select, SelectItem, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Tag, TextInput } from "@carbon/react";
import { DocumentPdf, Locked, Unlocked, Logout, Password, Renew } from "@carbon/icons-react";
import { api } from "@/lib/api";
import { fmtDate, fmtDateTime, isoToday, shiftDays } from "@/lib/format";
import { generateReport } from "@/lib/reports";
import type { SecurityOverview } from "@/lib/inventory-types";
import { ROLE_LABEL, type Role } from "@/lib/types";
import { TrendLineChart } from "@/components/Charts";
import { AiSummary } from "@/components/assistant/AiSummary";
import { useAssistant } from "@/lib/pagecontext";

type Action = "lock" | "unlock" | "reset-password" | "sign-out";

export function SecurityTab() {
  const { ask } = useAssistant();
  const [days, setDays] = useState("7");
  const { data, error, mutate, isValidating } = useSWR<SecurityOverview>(`/api/security/overview?days=${days}`, { refreshInterval: 60000 });
  const [action, setAction] = useState<{ kind: Action; account: SecurityOverview["accounts"][number] } | null>(null);
  const [reason, setReason] = useState("");
  const [tempPw, setTempPw] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [sev, setSev] = useState("");
  const [pdfBusy, setPdfBusy] = useState(false);
  const [from, setFrom] = useState(shiftDays(isoToday(), -29));
  const [to, setTo] = useState(isoToday());

  const run = async () => {
    if (!action) return;
    setBusy(true);
    try {
      await api(`/api/security/accounts/${action.account.id}/${action.kind}`, { method: "POST", body: { reason: reason || null, temporary_password: action.kind === "reset-password" ? tempPw : null } });
      setMsg({ kind: "success", text: `${action.account.username}: ${action.kind.replace("-", " ")} done.` });
      setAction(null);
      setReason("");
      setTempPw("");
      mutate();
    } catch (e) {
      setMsg({ kind: "error", text: e instanceof Error ? e.message : "Failed" });
    } finally {
      setBusy(false);
    }
  };
  const k = data?.kpis ?? {};
  const findings = (data?.findings ?? []).filter((f) => !sev || f.severity === sev);
  const activity = (data?.activity ?? []).flatMap((d) => [{ group: "Sign-ins", date: d.date, value: d.logins }, { group: "Failed", date: d.date, value: d.failed }, { group: "Refused", date: d.date, value: d.denied }]);
  const ctx = data ? { window_days: data.window_days, kpis: k, findings: data.findings.slice(0, 15), locked: data.accounts.filter((a) => a.locked).map((a) => a.username), never_signed_in: data.accounts.filter((a) => a.active && !a.last_login_at).map((a) => a.username) } : null;

  return (
    <>
      {error && <InlineNotification kind="error" title="Could not load the security overview" subtitle={String(error.message)} lowContrast style={{ maxWidth: "none" }} />}
      {msg && <InlineNotification kind={msg.kind} title={msg.text} lowContrast onCloseButtonClick={() => setMsg(null)} style={{ maxWidth: "none", marginBottom: 12 }} />}
      <div className="brms-filters" style={{ marginBottom: 12, alignItems: "flex-end" }}>
        <Select id="sec-days" labelText="Window" value={days} onChange={(e) => setDays(e.target.value)} size="md"><SelectItem value="1" text="Today" /><SelectItem value="7" text="Last 7 days" /><SelectItem value="30" text="Last 30 days" /><SelectItem value="90" text="Last 90 days" /></Select>
        <Button kind="ghost" renderIcon={Renew} onClick={() => mutate()} disabled={isValidating}>Refresh</Button>
        <Button kind="tertiary" onClick={() => ask("Review the security findings for this week and tell me which need follow-up.")}>Ask Revi to review</Button>
        <TextInput id="sec-from" labelText="Report from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} size="md" />
        <TextInput id="sec-to" labelText="to" type="date" value={to} onChange={(e) => setTo(e.target.value)} size="md" />
        <Button renderIcon={DocumentPdf} disabled={pdfBusy} onClick={async () => { setPdfBusy(true); setMsg(null); try { const r = await generateReport("audit", { date_from: from, date_to: to }, true); setMsg({ kind: "success", text: `${r.title} generated (${r.pages} pages).` }); } catch (e) { setMsg({ kind: "error", text: e instanceof Error ? e.message : "Report failed" }); } finally { setPdfBusy(false); } }}>{pdfBusy ? "Generating…" : "Audit & security report PDF"}</Button>
      </div>

      {data && (
        <div className="brms-kpistrip">
          <div><strong>Sign-ins</strong><span>{k.sign_ins}</span><small>{k.failed_sign_ins} failed</small></div>
          <div className={k.lockouts ? "is-warn" : ""}><strong>Lockouts</strong><span>{k.lockouts}</span><small>after 5 failures in a row</small></div>
          <div className={k.denied_requests ? "is-bad" : "is-good"}><strong>Refused by policy</strong><span>{k.denied_requests}</span><small>requests outside the role</small></div>
          <div className={k.high_findings ? "is-bad" : k.findings ? "is-warn" : "is-good"}><strong>Findings</strong><span>{k.findings}</span><small>{k.high_findings} high severity</small></div>
          <div className={k.locked_accounts ? "is-warn" : ""}><strong>Locked accounts</strong><span>{k.locked_accounts}</span><small>{k.active_accounts} active accounts</small></div>
          <div><strong>Reopened approvals</strong><span>{k.reopens}</span><small>{k.voids} sales voided</small></div>
          <div><strong>Inactive 30 d</strong><span>{k.inactive_30d}</span><small>consider deactivating</small></div>
          <div><strong>Connected now</strong><span>{k.connections_now}</span><small>live sessions</small></div>
        </div>
      )}
      <AiSummary kind="security" payload={ctx} title="Revi's control assessment" askPrompt="Which security findings need action this week?" />

      <section className="brms-two-col">
        <div className="brms-panel">
          <h3 className="brms-panel__title">Violation findings <Select id="sec-sev" labelText="" hideLabel inline size="sm" value={sev} onChange={(e) => setSev(e.target.value)}><SelectItem value="" text="All severities" /><SelectItem value="high" text="High" /><SelectItem value="medium" text="Medium" /><SelectItem value="low" text="Low" /></Select></h3>
          <p className="brms-panel__subtitle">Rules run over the audit trail and business tables: R1 brute force · R2 access outside role · R3 after-hours sign-in · R4 reopened approval · R5 reconciliation variance &gt; 5% · R6 segregation of duties · R7 frequent voids · R8 large stock write-off · R9 repeated amendments · R10 expired API key · R11 account lockout.</p>
          <div className="brms-table-wrap" style={{ maxHeight: "26rem", overflow: "auto" }}>
            <Table size="sm">
              <TableHead><TableRow><TableHeader>Rule</TableHeader><TableHeader>Severity</TableHeader><TableHeader>Finding</TableHeader><TableHeader>When</TableHeader></TableRow></TableHead>
              <TableBody>
                {findings.length === 0 && <TableRow><TableCell colSpan={4} className="brms-muted">No findings in the window.</TableCell></TableRow>}
                {findings.map((f, i) => (<TableRow key={i}><TableCell className="brms-mono">{f.rule}</TableCell><TableCell><span className={`brms-sev brms-sev--${f.severity}`}>{f.severity}</span></TableCell><TableCell style={{ whiteSpace: "normal" }}><strong>{f.title}</strong><div className="brms-muted" style={{ fontSize: 12 }}>{f.detail}</div></TableCell><TableCell className="brms-muted">{fmtDateTime(f.at)}</TableCell></TableRow>))}
              </TableBody>
            </Table>
          </div>
        </div>
        <div className="brms-panel">
          <h3 className="brms-panel__title">Authentication activity</h3>
          <p className="brms-panel__subtitle">Sign-ins, failed attempts and requests refused by the access policy, per day.</p>
          {activity.length > 0 && <TrendLineChart data={activity} currency="" height="240px" />}
          <h3 className="brms-panel__title" style={{ marginTop: 12 }}>Most frequent actions</h3>
          <Table size="sm"><TableHead><TableRow><TableHeader>Action</TableHeader><TableHeader style={{ textAlign: "right" }}>Count</TableHeader></TableRow></TableHead>
            <TableBody>{(data?.action_counts ?? []).slice(0, 10).map((a) => (<TableRow key={a.action}><TableCell className="brms-mono">{a.action}</TableCell><TableCell className="brms-amount">{a.count}</TableCell></TableRow>))}</TableBody></Table>
        </div>
      </section>

      <section className="brms-panel brms-panel--bordered">
        <h3 className="brms-panel__title">Accounts</h3>
        <p className="brms-panel__subtitle">Lock stops sign-in and ends live sessions. Reset issues a temporary password that must be changed at next sign-in. Sign out ends every session for the account without changing the password. All four are recorded in the audit trail.</p>
        <div className="brms-table-wrap">
          <Table size="sm">
            <TableHead><TableRow><TableHeader>Account</TableHeader><TableHeader>Role</TableHeader><TableHeader>Status</TableHeader><TableHeader>Last sign-in</TableHeader><TableHeader style={{ textAlign: "right" }}>Failed</TableHeader><TableHeader /></TableRow></TableHead>
            <TableBody>
              {(data?.accounts ?? []).map((a) => (
                <TableRow key={a.id}>
                  <TableCell><strong>{a.full_name}</strong> <span className="brms-muted brms-mono">{a.username}</span>{a.branch && <div className="brms-muted" style={{ fontSize: 11 }}>{a.branch}</div>}</TableCell>
                  <TableCell>{ROLE_LABEL[a.role as Role] ?? a.role}</TableCell>
                  <TableCell>{!a.active ? <Tag size="sm" type="gray">Deactivated</Tag> : a.locked ? <Tag size="sm" type="red" renderIcon={Locked}>Locked{a.locked_until && new Date(a.locked_until).getFullYear() < 2035 ? ` until ${fmtDateTime(a.locked_until)}` : ""}</Tag> : <Tag size="sm" type="green">Active</Tag>}{a.online && <Tag size="sm" type="teal">Online</Tag>}{a.must_change_password && <Tag size="sm" type="warm-gray">Password change due</Tag>}</TableCell>
                  <TableCell className="brms-muted">{a.last_login_at ? <>{fmtDateTime(a.last_login_at)}<br /><span style={{ fontSize: 11 }}>{a.last_login_ip}</span></> : "never"}</TableCell>
                  <TableCell className="brms-amount">{a.failed_logins}</TableCell>
                  <TableCell style={{ whiteSpace: "nowrap" }}>
                    {a.locked ? <Button kind="ghost" size="sm" renderIcon={Unlocked} onClick={() => setAction({ kind: "unlock", account: a })}>Unlock</Button> : <Button kind="ghost" size="sm" renderIcon={Locked} onClick={() => setAction({ kind: "lock", account: a })} disabled={!a.active}>Lock</Button>}
                    <Button kind="ghost" size="sm" renderIcon={Password} onClick={() => setAction({ kind: "reset-password", account: a })}>Reset password</Button>
                    <Button kind="ghost" size="sm" renderIcon={Logout} onClick={() => setAction({ kind: "sign-out", account: a })}>Sign out</Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        <p className="brms-muted" style={{ fontSize: 12 }}>Window {data ? `${fmtDate(data.date_from)} to ${fmtDate(data.date_to)}` : ""}. Roles, branches and deactivation are managed under Users.</p>
      </section>

      <Modal open={!!action} modalHeading={action ? `${action.kind === "reset-password" ? "Reset password for" : action.kind === "sign-out" ? "Sign out" : action.kind === "lock" ? "Lock" : "Unlock"} ${action.account.full_name}` : ""} primaryButtonText={busy ? "Working…" : "Confirm"} secondaryButtonText="Cancel" onRequestClose={() => setAction(null)} onRequestSubmit={run} primaryButtonDisabled={busy || (action?.kind === "reset-password" && tempPw.length < 8)} size="sm" danger={action?.kind === "lock"}>
        {action?.kind === "reset-password" && <PasswordInput id="tmp-pw" labelText="Temporary password (at least 8 characters)" value={tempPw} onChange={(e) => setTempPw(e.target.value)} helperText="Give it to the person directly; they must change it at next sign-in" autoComplete="new-password" />}
        <TextInput id="act-reason" labelText="Reason (recorded in the audit trail)" value={reason} onChange={(e) => setReason(e.target.value)} style={{ marginTop: 12 }} />
      </Modal>
    </>
  );
}
