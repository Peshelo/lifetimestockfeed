"""Report definitions: assemble data (role-scoped), ask the AI for commentary where requested, and lay out the PDF.

Every kind receives the signed-in user; branch users are always confined to their own branch, management
and finance see the organisation. Nothing in a report comes from the browser.
"""
from __future__ import annotations

import calendar
import json
from datetime import date, datetime, timedelta
from decimal import Decimal
from typing import Any

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session, joinedload, selectinload

from . import ai
from .analytics import build_metrics, compact_for_llm
from .config import UPLOAD_DIR
from .models import HQ_ROLES, AuditLog, Branch, Role, Submission, SubmissionRevision, User
from .pdf_engine import PdfReport, chart_bar, chart_donut, chart_line
from .scenario import SCENARIO_PRESETS, simulate
from .services import load_config, today_local

KINDS: dict[str, dict[str, Any]] = {
    "daily": {"title": "Daily revenue report", "desc": "Position for one reporting date: totals, branch status, POS live, rates, trend.", "roles": "all", "params": ["date"]},
    "period": {"title": "Revenue report", "desc": "Daily, weekly, monthly or annual figures for a date range with branch, category, channel and currency breakdowns.", "roles": "all", "params": ["granularity", "date_from", "date_to", "branch_id", "approved_only"]},
    "branch": {"title": "Branch performance report", "desc": "One branch over the analysis window: trend, forecast, weekday profile, anomalies, compliance.", "roles": "all", "params": ["branch_id", "as_of"]},
    "board": {"title": "Board pack", "desc": "Executive summary, performance, branch league, currency exposure, projection, risks and controls, scenarios, recommendations.", "roles": "hq", "params": ["month", "as_of"]},
    "submission": {"title": "Submission statement", "desc": "Full statement of one revenue return: lines, conversions, versions, approvals and audit trail.", "roles": "all", "params": ["submission_id"]},
    "scenario": {"title": "Scenario report", "desc": "What-if simulation versus baseline with assumptions, per-branch impact and commentary.", "roles": "all", "params": ["levers", "horizon_days", "branch_id"]},
    "integration": {"title": "POS integration guide", "desc": "Technical specification for point-of-sale and accounting vendors: architecture, authentication, endpoints, payloads, idempotency, day close, errors, go-live checklist.", "roles": "hq", "params": []},
}


def _money(v: Any, cur: str) -> str:
    try:
        return f"{cur} {Decimal(str(v or 0)):,.2f}"
    except Exception:
        return f"{cur} {v}"


def _pct(v: Any) -> str:
    return "—" if v is None else f"{float(v):+.1f}%"


def letterhead(db: Session) -> dict[str, Any]:
    from .routers.reports import letterhead as lh

    return lh(db)


def scope_branch(user: User, requested: int | None) -> int | None:
    """Branch users are pinned to their own branch whatever the request says."""
    return requested if user.role in HQ_ROLES else user.branch_id


def _ai(with_ai: bool, fn, *args, **kwargs) -> tuple[str, str | None]:
    if not (with_ai and ai.enabled()):
        return "", None
    try:
        return fn(*args, **kwargs)
    except HTTPException as e:
        return f"_AI commentary unavailable: {e.detail}_", None


# ---------------------------------------------------------------- kinds
def build_daily(db: Session, user: User, params: dict[str, Any], with_ai: bool) -> tuple[PdfReport, dict[str, Any]]:
    from .routers.dashboard import dashboard

    d = date.fromisoformat(params.get("date")) if params.get("date") else today_local()
    dash = dashboard(d, user, db).model_dump(mode="json")
    cfg = load_config(db)
    cur = dash["currency"]
    scope = "All branches" if user.role in HQ_ROLES else (user.branch.name if user.branch else "Branch")
    r = PdfReport(title=f"Daily revenue report · {d:%d %B %Y}", subtitle=scope, letterhead=letterhead(db), prepared_by=user.full_name, scope=scope)
    narrative, model = _ai(with_ai, ai.summarise, "dashboard", {k: v for k, v in dash.items() if k not in ("trend", "presence")}, cfg.organisation_name, cur, "Write the management narrative for this day's revenue position: totals versus previous day and target, who has and has not reported, POS live totals, overdue items, and what Finance should do before the deadline.")
    r.cover([("Reporting date", f"{d:%A, %d %B %Y}"), ("Scope", scope), ("Reporting currency", cur), ("Submission deadline", f"{dash['deadline']} Africa/Harare"), ("Prepared by", user.full_name), ("Data as at", datetime.now().strftime("%d %b %Y %H:%M"))],
            [f"Total received **{_money(dash['total'], cur)}** ({dash['branches_reported']} of {dash['branches_total']} branches reported)", f"Approved **{_money(dash['approved_total'], cur)}** · POS live, not yet closed **{_money(dash['pos_live_total'], cur)}**", f"Overdue branches **{dash['overdue']}** · awaiting review **{dash['awaiting_review']}** · queried or returned **{dash['queried']}**"])
    r.h1("1. Position at a glance")
    r.kpis([("Total received", _money(dash["total"], cur), f"Previous day {_money(dash['previous_day_total'], cur)}"), ("Approved", _money(dash["approved_total"], cur), "Verified by Finance"), ("POS live", _money(dash["pos_live_total"], cur), "Trading, not yet closed"), ("Branches reporting", f"{dash['branches_reported']} of {dash['branches_total']}", f"{dash['overdue']} overdue"),
            ("Week to date", _money(dash["week_to_date"], cur), ""), ("Month to date", _money(dash["month_to_date"], cur), f"Daily target {_money(dash['target_total'], cur)}" if dash.get("target_total") else ""), ("Awaiting review", str(dash["awaiting_review"]), f"{dash['queried']} queried or returned"), ("Exchange rates", " · ".join(f"{c} {float(v['rate']):,.4g}" for c, v in dash["rates"].items() if c != cur and v.get("rate")) or "—", "per 1 " + cur)])
    if narrative:
        r.h2("Management narrative")
        r.markdown(narrative)
        r.note(f"Narrative generated by {model}.")
    r.h1("2. Branch submissions")
    rows = [[x["branch"]["name"], x["status"].replace("_", " "), (x["submitted_at"] or "")[:16].replace("T", " ") or ("POS live" if x.get("pos_live") is not None else "—"), float(x["amount"]) if x["submission_id"] and x["status"] != "draft" else (float(x["pos_live"]) if x.get("pos_live") is not None else 0.0), " · ".join(f"{c} {float(v):,.0f}" for c, v in (x.get("by_currency") or {}).items()) or "—", f"{x['attainment']:.0f}%" if x.get("attainment") is not None else "—"] for x in dash["rows"]]
    rows.append(["Total", f"{dash['branches_reported']} of {dash['branches_total']} submitted", "", float(dash["total"]), "", ""])
    r.table(["Branch", "Status", "Submitted / live", f"Net {cur}", "Native tendered", "Target"], rows, numeric_from=3, total_row=True)
    vals = [float(x["amount"]) or float(x["pos_live"] or 0) for x in dash["rows"]]
    if any(vals):
        r.image(chart_bar([x["branch"]["name"] for x in dash["rows"]], vals, title=f"Revenue by branch, {d:%d %b %Y} ({cur}, POS live included)"))
    r.h1("3. Fourteen-day trend")
    tr = dash["trend"]
    r.image(chart_line({"Submitted": [(t["date"], float(t["amount"])) for t in tr], "Approved": [(t["date"], float(t["approved_amount"])) for t in tr]}, title="Daily totals, submitted versus approved", ylabel=cur, colors_map={"Submitted": "#0f62fe", "Approved": "#198038"}))
    r.table(["Date", "Branches reported", f"Submitted {cur}", f"Approved {cur}"], [[t["date"], t["branches_reported"], float(t["amount"]), float(t["approved_amount"])] for t in tr], numeric_from=1)
    r.note("Status definitions: Awaiting review = submitted and not yet approved; Approved = verified by Finance; Overdue = no submission after the deadline; POS live = running total from the point-of-sale feed before the day is closed.")
    return r, {"date": d.isoformat(), "scope": scope, "total": dash["total"], "ai_used": bool(narrative)}


