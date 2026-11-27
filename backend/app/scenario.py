"""What-if scenario simulator.

Baseline: per-branch weekday-seasonal trend forecast over the horizon (same model as the analytics page).
Levers are applied deterministically on top of the baseline so every number is traceable:

* branch_growth        {code|"all": pct}             volume growth applied to a branch's daily revenue
* close_branches       [codes]                        branch contributes nothing from day one of the horizon
* new_branches         [{name, daily_revenue, ramp_days}]  linear ramp to steady-state daily revenue
* fx                   {currency: {rate_change_pct, pass_through_pct}}
                        local currency depreciates by rate_change_pct against the reporting currency; the share of
                        prices repriced is pass_through_pct. Reporting-currency value of that currency's revenue
                        is multiplied by (1 + p*d)/(1 + d) where d = rate_change_pct/100 and p = pass_through/100.
* price_change_pct + elasticity    revenue multiplier (1 + p) * (1 + e * p)
* refund_rate_change_pp            change in refunds as a share of gross (net = gross * (1 - refund_rate))
* weekday_uplift       {"Sat": pct, ...}              uplift on specific weekdays (e.g. Saturday trading hours)
* full_compliance      true                           branches that under-report (coverage < 100%) report every day
"""
from __future__ import annotations

import calendar
from datetime import date, timedelta
from typing import Any

import numpy as np
import pandas as pd
from sqlalchemy import select
from sqlalchemy.orm import Session

from .analytics import daily_series, load_frame, seasonal_trend_forecast
from .models import Branch
from .services import load_config

WEEKDAYS = {d: i for i, d in enumerate(calendar.day_abbr)}


def _r(x: float, nd: int = 2) -> float:
    return round(float(x), nd)


