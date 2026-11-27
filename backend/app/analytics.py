"""Financial analytics engine.

Everything here is deterministic statistics computed from the submissions table; the AI layer only
narrates these numbers. Methods are deliberately classical and explainable:

* Forecast: weekday-seasonal index x linear trend on the deseasonalised series (last 56 days),
  80% interval from in-sample residuals, validated by a 14-day hold-out backtest against a
  seasonal-naive baseline (same weekday last week).
* Anomalies: robust z-score of each branch-day against the branch's own same-weekday history
  (median / MAD), flagged at |z| >= 3.
* Concentration: Herfindahl-Hirschman index of branch revenue shares.
* Compliance: reporting coverage, on-time rate against the daily deadline, approval lag.
"""
from __future__ import annotations

import calendar
from collections import defaultdict
from datetime import date, datetime, time, timedelta
from decimal import Decimal
from typing import Any

import numpy as np
import pandas as pd
from sqlalchemy import select
from sqlalchemy.orm import Session, joinedload, selectinload

from .config import TZ
from .models import Branch, ExchangeRate, Submission, SubmissionStatus
from .services import Config, deadline_time, load_config

COUNTED = (SubmissionStatus.submitted, SubmissionStatus.queried, SubmissionStatus.returned, SubmissionStatus.approved)
Z80 = 1.2816


def _r(x: Any, nd: int = 2) -> float | None:
    if x is None:
        return None
    try:
        if isinstance(x, float) and (np.isnan(x) or np.isinf(x)):
            return None
        return round(float(x), nd)
    except (TypeError, ValueError):
        return None


def _pct(a: float, b: float) -> float | None:
    return _r((a / b - 1) * 100, 1) if b else None


# ---------------------------------------------------------------- data
def load_frame(db: Session, as_of: date, days: int, branch_id: int | None) -> tuple[pd.DataFrame, pd.DataFrame, list[Branch]]:
    start = as_of - timedelta(days=days * 2 + 70)  # prior window plus seasonal baselines
    stmt = (
        select(Submission).options(joinedload(Submission.branch), selectinload(Submission.lines))
        .where(Submission.reporting_date >= start, Submission.reporting_date <= as_of, Submission.status.in_(COUNTED))
    )
    bstmt = select(Branch).where(Branch.active.is_(True)).order_by(Branch.name)
    if branch_id is not None:
        stmt = stmt.where(Submission.branch_id == branch_id)
        bstmt = bstmt.where(Branch.id == branch_id)
    subs = db.scalars(stmt).unique().all()
    branches = db.scalars(bstmt).all()
    rows, lines = [], []
    dl = deadline_time(db)
    for s in subs:
        sub_local = s.submitted_at.astimezone(TZ) if s.submitted_at.tzinfo else s.submitted_at
        on_time = not (sub_local.date() > s.reporting_date or (sub_local.date() == s.reporting_date and sub_local.time() > dl))
        lag_h = ((s.reviewed_at - s.submitted_at).total_seconds() / 3600) if (s.reviewed_at and s.status == SubmissionStatus.approved) else np.nan
        rows.append({
            "branch_id": s.branch_id, "branch": s.branch.name, "date": s.reporting_date, "amount": float(s.total_reporting), "gross": float(s.gross_reporting),
            "refunds": float(s.refunds_reporting), "tx": s.transaction_count, "customers": s.customer_count, "staff": s.staff_on_duty, "hours": float(s.trading_hours) if s.trading_hours else None,
            "status": s.status.value, "on_time": on_time, "approval_lag_h": lag_h, "source": s.source.value, "version": s.version,
        })
        for ln in s.lines:
            lines.append({"branch_id": s.branch_id, "branch": s.branch.name, "date": s.reporting_date, "currency": ln.currency, "category": ln.category, "channel": ln.payment_channel,
                          "native": float(ln.net_amount), "reporting": float(ln.reporting_amount), "fx": float(ln.fx_rate)})
    df = pd.DataFrame(rows, columns=["branch_id", "branch", "date", "amount", "gross", "refunds", "tx", "customers", "staff", "hours", "status", "on_time", "approval_lag_h", "source", "version"])
    ldf = pd.DataFrame(lines, columns=["branch_id", "branch", "date", "currency", "category", "channel", "native", "reporting", "fx"])
    if not df.empty:
        df["date"] = pd.to_datetime(df["date"])
    if not ldf.empty:
        ldf["date"] = pd.to_datetime(ldf["date"])
    return df, ldf, branches