def build_period(db: Session, user: User, params: dict[str, Any], with_ai: bool) -> tuple[PdfReport, dict[str, Any]]:
    from .routers.reports import build_report

    g = params.get("granularity") or "daily"
    t = date.fromisoformat(params["date_to"]) if params.get("date_to") else today_local()
    f = date.fromisoformat(params["date_from"]) if params.get("date_from") else t - timedelta(days=29)
    bid = scope_branch(user, params.get("branch_id"))
    approved_only = bool(params.get("approved_only"))
    rep = build_report(db, user, g, f, t, bid, approved_only)
    cfg = load_config(db)
    cur = rep.currency
    branch_name = db.get(Branch, bid).name if bid else "All branches"
    r = PdfReport(title=f"Revenue report ({g}) · {f:%d %b} to {t:%d %b %Y}", subtitle=f"{branch_name} · {f:%d %b %Y} to {t:%d %b %Y}" + (" · approved figures only" if approved_only else ""), letterhead=letterhead(db), prepared_by=user.full_name, scope=branch_name)
    # pivot period x branch
    periods: dict[str, dict[str, Any]] = {}
    branches: list[str] = []
    for row in rep.rows:
        p = periods.setdefault(row.period_start.isoformat(), {"label": row.period, "cells": {}, "total": 0.0, "approved": 0.0, "tx": 0})
        name = row.branch.name if row.branch else "All"
        if name not in branches:
            branches.append(name)
        p["cells"][name] = p["cells"].get(name, 0.0) + float(row.amount)
        p["total"] += float(row.amount)
        p["approved"] += float(row.approved_amount)
        p["tx"] += row.transactions
    branches.sort()
    by_branch = {b: sum(p["cells"].get(b, 0.0) for p in periods.values()) for b in branches}
    payload = {"granularity": g, "date_from": str(f), "date_to": str(t), "currency": cur, "approved_only": approved_only, "grand_total": str(rep.grand_total), "grand_approved": str(rep.grand_approved), "gross": str(rep.grand_gross), "refunds": str(rep.grand_refunds), "transactions": rep.grand_transactions, "by_branch": by_branch, "by_currency": rep.by_currency, "by_category": rep.by_category[:6], "by_channel": rep.by_channel[:6], "periods": [{"period": p["label"], "total": round(p["total"], 2), "approved": round(p["approved"], 2)} for p in sorted(periods.values(), key=lambda x: x["label"])][:40]}
    narrative, model = _ai(with_ai, ai.summarise, "reports", payload, cfg.organisation_name, cur, "Write the commentary for this revenue report as it would appear in a management pack: overall result, approved share, best and weakest periods, branch ranking and dispersion, currency mix, and one recommendation.")
    r.cover([("Period", f"{f:%d %b %Y} to {t:%d %b %Y} ({g})"), ("Scope", branch_name), ("Basis", "Approved figures only" if approved_only else "All submitted figures (approved and awaiting review)"), ("Reporting currency", cur), ("Prepared by", user.full_name)],
            [f"Net revenue **{_money(rep.grand_total, cur)}**, approved **{_money(rep.grand_approved, cur)}**", f"Gross **{_money(rep.grand_gross, cur)}** less refunds **{_money(rep.grand_refunds, cur)}** · {rep.grand_transactions:,} transactions", f"Currency mix: " + ", ".join(f"{c['group']} {c['share']:.0f}%" for c in rep.by_currency)])
    r.h1("1. Summary")
    r.kpis([("Net revenue", _money(rep.grand_total, cur), ""), ("Approved", _money(rep.grand_approved, cur), f"{(float(rep.grand_approved) / float(rep.grand_total) * 100) if float(rep.grand_total) else 0:.0f}% of submitted"), ("Gross / refunds", _money(rep.grand_gross, cur), f"Refunds {_money(rep.grand_refunds, cur)}"), ("Transactions", f"{rep.grand_transactions:,}", f"Average ticket {_money(float(rep.grand_total) / rep.grand_transactions, cur) if rep.grand_transactions else '—'}")])
    if narrative:
        r.h2("Commentary")
        r.markdown(narrative)
        r.note(f"Commentary generated by {model}.")
    r.h1("2. Revenue by period")
    plist = sorted(periods.items())
    if len(plist) > 1:
        r.image(chart_line({"Net revenue": [(k, p["total"]) for k, p in plist], "Approved": [(k, p["approved"]) for k, p in plist]} if g == "daily" else {"Net revenue": [(p["label"], p["total"]) for k, p in plist]}, title=f"Net revenue by {g.replace('ly', '')}", ylabel=cur, colors_map={"Net revenue": "#0f62fe", "Approved": "#198038"}) if g == "daily" else chart_bar([p["label"] for k, p in plist], [p["total"] for k, p in plist], title=f"Net revenue by {g.replace('ly', '')}", ylabel=cur))
    rows = [[p["label"], *[p["cells"].get(b, 0.0) for b in branches], p["tx"], p["total"], p["approved"]] for k, p in plist]
    rows.append(["Total", *[by_branch[b] for b in branches], rep.grand_transactions, float(rep.grand_total), float(rep.grand_approved)])
    r.table(["Period", *branches, "Txns", f"Total {cur}", f"Approved {cur}"], rows, numeric_from=1, total_row=True, font_size=7 if len(branches) > 4 else 7.5)
    r.h1("3. Breakdowns")
    if branches and len(branches) > 1:
        r.image(chart_bar(list(by_branch.keys()), list(by_branch.values()), title=f"Net revenue by branch ({cur})"))
    if rep.by_category and rep.by_channel:
        r.two_images(chart_donut([c["group"] for c in rep.by_category][:7], [c["value"] for c in rep.by_category][:7], title="By revenue category"), chart_donut([c["group"] for c in rep.by_channel][:7], [c["value"] for c in rep.by_channel][:7], title="By payment channel"))
    r.table(["Currency", f"In {cur}", "Native total", "Share"], [[c["group"], c["value"], c["native"], f"{c['share']:.1f}%"] for c in rep.by_currency], numeric_from=1)
    r.note("Native totals are the amounts tendered in each currency; the reporting-currency value uses the bank rate effective on each reporting date.")
    return r, {"granularity": g, "date_from": str(f), "date_to": str(t), "scope": branch_name, "total": str(rep.grand_total), "ai_used": bool(narrative)}


