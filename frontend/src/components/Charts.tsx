"use client";

import dynamic from "next/dynamic";
import { Loading } from "@carbon/react";

const loading = () => (
  <div className="brms-chart" style={{ display: "flex", alignItems: "center", justifyContent: "center" }}>
    <Loading withOverlay={false} small description="Loading chart" />
  </div>
);

const SimpleBarChart = dynamic(() => import("@carbon/charts-react").then((m) => m.SimpleBarChart), { ssr: false, loading });
const LineChart = dynamic(() => import("@carbon/charts-react").then((m) => m.LineChart), { ssr: false, loading });
const DonutChart = dynamic(() => import("@carbon/charts-react").then((m) => m.DonutChart), { ssr: false, loading });

const base = { theme: "g10", toolbar: { enabled: false }, animations: true } as const;
/* Time-series charts get a zoom bar (drag to select a range) and zoom in / out / reset controls. */
const zoomable = {
  theme: "g10",
  animations: true,
  toolbar: { enabled: true, numberOfIcons: 4, controls: [{ type: "Zoom in" }, { type: "Zoom out" }, { type: "Reset zoom" }, { type: "Make fullscreen" }, { type: "Export as CSV" }] },
  zoomBar: { top: { enabled: true, type: "slider_view", initialZoomDomain: undefined } },
} as const;
const fmtMoney = (currency: string) => (v: number) => `${currency} ${v.toLocaleString("en-US", { minimumFractionDigits: 2 })}`;
const compact = (v: number) => v.toLocaleString("en-US", { notation: "compact" });

export function BranchBarChart({ data, currency, height = "300px", color = "#0f62fe" }: { data: { group: string; value: number }[]; currency: string; height?: string; color?: string }) {
  const options: any = {
    ...base,
    height,
    axes: { left: { mapsTo: "value", title: currency, ticks: { formatter: compact } }, bottom: { mapsTo: "group", scaleType: "labels", title: "Branch" } },
    bars: { maxWidth: 56 },
    legend: { enabled: false },
    color: { scale: Object.fromEntries(data.map((d) => [d.group, color])) },
    tooltip: { valueFormatter: fmtMoney(currency) },
  };
  return <SimpleBarChart data={data} options={options} />;
}

export function TrendLineChart({ data, currency, height = "300px" }: { data: { group: string; date: string; value: number }[]; currency: string; height?: string }) {
  const options: any = {
    ...zoomable,
    height,
    axes: {
      bottom: { mapsTo: "date", scaleType: "time", title: "Reporting date", ticks: { number: 7 } },
      left: { mapsTo: "value", title: currency, ticks: { formatter: compact }, includeZero: true },
    },
    curve: "curveMonotoneX",
    points: { radius: 2.5 },
    color: { scale: { Submitted: "#0f62fe", Approved: "#198038" } },
    legend: { alignment: "left" },
    tooltip: { valueFormatter: fmtMoney(currency) },
  };
  return <LineChart data={data.map((d) => ({ ...d, date: new Date(`${d.date}T00:00:00`) }))} options={options} />;
}

export function ForecastChart({ history, forecast, currency, height = "340px" }: { history: { date: string; amount: number }[]; forecast: { date: string; point: number; low80: number; high80: number }[]; currency: string; height?: string }) {
  const data = [
    ...history.map((h) => ({ group: "Actual", date: new Date(`${h.date}T00:00:00`), value: h.amount })),
    ...(history.length ? [{ group: "Forecast", date: new Date(`${history[history.length - 1].date}T00:00:00`), value: history[history.length - 1].amount }] : []),
    ...forecast.map((f) => ({ group: "Forecast", date: new Date(`${f.date}T00:00:00`), value: f.point })),
    ...forecast.map((f) => ({ group: "80% low", date: new Date(`${f.date}T00:00:00`), value: f.low80 })),
    ...forecast.map((f) => ({ group: "80% high", date: new Date(`${f.date}T00:00:00`), value: f.high80 })),
  ];
  const options: any = {
    ...zoomable,
    height,
    axes: {
      bottom: { mapsTo: "date", scaleType: "time", title: "Date", ticks: { number: 8 } },
      left: { mapsTo: "value", title: currency, ticks: { formatter: compact }, includeZero: true },
    },
    curve: "curveMonotoneX",
    points: { radius: 1.5, filled: true },
    color: { scale: { Actual: "#0f62fe", Forecast: "#8a3ffc", "80% low": "#a8a8a8", "80% high": "#a8a8a8" } },
    legend: { alignment: "left" },
    tooltip: { valueFormatter: fmtMoney(currency) },
  };
  return <LineChart data={data} options={options} />;
}