# ---------------------------------------------------------------- series helpers
def daily_series(df: pd.DataFrame, start: date, end: date, branches: list[Branch]) -> tuple[pd.Series, pd.DataFrame, int]:
    """Organisation daily total with per-branch imputation of missing days (same-weekday median). Returns (series, per-branch frame, imputed count)."""
    idx = pd.date_range(start, end, freq="D")
    per_branch = pd.DataFrame(index=idx)
    imputed = 0
    for b in branches:
        s = df[df.branch_id == b.id].set_index("date")["amount"].reindex(idx)
        if s.notna().sum() == 0:
            per_branch[b.name] = 0.0
            continue
        wd_median = s.groupby(s.index.dayofweek).median()
        missing = s.isna()
        fill = pd.Series([wd_median.get(d.dayofweek, np.nan) for d in idx], index=idx)
        fill = fill.fillna(s.median())
        imputed += int(missing.sum())
        per_branch[b.name] = s.fillna(fill)
    total = per_branch.sum(axis=1)
    return total, per_branch, imputed


def seasonal_trend_forecast(y: pd.Series, horizon: int) -> dict[str, Any]:
    """Weekday seasonal index x linear trend. Returns point forecast, 80% band and fit diagnostics."""
    y = y.dropna()
    if len(y) < 14 or y.sum() <= 0:
        return {"ok": False, "reason": "insufficient history"}
    n = len(y)
    overall = y.mean()
    season = (y.groupby(y.index.dayofweek).mean() / overall).reindex(range(7)).fillna(1.0)
    season = season / season.mean()
    z = y / np.array([season[d] for d in y.index.dayofweek])
    t = np.arange(n)
    b, a = np.polyfit(t, z.values, 1)
    fitted = (a + b * t) * np.array([season[d] for d in y.index.dayofweek])
    resid = y.values - fitted
    sigma = float(np.std(resid, ddof=2)) if n > 2 else float(np.std(resid))
    future_idx = pd.date_range(y.index[-1] + timedelta(days=1), periods=horizon, freq="D")
    points, lows, highs = [], [], []
    for h, d in enumerate(future_idx, start=1):
        base = (a + b * (n - 1 + h)) * season[d.dayofweek]
        base = max(base, 0.0)
        width = Z80 * sigma * np.sqrt(1 + h / n)
        points.append(base)
        lows.append(max(base - width, 0.0))
        highs.append(base + width)
    return {
        "ok": True, "method": "weekday seasonal index x linear trend (OLS on deseasonalised series)", "training_days": n,
        "trend_per_day": _r(b, 2), "trend_pct_per_week": _r(b * 7 / overall * 100, 2) if overall else None, "sigma": _r(sigma),
        "seasonal_index": {calendar.day_abbr[i]: _r(season[i], 3) for i in range(7)},
        "forecast": [{"date": d.date().isoformat(), "point": _r(p), "low80": _r(l), "high80": _r(h)} for d, p, l, h in zip(future_idx, points, lows, highs)],
        "fitted": [{"date": d.date().isoformat(), "actual": _r(v), "fitted": _r(f)} for d, v, f in zip(y.index, y.values, fitted)],
    }


def backtest(y: pd.Series, holdout: int = 14) -> dict[str, Any]:
    y = y.dropna()
    if len(y) < holdout + 21:
        return {"ok": False, "reason": "insufficient history for backtest"}
    train, test = y.iloc[:-holdout], y.iloc[-holdout:]
    fc = seasonal_trend_forecast(train, holdout)
    if not fc["ok"]:
        return {"ok": False, "reason": fc["reason"]}
    pred = np.array([p["point"] for p in fc["forecast"]])
    actual = test.values
    naive = np.array([train.iloc[-7 + (i % 7)] for i in range(holdout)])  # same weekday last week, repeated
    mask = actual > 0
    mape = float(np.mean(np.abs((actual[mask] - pred[mask]) / actual[mask])) * 100) if mask.any() else None
    naive_mape = float(np.mean(np.abs((actual[mask] - naive[mask]) / actual[mask])) * 100) if mask.any() else None
    within = float(np.mean([(l <= a <= h) for a, l, h in zip(actual, [p["low80"] for p in fc["forecast"]], [p["high80"] for p in fc["forecast"]])]) * 100)
    return {
        "ok": True, "holdout_days": holdout, "mape_pct": _r(mape, 1), "mae": _r(float(np.mean(np.abs(actual - pred)))), "naive_mape_pct": _r(naive_mape, 1),
        "skill_vs_naive_pct": _r((1 - mape / naive_mape) * 100, 1) if (mape is not None and naive_mape) else None, "interval_coverage_pct": _r(within, 1),
        "points": [{"date": d.date().isoformat(), "actual": _r(a), "forecast": _r(p), "naive": _r(nv)} for d, a, p, nv in zip(test.index, actual, pred, naive)],
    }