def build_branch(db: Session, user: User, params: dict[str, Any], with_ai: bool) -> tuple[PdfReport, dict[str, Any]]:
    bid = scope_branch(user, params.get("branch_id"))
    if bid is None:
        raise HTTPException(400, "branch_id is required")
    b = db.get(Branch, bid)
    if not b:
        raise HTTPException(404, "Branch not found")
    as_of = date.fromisoformat(params["as_of"]) if params.get("as_of") else today_local()
    m = build_metrics(db, as_of, bid)
    cfg = load_config(db)
    cur = m["currency"]
    h, p, fc, mp, c = m.get("headline") or {}, m.get("periods") or {}, m.get("forecast") or {}, m.get("month_projection") or {}, m.get("compliance") or {}
    r = PdfReport(title=f"Branch performance report · {b.name}", subtitle=f"{m['window_days']}-day window to {as_of:%d %B %Y}", letterhead=letterhead(db), prepared_by=user.full_name, scope=b.name)
    narrative, model = _ai(with_ai, ai.summarise, "analytics", compact_for_llm(m), cfg.organisation_name, cur, f"Write the performance narrative for {b.name} for its branch manager and the finance reviewer: momentum, weekday pattern, target attainment, anomalies to verify, compliance, and the month-end projection with its interval.")
    r.cover([("Branch", f"{b.name} ({b.code}){' · ' + b.region if b.region else ''}"), ("Manager", b.manager_name or "—"), ("Window", f"{m['window_start']} to {as_of} ({m['window_days']} days)"), ("Daily target", _money(b.daily_target, cur) if b.daily_target else "Not set"), ("Prepared by", user.full_name)],
            [f"Window total **{_money(h.get('window_total'), cur)}** ({_pct(h.get('window_change_pct'))} vs prior window)", f"Last 7 days **{_money(p.get('last_7_days'), cur)}** ({_pct(p.get('wow_change_pct'))} week on week)", f"Month to date **{_money(p.get('month_to_date'), cur)}**; projected month end **{_money(mp.get('projected_month_end'), cur)}**"])
    r.h1("1. Key figures")
    r.kpis([("Window total", _money(h.get("window_total"), cur), f"{_pct(h.get('window_change_pct'))} vs prior {m['window_days']} days"), ("Average per day", _money(h.get("avg_per_day"), cur), f"Median {_money(h.get('median_per_day'), cur)}"), ("Last 7 days", _money(p.get("last_7_days"), cur), f"{_pct(p.get('wow_change_pct'))} week on week"), ("Month to date", _money(p.get("month_to_date"), cur), f"{_pct(p.get('mtd_vs_prior_month_pct'))} vs prior month same days"),
            ("Projected month end", _money(mp.get("projected_month_end"), cur), f"80% {_money(mp.get('low80'), cur)} to {_money(mp.get('high80'), cur)}"), ("Average ticket", _money(h.get("avg_ticket"), cur) if h.get("avg_ticket") else "—", f"{h.get('transactions', 0):,} transactions"), ("Refund rate", f"{h.get('refund_rate_pct', 0) or 0:.2f}%", f"Refunds {_money(h.get('refunds'), cur)}"), ("Compliance", f"{c.get('coverage_pct', 0) or 0:.0f}%", f"{c.get('on_time_pct', 0) or 0:.0f}% on time")])
    if narrative:
        r.h2("Narrative")
        r.markdown(narrative)
        r.note(f"Narrative generated by {model}.")
    r.h1("2. Trend and forecast")
    if fc.get("ok"):
        hist = fc.get("history") or []
        r.image(chart_line({"Actual": [(x["date"], x["amount"]) for x in hist], "Forecast": [(x["date"], x["point"]) for x in fc["forecast"]]}, title=f"Daily revenue and {fc.get('horizon_days')}-day forecast ({cur})", band=([x["date"] for x in fc["forecast"]], [x["low80"] for x in fc["forecast"]], [x["high80"] for x in fc["forecast"]]), colors_map={"Actual": "#0f62fe", "Forecast": "#8a3ffc"}))
        bt = fc.get("backtest") or {}
        r.note(f"Method: {fc.get('method')}. Trend {_pct(fc.get('trend_pct_per_week'))} per week. Backtest MAPE {bt.get('mape_pct')}% versus seasonal-naive {bt.get('naive_mape_pct')}% (skill {bt.get('skill_vs_naive_pct')}%), 80% interval coverage {bt.get('interval_coverage_pct')}%.")
    wp = h.get("weekday_profile") or {}
    if wp:
        r.image(chart_bar(list(wp.keys()), [float(v or 0) for v in wp.values()], title=f"Average revenue by weekday ({cur})", size=(7.2, 2.0)))
    r.h1("3. Anomalies and controls")
    an = m.get("anomalies") or []
    if an:
        r.table(["Date", "Weekday", f"Actual {cur}", f"Expected {cur}", "Deviation", "Robust z"], [[a["date"], a["weekday"], a["amount"], a["expected"], _pct(a["deviation_pct"]), a["robust_z"]] for a in an], numeric_from=2)
    else:
        r.p("No anomalies flagged in the last 28 days.")
    integ = m.get("integrity") or {}
    r.kpis([("Returns received", f"{c.get('received_returns', 0)} of {c.get('expected_returns', 0)}", f"{c.get('coverage_pct')}% coverage"), ("On time", f"{c.get('on_time_pct', 0) or 0:.0f}%", "Submitted before the deadline"), ("Approval lag", f"{c.get('median_approval_lag_h', 0) or 0:.1f} h", "median"), ("Amended returns", f"{integ.get('amendment_rate_pct', 0) or 0:.1f}%", f"{integ.get('pos_sourced_pct', 0) or 0:.0f}% POS-sourced")])
    return r, {"branch": b.name, "as_of": str(as_of), "ai_used": bool(narrative)}


def _month_bounds(month: str | None, as_of: date) -> tuple[date, date, str]:
    if month:
        y, mth = (int(x) for x in month.split("-")[:2])
    else:
        y, mth = as_of.year, as_of.month
    start = date(y, mth, 1)
    end = min(date(y, mth, calendar.monthrange(y, mth)[1]), as_of)
    return start, end, start.strftime("%B %Y")


