"use client";

import dynamic from "next/dynamic";
import { Loading, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@carbon/react";

const LineChart = dynamic(() => import("@carbon/charts-react").then((m) => m.LineChart), { ssr: false, loading: () => <Loading small withOverlay={false} /> });
const SimpleBarChart = dynamic(() => import("@carbon/charts-react").then((m) => m.SimpleBarChart), { ssr: false, loading: () => <Loading small withOverlay={false} /> });
const GroupedBarChart = dynamic(() => import("@carbon/charts-react").then((m) => m.GroupedBarChart), { ssr: false, loading: () => <Loading small withOverlay={false} /> });
const DonutChart = dynamic(() => import("@carbon/charts-react").then((m) => m.DonutChart), { ssr: false, loading: () => <Loading small withOverlay={false} /> });

export interface ChartSpec {
  id?: string;
  type: "line" | "bar" | "donut" | string;
  title?: string;
  series: { name: string; points: { x: string | number; y: number }[] }[];
}

export interface TableSpec {
  title?: string;
  columns: string[];
  rows: (string | number | null)[][];
}

const PALETTE = ["#0f62fe", "#8a3ffc", "#ff832b", "#198038", "#da1e28", "#1192e8", "#a56eff", "#009d9a", "#f1c21b", "#6929c4"];
const isDate = (x: string | number) => typeof x === "string" && /^\d{4}-\d{2}-\d{2}$/.test(x);

export function ChatChart({ spec, height = "240px" }: { spec: ChartSpec; height?: string }) {
  const series = (spec.series ?? []).filter((s) => s && Array.isArray(s.points) && s.points.length);
  if (series.length === 0) return null;
  const timeAxis = series.every((s) => s.points.every((p) => isDate(p.x)));
  const colors = Object.fromEntries(series.map((s, i) => [s.name, s.name.includes("80%") ? "#a8a8a8" : PALETTE[i % PALETTE.length]]));
  const base = { theme: "g10", toolbar: { enabled: false }, height, title: spec.title, legend: { alignment: "left", enabled: series.length > 1 || spec.type === "donut" }, color: { scale: colors } } as const;
  const fmt = (v: number) => v.toLocaleString("en-US", { maximumFractionDigits: 2 });

  if (spec.type === "donut") {
    const data = series[0].points.map((p) => ({ group: String(p.x), value: Number(p.y) }));
    return <DonutChart data={data} options={{ ...base, resizable: true, donut: { center: { label: "Total", numberFormatter: (v: number) => v.toLocaleString("en-US", { notation: "compact" }) } }, pie: { labels: { enabled: false } }, tooltip: { valueFormatter: fmt } } as any} />;
  }
  if (spec.type === "line" || (timeAxis && spec.type !== "bar")) {
    const data = series.flatMap((s) => s.points.map((p) => ({ group: s.name, date: timeAxis ? new Date(`${p.x}T00:00:00`) : String(p.x), value: Number(p.y) })));
    const options: any = { ...base, ...(timeAxis ? { toolbar: { enabled: true, numberOfIcons: 3, controls: [{ type: "Zoom in" }, { type: "Zoom out" }, { type: "Reset zoom" }] }, zoomBar: { top: { enabled: true, type: "slider_view" } } } : {}), curve: "curveMonotoneX", points: { radius: 1.5 }, axes: { bottom: timeAxis ? { mapsTo: "date", scaleType: "time", ticks: { number: 6 } } : { mapsTo: "date", scaleType: "labels" }, left: { mapsTo: "value", includeZero: true, ticks: { formatter: (v: number) => v.toLocaleString("en-US", { notation: "compact" }) } } }, tooltip: { valueFormatter: fmt } };
    return <LineChart data={data} options={options} />;
  }
  if (series.length > 1) {
    const data = series.flatMap((s) => s.points.map((p) => ({ group: s.name, key: String(p.x), value: Number(p.y) })));
    return <GroupedBarChart data={data} options={{ ...base, axes: { left: { mapsTo: "value", includeZero: true, ticks: { formatter: (v: number) => v.toLocaleString("en-US", { notation: "compact" }) } }, bottom: { mapsTo: "key", scaleType: "labels" } }, tooltip: { valueFormatter: fmt } } as any} />;
  }
  const data = series[0].points.map((p) => ({ group: String(p.x), value: Number(p.y) }));
  const options: any = { ...base, legend: { enabled: false }, color: { scale: Object.fromEntries(data.map((d) => [d.group, d.value < 0 ? "#da1e28" : "#0f62fe"])) }, axes: { left: { mapsTo: "value", includeZero: true, ticks: { formatter: (v: number) => v.toLocaleString("en-US", { notation: "compact" }) } }, bottom: { mapsTo: "group", scaleType: "labels" } }, bars: { maxWidth: 48 }, tooltip: { valueFormatter: fmt } };
  return <SimpleBarChart data={data} options={options} />;
}

export function ChatTable({ spec }: { spec: TableSpec }) {
  if (!spec.columns?.length) return null;
  return (
    <div className="revi-table">
      {spec.title && <div className="revi-table__title">{spec.title}</div>}
      <Table size="sm">
        <TableHead><TableRow>{spec.columns.map((c, i) => <TableHeader key={i}>{c}</TableHeader>)}</TableRow></TableHead>
        <TableBody>
          {(spec.rows ?? []).slice(0, 25).map((r, i) => (
            <TableRow key={i}>{r.map((v, j) => <TableCell key={j} className={typeof v === "number" ? "brms-amount" : undefined}>{typeof v === "number" ? v.toLocaleString("en-US", { maximumFractionDigits: 2 }) : String(v ?? "")}</TableCell>)}</TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
