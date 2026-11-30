"use client";

import { api, download } from "./api";

export interface GeneratedReportInfo {
  id: number;
  kind: string;
  title: string;
  filename: string;
  pages: number;
  size_bytes: number;
  ai_used: boolean;
  source?: string;
  created_at: string;
  href: string;
  params?: Record<string, unknown> | null;
}

export interface ReportKind {
  kind: string;
  title: string;
  desc: string;
  roles: "all" | "hq" | "admin";
  params: string[];
}

/** Build a PDF report on the server, then download it. Returns the file record. */
export async function generateReport(kind: string, params: Record<string, unknown>, withAi = true, autoDownload = true): Promise<GeneratedReportInfo> {
  const rec = await api<GeneratedReportInfo>("/api/reports/generate", { method: "POST", body: { kind, params, with_ai: withAi } });
  if (autoDownload) await download(rec.href, rec.filename);
  return rec;
}