def build_board(db: Session, user: User, params: dict[str, Any], with_ai: bool) -> tuple[PdfReport, dict[str, Any]]:
    if user.role not in HQ_ROLES:
        raise HTTPException(403, "The board pack is a Head Office report")
    from .routers.reports import build_report

    as_of = date.fromisoformat(params["as_of"]) if params.get("as_of") else today_local()
    start, end, label = _month_bounds(params.get("month"), as_of)
    m = build_metrics(db, end, None, window_days=90)
    rep = build_report(db, user, "daily", start, end, None, False)
    prev_start = (start - timedelta(days=1)).replace(day=1)
    prev_rep = build_report(db, user, "monthly", prev_start, start - timedelta(days=1), None, False)
    cfg = load_config(db)
    cur = m["currency"]
    h, p, fc, mp, c, conc, fx, integ = (m.get(k) or {} for k in ("headline", "periods", "forecast", "month_projection", "compliance", "concentration", "fx", "integrity"))
    # scenarios for the pack
    scen = {}
    for preset in SCENARIO_PRESETS[:3]:
        try:
            res = simulate(db, end, preset["levers"], 30, None)
            if res.get("ok"):
                scen[preset["label"]] = res["totals"]
        except Exception:
            pass
    pack = {"period": label, "period_start": str(start), "period_end": str(end), "month_total": str(rep.grand_total), "month_approved": str(rep.grand_approved), "prior_month_total": str(prev_rep.grand_total), "transactions": rep.grand_transactions, "by_currency": rep.by_currency, "by_category": rep.by_category[:6], "by_channel": rep.by_channel[:6], "metrics": compact_for_llm(m), "scenarios": scen}
    narrative: dict[str, Any] = {}
    model = None
    if with_ai and ai.enabled():
        try:
            narrative, model = ai.board_narrative(pack, cfg.organisation_name, cur, label)
        except HTTPException as e:
            narrative = {"executive_summary": [f"AI commentary unavailable: {e.detail}"]}
    r = PdfReport(title=f"Board pack · Revenue · {label}", subtitle=f"{cfg.organisation_name or 'Head Office'} · data to {end:%d %B %Y}", letterhead=letterhead(db), prepared_by=user.full_name, scope="All branches")
    mtd_vs_prev = (float(rep.grand_total) / float(prev_rep.grand_total) - 1) * 100 if float(prev_rep.grand_total) else None
    r.cover([("Period", f"{label} ({start:%d %b} to {end:%d %b %Y})"), ("Prepared for", "Board of Directors and Executive Committee"), ("Prepared by", f"{user.full_name}, Finance"), ("Branches", f"{m['branches_in_scope']} active"), ("Reporting currency", cur), ("Analysis window", f"{m['window_days']} days to {end}")],
            [f"{label} net revenue **{_money(rep.grand_total, cur)}** ({_pct(mtd_vs_prev)} vs {prev_start:%B}); approved **{_money(rep.grand_approved, cur)}**", f"Projected month end **{_money(mp.get('projected_month_end'), cur)}** (80% {_money(mp.get('low80'), cur)} to {_money(mp.get('high80'), cur)})" + (f", **{mp.get('projected_target_attainment_pct')}%** of target" if mp.get("projected_target_attainment_pct") else ""), f"Concentration HHI **{conc.get('hhi')}** ({conc.get('hhi_band')}); top branch {conc.get('top_branch')} {conc.get('top_branch_share_pct')}%", f"Reporting compliance **{c.get('coverage_pct')}%**, on time **{c.get('on_time_pct')}%**, {len(m.get('anomalies') or [])} anomalies flagged"])
    # contents
    r.h1("Contents")
    for i, s in enumerate(["Executive summary", "Headline performance", "Revenue trend", "Branch performance", "Currency exposure", "Projection and outlook", "Risks, anomalies and controls", "Scenarios", "Recommendations", "Appendix: methodology and definitions"], start=1):
        r.p(f"{i}. {s}")
    r.spacer(10)
    r.h1("1. Executive summary")
    for ln in narrative.get("executive_summary") or [f"Net revenue for {label} was {_money(rep.grand_total, cur)}, {_pct(mtd_vs_prev)} versus the prior month.", f"Projected month end {_money(mp.get('projected_month_end'), cur)} with an 80% interval of {_money(mp.get('low80'), cur)} to {_money(mp.get('high80'), cur)}.", f"Compliance {c.get('coverage_pct')}% coverage and {c.get('on_time_pct')}% on time; {len(m.get('anomalies') or [])} anomalies for verification."]:
        r.story.append(__import__("reportlab.platypus", fromlist=["Paragraph"]).Paragraph(r.md_inline(ln), r.s["bullet"], bulletText="•"))
    r.spacer()
    r.h1("2. Headline performance")
    r.kpis([(f"{label} net revenue", _money(rep.grand_total, cur), f"{_pct(mtd_vs_prev)} vs {prev_start:%B}"), ("Approved", _money(rep.grand_approved, cur), f"{(float(rep.grand_approved) / float(rep.grand_total) * 100) if float(rep.grand_total) else 0:.0f}% of submitted"), ("Average per day", _money(h.get("avg_per_day"), cur), f"90-day window; best day {_money((h.get('best_day') or {}).get('amount'), cur)}"), ("Transactions", f"{rep.grand_transactions:,}", f"Avg ticket {_money(h.get('avg_ticket'), cur) if h.get('avg_ticket') else '—'}"),
            ("Last 7 vs prior 7", _pct(p.get("wow_change_pct")), f"{_money(p.get('last_7_days'), cur)} vs {_money(p.get('previous_7_days'), cur)}"), ("28-day change", _pct(p.get("change_28d_pct")), f"{_money(p.get('last_28_days'), cur)}"), ("Refund rate", f"{h.get('refund_rate_pct', 0) or 0:.2f}%", f"Refunds {_money(h.get('refunds'), cur)}"), ("Concentration (HHI)", f"{conc.get('hhi')}", f"{conc.get('hhi_band')} · {conc.get('branches_for_80pct')} branches make 80%")])
    r.markdown(narrative.get("performance"))
    r.h1("3. Revenue trend")
    hist = fc.get("history") or []
    if hist:
        r.image(chart_line({"Daily net revenue": [(x["date"], x["amount"]) for x in hist]}, title=f"Daily net revenue, last {len(hist)} days ({cur})", ylabel=cur))
    wp = h.get("weekday_profile") or {}
    daily_rows: dict[str, float] = {}
    for row in rep.rows:
        daily_rows[row.period_start.isoformat()] = daily_rows.get(row.period_start.isoformat(), 0.0) + float(row.amount)
    if wp:
        r.two_images(chart_bar(list(wp.keys()), [float(v or 0) for v in wp.values()], title=f"Average by weekday ({cur})", size=(3.6, 2.4)), chart_bar(list(daily_rows.keys())[-14:], list(daily_rows.values())[-14:], title=f"Last 14 days of {label} ({cur})", size=(3.6, 2.4)))
    r.h1("4. Branch performance")
    league = m.get("branches") or []
    from reportlab.lib.units import mm as MM

    r.table(["#", "Branch", f"Total {cur}", "Share", "Avg/day", "28d chg", "Vol. (CV)", "Target", "Coverage", "On time", "Appr. lag"],
            [[b.get("rank"), b["branch"], int(round(b.get("total") or 0)), f"{b.get('share_pct')}%", int(round(b.get("avg_per_day") or 0)), _pct(b.get("growth_28d_pct")), f"{b.get('volatility_cv_pct')}%" if b.get("volatility_cv_pct") is not None else "—", f"{b.get('target_attainment_pct')}%" if b.get("target_attainment_pct") is not None else "—", f"{b.get('coverage_pct')}%", f"{b.get('on_time_pct')}%" if b.get("on_time_pct") is not None else "—", f"{b.get('avg_approval_lag_h')} h" if b.get("avg_approval_lag_h") is not None else "—"] for b in league],
            col_widths=[7 * MM, 26 * MM, 22 * MM, 14 * MM, 18 * MM, 16 * MM, 17 * MM, 15 * MM, 17 * MM, 15 * MM, 11 * MM], numeric_from=2, font_size=7)
    if league:
        r.two_images(chart_bar([b["branch"] for b in league], [b.get("total") or 0 for b in league], title=f"90-day net revenue by branch ({cur})", size=(3.6, 2.4)), chart_bar([b["branch"] for b in league], [b.get("growth_28d_pct") or 0 for b in league], title="28-day growth by branch (%)", size=(3.6, 2.4), color="#198038"))
    r.markdown(narrative.get("branches"))
    r.h1("5. Currency exposure")
    if rep.by_currency:
        r.two_images(chart_donut([x["group"] for x in rep.by_currency], [x["value"] for x in rep.by_currency], title=f"{label} revenue by currency"), chart_donut([x["group"] for x in rep.by_channel][:6], [x["value"] for x in rep.by_channel][:6], title="By payment channel"))
    r.table(["Currency", f"In {cur}", "Native total", "Share", "Rate move in window", "Native growth H2 vs H1", f"{cur} growth H2 vs H1"], [[x["group"], x["value"], x["native"], f"{x['share']:.1f}%", f"{(fx.get('rate_moves') or {}).get(x['group'], {}).get('from', '—')} → {(fx.get('rate_moves') or {}).get(x['group'], {}).get('to', '—')}" if x["group"] != cur else "1.0000", _pct((fx.get("rate_moves") or {}).get(x["group"], {}).get("native_growth_h2_vs_h1_pct")), _pct((fx.get("rate_moves") or {}).get(x["group"], {}).get("reporting_growth_h2_vs_h1_pct"))] for x in rep.by_currency], numeric_from=1)
    r.markdown(narrative.get("currency"))
    r.h1("6. Projection and outlook")
    if fc.get("ok"):
        r.image(chart_line({"Actual": [(x["date"], x["amount"]) for x in hist[-42:]], "Forecast": [(x["date"], x["point"]) for x in fc["forecast"]]}, title=f"{fc.get('horizon_days')}-day forecast with 80% interval ({cur})", band=([x["date"] for x in fc["forecast"]], [x["low80"] for x in fc["forecast"]], [x["high80"] for x in fc["forecast"]]), colors_map={"Actual": "#0f62fe", "Forecast": "#8a3ffc"}))
        bt = fc.get("backtest") or {}
        r.kpis([("Projected month end", _money(mp.get("projected_month_end"), cur), f"80% {_money(mp.get('low80'), cur)} to {_money(mp.get('high80'), cur)}"), ("Simple run-rate", _money(mp.get("simple_run_rate"), cur), f"Prior month {_money(mp.get('prior_month_full'), cur)}"), ("Next 7 days", _money(fc.get("next_7_days_point"), cur), f"{_pct(fc.get('next_7_days_vs_last_7_pct'))} vs last 7"), ("Model accuracy", f"MAPE {bt.get('mape_pct')}%", f"Naive {bt.get('naive_mape_pct')}% · skill {bt.get('skill_vs_naive_pct')}%")])
    r.markdown(narrative.get("outlook"))
    r.h1("7. Risks, anomalies and controls")
    risks = narrative.get("risks") or []
    if risks:
        r.table(["Risk", "Impact", "Mitigation", "Owner"], [[x.get("risk", ""), x.get("impact", ""), x.get("mitigation", ""), x.get("owner", "")] for x in risks], col_widths=[45 * __import__("reportlab.lib.units", fromlist=["mm"]).mm, 40 * __import__("reportlab.lib.units", fromlist=["mm"]).mm, 65 * __import__("reportlab.lib.units", fromlist=["mm"]).mm, 28 * __import__("reportlab.lib.units", fromlist=["mm"]).mm])
    an = m.get("anomalies") or []
    r.h2("Anomalies flagged for verification (last 28 days)")
    if an:
        r.table(["Branch", "Date", f"Actual {cur}", f"Expected {cur}", "Deviation", "Robust z"], [[a["branch"], a["date"], a["amount"], a["expected"], _pct(a["deviation_pct"]), a["robust_z"]] for a in an[:12]], numeric_from=2)
    else:
        r.p("None.")
    r.h2("Controls and data integrity")
    r.kpis([("Coverage", f"{c.get('coverage_pct')}%", f"{c.get('received_returns')} of {c.get('expected_returns')} returns"), ("On time", f"{c.get('on_time_pct')}%", "before the daily deadline"), ("Approved", f"{c.get('approved_pct')}%", f"{c.get('awaiting_review')} awaiting · {c.get('queried_or_returned')} queried/returned"), ("Median approval lag", f"{c.get('median_approval_lag_h')} h", ""), ("Amended returns", f"{integ.get('amendment_rate_pct')}%", "with reason recorded"), ("Round-hundred totals", f"{integ.get('round_hundreds_pct')}%", "integrity indicator"), ("POS-sourced", f"{integ.get('pos_sourced_pct')}%", "system-captured"), ("Imported", f"{integ.get('imported_pct')}%", "historic backfill")])
    r.h1("8. Scenarios")
    if scen:
        r.table(["Scenario", f"Baseline 30d {cur}", f"Scenario 30d {cur}", "Delta", "Month end"], [[k, v["baseline"], v["scenario"], f"{v['delta']:+,.0f} ({v['delta_pct']:+.1f}%)" if v.get("delta_pct") is not None else f"{v['delta']:+,.0f}", v["month_end_scenario"]] for k, v in scen.items()], numeric_from=1)
        r.note("Scenarios are applied on top of the per-branch seasonal forecast. Lever definitions are in the appendix.")
    r.h1("9. Recommendations")
    recs = narrative.get("recommendations") or []
    if recs:
        r.table(["#", "Action", "Owner", "Timing", "Expected impact"], [[i, x.get("action", ""), x.get("owner", ""), x.get("timing", ""), x.get("expected_impact", "")] for i, x in enumerate(recs, start=1)], col_widths=[8 * __import__("reportlab.lib.units", fromlist=["mm"]).mm, 75 * __import__("reportlab.lib.units", fromlist=["mm"]).mm, 30 * __import__("reportlab.lib.units", fromlist=["mm"]).mm, 25 * __import__("reportlab.lib.units", fromlist=["mm"]).mm, 40 * __import__("reportlab.lib.units", fromlist=["mm"]).mm])
    else:
        r.p("Enable AI commentary to generate prioritised recommendations, or add them manually before circulation.")
    if model:
        r.note(f"Narrative sections generated by {model} from the metrics in this pack; reviewed figures are system-computed.")
    r.h1("10. Appendix: methodology and definitions")
    r.markdown("""- **Net revenue**: gross tendered less refunds, converted to the reporting currency at the bank rate effective on the reporting date.
- **Approved**: verified by a finance reviewer; locked against amendment unless reopened by an administrator with a reason.
- **Forecast**: weekday seasonal index multiplied by a linear trend fitted to the deseasonalised daily series (56 days); 80% interval from in-sample residuals widening with horizon. Validated on a 14-day hold-out against a seasonal-naive baseline (same weekday last week). MAPE = mean absolute percentage error; skill = 1 − MAPE/naive MAPE.
- **Anomaly**: a branch-day whose robust z-score (median and median absolute deviation of the branch's own same-weekday history) is at least 3 in magnitude. Anomalies are leads for verification, not conclusions.
- **HHI**: Herfindahl–Hirschman index of branch revenue shares (sum of squared percentage shares); above 2,500 is high concentration.
- **Coverage**: returns received as a share of branch-days expected; **on time**: submitted before the daily deadline on the reporting date.
- **Scenario levers**: branch growth (volume), currency depreciation with price pass-through, price change with elasticity, refund rate, weekday uplift, full compliance, branch closure, new branch with ramp.
- **Sources**: branch submissions (manual, Excel import or POS feed), finance reviews, exchange rates captured by Finance. Generated by the Branch Revenue Management System.""")
    return r, {"month": label, "total": str(rep.grand_total), "ai_used": bool(model)}