def robust_anomalies(df: pd.DataFrame, as_of: date, lookback_days: int = 28) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    if df.empty:
        return out
    recent_start = pd.Timestamp(as_of - timedelta(days=lookback_days - 1))
    for bid, g in df.groupby("branch_id"):
        g = g.sort_values("date")
        hist = g.set_index("date")["amount"]
        for d, x in hist[hist.index >= recent_start].items():
            same_wd = hist[(hist.index < d) & (hist.index >= d - pd.Timedelta(days=70)) & (hist.index.dayofweek == d.dayofweek)]
            if len(same_wd) < 4:
                continue
            med = float(same_wd.median())
            mad = float((same_wd - med).abs().median())
            if mad == 0:
                mad = float(same_wd.std()) * 0.6745 if same_wd.std() else 0
            if mad == 0:
                continue
            z = 0.6745 * (x - med) / mad
            if abs(z) >= 3:
                out.append({"branch_id": int(bid), "branch": g["branch"].iloc[0], "date": d.date().isoformat(), "amount": _r(x), "expected": _r(med), "deviation_pct": _pct(x, med), "robust_z": _r(z, 1), "direction": "spike" if z > 0 else "dip", "weekday": calendar.day_name[d.dayofweek]})
    return sorted(out, key=lambda a: -abs(a["robust_z"]))[:25]


