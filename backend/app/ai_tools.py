"""Tools the assistant can call. Every tool is scoped to the signed-in user's permissions and returns
compact JSON plus ready-made chart candidates the model can choose to show."""
from __future__ import annotations

from collections import defaultdict
from datetime import date, timedelta
from decimal import Decimal
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session, joinedload, selectinload

from .analytics import build_metrics, compact_for_llm
from .models import HQ_ROLES, Branch, ExchangeRate, PosTransaction, Submission, SubmissionLine, SubmissionStatus, User
from .scenario import SCENARIO_PRESETS, simulate
from .services import convert, latest_rates, load_config, rate_for, today_local

COUNTED = (SubmissionStatus.submitted, SubmissionStatus.queried, SubmissionStatus.returned, SubmissionStatus.approved)

TOOLS: list[dict[str, Any]] = [
    {"type": "function", "function": {"name": "get_metrics", "description": "Full analyst metrics pack: headline, period comparisons, branch league table, concentration, mix, FX, anomalies, compliance, forecast summary with backtest, month-end projection. Use for any performance, trend, risk or projection question.",
        "parameters": {"type": "object", "properties": {"branch_id": {"type": ["integer", "null"], "description": "Restrict to one branch"}, "as_of": {"type": ["string", "null"], "description": "YYYY-MM-DD, default today"}}}}},
    {"type": "function", "function": {"name": "query_revenue", "description": "Aggregate net revenue (reporting currency) grouped by day, week, month, branch, category, channel or currency over a date range. Returns rows and a chart candidate.",
        "parameters": {"type": "object", "properties": {"group_by": {"type": "string", "enum": ["day", "week", "month", "branch", "category", "channel", "currency", "branch_day"]}, "date_from": {"type": "string"}, "date_to": {"type": "string"}, "branch_id": {"type": ["integer", "null"]}, "approved_only": {"type": "boolean"}}, "required": ["group_by", "date_from", "date_to"]}}},
    {"type": "function", "function": {"name": "get_forecast", "description": "Daily forecast for the next N days with 80% interval, history and backtest accuracy. Returns a chart candidate.",
        "parameters": {"type": "object", "properties": {"branch_id": {"type": ["integer", "null"]}, "horizon_days": {"type": "integer", "minimum": 7, "maximum": 120}}}}},
    {"type": "function", "function": {"name": "run_scenario", "description": "What-if simulation on top of the baseline forecast. Levers: branch_growth {code|'all': pct}, close_branches [codes], new_branches [{name, daily_revenue, ramp_days}], fx {currency: {rate_change_pct, pass_through_pct}}, price_change_pct + elasticity, refund_rate_change_pp, weekday_uplift {'Sat': pct}, full_compliance true. Returns baseline vs scenario totals, per-branch deltas, daily series and a chart candidate.",
        "parameters": {"type": "object", "properties": {"levers": {"type": "object"}, "horizon_days": {"type": "integer", "minimum": 7, "maximum": 120}, "branch_id": {"type": ["integer", "null"]}}, "required": ["levers"]}}},
    {"type": "function", "function": {"name": "get_dashboard", "description": "Today's (or a given date's) live position: total received, branches reporting, overdue, POS running totals, per-branch status and target attainment, exchange rates in force.",
        "parameters": {"type": "object", "properties": {"for_date": {"type": ["string", "null"]}}}}},
    {"type": "function", "function": {"name": "list_submissions", "description": "List submissions with filters (date range, branch, status, source). Max 50 rows. Use to find specific returns, queried/returned items, or late ones.",
        "parameters": {"type": "object", "properties": {"date_from": {"type": ["string", "null"]}, "date_to": {"type": ["string", "null"]}, "branch_id": {"type": ["integer", "null"]}, "status": {"type": ["string", "null"], "enum": ["submitted", "queried", "returned", "approved", None]}, "limit": {"type": "integer", "maximum": 50}}}}},
    {"type": "function", "function": {"name": "get_rates", "description": "Latest exchange rates in force and the last 60 days of rate history per currency (chart candidate).", "parameters": {"type": "object", "properties": {}}}},
    {"type": "function", "function": {"name": "get_pos_live", "description": "Running POS totals today for POS-enabled branches: sales, refunds, by currency, converted total, last sale time.", "parameters": {"type": "object", "properties": {}}}},
    {"type": "function", "function": {"name": "list_branches", "description": "Branches with codes, regions, targets, POS flag and managers. Use to map names to ids/codes.", "parameters": {"type": "object", "properties": {}}}},
    {"type": "function", "function": {"name": "list_scenario_presets", "description": "Ready-made scenario presets the user can run.", "parameters": {"type": "object", "properties": {}}}},
    {"type": "function", "function": {"name": "generate_report", "description": "Produce a formal PDF report the user can download. Kinds: daily (params: date), period (granularity daily|weekly|monthly|annual, date_from, date_to, branch_id?, approved_only?), branch (branch_id, as_of?), board (Head Office only; month 'YYYY-MM', as_of?), submission (submission_id), scenario (levers, horizon_days?, label?). with_ai adds AI commentary sections. Returns a download link to include in 'files'.",
        "parameters": {"type": "object", "properties": {"kind": {"type": "string", "enum": ["daily", "period", "branch", "board", "submission", "scenario"]}, "params": {"type": "object"}, "with_ai": {"type": "boolean"}}, "required": ["kind"]}}},
]