def build_submission(db: Session, user: User, params: dict[str, Any], with_ai: bool) -> tuple[PdfReport, dict[str, Any]]:
    sid = int(params.get("submission_id") or 0)
    s = db.scalars(select(Submission).options(joinedload(Submission.branch), joinedload(Submission.submitted_by), joinedload(Submission.reviewed_by), selectinload(Submission.lines), selectinload(Submission.revisions).joinedload(SubmissionRevision.changed_by)).where(Submission.id == sid)).first()
    if not s:
        raise HTTPException(404, "Submission not found")
    if user.role not in HQ_ROLES and s.branch_id != user.branch_id:
        raise HTTPException(403, "This submission belongs to another branch")
    cfg = load_config(db)
    cur = s.reporting_currency
    trail = db.scalars(select(AuditLog).where(AuditLog.entity_type == "submission", AuditLog.entity_id == s.id).order_by(AuditLog.at)).all()
    r = PdfReport(title=f"Revenue submission statement · {s.reference}", subtitle=f"{s.branch.name} · {s.reporting_date:%A, %d %B %Y}", letterhead=letterhead(db), prepared_by=user.full_name, scope=s.branch.name)
    payload = {"reference": s.reference, "branch": s.branch.name, "date": str(s.reporting_date), "status": s.status.value, "source": s.source.value, "total": str(s.total_reporting), "gross": str(s.gross_reporting), "refunds": str(s.refunds_reporting), "by_currency": s.totals_by_currency, "transactions": s.transaction_count, "customers": s.customer_count, "staff": s.staff_on_duty, "daily_target": str(s.branch.daily_target) if s.branch.daily_target else None, "lines": [{"currency": l.currency, "category": l.category, "channel": l.payment_channel, "gross": str(l.gross_amount), "refunds": str(l.refunds), "rate": str(l.fx_rate), "reporting": str(l.reporting_amount)} for l in s.lines], "review_note": s.review_note, "versions": s.version}
    narrative, model = _ai(with_ai, ai.summarise, "submission", payload, cfg.organisation_name, cur, "Write a reviewer's note on this submission: size versus target, currency mix, refunds, ticket size, anything to verify, and a recommendation (approve, query or return).")
    r.cover([("Reference", s.reference), ("Branch", f"{s.branch.name} ({s.branch.code})"), ("Reporting date", f"{s.reporting_date:%d %B %Y}"), ("Status", s.status.value.replace("_", " ").title()), ("Source", {"manual": "Manual entry", "pos": "POS feed", "import": "Excel import"}.get(s.source.value, s.source.value)), ("Submitted", f"{s.submitted_at:%d %b %Y %H:%M} UTC by {s.submitted_by.full_name}"), ("Reviewed", f"{s.reviewed_at:%d %b %Y %H:%M} UTC by {s.reviewed_by.full_name}" if s.reviewed_by and s.reviewed_at else "Not yet reviewed"), ("Version", str(s.version))],
            [f"Net revenue **{_money(s.total_reporting, cur)}** (gross {_money(s.gross_reporting, cur)}, refunds {_money(s.refunds_reporting, cur)})", "Tendered: " + ", ".join(f"{c} {Decimal(v):,.2f}" for c, v in (s.totals_by_currency or {}).items()), f"{s.transaction_count or '—'} transactions · {s.customer_count or '—'} customers · {s.staff_on_duty or '—'} staff · {s.trading_hours or '—'} trading hours"])
    r.h1("1. Revenue lines")
    rows = [[l.currency, l.category, l.payment_channel, float(l.gross_amount), float(l.refunds), float(l.net_amount), f"{float(l.fx_rate):,.4f}", float(l.reporting_amount), l.transaction_count or ""] for l in s.lines]
    rows.append(["Total", "", "", "", "", "", "", float(s.total_reporting), s.transaction_count or ""])
    r.table(["Currency", "Category", "Channel", "Gross", "Refunds", "Net", "Rate", f"{cur}", "Txns"], rows, numeric_from=3, total_row=True)
    r.note("Rate = units of the tendered currency per 1 unit of the reporting currency, effective on the reporting date.")
    if s.source_reference or s.comments:
        r.p(f"**Source reference:** {s.source_reference or '—'}   **Comments:** {s.comments or '—'}")
    if s.review_note:
        r.p(f"**Review note:** {s.review_note}")
    if s.reconciled_at:
        r.p(f"**Reconciled** {s.reconciled_at:%d %b %Y} to {_money(s.reconciled_amount, cur)} (reference {s.reconciliation_reference}); variance {_money(Decimal(s.reconciled_amount or 0) - Decimal(s.total_reporting), cur)}.")
    if narrative:
        r.h2("Reviewer's note (AI-assisted)")
        r.markdown(narrative)
        r.note(f"Generated by {model}.")
    # till sales behind the return: currency, client, product, quantity, unit price, total
    from .models import Sale, SaleLine, SaleStatus

    till = db.scalars(select(Sale).options(joinedload(Sale.customer), selectinload(Sale.lines)).where(Sale.branch_id == s.branch_id, Sale.business_date == s.reporting_date, Sale.status == SaleStatus.completed).order_by(Sale.occurred_at)).unique().all()
    if till:
        r.h1("2. Till sales by client")
        r.p(f"{len(till)} completed sales rung up at the {s.branch.name} point of sale on {s.reporting_date:%d %B %Y}; the revenue lines above are the aggregate of these receipts.")
        rows = []
        for sl in till:
            for ln in sl.lines:
                rows.append([sl.currency, sl.customer.name if sl.customer else "Walk-in", ln.product_name, float(ln.quantity), float(ln.unit_price), float(ln.line_total), sl.receipt_no, sl.payment_channel])
        r.table(["Currency", "Client", "Product", "Qty", "Unit price", "Total", "Receipt", "Paid by"], rows[:400], numeric_from=3, font_size=6.8)
        if len(rows) > 400:
            r.note(f"First 400 of {len(rows)} lines shown.")
        r.h1("3. Version history")
    else:
        r.h1("2. Version history")
    r.table(["Version", f"Net {cur}", "Changed", "By", "Reason"], [[v.version, float(v.total_reporting), f"{v.changed_at:%d %b %Y %H:%M}", v.changed_by.full_name, v.reason or ""] for v in s.revisions], numeric_from=1)
    r.h1(f"{4 if till else 3}. Audit trail")
    r.table(["When (UTC)", "Action", "By", "Detail"], [[f"{a.at:%d %b %Y %H:%M}", a.action.split(".")[-1].replace("_", " "), a.actor_name, a.summary] for a in trail], numeric_from=99)
    r.h1(f"{5 if till else 4}. Sign-off")
    r.table(["Role", "Name", "Signature", "Date"], [["Prepared by (branch)", s.submitted_by.full_name, "", ""], ["Reviewed by (finance)", s.reviewed_by.full_name if s.reviewed_by else "", "", ""], ["Approved by", "", "", ""]], numeric_from=99)
    return r, {"reference": s.reference, "branch": s.branch.name, "ai_used": bool(narrative)}


