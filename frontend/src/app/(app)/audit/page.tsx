"use client";

import { useState } from "react";
import Link from "next/link";
import useSWR from "swr";
import { Search, Select, SelectItem, SkeletonText, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Tag } from "@carbon/react";
import { useAuth } from "@/lib/auth";
import { qs } from "@/lib/api";
import { fmtDateTime, titleCase } from "@/lib/format";
import type { AuditEntry, Branch } from "@/lib/types";
import { PageHeader } from "@/components/PageHeader";

const ACTION_TAG: Record<string, "blue" | "green" | "magenta" | "red" | "gray" | "purple" | "teal" | "cyan"> = {
  submission: "blue",
  auth: "gray",
  branch: "teal",
  user: "purple",
  settings: "cyan",
  report: "gray",
  system: "gray",
};

export default function AuditPage() {
  const { isHQ } = useAuth();
  const [q, setQ] = useState("");
  const [action, setAction] = useState("");
  const [branch, setBranch] = useState("");
  const { data: branches } = useSWR<Branch[]>(isHQ ? "/api/branches" : null);
  const { data, isLoading } = useSWR<AuditEntry[]>(`/api/audit${qs({ q, action, branch_id: branch, limit: 200 })}`, { refreshInterval: 30000 });

  return (
    <>
      <PageHeader
        eyebrow={isHQ ? "Head Office" : "Branch"}
        title={isHQ ? "Audit trail" : "Activity"}
        meta={<span>Time-stamped record of who submitted, amended, reviewed, approved and reconciled revenue. Appends live.</span>}
      />
      <div className="brms-filters">
        <div style={{ minWidth: 280 }}>
          <span className="cds--label">Search</span>
          <Search id="audit-q" labelText="Search" placeholder="Reference, person or text" value={q} onChange={(e) => setQ(e.target.value)} size="md" />
        </div>
        <Select id="audit-action" labelText="Action" value={action} onChange={(e) => setAction(e.target.value)} size="md">
          <SelectItem value="" text="All actions" />
          <SelectItem value="submission.created" text="Submitted" />
          <SelectItem value="submission.amended" text="Amended" />
          <SelectItem value="submission.approved" text="Approved" />
          <SelectItem value="submission.queried" text="Queried" />
          <SelectItem value="submission.returned" text="Returned" />
          <SelectItem value="submission.reconciled" text="Reconciled" />
          <SelectItem value="submission.reopened" text="Reopened" />
          <SelectItem value="branch.overdue" text="Overdue alerts" />
          <SelectItem value="auth" text="Sign-ins" />
          <SelectItem value="user" text="User administration" />
          <SelectItem value="branch" text="Branch administration" />
          <SelectItem value="settings" text="Settings" />
          <SelectItem value="report" text="Report exports" />
        </Select>
        {isHQ && (
          <Select id="audit-branch" labelText="Branch" value={branch} onChange={(e) => setBranch(e.target.value)} size="md">
            <SelectItem value="" text="All branches" />
            {branches?.map((b) => <SelectItem key={b.id} value={String(b.id)} text={b.name} />)}
          </Select>
        )}
      </div>
      <div className="brms-table-wrap" style={{ border: "1px solid #e0e0e0" }}>
        <Table size="sm">
          <TableHead>
            <TableRow>
              <TableHeader>When (CAT)</TableHeader>
              <TableHeader>Action</TableHeader>
              <TableHeader>By</TableHeader>
              <TableHeader>Summary</TableHeader>
              <TableHeader>IP</TableHeader>
            </TableRow>
          </TableHead>
          <TableBody>
            {isLoading && !data && <TableRow><TableCell colSpan={5}><SkeletonText paragraph lineCount={5} /></TableCell></TableRow>}
            {data?.length === 0 && <TableRow><TableCell colSpan={5} className="brms-muted">No entries.</TableCell></TableRow>}
            {data?.map((a) => {
              const group = a.action.split(".")[0];
              return (
                <TableRow key={a.id}>
                  <TableCell className="brms-mono" style={{ whiteSpace: "nowrap" }}>{fmtDateTime(a.at)}</TableCell>
                  <TableCell><Tag type={ACTION_TAG[group] ?? "gray"} size="sm">{titleCase(a.action.split(".")[1] ?? a.action)}</Tag></TableCell>
                  <TableCell>{a.actor_name}</TableCell>
                  <TableCell>
                    {a.entity_type === "submission" && a.entity_id ? <Link href={`/submissions/${a.entity_id}`}>{a.summary}</Link> : a.summary}
                  </TableCell>
                  <TableCell className="brms-muted brms-mono">{a.ip_address ?? "—"}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
    </>
  );
}
