"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import useSWR from "swr";
import { Button, DatePicker, DatePickerInput, Pagination, Search, Select, SelectItem, SkeletonText, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Tag } from "@carbon/react";
import { DocumentAdd } from "@carbon/icons-react";
import { useAuth } from "@/lib/auth";
import { qs } from "@/lib/api";
import { fmtDate, fmtDateTime, isoToday, money, shiftDays, toIso } from "@/lib/format";
import type { Branch, SubmissionPage } from "@/lib/types";
import { PageHeader } from "@/components/PageHeader";
import { StatusTag } from "@/components/StatusTag";

export default function SubmissionsPage() {
  const { isHQ, canSubmit } = useAuth();
  const router = useRouter();
  const [from, setFrom] = useState(shiftDays(isoToday(), -13));
  const [to, setTo] = useState(isoToday());
  const [branch, setBranch] = useState("");
  const [status, setStatus] = useState("");
  const [source, setSource] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  const { data: branches } = useSWR<Branch[]>(isHQ ? "/api/branches" : null);
  const key = `/api/submissions${qs({ date_from: from, date_to: to, branch_id: branch, status, source, q, limit: pageSize, offset: (page - 1) * pageSize })}`;
  const { data, isLoading } = useSWR<SubmissionPage>(key);

  return (
    <>
      <PageHeader
        eyebrow={isHQ ? "Head Office" : "Branch"}
        title={isHQ ? "Submissions" : "My submissions"}
        meta={data && <span>{data.total} submission{data.total === 1 ? "" : "s"} match the filters</span>}
        actions={canSubmit && <Button as={Link} href="/submissions/new" renderIcon={DocumentAdd}>{isHQ ? "Capture for a branch" : "Submit revenue"}</Button>}
      />

      <div className="brms-filters">
        <DatePicker datePickerType="range" dateFormat="d M Y" value={[new Date(`${from}T00:00:00`), new Date(`${to}T00:00:00`)]} onChange={(dates: Date[]) => { if (dates[0]) setFrom(toIso(dates[0])); if (dates[1]) setTo(toIso(dates[1])); setPage(1); }}>
          <DatePickerInput id="from" labelText="From" placeholder="dd mm yyyy" size="md" />
          <DatePickerInput id="to" labelText="To" placeholder="dd mm yyyy" size="md" />
        </DatePicker>
        {isHQ && (
          <Select id="branch" labelText="Branch" value={branch} onChange={(e) => { setBranch(e.target.value); setPage(1); }} size="md">
            <SelectItem value="" text="All branches" />
            {branches?.map((b) => <SelectItem key={b.id} value={String(b.id)} text={b.name} />)}
          </Select>
        )}
        <Select id="status" labelText="Status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} size="md">
          <SelectItem value="" text="All statuses" />
          <SelectItem value="submitted" text="Awaiting review" />
          <SelectItem value="queried" text="Queried" />
          <SelectItem value="returned" text="Returned" />
          <SelectItem value="approved" text="Approved" />
        </Select>
        <Select id="source" labelText="Source" value={source} onChange={(e) => { setSource(e.target.value); setPage(1); }} size="md">
          <SelectItem value="" text="All sources" />
          <SelectItem value="manual" text="Manual entry" />
          <SelectItem value="pos" text="POS feed" />
          <SelectItem value="import" text="Excel import" />
        </Select>
        <div style={{ minWidth: 220 }}>
          <span className="cds--label">Reference</span>
          <Search id="q" labelText="Reference" placeholder="REV-…" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} size="md" />
        </div>
      </div>

      <div className="brms-table-wrap">
        <Table size="md">
          <TableHead>
            <TableRow>
              <TableHeader>Reference</TableHeader>
              <TableHeader>Reporting date</TableHeader>
              {isHQ && <TableHeader>Branch</TableHeader>}
              <TableHeader>Status</TableHeader>
              <TableHeader>Source</TableHeader>
              <TableHeader>Currencies</TableHeader>
              <TableHeader style={{ textAlign: "right" }}>Net total</TableHeader>
              <TableHeader style={{ textAlign: "right" }}>Txns</TableHeader>
              <TableHeader>Submitted</TableHeader>
              <TableHeader>Reviewed by</TableHeader>
            </TableRow>
          </TableHead>
          <TableBody>
            {isLoading && !data && <TableRow><TableCell colSpan={10}><SkeletonText paragraph lineCount={3} /></TableCell></TableRow>}
            {data?.items.length === 0 && <TableRow><TableCell colSpan={10} className="brms-muted">No submissions match these filters.</TableCell></TableRow>}
            {data?.items.map((s) => (
              <TableRow key={s.id} className="brms-row-link" onClick={() => router.push(`/submissions/${s.id}`)}>
                <TableCell className="brms-mono"><Link href={`/submissions/${s.id}`}>{s.reference}</Link></TableCell>
                <TableCell>{fmtDate(s.reporting_date)}</TableCell>
                {isHQ && <TableCell>{s.branch.name}</TableCell>}
                <TableCell><StatusTag status={s.status} size="sm" /></TableCell>
                <TableCell><Tag size="sm" type={s.source === "pos" ? "teal" : s.source === "import" ? "purple" : "gray"}>{s.source === "pos" ? "POS" : s.source === "import" ? "Import" : "Manual"}</Tag></TableCell>
                <TableCell className="brms-muted" style={{ fontSize: 12 }}>{Object.entries(s.totals_by_currency ?? {}).map(([c, v]) => `${c} ${Number(v).toLocaleString("en-US", { minimumFractionDigits: 2 })}`).join(" · ")}</TableCell>
                <TableCell className="brms-amount">{money(s.total_reporting, s.reporting_currency)}{s.version > 1 && <span className="brms-muted"> v{s.version}</span>}</TableCell>
                <TableCell className="brms-amount brms-muted">{s.transaction_count ?? "—"}</TableCell>
                <TableCell className="brms-muted">{fmtDateTime(s.submitted_at)} · {s.submitted_by.full_name}</TableCell>
                <TableCell className="brms-muted">{s.reviewed_by?.full_name ?? "—"}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <Pagination page={page} pageSize={pageSize} pageSizes={[10, 25, 50, 100]} totalItems={data?.total ?? 0} onChange={({ page: p, pageSize: ps }) => { setPage(p); setPageSize(ps); }} size="md" />
      </div>
    </>
  );
}