def describe_levers(levers: dict[str, Any]) -> str:
    parts = []
    for k, v in (levers.get("branch_growth") or {}).items():
        parts.append(f"volume {float(v):+.1f}% for {'all branches' if str(k).lower() == 'all' else k}")
    for c, l in (levers.get("fx") or {}).items():
        parts.append(f"{c} moves {float(l.get('rate_change_pct', 0)):+.1f}% with {float(l.get('pass_through_pct', 0)):.0f}% price pass-through")
    if levers.get("price_change_pct") is not None:
        parts.append(f"prices {float(levers['price_change_pct']):+.1f}% (elasticity {levers.get('elasticity', -0.8)})")
    if levers.get("refund_rate_change_pp"):
        parts.append(f"refund rate {float(levers['refund_rate_change_pp']):+.1f} pp")
    for d, v in (levers.get("weekday_uplift") or {}).items():
        parts.append(f"{d} {float(v):+.0f}%")
    if levers.get("full_compliance"):
        parts.append("every branch reports every day")
    if levers.get("close_branches"):
        parts.append("close " + ", ".join(levers["close_branches"]))
    for nb in levers.get("new_branches") or []:
        parts.append(f"open {nb.get('name', 'new branch')} at {float(nb.get('daily_revenue', 0)):,.0f}/day" + (f" ({nb.get('ramp_days')}-day ramp)" if nb.get("ramp_days") else ""))
    return "; ".join(parts) or "no levers"


def build_scenario(db: Session, user: User, params: dict[str, Any], with_ai: bool) -> tuple[PdfReport, dict[str, Any]]:
    levers = params.get("levers") or {}
    if not isinstance(levers, dict) or not levers:
        raise HTTPException(400, "levers are required")
    horizon = int(params.get("horizon_days") or 30)
    bid = scope_branch(user, params.get("branch_id"))
    res = simulate(db, today_local(), levers, horizon, bid)
    if not res.get("ok"):
        raise HTTPException(400, res.get("reason", "Scenario failed"))
    cfg = load_config(db)
    cur = res["currency"]
    t = res["totals"]
    scope = db.get(Branch, bid).name if bid else "All branches"
    narrative, model = _ai(with_ai, ai.summarise, "scenario", {k: v for k, v in res.items() if k != "daily"}, cfg.organisation_name, cur, "Explain the scenario result for a decision-maker: what changed versus baseline in money and percent, which branches drive it, the key assumption that could be wrong, and whether the outcome justifies the action.")
    r = PdfReport(title=f"Scenario report · {params.get('label') or 'What-if simulation'}", subtitle=f"{scope} · next {horizon} days from {res['as_of']}", letterhead=letterhead(db), prepared_by=user.full_name, scope=scope)
    r.cover([("Scenario", params.get("label") or "Custom levers"), ("Levers", describe_levers(levers)), ("Horizon", f"{horizon} days from {res['as_of']}"), ("Scope", scope), ("Prepared by", user.full_name)],
            [f"Baseline **{_money(t['baseline'], cur)}** → scenario **{_money(t['scenario'], cur)}** ({t['delta']:+,.2f}, {_pct(t['delta_pct'])})", f"{t['month']} month end: baseline **{_money(t['month_end_baseline'], cur)}**, scenario **{_money(t['month_end_scenario'], cur)}**", f"Biggest mover: **{res['by_branch'][0]['branch']}** ({res['by_branch'][0]['delta']:+,.0f})" if res["by_branch"] else ""])
    r.h1("1. Result")
    r.kpis([("Baseline", _money(t["baseline"], cur), f"{_money(t['avg_daily_baseline'], cur)} per day"), ("Scenario", _money(t["scenario"], cur), f"{_money(t['avg_daily_scenario'], cur)} per day"), ("Delta", f"{t['delta']:+,.2f}", _pct(t["delta_pct"])), ("Month end", _money(t["month_end_scenario"], cur), f"baseline {_money(t['month_end_baseline'], cur)}")])
    r.image(chart_line({"Baseline": [(d["date"], d["baseline"]) for d in res["daily"]], "Scenario": [(d["date"], d["scenario"]) for d in res["daily"]]}, title=f"Baseline versus scenario ({cur})", colors_map={"Baseline": "#0f62fe", "Scenario": "#8a3ffc"}))
    r.h1("2. Impact by branch")
    r.table(["Branch", f"Baseline {cur}", f"Scenario {cur}", "Delta", "Delta %"], [[b["branch"], b["baseline"], b["scenario"], b["delta"], _pct(b["delta_pct"])] for b in res["by_branch"]], numeric_from=1)
    r.image(chart_bar([b["branch"] for b in res["by_branch"]], [b["delta"] for b in res["by_branch"]], title=f"Delta by branch ({cur})", size=(7.2, 2.2)))
    r.h1("3. Assumptions")
    a = res["assumptions"]
    r.p(f"Baseline refund rate {a.get('refund_rate_baseline_pct')}% · price elasticity {a.get('elasticity')} · currency shares (last 28 days): " + "; ".join(f"{b}: " + ", ".join(f"{c} {v}%" for c, v in m.items()) for b, m in (a.get("currency_shares_last_28d") or {}).items()))
    if res.get("notes"):
        r.markdown("\n".join(f"- {n}" for n in res["notes"]))
    if narrative:
        r.h2("Commentary")
        r.markdown(narrative)
        r.note(f"Generated by {model}.")
    r.note("Levers are applied on top of the per-branch weekday-seasonal trend forecast. The baseline inherits that model's uncertainty (see the analytics backtest).")
    return r, {"scope": scope, "delta": t["delta"], "ai_used": bool(narrative)}