export function BacktestChart({ points, currency, height = "260px" }: { points: { date: string; actual: number; forecast: number; naive: number }[]; currency: string; height?: string }) {
  const data = points.flatMap((p) => [
    { group: "Actual", date: new Date(`${p.date}T00:00:00`), value: p.actual },
    { group: "Model", date: new Date(`${p.date}T00:00:00`), value: p.forecast },
    { group: "Seasonal naive", date: new Date(`${p.date}T00:00:00`), value: p.naive },
  ]);
  const options: any = {
    ...zoomable,
    height,
    axes: { bottom: { mapsTo: "date", scaleType: "time", title: "Hold-out day", ticks: { number: 7 } }, left: { mapsTo: "value", title: currency, ticks: { formatter: compact }, includeZero: true } },
    curve: "curveMonotoneX",
    color: { scale: { Actual: "#0f62fe", Model: "#8a3ffc", "Seasonal naive": "#ff832b" } },
    legend: { alignment: "left" },
    tooltip: { valueFormatter: fmtMoney(currency) },
  };
  return <LineChart data={data} options={options} />;
}

export function RateLineChart({ data, currency, reporting, height = "240px" }: { data: { date: string; rate: number }[]; currency: string; reporting: string; height?: string }) {
  const options: any = {
    ...zoomable,
    height,
    axes: { bottom: { mapsTo: "date", scaleType: "time", title: "Date", ticks: { number: 6 } }, left: { mapsTo: "value", title: `${currency} per ${reporting}` } },
    curve: "curveMonotoneX",
    points: { radius: 1.5 },
    color: { scale: { [currency]: "#0f62fe" } },
    legend: { enabled: false },
  };
  return <LineChart data={data.map((d) => ({ group: currency, date: new Date(`${d.date}T00:00:00`), value: d.rate }))} options={options} />;
}

const GroupedBarChart = dynamic(() => import("@carbon/charts-react").then((m) => m.GroupedBarChart), { ssr: false, loading });

/** Grouped bars: several series ("group") across categories ("key"). */
export function StackedBars({ data, height = "260px", unit = "" }: { data: { group: string; key: string; value: number }[]; height?: string; unit?: string }) {
  const options: any = {
    ...base,
    height,
    axes: { left: { mapsTo: "value", title: unit, ticks: { formatter: compact } }, bottom: { mapsTo: "key", scaleType: "labels" } },
    legend: { alignment: "left" },
    color: { scale: { Produced: "#198038", Bought: "#8a3ffc", Distributed: "#0f62fe", Sold: "#ff832b" } },
    tooltip: { valueFormatter: (v: number) => `${v.toLocaleString("en-US")} ${unit}` },
  };
  return <GroupedBarChart data={data} options={options} />;
}

export function BreakdownDonut({ data, title, currency, height = "260px" }: { data: { group: string; value: number }[]; title: string; currency: string; height?: string }) {
  const options: any = {
    ...base,
    height,
    title,
    resizable: true,
    donut: { center: { label: currency, numberFormatter: compact }, alignment: "center" },
    legend: { alignment: "center", truncation: { numCharacter: 24 } },
    pie: { labels: { enabled: false } },
    tooltip: { valueFormatter: fmtMoney(currency) },
  };
  return <DonutChart data={data} options={options} />;
}