def simulate(db: Session, as_of: date, levers: dict[str, Any], horizon: int = 30, branch_id: int | None = None) -> dict[str, Any]:
    cfg = load_config(db)
    cur = cfg.reporting_currency
    df, ldf, branches = load_frame(db, as_of, 90, branch_id)
    if df.empty:
        return {"ok": False, "reason": "No history to build a baseline from."}
    start, end = as_of - timedelta(days=55), as_of
    _, per_branch, _ = daily_series(df, start, end, branches)
    future_idx = pd.date_range(as_of + timedelta(days=1), periods=horizon, freq="D")

    # baseline per branch
    base: dict[str, pd.Series] = {}
    for b in branches:
        s = per_branch[b.name] if b.name in per_branch else pd.Series(dtype=float)
        fc = seasonal_trend_forecast(s, horizon) if len(s.dropna()) >= 14 and s.sum() > 0 else None
        if fc and fc.get("ok"):
            base[b.name] = pd.Series([p["point"] for p in fc["forecast"]], index=future_idx)
        else:
            base[b.name] = pd.Series(float(s.mean()) if len(s) else 0.0, index=future_idx)

    # currency shares per branch (last 28 days of lines) and refund rate
    cur_share: dict[str, dict[str, float]] = {}
    recent = ldf[ldf.date >= pd.Timestamp(as_of - timedelta(days=27))] if not ldf.empty else ldf
    for b in branches:
        g = recent[recent.branch_id == b.id] if not recent.empty else recent
        tot = float(g["reporting"].sum()) if not g.empty else 0.0
        cur_share[b.name] = {c: float(v) / tot for c, v in g.groupby("currency")["reporting"].sum().items()} if tot else {cur: 1.0}
    win = df[df.date >= pd.Timestamp(as_of - timedelta(days=27))]
    gross = float(win["gross"].sum()) or 1.0
    refund_rate = float(win["refunds"].sum()) / gross
    coverage = {b.name: float((df[(df.branch_id == b.id) & (df.date >= pd.Timestamp(as_of - timedelta(days=27)))].shape[0]) / 28) for b in branches}

    # scenario
    scen: dict[str, pd.Series] = {}
    growth = {str(k).upper(): float(v) for k, v in (levers.get("branch_growth") or {}).items()}
    closed = {str(c).upper() for c in (levers.get("close_branches") or [])}
    fx = levers.get("fx") or {}
    price = float(levers.get("price_change_pct") or 0) / 100
    elasticity = float(levers.get("elasticity") if levers.get("elasticity") is not None else -0.8)
    price_mult = (1 + price) * (1 + elasticity * price) if price else 1.0
    refund_pp = float(levers.get("refund_rate_change_pp") or 0) / 100
    refund_mult = (1 - min(max(refund_rate + refund_pp, 0), 0.95)) / (1 - refund_rate) if refund_pp else 1.0
    wk = {WEEKDAYS.get(str(k)[:3].title(), -1): float(v) / 100 for k, v in (levers.get("weekday_uplift") or {}).items()}
    full_comp = bool(levers.get("full_compliance"))
    notes: list[str] = []
    code_by_name = {b.name: b.code for b in branches}

    for b in branches:
        s = base[b.name].copy()
        code = b.code.upper()
        if code in closed:
            scen[b.name] = s * 0
            notes.append(f"{b.name} closed: baseline contribution removed.")
            continue
        g = growth.get(code, growth.get("ALL", 0.0))
        if g:
            s = s * (1 + g / 100)
        # FX: weight by this branch's currency mix
        fx_mult = 0.0
        for c, share in cur_share[b.name].items():
            lever = fx.get(c) or fx.get(c.upper())
            if lever and c != cur:
                d = float(lever.get("rate_change_pct", 0)) / 100
                p = float(lever.get("pass_through_pct", 0)) / 100
                m = (1 + p * d) / (1 + d) if (1 + d) > 0 else 1.0
            else:
                m = 1.0
            fx_mult += share * m
        s = s * (fx_mult if cur_share[b.name] else 1.0)
        s = s * price_mult * refund_mult
        if wk:
            s = pd.Series([v * (1 + wk.get(d.dayofweek, 0.0)) for d, v in s.items()], index=s.index)
        if full_comp and 0 < coverage[b.name] < 1:
            s = s / coverage[b.name]
            notes.append(f"{b.name}: coverage {coverage[b.name]*100:.0f}% scaled to 100%.")
        scen[b.name] = s
    for nb in levers.get("new_branches") or []:
        daily = float(nb.get("daily_revenue") or 0)
        ramp = max(int(nb.get("ramp_days") or 0), 0)
        name = str(nb.get("name") or "New branch")
        profile = pd.Series([min(1.0, (i + 1) / ramp) if ramp else 1.0 for i in range(horizon)], index=future_idx)
        wd = np.array([0.6 if d.dayofweek >= 5 else 1.0 for d in future_idx])
        scen[name] = profile * daily * wd * (7 / (5 + 1.2))
        base[name] = pd.Series(0.0, index=future_idx)
        notes.append(f"{name} added at {cur} {daily:,.0f}/day steady state" + (f" after a {ramp}-day ramp." if ramp else "."))

    base_total = sum(base.values())
    scen_total = sum(scen.values())
    mask_month = [d.month == as_of.month and d.year == as_of.year for d in future_idx]
    mtd = float(df[df.date >= pd.Timestamp(as_of.replace(day=1))]["amount"].sum())
    out = {
        "ok": True, "as_of": as_of.isoformat(), "horizon_days": horizon, "currency": cur, "levers": levers, "notes": notes,
        "assumptions": {"refund_rate_baseline_pct": _r(refund_rate * 100), "elasticity": elasticity, "currency_shares_last_28d": {k: {c: _r(v * 100, 1) for c, v in m.items()} for k, m in cur_share.items()}, "coverage_last_28d_pct": {k: _r(v * 100, 1) for k, v in coverage.items()}},
        "totals": {
            "baseline": _r(base_total.sum()), "scenario": _r(scen_total.sum()), "delta": _r(scen_total.sum() - base_total.sum()),
            "delta_pct": _r((scen_total.sum() / base_total.sum() - 1) * 100, 1) if base_total.sum() else None,
            "month_end_baseline": _r(mtd + base_total[mask_month].sum()), "month_end_scenario": _r(mtd + scen_total[mask_month].sum()), "month": as_of.strftime("%B %Y"), "month_to_date": _r(mtd),
            "avg_daily_baseline": _r(base_total.mean()), "avg_daily_scenario": _r(scen_total.mean()),
        },
        "by_branch": [
            {"branch": name, "code": code_by_name.get(name, "NEW"), "baseline": _r(base[name].sum()), "scenario": _r(scen[name].sum()), "delta": _r(scen[name].sum() - base[name].sum()),
             "delta_pct": _r((scen[name].sum() / base[name].sum() - 1) * 100, 1) if base[name].sum() else None}
            for name in scen
        ],
        "daily": [{"date": d.date().isoformat(), "baseline": _r(base_total[d]), "scenario": _r(scen_total[d])} for d in future_idx],
    }
    out["by_branch"].sort(key=lambda r: -abs(r["delta"]))
    return out


SCENARIO_PRESETS = [
    {"id": "zwg_devaluation", "label": "ZWG devalues 15%, half of prices repriced", "levers": {"fx": {"ZWG": {"rate_change_pct": 15, "pass_through_pct": 50}}}},
    {"id": "saturday_push", "label": "Saturday trading drive (+25% Saturdays)", "levers": {"weekday_uplift": {"Sat": 25}}},
    {"id": "price_up_5", "label": "Prices +5% with elasticity -0.8", "levers": {"price_change_pct": 5, "elasticity": -0.8}},
    {"id": "full_compliance", "label": "Every branch reports every day", "levers": {"full_compliance": True}},
    {"id": "close_smallest", "label": "Close Masvingo, grow Harare 6%", "levers": {"close_branches": ["MSV"], "branch_growth": {"HRE": 6}}},
    {"id": "new_branch", "label": "Open a new branch at 2,000/day (30-day ramp)", "levers": {"new_branches": [{"name": "Chinhoyi", "daily_revenue": 2000, "ramp_days": 30}]}},
]