def build_integration(db: Session, user: User, params: dict[str, Any], with_ai: bool) -> tuple[PdfReport, dict[str, Any]]:
    """Vendor-facing specification. The in-app POS terminal is a demonstration; production systems call the API directly."""
    if user.role not in HQ_ROLES:
        raise HTTPException(403, "The integration guide is issued by Head Office")
    cfg = load_config(db)
    cur = cfg.reporting_currency
    base = params.get("base_url") or "https://revenue.example.co.zw"
    r = PdfReport(title="POS and accounting integration guide", subtitle=f"{cfg.organisation_name or 'Head Office'} · Branch Revenue Management System API v2", letterhead=letterhead(db), prepared_by=user.full_name, scope="Vendors and branch IT", confidential=True)
    r.cover([("Audience", "Point-of-sale vendors, accounting system integrators, branch IT"), ("API base URL", f"{base}/api (production) · http://127.0.0.1:8000/api (sandbox)"), ("Interactive reference", f"{base}/api/docs"), ("Authentication", "X-API-Key header issued by Head Office administrators"), ("Reporting currency", cur), ("Accepted currencies", ", ".join(cfg.currencies)), ("Issued by", user.full_name)],
            ["The in-app POS terminal is a **demonstration** of the data flow only. In production the branch POS (or accounting system) posts each sale to the API directly, with no manual capture.", "Sales are converted at the bank rate effective on the business date, appear on the Head Office dashboard within a second, and are aggregated into the branch's daily return at close of business.", "Calls are idempotent on `external_id`, so retries never double count."])
    r.h1("1. Architecture")
    r.markdown(f"""1. **Sale captured at the till.** The POS records items, tender currency, payment method, terminal and cashier.
2. **POS posts the sale.** `POST {base}/api/pos/transactions` over HTTPS with the branch's API key, immediately or in batches of up to 500 (`/batch`). Refunds are negative amounts.
3. **Validation and conversion.** The API validates the key, scope and branch, rejects unknown currencies, de-duplicates on `external_id`, assigns the business date in Africa/Harare time and converts to {cur} at the day's rate.
4. **Live consolidation.** The running total per currency is pushed to connected Head Office and branch dashboards over WebSocket.
5. **Day close.** The branch closes the day with one action, or the system auto-closes at the deadline ({cfg.deadline_time}). Transactions are aggregated into currency × category × channel lines and submitted for Finance review.
6. **Review, approval and reconciliation** follow the standard workflow; approved figures feed reports, analytics and the board pack.""")
    r.h1("2. Authentication and scope")
    r.markdown("""- Head Office creates keys under **Administration → API keys**. The secret is shown once; only a SHA-256 hash is stored.
- Keys may be **bound to one branch** (recommended: one key per branch or per terminal group) or organisation-wide (then `branch_code` is required on every call).
- Scopes: `pos:write` (push sales), `submissions:read`, `reports:read`, `rates:read`. Request the minimum.
- Keys can carry an expiry and are revocable instantly; every call increments a usage counter and records the last use.
- Send the key as `X-API-Key: brms_…`. Never embed it in client-side code or logs. Rotate on staff change or suspected exposure.""")
    r.h1("3. Endpoints")
    r.table(["Method and path", "Purpose", "Auth"], [["POST /api/pos/transactions", "Record one sale or refund", "API key (pos:write) or signed-in branch user"], ["POST /api/pos/transactions/batch", "Record up to 500 transactions for one branch", "API key (pos:write)"], ["GET /api/pos/summary?business_date=", "Running totals per POS branch (sales, refunds, by currency, converted total, last sale, close status)", "Signed-in user"], ["GET /api/pos/transactions?business_date=", "Recent transactions for the day", "Signed-in user"], ["POST /api/submissions/from-pos", "Close the day from the feed", "Signed-in branch user or Head Office"], ["GET /api/rates/latest", "Rates in force", "Signed-in user or key (rates:read)"], ["GET /api/docs", "Interactive OpenAPI reference", "Public"]], col_widths=[62 * __import__("reportlab.lib.units", fromlist=["mm"]).mm, 76 * __import__("reportlab.lib.units", fromlist=["mm"]).mm, 40 * __import__("reportlab.lib.units", fromlist=["mm"]).mm], numeric_from=99)
    r.h1("4. Transaction payload")
    r.table(["Field", "Type", "Required", "Notes"], [["external_id", "string ≤ 64", "yes", "POS receipt or transaction id, unique per branch. Idempotency key."], ["amount", "decimal (2 dp) as string", "yes", "Positive for sales, negative for refunds. Zero is rejected."], ["currency", "ISO code", "yes", f"One of {', '.join(cfg.currencies)}. Others are rejected (400)."], ["occurred_at", "ISO 8601 datetime", "no", "Defaults to server time. Naive times are read as Africa/Harare. Future dates are rejected."], ["payment_channel", "string", "no", f"One of {', '.join(c for c in cfg.channels if c != 'Mixed')}. Default Cash."], ["category", "string", "no", f"One of {', '.join(c for c in cfg.categories if c != 'Mixed')}. Default Retail sales."], ["terminal_id", "string ≤ 64", "no", "Till or lane identifier."], ["cashier", "string ≤ 120", "no", "Operator name or code."], ["items", "array of objects", "no", "Line items {sku, name, qty, unit_price}; stored for audit, not summed."], ["branch_code", "string", "conditional", "Required only for organisation-wide keys."]], col_widths=[30 * __import__("reportlab.lib.units", fromlist=["mm"]).mm, 36 * __import__("reportlab.lib.units", fromlist=["mm"]).mm, 20 * __import__("reportlab.lib.units", fromlist=["mm"]).mm, 92 * __import__("reportlab.lib.units", fromlist=["mm"]).mm], numeric_from=99)
    r.h2("Example request")
    r.markdown(f"""```
POST {base}/api/pos/transactions
X-API-Key: brms_xxxxxxxxxxxxxxxxxxxxxxxx
Content-Type: application/json

{{"external_id": "HRE-POS1-000123", "amount": "45.50", "currency": "USD", "payment_channel": "Card",
 "category": "Retail sales", "occurred_at": "2026-11-26T10:42:11+02:00", "terminal_id": "POS1",
 "cashier": "T. Chari", "items": [{{"sku": "FUEL-20", "name": "Fuel 20 L", "qty": 1, "unit_price": 45.50}}]}}
```""")
    r.markdown("""**Response 201** `{"accepted": 1, "duplicates": 0, "summary": {"transactions": 137, "refunds": 3, "by_currency": {"USD": "2647.41", "ZWG": "30512.15"}, "total_reporting": "3710.57", "last_transaction_at": "…", "submission_id": null}}`. A repeated `external_id` returns `accepted: 0, duplicates: 1` with HTTP 201 and no change.""")
    r.h1("5. Behavioural rules")
    r.markdown(f"""- **Idempotency and retries.** Retry on network errors or HTTP 5xx with exponential back-off (1 s, 2 s, 4 s, up to 5 attempts). Because `external_id` is unique per branch, retries are safe. Do not generate a new id for a retry.
- **Offline queue.** Buffer sales locally while the link is down and flush in order with `/batch` (≤ 500 per call) when connectivity returns. Order within a batch is preserved; business date is derived from `occurred_at`, so late uploads land on the correct day.
- **Refunds.** Post as a separate transaction with a negative amount and its own `external_id` (e.g. the original id with `-R`). Refunds reduce gross on the same business date.
- **Business date.** Derived from `occurred_at` in Africa/Harare. Sales after midnight belong to the new day.
- **Currencies and rates.** Head Office captures the daily bank rate. A sale in a currency with no rate on or before its date is accepted into the feed but the day cannot be closed until the rate exists; the dashboard flags it.
- **Day close.** The branch user closes from the POS panel, or the system auto-closes at {cfg.deadline_time} when the setting is on. Closing aggregates transactions into currency × category × channel lines. Sales arriving after close go to the next business day; corrections to a closed day are made by amending the submission with a reason.
- **Amendments and audit.** Every POS transaction is immutable. Any change to a closed day is a versioned amendment on the submission, visible in the audit trail.
- **Rate limits.** Keep to one call per sale or batches every 30 to 60 seconds. Bursts above 20 requests per second per key may be throttled (429).""")
    r.h1("6. Errors")
    r.table(["HTTP", "Meaning", "What to do"], [["400", "Validation: unknown currency, zero amount, future date, missing branch_code, branch not POS-enabled", "Fix the payload; do not retry unchanged"], ["401", "Missing, invalid, expired or revoked key", "Stop and alert branch IT; obtain a new key"], ["403", "Key lacks the pos:write scope", "Request the scope from Head Office"], ["404", "Branch code unknown or inactive", "Check the code with Head Office"], ["409", "Day already closed for that date (close endpoint)", "Amend the submission instead"], ["422", "Malformed JSON or types", "Fix the client"], ["429", "Throttled", "Back off and retry"], ["5xx / timeout", "Server or network fault", "Retry with back-off; the call is idempotent"]], col_widths=[16 * __import__("reportlab.lib.units", fromlist=["mm"]).mm, 92 * __import__("reportlab.lib.units", fromlist=["mm"]).mm, 70 * __import__("reportlab.lib.units", fromlist=["mm"]).mm], numeric_from=99)
    r.h1("7. Sample code")
    r.markdown(f"""**Python**
```
import requests, time
API = "{base}/api"; KEY = "brms_…"
def post_sale(tx, attempts=5):
    for i in range(attempts):
        try:
            r = requests.post(f"{{API}}/pos/transactions", json=tx, headers={{"X-API-Key": KEY}}, timeout=10)
            if r.status_code < 500: return r.json()
        except requests.RequestException: pass
        time.sleep(2 ** i)
    raise RuntimeError("queue for later")
```
**JavaScript (Node)**
```
const res = await fetch(`${{API}}/pos/transactions`, {{ method: "POST", headers: {{ "X-API-Key": KEY, "Content-Type": "application/json" }}, body: JSON.stringify(tx) }});
if (!res.ok && res.status >= 500) queue(tx); // retry later, same external_id
```
**C# (.NET)**
```
var client = new HttpClient {{ BaseAddress = new Uri("{base}/api/") }};
client.DefaultRequestHeaders.Add("X-API-Key", key);
var resp = await client.PostAsJsonAsync("pos/transactions", tx);
```""")
    r.h1("8. Go-live checklist")
    r.markdown("""1. Branch created and **POS enabled** under Administration → Branches; daily target set.
2. API key issued, bound to the branch, scope `pos:write`, expiry agreed; secret stored in the POS configuration vault.
3. Vendor maps POS tender types to payment channels and departments to revenue categories.
4. Sandbox test against the demo server: 20 sales, 2 refunds, 1 duplicate retry, 1 offline batch flush; confirm the dashboard running total and the `/pos/summary` figures match the POS Z-report.
5. Parallel run for five trading days: POS feed versus manual return; variance explained.
6. Switch the branch to POS source; keep manual capture as fallback only.
7. Day-two checks: close-of-day aggregation matches the Z-report, rate applied correctly for local-currency sales, audit trail complete.""")
    r.note("The demonstration terminal in the application exists to show this flow with pictures and a live dashboard. It calls exactly the endpoints above and is not used in production.")
    return r, {"ai_used": False}