# ---------------------------------------------------------------- main entry
def build_metrics(db: Session, as_of: date, branch_id: int | None = None, window_days: int | None = None, horizon: int | None = None) -> dict[str, Any]:
    cfg: Config = load_config(db)
    window = window_days or int(cfg.analytics_window_days)
    horizon = horizon or int(cfg.forecast_horizon_days)
    currency = cfg.reporting_currency
    df, ldf, branches = load_frame(db, as_of, window, branch_id)
    start = as_of - timedelta(days=window - 1)
    win = df[df.date >= pd.Timestamp(start)] if not df.empty else df
    lwin = ldf[ldf.date >= pd.Timestamp(start)] if not ldf.empty else ldf
    prior_start, prior_end = start - timedelta(days=window), start - timedelta(days=1)
    prior = df[(df.date >= pd.Timestamp(prior_start)) & (df.date <= pd.Timestamp(prior_end))] if not df.empty else df

    metrics: dict[str, Any] = {
        "as_of": as_of.isoformat(), "window_days": window, "window_start": start.isoformat(), "currency": currency,
        "scope": "all branches" if branch_id is None else (branches[0].name if branches else "branch"),
        "branches_in_scope": len(branches), "submissions_in_window": int(len(win)), "data_quality": {}, "headline": {}, "periods": {}, "branches": [], "concentration": {},
        "mix": {}, "fx": {}, "anomalies": [], "compliance": {}, "forecast": {}, "month_projection": {}, "integrity": {},
    }
    if win.empty:
        metrics["data_quality"]["note"] = "No submissions in the analysis window."
        return metrics

    # ---- headline & periods
    def span_total(frame: pd.DataFrame, a: date, b: date) -> float:
        return float(frame[(frame.date >= pd.Timestamp(a)) & (frame.date <= pd.Timestamp(b))]["amount"].sum())

    last7 = span_total(df, as_of - timedelta(days=6), as_of)
    prev7 = span_total(df, as_of - timedelta(days=13), as_of - timedelta(days=7))
    last28 = span_total(df, as_of - timedelta(days=27), as_of)
    prev28 = span_total(df, as_of - timedelta(days=55), as_of - timedelta(days=28))
    month_start = as_of.replace(day=1)
    mtd = span_total(df, month_start, as_of)
    pm_end = month_start - timedelta(days=1)
    pm_start = pm_end.replace(day=1)
    pm_same = span_total(df, pm_start, min(pm_end, pm_start + timedelta(days=as_of.day - 1)))
    pm_full = span_total(df, pm_start, pm_end)
    days_in_month = calendar.monthrange(as_of.year, as_of.month)[1]
    reported_days = win.groupby("date")["amount"].sum()
    metrics["headline"] = {
        "window_total": _r(win["amount"].sum()), "prior_window_total": _r(prior["amount"].sum()), "window_change_pct": _pct(win["amount"].sum(), prior["amount"].sum()),
        "avg_per_day": _r(reported_days.mean()), "median_per_day": _r(reported_days.median()), "best_day": {"date": reported_days.idxmax().date().isoformat(), "amount": _r(reported_days.max())},
        "worst_day": {"date": reported_days.idxmin().date().isoformat(), "amount": _r(reported_days.min())},
        "gross": _r(win["gross"].sum()), "refunds": _r(win["refunds"].sum()), "refund_rate_pct": _r(win["refunds"].sum() / win["gross"].sum() * 100, 2) if win["gross"].sum() else None,
        "transactions": int(win["tx"].fillna(0).sum()), "avg_ticket": _r(win["amount"].sum() / win["tx"].fillna(0).sum()) if win["tx"].fillna(0).sum() else None,
        "customers": int(win["customers"].fillna(0).sum()) or None, "revenue_per_customer": _r(win["amount"].sum() / win["customers"].fillna(0).sum()) if win["customers"].fillna(0).sum() else None,
        "weekday_profile": {calendar.day_abbr[i]: _r(v) for i, v in reported_days.groupby(reported_days.index.dayofweek).mean().items()},
    }
    metrics["periods"] = {
        "last_7_days": _r(last7), "previous_7_days": _r(prev7), "wow_change_pct": _pct(last7, prev7),
        "last_28_days": _r(last28), "previous_28_days": _r(prev28), "change_28d_pct": _pct(last28, prev28),
        "month_to_date": _r(mtd), "prior_month_same_days": _r(pm_same), "mtd_vs_prior_month_pct": _pct(mtd, pm_same), "prior_month_full": _r(pm_full),
        "days_elapsed": as_of.day, "days_in_month": days_in_month,
    }

    # ---- branch league table
    league = []
    total_win = float(win["amount"].sum())
    for b in branches:
        g = win[win.branch_id == b.id]
        if g.empty:
            league.append({"branch_id": b.id, "branch": b.name, "code": b.code, "region": b.region, "total": 0.0, "share_pct": 0.0, "avg_per_day": None, "median_per_day": None, "volatility_cv_pct": None,
                           "growth_28d_pct": None, "days_reported": 0, "coverage_pct": 0.0, "on_time_pct": None, "approved_pct": None, "queried_or_returned": 0, "avg_approval_lag_h": None,
                           "amendment_rate_pct": None, "daily_target": float(b.daily_target) if b.daily_target else None, "target_attainment_pct": None, "avg_ticket": None, "refund_rate_pct": None,
                           "pos_share_pct": None, "note": "no submissions in window"})
            continue
        l28 = float(g[g.date >= pd.Timestamp(as_of - timedelta(days=27))]["amount"].sum())
        p28 = float(df[(df.branch_id == b.id) & (df.date >= pd.Timestamp(as_of - timedelta(days=55))) & (df.date <= pd.Timestamp(as_of - timedelta(days=28)))]["amount"].sum())
        target = float(b.daily_target) if b.daily_target else None
        tx = float(g["tx"].fillna(0).sum())
        league.append({
            "branch_id": b.id, "branch": b.name, "code": b.code, "region": b.region, "total": _r(g["amount"].sum()), "share_pct": _r(g["amount"].sum() / total_win * 100, 1) if total_win else 0,
            "avg_per_day": _r(g["amount"].mean()), "median_per_day": _r(g["amount"].median()), "volatility_cv_pct": _r(g["amount"].std() / g["amount"].mean() * 100, 1) if g["amount"].mean() else None,
            "growth_28d_pct": _pct(l28, p28), "days_reported": int(len(g)), "coverage_pct": _r(len(g) / window * 100, 1),
            "on_time_pct": _r(g["on_time"].mean() * 100, 1), "approved_pct": _r((g["status"] == "approved").mean() * 100, 1), "queried_or_returned": int(g["status"].isin(["queried", "returned"]).sum()),
            "avg_approval_lag_h": _r(g["approval_lag_h"].mean(), 1), "amendment_rate_pct": _r((g["version"] > 1).mean() * 100, 1),
            "daily_target": target, "target_attainment_pct": _r(g["amount"].mean() / target * 100, 1) if target else None,
            "avg_ticket": _r(g["amount"].sum() / tx) if tx else None, "refund_rate_pct": _r(g["refunds"].sum() / g["gross"].sum() * 100, 2) if g["gross"].sum() else None,
            "pos_share_pct": _r((g["source"] == "pos").mean() * 100, 1),
        })
    league.sort(key=lambda r: -(r.get("total") or 0))
    for i, r in enumerate(league, start=1):
        r["rank"] = i
    metrics["branches"] = league

    shares = [r["share_pct"] or 0 for r in league]
    cum, n80 = 0.0, 0
    for s_ in sorted(shares, reverse=True):
        cum += s_
        n80 += 1
        if cum >= 80:
            break
    metrics["concentration"] = {"hhi": _r(sum(s_ ** 2 for s_ in shares), 0), "hhi_band": "high" if sum(s_ ** 2 for s_ in shares) > 2500 else "moderate" if sum(s_ ** 2 for s_ in shares) > 1500 else "low",
                                "top_branch": league[0]["branch"] if league else None, "top_branch_share_pct": shares[0] if shares else None, "branches_for_80pct": n80}

    # ---- mix (category / channel / currency) with shift vs prior window
    lprior = ldf[(ldf.date >= pd.Timestamp(prior_start)) & (ldf.date <= pd.Timestamp(prior_end))] if not ldf.empty else ldf

    def mix(col: str) -> list[dict[str, Any]]:
        cur_ = lwin.groupby(col)["reporting"].sum()
        pri_ = lprior.groupby(col)["reporting"].sum() if not lprior.empty else pd.Series(dtype=float)
        ct, pt = cur_.sum(), pri_.sum()
        out = []
        for k, v in cur_.sort_values(ascending=False).items():
            share = v / ct * 100 if ct else 0
            pshare = (pri_.get(k, 0) / pt * 100) if pt else None
            out.append({"group": k, "amount": _r(v), "share_pct": _r(share, 1), "prior_share_pct": _r(pshare, 1) if pshare is not None else None, "shift_pp": _r(share - pshare, 1) if pshare is not None else None})
        return out

    metrics["mix"] = {"category": mix("category"), "channel": mix("channel")}

    # ---- FX
    fx: dict[str, Any] = {"reporting_currency": currency, "currencies": []}
    if not lwin.empty:
        tot = lwin["reporting"].sum()
        for c, g in lwin.groupby("currency"):
            fx["currencies"].append({"currency": c, "native_total": _r(g["native"].sum()), "reporting_total": _r(g["reporting"].sum()), "share_pct": _r(g["reporting"].sum() / tot * 100, 1) if tot else 0,
                                     "avg_rate_used": _r(g["fx"].mean(), 4)})
        fx["currencies"].sort(key=lambda x: -x["reporting_total"])
        for c in [x["currency"] for x in fx["currencies"] if x["currency"] != currency]:
            rates = db.scalars(select(ExchangeRate).where(ExchangeRate.currency == c, ExchangeRate.rate_date >= start, ExchangeRate.rate_date <= as_of).order_by(ExchangeRate.rate_date)).all()
            if len(rates) >= 2:
                first, last = float(rates[0].rate), float(rates[-1].rate)
                fx.setdefault("rate_moves", {})[c] = {"from": first, "to": last, "from_date": rates[0].rate_date.isoformat(), "to_date": rates[-1].rate_date.isoformat(),
                                                       "local_depreciation_pct": _r((last / first - 1) * 100, 1), "rate_points": len(rates)}
                g = lwin[lwin.currency == c]
                half = start + timedelta(days=window // 2)
                n1, n2 = g[g.date < pd.Timestamp(half)]["native"].sum(), g[g.date >= pd.Timestamp(half)]["native"].sum()
                r1, r2 = g[g.date < pd.Timestamp(half)]["reporting"].sum(), g[g.date >= pd.Timestamp(half)]["reporting"].sum()
                fx["rate_moves"][c]["native_growth_h2_vs_h1_pct"] = _pct(n2, n1)
                fx["rate_moves"][c]["reporting_growth_h2_vs_h1_pct"] = _pct(r2, r1)
    metrics["fx"] = fx

    # ---- anomalies & integrity
    metrics["anomalies"] = robust_anomalies(df, as_of)
    amounts = win["amount"].values
    metrics["integrity"] = {
        "round_hundreds_pct": _r(np.mean((amounts % 100 == 0) & (amounts > 0)) * 100, 1), "amendment_rate_pct": _r((win["version"] > 1).mean() * 100, 1),
        "pos_sourced_pct": _r((win["source"] == "pos").mean() * 100, 1), "imported_pct": _r((win["source"] == "import").mean() * 100, 1),
        "zero_or_negative_days": int((amounts <= 0).sum()),
    }

    # ---- compliance
    expected = window * len(branches)
    metrics["compliance"] = {
        "expected_returns": expected, "received_returns": int(len(win)), "coverage_pct": _r(len(win) / expected * 100, 1) if expected else None,
        "on_time_pct": _r(win["on_time"].mean() * 100, 1), "approved_pct": _r((win["status"] == "approved").mean() * 100, 1), "awaiting_review": int((win["status"] == "submitted").sum()),
        "queried_or_returned": int(win["status"].isin(["queried", "returned"]).sum()), "avg_approval_lag_h": _r(win["approval_lag_h"].mean(), 1), "median_approval_lag_h": _r(win["approval_lag_h"].median(), 1),
    }

    # ---- forecast and month-end projection
    series, per_branch, imputed = daily_series(df, as_of - timedelta(days=55), as_of, branches)
    fc = seasonal_trend_forecast(series, horizon)
    bt = backtest(series)
    metrics["data_quality"] = {"imputed_branch_days_in_training": imputed, "training_window_days": 56, "note": "Missing branch-days are imputed with the branch's same-weekday median for forecasting only; reported totals are never imputed."}
    metrics["forecast"] = {**fc, "horizon_days": horizon, "backtest": bt, "history": [{"date": d.date().isoformat(), "amount": _r(v)} for d, v in series.items()]}
    if fc.get("ok"):
        remaining = [p for p in fc["forecast"] if date.fromisoformat(p["date"]).month == as_of.month and date.fromisoformat(p["date"]).year == as_of.year]
        rem_point = sum(p["point"] for p in remaining)
        rem_low = sum(p["low80"] for p in remaining)
        rem_high = sum(p["high80"] for p in remaining)
        run_rate = mtd / as_of.day * days_in_month if as_of.day else None
        metrics["month_projection"] = {
            "month": as_of.strftime("%B %Y"), "month_to_date": _r(mtd), "days_remaining": len(remaining), "projected_month_end": _r(mtd + rem_point), "low80": _r(mtd + rem_low), "high80": _r(mtd + rem_high),
            "simple_run_rate": _r(run_rate), "prior_month_full": _r(pm_full), "projected_vs_prior_month_pct": _pct(mtd + rem_point, pm_full),
            "monthly_target": _r(sum(float(b.daily_target) for b in branches if b.daily_target) * days_in_month) if any(b.daily_target for b in branches) else None,
        }
        if metrics["month_projection"]["monthly_target"]:
            metrics["month_projection"]["projected_target_attainment_pct"] = _r((mtd + rem_point) / metrics["month_projection"]["monthly_target"] * 100, 1)
        next7 = sum(p["point"] for p in fc["forecast"][:7])
        metrics["forecast"]["next_7_days_point"] = _r(next7)
        metrics["forecast"]["next_7_days_vs_last_7_pct"] = _pct(next7, last7)
    return metrics


def compact_for_llm(m: dict[str, Any]) -> dict[str, Any]:
    """Trim the payload sent to the model: drop long series, keep the figures an analyst would quote."""
    fc = m.get("forecast", {})
    return {
        **{k: m[k] for k in ("as_of", "window_days", "window_start", "currency", "scope", "branches_in_scope", "submissions_in_window")},
        "headline": m.get("headline"), "periods": m.get("periods"), "branches": m.get("branches"), "concentration": m.get("concentration"),
        "mix": m.get("mix"), "fx": m.get("fx"), "anomalies": m.get("anomalies", [])[:10], "compliance": m.get("compliance"), "integrity": m.get("integrity"),
        "forecast": {k: fc.get(k) for k in ("ok", "method", "training_days", "trend_pct_per_week", "seasonal_index", "next_7_days_point", "next_7_days_vs_last_7_pct", "horizon_days")} | {
            "backtest": {k: v for k, v in (fc.get("backtest") or {}).items() if k != "points"},
            "first_7_days": (fc.get("forecast") or [])[:7],
        },
        "month_projection": m.get("month_projection"), "data_quality": m.get("data_quality"),
    }