class ToolRunner:
    def __init__(self, db: Session, user: User):
        self.db = db
        self.user = user
        self.cfg = load_config(db)
        self.cur = self.cfg.reporting_currency
        self.hq = user.role in HQ_ROLES
        self.charts: list[dict[str, Any]] = []
        self.files: list[dict[str, Any]] = []

    # ---- helpers
    def _scope(self, branch_id: int | None) -> int | None:
        return branch_id if self.hq else self.user.branch_id

    def _chart(self, chart: dict[str, Any]) -> str:
        cid = f"c{len(self.charts) + 1}"
        chart["id"] = cid
        self.charts.append(chart)
        return cid

    def _date(self, s: str | None, default: date) -> date:
        try:
            return date.fromisoformat(s) if s else default
        except ValueError:
            return default

    # ---- tools
    def get_metrics(self, branch_id: int | None = None, as_of: str | None = None) -> dict[str, Any]:
        m = build_metrics(self.db, self._date(as_of, today_local()), self._scope(branch_id))
        c = compact_for_llm(m)
        league = [{"group": b["branch"], "value": b.get("total") or 0} for b in m.get("branches") or []]
        if league:
            c["chart_candidates"] = [self._chart({"type": "bar", "title": f"Net revenue by branch, last {m['window_days']} days ({self.cur})", "series": [{"name": "Revenue", "points": [{"x": r["group"], "y": r["value"]} for r in league]}]})]
        return c

    def query_revenue(self, group_by: str, date_from: str, date_to: str, branch_id: int | None = None, approved_only: bool = False) -> dict[str, Any]:
        f = self._date(date_from, today_local() - timedelta(days=29))
        t = self._date(date_to, today_local())
        if (t - f).days > 800:
            return {"error": "Range too long (max ~2 years)"}
        scope = self._scope(branch_id)
        if group_by in ("category", "channel", "currency"):
            col = {"category": SubmissionLine.category, "channel": SubmissionLine.payment_channel, "currency": SubmissionLine.currency}[group_by]
            stmt = select(col, func.sum(SubmissionLine.reporting_amount), func.sum(SubmissionLine.net_amount)).join(Submission, Submission.id == SubmissionLine.submission_id).where(Submission.reporting_date >= f, Submission.reporting_date <= t, Submission.status.in_(COUNTED))
            if scope is not None:
                stmt = stmt.where(Submission.branch_id == scope)
            if approved_only:
                stmt = stmt.where(Submission.status == SubmissionStatus.approved)
            rows = [{"group": g, "value": float(v or 0), "native": float(n or 0)} for g, v, n in self.db.execute(stmt.group_by(col)).all()]
            rows.sort(key=lambda r: -r["value"])
            cid = self._chart({"type": "donut", "title": f"Net revenue by {group_by} {f} to {t} ({self.cur})", "series": [{"name": group_by, "points": [{"x": r["group"], "y": r["value"]} for r in rows]}]})
            return {"group_by": group_by, "date_from": str(f), "date_to": str(t), "currency": self.cur, "rows": rows, "total": sum(r["value"] for r in rows), "chart_candidates": [cid]}
        stmt = select(Submission).options(joinedload(Submission.branch)).where(Submission.reporting_date >= f, Submission.reporting_date <= t, Submission.status.in_(COUNTED))
        if scope is not None:
            stmt = stmt.where(Submission.branch_id == scope)
        if approved_only:
            stmt = stmt.where(Submission.status == SubmissionStatus.approved)
        subs = self.db.scalars(stmt).unique().all()
        agg: dict[Any, float] = defaultdict(float)
        tx: dict[Any, int] = defaultdict(int)
        series_by_branch: dict[str, dict[str, float]] = defaultdict(lambda: defaultdict(float))
        for s in subs:
            d = s.reporting_date
            if group_by == "day":
                k = d.isoformat()
            elif group_by == "week":
                k = (d - timedelta(days=d.weekday())).isoformat()
            elif group_by == "month":
                k = d.strftime("%Y-%m")
            elif group_by == "branch":
                k = s.branch.name
            else:  # branch_day
                k = d.isoformat()
                series_by_branch[s.branch.name][k] += float(s.total_reporting)
            agg[k] += float(s.total_reporting)
            tx[k] += s.transaction_count or 0
        rows = [{"group": k, "value": round(v, 2), "transactions": tx[k]} for k, v in sorted(agg.items(), key=lambda kv: (-kv[1] if group_by == "branch" else kv[0]))]
        if group_by == "branch_day":
            cid = self._chart({"type": "line", "title": f"Daily net revenue by branch {f} to {t} ({self.cur})", "series": [{"name": b, "points": [{"x": k, "y": round(v, 2)} for k, v in sorted(pts.items())]} for b, pts in series_by_branch.items()]})
        elif group_by == "branch":
            cid = self._chart({"type": "bar", "title": f"Net revenue by branch {f} to {t} ({self.cur})", "series": [{"name": "Revenue", "points": [{"x": r["group"], "y": r["value"]} for r in rows]}]})
        else:
            cid = self._chart({"type": "line" if group_by == "day" else "bar", "title": f"Net revenue by {group_by} {f} to {t} ({self.cur})", "series": [{"name": "Revenue", "points": [{"x": r["group"], "y": r["value"]} for r in rows]}]})
        return {"group_by": group_by, "date_from": str(f), "date_to": str(t), "currency": self.cur, "rows": rows[:200], "total": round(sum(agg.values()), 2), "submissions": len(subs), "chart_candidates": [cid]}

    def get_forecast(self, branch_id: int | None = None, horizon_days: int = 30) -> dict[str, Any]:
        m = build_metrics(self.db, today_local(), self._scope(branch_id), horizon=int(horizon_days or 30))
        fc = m.get("forecast") or {}
        if not fc.get("ok"):
            return {"ok": False, "reason": fc.get("reason")}
        hist = (fc.get("history") or [])[-28:]
        cid = self._chart({"type": "line", "title": f"Forecast next {horizon_days} days ({self.cur}) with 80% interval", "series": [
            {"name": "Actual", "points": [{"x": h["date"], "y": h["amount"]} for h in hist]},
            {"name": "Forecast", "points": [{"x": p["date"], "y": p["point"]} for p in fc["forecast"]]},
            {"name": "80% low", "points": [{"x": p["date"], "y": p["low80"]} for p in fc["forecast"]]},
            {"name": "80% high", "points": [{"x": p["date"], "y": p["high80"]} for p in fc["forecast"]]}]})
        bt = {k: v for k, v in (fc.get("backtest") or {}).items() if k != "points"}
        return {"ok": True, "scope": m["scope"], "currency": self.cur, "method": fc.get("method"), "trend_pct_per_week": fc.get("trend_pct_per_week"), "seasonal_index": fc.get("seasonal_index"), "next_7_days_point": fc.get("next_7_days_point"),
                "forecast": fc["forecast"], "backtest": bt, "month_projection": m.get("month_projection"), "chart_candidates": [cid]}

    def run_scenario(self, levers: dict[str, Any], horizon_days: int = 30, branch_id: int | None = None) -> dict[str, Any]:
        res = simulate(self.db, today_local(), levers or {}, int(horizon_days or 30), self._scope(branch_id))
        if not res.get("ok"):
            return res
        cid = self._chart({"type": "line", "title": f"Scenario vs baseline, next {horizon_days} days ({self.cur})", "series": [
            {"name": "Baseline", "points": [{"x": d["date"], "y": d["baseline"]} for d in res["daily"]]},
            {"name": "Scenario", "points": [{"x": d["date"], "y": d["scenario"]} for d in res["daily"]]}]})
        cid2 = self._chart({"type": "bar", "title": f"Scenario delta by branch ({self.cur})", "series": [{"name": "Delta", "points": [{"x": b["branch"], "y": b["delta"]} for b in res["by_branch"]]}]})
        slim = {k: v for k, v in res.items() if k != "daily"}
        slim["chart_candidates"] = [cid, cid2]
        return slim

    def get_dashboard(self, for_date: str | None = None) -> dict[str, Any]:
        from .routers.dashboard import dashboard as dash

        d = dash(self._date(for_date, today_local()), self.user, self.db).model_dump(mode="json")
        d.pop("trend", None)
        rows = [{"group": r["branch"]["name"], "value": float(r["amount"]) or float(r["pos_live"] or 0)} for r in d["rows"]]
        d["chart_candidates"] = [self._chart({"type": "bar", "title": f"Revenue by branch {d['date']} ({self.cur}, POS live included)", "series": [{"name": "Revenue", "points": [{"x": r["group"], "y": r["value"]} for r in rows]}]})]
        d["presence"] = {"connections": d["presence"]["connections"]}
        return d

    def list_submissions(self, date_from: str | None = None, date_to: str | None = None, branch_id: int | None = None, status: str | None = None, limit: int = 20) -> dict[str, Any]:
        stmt = select(Submission).options(joinedload(Submission.branch), joinedload(Submission.submitted_by))
        scope = self._scope(branch_id)
        if scope is not None:
            stmt = stmt.where(Submission.branch_id == scope)
        if date_from:
            stmt = stmt.where(Submission.reporting_date >= self._date(date_from, today_local()))
        if date_to:
            stmt = stmt.where(Submission.reporting_date <= self._date(date_to, today_local()))
        if status:
            stmt = stmt.where(Submission.status == SubmissionStatus(status))
        rows = self.db.scalars(stmt.order_by(Submission.reporting_date.desc()).limit(min(int(limit or 20), 50))).unique().all()
        return {"rows": [{"id": s.id, "reference": s.reference, "branch": s.branch.name, "date": s.reporting_date.isoformat(), "status": s.status.value, "source": s.source.value, "total": float(s.total_reporting), "by_currency": s.totals_by_currency, "transactions": s.transaction_count, "submitted_by": s.submitted_by.full_name, "review_note": s.review_note, "href": f"/submissions/{s.id}"} for s in rows]}

    def get_rates(self) -> dict[str, Any]:
        latest = latest_rates(self.db, self.cur, self.cfg.currencies)
        since = today_local() - timedelta(days=60)
        hist = self.db.scalars(select(ExchangeRate).where(ExchangeRate.rate_date >= since).order_by(ExchangeRate.rate_date)).all()
        series: dict[str, list[dict[str, Any]]] = defaultdict(list)
        for r in hist:
            series[r.currency].append({"x": r.rate_date.isoformat(), "y": float(r.rate)})
        cids = [self._chart({"type": "line", "title": f"{c} per {self.cur}, last 60 days", "series": [{"name": c, "points": pts}]}) for c, pts in series.items() if len(pts) > 1]
        return {"reporting_currency": self.cur, "latest": latest, "history_points": {c: len(p) for c, p in series.items()}, "chart_candidates": cids}

    def get_pos_live(self) -> dict[str, Any]:
        from .routers.pos import summarise

        stmt = select(Branch).where(Branch.active.is_(True), Branch.pos_enabled.is_(True))
        if not self.hq:
            stmt = stmt.where(Branch.id == self.user.branch_id)
        out = [summarise(self.db, b, today_local()).model_dump(mode="json") for b in self.db.scalars(stmt).all()]
        for o in out:
            o.pop("rates", None)
        return {"date": str(today_local()), "branches": out}

    def list_branches(self) -> dict[str, Any]:
        stmt = select(Branch).where(Branch.active.is_(True)).order_by(Branch.name)
        if not self.hq:
            stmt = stmt.where(Branch.id == self.user.branch_id)
        return {"branches": [{"id": b.id, "code": b.code, "name": b.name, "region": b.region, "daily_target": float(b.daily_target) if b.daily_target else None, "pos_enabled": b.pos_enabled, "manager": b.manager_name} for b in self.db.scalars(stmt).all()]}

    def list_scenario_presets(self) -> dict[str, Any]:
        return {"presets": SCENARIO_PRESETS}

    def generate_report(self, kind: str, params: dict[str, Any] | None = None, with_ai: bool = True) -> dict[str, Any]:
        from .report_kinds import generate

        params = dict(params or {})
        if not self.hq:
            params["branch_id"] = self.user.branch_id  # branch users never produce organisation-wide reports
        rec = generate(self.db, self.user, kind, params, bool(with_ai), source="assistant")
        self.db.commit()
        self.files.append({"label": rec["title"], "href": rec["href"], "filename": rec["filename"], "pages": rec["pages"]})
        return {"ok": True, "title": rec["title"], "pages": rec["pages"], "href": rec["href"], "filename": rec["filename"], "ai_used": rec["ai_used"], "note": "Include this in the 'files' array of your answer so the user can download it."}

    def execute(self, name: str, args: dict[str, Any]) -> Any:
        fn = getattr(self, name, None)
        if fn is None or name.startswith("_") or name == "execute":
            return {"error": f"Unknown tool {name}"}
        return fn(**args)