BUILDERS = {"daily": build_daily, "period": build_period, "branch": build_branch, "board": build_board, "submission": build_submission, "scenario": build_scenario, "integration": build_integration}

from .report_kinds_supply import EXTRA_BUILDERS, EXTRA_KINDS  # noqa: E402  (supply, customers, audit)

KINDS.update(EXTRA_KINDS)
BUILDERS.update(EXTRA_BUILDERS)


def _kind_allowed(kind: str, user: User) -> bool:
    roles = KINDS[kind]["roles"]
    if roles == "hq":
        return user.role in HQ_ROLES
    if roles == "admin":
        return user.role == Role.admin
    return True


def allowed_kinds(user: User) -> list[dict[str, Any]]:
    return [{"kind": k, **meta} for k, meta in KINDS.items() if _kind_allowed(k, user)]


def generate(db: Session, user: User, kind: str, params: dict[str, Any], with_ai: bool, source: str = "page") -> dict[str, Any]:
    """Build the PDF, store it under uploads/reports and record it. Returns the file record as a dict."""
    from .models import GeneratedReport
    from .pdf_engine import ensure_dir, slugify

    if kind not in BUILDERS:
        raise HTTPException(400, f"Unknown report kind '{kind}'")
    if not _kind_allowed(kind, user):
        raise HTTPException(403, "This report is restricted to " + ("administrators" if KINDS[kind]["roles"] == "admin" else "Head Office roles"))
    report, meta = BUILDERS[kind](db, user, params or {}, with_ai)
    data, pages = report.build()
    folder = ensure_dir(UPLOAD_DIR / "reports")
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    filename = f"{slugify(report.title)}-{stamp}.pdf"
    path = folder / f"{stamp}-{slugify(report.title)}-{user.id}.pdf"
    path.write_bytes(data)
    rec = GeneratedReport(kind=kind, title=report.title, params=params, user_id=user.id, branch_id=scope_branch(user, (params or {}).get("branch_id")), filename=filename, path=str(path), size_bytes=len(data), pages=pages, ai_used=bool(meta.get("ai_used")), source=source)
    db.add(rec)
    db.flush()
    return {"id": rec.id, "kind": kind, "title": report.title, "filename": filename, "pages": pages, "size_bytes": len(data), "ai_used": rec.ai_used, "href": f"/api/reports/files/{rec.id}/download", "created_at": rec.created_at, "meta": meta}
