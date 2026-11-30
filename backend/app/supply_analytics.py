"""Supply-chain analytics: demand per branch and product, replenishment recommendations, product
performance by branch, stock-out analysis and customer insights.

Methods are deliberately classical and explainable:
  * demand        = sold units + unmet (stock-out) units, per branch, product and day
  * daily rate    = exponentially weighted mean of the last 28 days (recent days count more), with the
                    weekday profile of the branch applied to the short horizon
  * safety stock  = z(90%) * sigma(daily demand) * sqrt(lead time)        (classic reorder-point model)
  * target stock  = daily rate * (lead time + cover days) + safety stock
  * suggestion    = target - on hand - in transit, rounded up to whole units, never negative
  * status        = stock-out | shortage | watch | optimal | oversupply | dormant, from days of cover
"""
from __future__ import annotations

import math
from collections import defaultdict
from datetime import date, timedelta
from decimal import Decimal
from typing import Any

import numpy as np
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .inventory_logic import in_transit, stock_snapshot
from .models import HQ_LOCATION, Branch, Customer, CustomerType, Product, ProductionBatch, Sale, SaleLine, SaleStatus, StockoutLog, StockTransfer, StockTransferLine, TransferStatus

LEAD_TIME_DAYS = 3        # warehouse to branch
Z_90 = 1.2816
DEMAND_WINDOW = 28
OVERSUPPLY_DAYS = 35
SHORTAGE_DAYS = 7
WATCH_DAYS = 14


def _f(v: Any, nd: int = 2) -> float:
    return round(float(v or 0), nd)


# ---------------------------------------------------------------------------------- demand frame
def demand_matrix(db: Session, as_of: date, days: int = DEMAND_WINDOW, branch_id: int | None = None) -> tuple[dict[tuple[int, int], np.ndarray], dict[tuple[int, int], float]]:
    """Daily demand arrays per (branch, product) for the window ending as_of (inclusive), plus unmet units."""
    start = as_of - timedelta(days=days - 1)
    sold = db.execute(
        select(Sale.branch_id, SaleLine.product_id, Sale.business_date, func.sum(SaleLine.quantity))
        .join(Sale, Sale.id == SaleLine.sale_id)
        .where(Sale.status == SaleStatus.completed, Sale.business_date >= start, Sale.business_date <= as_of, *( [Sale.branch_id == branch_id] if branch_id else [] ))
        .group_by(Sale.branch_id, SaleLine.product_id, Sale.business_date)
    ).all()
    unmet = db.execute(
        select(StockoutLog.branch_id, StockoutLog.product_id, StockoutLog.business_date, func.sum(StockoutLog.quantity_requested))
        .where(StockoutLog.business_date >= start, StockoutLog.business_date <= as_of, *( [StockoutLog.branch_id == branch_id] if branch_id else [] ))
        .group_by(StockoutLog.branch_id, StockoutLog.product_id, StockoutLog.business_date)
    ).all()
    series: dict[tuple[int, int], np.ndarray] = defaultdict(lambda: np.zeros(days))
    lost: dict[tuple[int, int], float] = defaultdict(float)
    for bid, pid, d, q in sold:
        series[(bid, pid)][(d - start).days] += float(q or 0)
    for bid, pid, d, q in unmet:
        series[(bid, pid)][(d - start).days] += float(q or 0)
        lost[(bid, pid)] += float(q or 0)
    return series, lost


def _ewm_rate(y: np.ndarray, halflife: float = 10.0) -> float:
    n = len(y)
    if n == 0:
        return 0.0
    w = 0.5 ** (np.arange(n)[::-1] / halflife)
    return float(np.sum(w * y) / np.sum(w))


# ---------------------------------------------------------------------------------- replenishment
def replenishment_plan(db: Session, as_of: date, branch_id: int | None = None, horizon_days: int | None = None) -> dict[str, Any]:
    branches = db.scalars(select(Branch).where(Branch.active.is_(True), *( [Branch.id == branch_id] if branch_id else [] )).order_by(Branch.name)).all()
    products = db.scalars(select(Product).where(Product.active.is_(True)).order_by(Product.category, Product.name)).all()
    series, lost = demand_matrix(db, as_of, DEMAND_WINDOW, branch_id)
    stock = stock_snapshot(db)
    transit = in_transit(db, branch_id)
    rows: list[dict[str, Any]] = []
    hq_need: dict[int, float] = defaultdict(float)
    for b in branches:
        for p in products:
            y = series.get((b.id, p.id))
            if y is None:
                y = np.zeros(DEMAND_WINDOW)
            rate = _ewm_rate(y)
            recent = float(y[-14:].sum())
            prior = float(y[-28:-14].sum())
            trend = (recent - prior) / prior * 100 if prior > 0 else (100.0 if recent > 0 else 0.0)
            sigma = float(np.std(y[-14:])) if len(y) >= 14 else float(np.std(y))
            on_hand = float(stock.get((p.id, b.id), Decimal("0")))
            inbound = float(transit.get((p.id, b.id), Decimal("0")))
            cover_days = p.reorder_days_cover or 14
            safety = Z_90 * sigma * math.sqrt(LEAD_TIME_DAYS)
            target = rate * (LEAD_TIME_DAYS + cover_days) + safety
            suggested = max(0.0, math.ceil(target - on_hand - inbound))
            days_cover = (on_hand / rate) if rate > 0 else (999.0 if on_hand > 0 else 0.0)
            unmet = lost.get((b.id, p.id), 0.0)
            if rate <= 0.05 and on_hand <= 0:
                status = "none"          # product not stocked / not sold here
            elif rate <= 0.05 and on_hand > 0:
                status = "dormant"
            elif on_hand <= 0:
                status = "stockout"
            elif days_cover < SHORTAGE_DAYS:
                status = "shortage"
            elif days_cover < WATCH_DAYS:
                status = "watch"
            elif days_cover > OVERSUPPLY_DAYS and on_hand > float(p.min_stock) and on_hand > target * 1.2:
                status = "oversupply"
            else:
                status = "optimal"
            if status in ("shortage", "stockout", "watch") and suggested == 0:
                suggested = max(1.0, math.ceil(rate * cover_days - on_hand - inbound))
            if status == "none" and unmet == 0:
                continue
            excess = max(0.0, on_hand - target) if status == "oversupply" else 0.0
            rows.append({
                "branch_id": b.id, "branch": b.name, "code": b.code, "product_id": p.id, "sku": p.sku, "product": p.name, "category": p.category, "unit": p.unit,
                "daily_rate": _f(rate, 2), "demand_14d": _f(recent, 1), "trend_pct": _f(trend, 1), "sigma": _f(sigma, 2), "unmet_28d": _f(unmet, 1),
                "on_hand": _f(on_hand, 1), "in_transit": _f(inbound, 1), "days_cover": _f(min(days_cover, 999), 1), "safety_stock": _f(safety, 1), "target_stock": _f(target, 1),
                "suggested_dispatch": _f(suggested, 0), "excess_units": _f(excess, 0), "excess_value": _f(excess * float(p.cost), 2), "status": status,
                "lost_revenue_28d": _f(unmet * float(p.price), 2),
            })
            if suggested > 0:
                hq_need[p.id] += suggested
    # warehouse position against total suggested dispatches
    warehouse = []
    for p in products:
        hq = float(stock.get((p.id, HQ_LOCATION), Decimal("0")))
        need = hq_need.get(p.id, 0.0)
        network_rate = sum(_ewm_rate(series[(b.id, p.id)]) for b in branches if (b.id, p.id) in series)
        warehouse.append({
            "product_id": p.id, "sku": p.sku, "product": p.name, "category": p.category, "unit": p.unit, "hq_on_hand": _f(hq, 1), "suggested_dispatch_total": _f(need, 0),
            "shortfall": _f(max(0.0, need - hq), 0), "network_daily_rate": _f(network_rate, 2), "hq_days_cover": _f(min(hq / network_rate, 999) if network_rate > 0 else 999, 1),
            "production_needed_14d": _f(max(0.0, network_rate * 14 + need - hq), 0),
        })
    status_counts = defaultdict(int)
    for r in rows:
        status_counts[r["status"]] += 1
    rows.sort(key=lambda r: ({"stockout": 0, "shortage": 1, "watch": 2, "oversupply": 3, "optimal": 4, "dormant": 5, "none": 6}[r["status"]], -r["lost_revenue_28d"], r["branch"], r["product"]))
    return {
        "as_of": str(as_of), "window_days": DEMAND_WINDOW, "lead_time_days": LEAD_TIME_DAYS, "service_level": 0.90,
        "summary": {
            "lines": len(rows), **status_counts,
            "units_to_dispatch": _f(sum(r["suggested_dispatch"] for r in rows), 0), "excess_value": _f(sum(r["excess_value"] for r in rows), 2),
            "lost_revenue_28d": _f(sum(r["lost_revenue_28d"] for r in rows), 2),
            "branches_short": len({r["branch_id"] for r in rows if r["status"] in ("stockout", "shortage")}),
            "production_shortfall_skus": sum(1 for w in warehouse if w["shortfall"] > 0),
        },
        "rows": rows, "warehouse": warehouse,
        "by_branch": [
            {"branch_id": b.id, "branch": b.name, "code": b.code,
             "shortages": sum(1 for r in rows if r["branch_id"] == b.id and r["status"] in ("stockout", "shortage")),
             "oversupplied": sum(1 for r in rows if r["branch_id"] == b.id and r["status"] == "oversupply"),
             "units_to_dispatch": _f(sum(r["suggested_dispatch"] for r in rows if r["branch_id"] == b.id), 0),
             "lost_revenue_28d": _f(sum(r["lost_revenue_28d"] for r in rows if r["branch_id"] == b.id), 2),
             "stock_value": _f(sum(float(stock.get((p.id, b.id), 0)) * float(p.cost) for p in products), 2)}
            for b in branches
        ],
    }


# ---------------------------------------------------------------------------------- product performance
def product_performance(db: Session, as_of: date, days: int = 90, branch_id: int | None = None) -> dict[str, Any]:
    start = as_of - timedelta(days=days - 1)
    scope = [Sale.branch_id == branch_id] if branch_id else []
    rows = db.execute(
        select(Sale.branch_id, SaleLine.product_id, func.sum(SaleLine.quantity), func.sum(SaleLine.line_total_reporting), func.sum(SaleLine.unit_cost_reporting * SaleLine.quantity), func.count(func.distinct(Sale.id)))
        .join(Sale, Sale.id == SaleLine.sale_id)
        .where(Sale.status == SaleStatus.completed, Sale.business_date >= start, Sale.business_date <= as_of, *scope)
        .group_by(Sale.branch_id, SaleLine.product_id)
    ).all()
    branches = {b.id: b for b in db.scalars(select(Branch)).all()}
    products = {p.id: p for p in db.scalars(select(Product)).all()}
    by_product: dict[int, dict[str, float]] = defaultdict(lambda: {"units": 0.0, "revenue": 0.0, "cost": 0.0, "baskets": 0})
    by_branch: dict[int, dict[str, float]] = defaultdict(lambda: {"units": 0.0, "revenue": 0.0})
    cell: dict[tuple[int, int], dict[str, float]] = {}
    for bid, pid, units, rev, cost, baskets in rows:
        u, r, c = float(units or 0), float(rev or 0), float(cost or 0)
        by_product[pid]["units"] += u
        by_product[pid]["revenue"] += r
        by_product[pid]["cost"] += c
        by_product[pid]["baskets"] += int(baskets or 0)
        by_branch[bid]["units"] += u
        by_branch[bid]["revenue"] += r
        cell[(bid, pid)] = {"units": u, "revenue": r, "cost": c}
    total_rev = sum(v["revenue"] for v in by_product.values()) or 1.0
    products_out = []
    for pid, v in by_product.items():
        p = products.get(pid)
        if not p:
            continue
        margin = v["revenue"] - v["cost"]
        products_out.append({
            "product_id": pid, "sku": p.sku, "product": p.name, "category": p.category, "unit": p.unit, "units": _f(v["units"], 1), "revenue": _f(v["revenue"]), "share_pct": _f(v["revenue"] / total_rev * 100, 1),
            "margin": _f(margin), "margin_pct": _f(margin / v["revenue"] * 100 if v["revenue"] else 0, 1), "avg_price": _f(v["revenue"] / v["units"] if v["units"] else 0), "baskets": v["baskets"],
            "units_per_day": _f(v["units"] / days, 2),
        })
    products_out.sort(key=lambda r: -r["revenue"])
    # branch x product matrix with an affinity index: branch share of product / branch share of total revenue (1.0 = network average)
    matrix = []
    for (bid, pid), v in cell.items():
        b, p = branches.get(bid), products.get(pid)
        if not b or not p:
            continue
        branch_share = by_branch[bid]["revenue"] / total_rev if total_rev else 0
        prod_share = v["revenue"] / (by_product[pid]["revenue"] or 1)
        matrix.append({"branch_id": bid, "branch": b.name, "code": b.code, "product_id": pid, "sku": p.sku, "product": p.name, "category": p.category, "units": _f(v["units"], 1), "revenue": _f(v["revenue"]),
                       "share_of_branch_pct": _f(v["revenue"] / (by_branch[bid]["revenue"] or 1) * 100, 1), "share_of_product_pct": _f(prod_share * 100, 1), "affinity_index": _f(prod_share / branch_share if branch_share else 0, 2)})
    # leaders per product and per branch
    leaders = []
    for pid in by_product:
        cells = sorted([m for m in matrix if m["product_id"] == pid], key=lambda m: -m["units"])
        if cells:
            leaders.append({"product": cells[0]["product"], "sku": cells[0]["sku"], "leading_branch": cells[0]["branch"], "units": cells[0]["units"], "share_of_product_pct": cells[0]["share_of_product_pct"],
                            "strongest_affinity": max(cells, key=lambda m: m["affinity_index"])["branch"], "affinity_index": max(m["affinity_index"] for m in cells)})
    branch_top = []
    for bid, v in by_branch.items():
        cells = sorted([m for m in matrix if m["branch_id"] == bid], key=lambda m: -m["revenue"])[:3]
        branch_top.append({"branch_id": bid, "branch": branches[bid].name if bid in branches else str(bid), "revenue": _f(v["revenue"]), "units": _f(v["units"], 1), "top_products": [{"product": c["product"], "revenue": c["revenue"], "share_of_branch_pct": c["share_of_branch_pct"]} for c in cells]})
    branch_top.sort(key=lambda r: -r["revenue"])
    # category mix
    by_cat: dict[str, float] = defaultdict(float)
    for r in products_out:
        by_cat[r["category"]] += r["revenue"]
    # stock-outs
    so = db.execute(
        select(StockoutLog.branch_id, StockoutLog.product_id, func.count(StockoutLog.id), func.sum(StockoutLog.quantity_requested))
        .where(StockoutLog.business_date >= start, StockoutLog.business_date <= as_of, *( [StockoutLog.branch_id == branch_id] if branch_id else [] ))
        .group_by(StockoutLog.branch_id, StockoutLog.product_id)
    ).all()
    stockouts = sorted([
        {"branch_id": bid, "branch": branches[bid].name if bid in branches else str(bid), "product_id": pid, "product": products[pid].name if pid in products else str(pid), "events": int(n or 0), "units": _f(q, 1), "lost_revenue": _f(float(q or 0) * float(products[pid].price) if pid in products else 0)}
        for bid, pid, n, q in so
    ], key=lambda r: -r["lost_revenue"])
    # slow movers: products with stock somewhere but little sales
    stock = stock_snapshot(db)
    slow = []
    for p in products.values():
        if not p.active:
            continue
        units = by_product[p.id]["units"] if p.id in by_product else 0.0
        held = sum(float(q) for (pid, loc), q in stock.items() if pid == p.id and loc != HQ_LOCATION)
        if held > 0 and units / days < 0.2:
            slow.append({"product_id": p.id, "sku": p.sku, "product": p.name, "units_per_day": _f(units / days, 2), "branch_stock": _f(held, 1), "stock_value": _f(held * float(p.cost))})
    slow.sort(key=lambda r: -r["stock_value"])
    return {
        "as_of": str(as_of), "window_days": days, "total_revenue": _f(total_rev if by_product else 0), "total_units": _f(sum(v["units"] for v in by_product.values()), 1),
        "products": products_out, "matrix": matrix, "product_leaders": leaders, "branch_top": branch_top,
        "category_mix": [{"category": k, "revenue": _f(v), "share_pct": _f(v / total_rev * 100, 1)} for k, v in sorted(by_cat.items(), key=lambda kv: -kv[1])],
        "stockouts": stockouts, "lost_revenue": _f(sum(s["lost_revenue"] for s in stockouts)), "slow_movers": slow[:15],
    }


# ---------------------------------------------------------------------------------- customers
def customer_insights(db: Session, as_of: date, days: int = 90, branch_id: int | None = None) -> dict[str, Any]:
    start = as_of - timedelta(days=days - 1)
    scope = [Sale.branch_id == branch_id] if branch_id else []
    sales = db.execute(
        select(Sale.customer_id, Customer.customer_type, Customer.name, Sale.business_date, Sale.total_reporting, Sale.branch_id)
        .join(Customer, Customer.id == Sale.customer_id, isouter=True)
        .where(Sale.status == SaleStatus.completed, Sale.business_date >= start, Sale.business_date <= as_of, *scope)
    ).all()
    total = sum(float(r[4] or 0) for r in sales) or 1.0
    by_type: dict[str, dict[str, float]] = {"company": {"revenue": 0.0, "sales": 0, "customers": set()}, "individual": {"revenue": 0.0, "sales": 0, "customers": set()}, "walk_in": {"revenue": 0.0, "sales": 0, "customers": set()}}
    per_customer: dict[int, dict[str, Any]] = {}
    for cid, ctype, name, d, amt, bid in sales:
        key = ctype.value if isinstance(ctype, CustomerType) else (ctype or "walk_in")
        if cid is None:
            key = "walk_in"
        by_type[key]["revenue"] += float(amt or 0)
        by_type[key]["sales"] += 1
        if cid is not None:
            by_type[key]["customers"].add(cid)
            pc = per_customer.setdefault(cid, {"customer_id": cid, "name": name, "customer_type": key, "revenue": 0.0, "sales": 0, "dates": [], "branches": set()})
            pc["revenue"] += float(amt or 0)
            pc["sales"] += 1
            pc["dates"].append(d)
            pc["branches"].add(bid)
    segments = [{"segment": k, "revenue": _f(v["revenue"]), "share_pct": _f(v["revenue"] / total * 100, 1), "sales": v["sales"], "customers": len(v["customers"]), "avg_ticket": _f(v["revenue"] / v["sales"] if v["sales"] else 0)} for k, v in by_type.items()]
    customers = list(per_customer.values())
    repeat = [c for c in customers if c["sales"] >= 2]
    top = sorted(customers, key=lambda c: -c["revenue"])[:12]
    # at-risk regulars: 4+ purchases, median gap known, and silent for more than 2x their median gap (min 14 days)
    at_risk = []
    for c in customers:
        if c["sales"] < 4:
            continue
        ds = sorted(c["dates"])
        gaps = [(ds[i] - ds[i - 1]).days for i in range(1, len(ds))]
        med = float(np.median(gaps)) if gaps else 0
        silent = (as_of - ds[-1]).days
        if med > 0 and silent > max(14, 2 * med):
            at_risk.append({"customer_id": c["customer_id"], "name": c["name"], "customer_type": c["customer_type"], "purchases": c["sales"], "revenue": _f(c["revenue"]), "usual_gap_days": _f(med, 0), "days_silent": silent, "last_purchase": str(ds[-1])})
    at_risk.sort(key=lambda r: -r["revenue"])
    new_count = db.scalar(select(func.count(Customer.id)).where(Customer.created_at >= (as_of.replace(day=1)).isoformat(), *( [Customer.branch_id == branch_id] if branch_id else [] ))) or 0
    return {
        "as_of": str(as_of), "window_days": days, "total_revenue": _f(total if sales else 0), "sales": len(sales),
        "segments": segments, "identified_share_pct": _f((1 - by_type["walk_in"]["revenue"] / total) * 100, 1) if sales else 0,
        "repeat_rate_pct": _f(len(repeat) / len(customers) * 100 if customers else 0, 1), "active_customers": len(customers), "new_customers_this_month": int(new_count),
        "top_customers": [{"customer_id": c["customer_id"], "name": c["name"], "customer_type": c["customer_type"], "revenue": _f(c["revenue"]), "purchases": c["sales"], "share_pct": _f(c["revenue"] / total * 100, 1), "branches": len(c["branches"]), "last_purchase": str(max(c["dates"]))} for c in top],
        "at_risk": at_risk[:12],
    }


def customer_history(db: Session, customer: Customer, limit: int = 50) -> dict[str, Any]:
    sales = db.scalars(select(Sale).where(Sale.customer_id == customer.id).order_by(Sale.occurred_at.desc()).limit(limit)).all()
    prod = db.execute(
        select(SaleLine.product_name, func.sum(SaleLine.quantity), func.sum(SaleLine.line_total_reporting))
        .join(Sale, Sale.id == SaleLine.sale_id).where(Sale.customer_id == customer.id, Sale.status == SaleStatus.completed)
        .group_by(SaleLine.product_name).order_by(func.sum(SaleLine.line_total_reporting).desc())
    ).all()
    completed = [s for s in sales if s.status == SaleStatus.completed]
    total = sum(float(s.total_reporting) for s in completed)
    dates = sorted({s.business_date for s in completed})
    gaps = [(dates[i] - dates[i - 1]).days for i in range(1, len(dates))]
    return {
        "purchases": len(completed), "lifetime_revenue": _f(total), "avg_ticket": _f(total / len(completed) if completed else 0),
        "first_purchase": str(dates[0]) if dates else None, "last_purchase": str(dates[-1]) if dates else None, "usual_gap_days": _f(float(np.median(gaps)), 0) if gaps else None,
        "favourite_products": [{"product": n, "units": _f(u, 1), "revenue": _f(r)} for n, u, r in prod[:6]],
        "recent_sales": [{"id": s.id, "receipt_no": s.receipt_no, "business_date": str(s.business_date), "branch": s.branch.name if s.branch else None, "total": str(s.total), "currency": s.currency, "total_reporting": str(s.total_reporting), "status": s.status.value, "items": ", ".join(f"{Decimal(l.quantity):g}× {l.product_name}" for l in s.lines)} for s in sales[:limit]],
    }


def inventory_overview(db: Session, as_of: date, branch_id: int | None = None) -> dict[str, Any]:
    """KPIs and the stock matrix for the inventory page."""
    products = db.scalars(select(Product).where(Product.active.is_(True)).order_by(Product.category, Product.name)).all()
    branches = db.scalars(select(Branch).where(Branch.active.is_(True), *( [Branch.id == branch_id] if branch_id else [] )).order_by(Branch.name)).all()
    stock = stock_snapshot(db)
    plan = replenishment_plan(db, as_of, branch_id)
    status_by = {(r["branch_id"], r["product_id"]): r for r in plan["rows"]}
    matrix = []
    for p in products:
        row = {"product_id": p.id, "sku": p.sku, "product": p.name, "category": p.category, "unit": p.unit, "price": str(p.price), "cost": str(p.cost), "hq": _f(stock.get((p.id, HQ_LOCATION), 0), 1), "branches": {}}
        for b in branches:
            r = status_by.get((b.id, p.id))
            row["branches"][str(b.id)] = {"on_hand": _f(stock.get((p.id, b.id), 0), 1), "days_cover": r["days_cover"] if r else None, "status": r["status"] if r else ("none" if not stock.get((p.id, b.id)) else "optimal"), "suggested": r["suggested_dispatch"] if r else 0, "in_transit": r["in_transit"] if r else 0}
        matrix.append(row)
    branch_value = sum(float(q) * float(next((p.cost for p in products if p.id == pid), 0)) for (pid, loc), q in stock.items() if loc != HQ_LOCATION and (branch_id is None or loc == branch_id))
    hq_value = sum(float(q) * float(next((p.cost for p in products if p.id == pid), 0)) for (pid, loc), q in stock.items() if loc == HQ_LOCATION)
    pending = db.scalar(select(func.count(StockTransfer.id)).where(StockTransfer.status == TransferStatus.dispatched, *( [StockTransfer.branch_id == branch_id] if branch_id else [] ))) or 0
    week_ago = as_of - timedelta(days=6)
    so_week = db.scalar(select(func.count(StockoutLog.id)).where(StockoutLog.business_date >= week_ago, StockoutLog.business_date <= as_of, *( [StockoutLog.branch_id == branch_id] if branch_id else [] ))) or 0
    return {
        "as_of": str(as_of), "branches": [{"id": b.id, "code": b.code, "name": b.name} for b in branches], "products": len(products), "matrix": matrix,
        "kpis": {"skus": len(products), "branch_stock_value": _f(branch_value), "hq_stock_value": _f(hq_value), "transfers_in_transit": int(pending), "stockouts_7d": int(so_week), **plan["summary"]},
        "plan_by_branch": plan["by_branch"], "warehouse": plan["warehouse"],
    }


def feed_flow(db: Session, date_from: date, date_to: date, branch_id: int | None = None) -> dict[str, Any]:
    """Movement of feed through the business for a period: produced, bought, distributed to branches, sold."""
    products = {p.id: p for p in db.scalars(select(Product)).all()}
    intake = db.execute(select(ProductionBatch.product_id, ProductionBatch.source, func.sum(ProductionBatch.quantity), func.sum(ProductionBatch.quantity * func.coalesce(ProductionBatch.unit_cost, 0)))
                        .where(ProductionBatch.produced_on >= date_from, ProductionBatch.produced_on <= date_to).group_by(ProductionBatch.product_id, ProductionBatch.source)).all()
    dist_scope = [StockTransfer.branch_id == branch_id] if branch_id else []
    distributed = db.execute(select(StockTransferLine.product_id, func.sum(func.coalesce(StockTransferLine.quantity_received, StockTransferLine.quantity)))
                             .join(StockTransfer, StockTransfer.id == StockTransferLine.transfer_id)
                             .where(StockTransfer.status != TransferStatus.cancelled, func.date(StockTransfer.dispatched_at) >= date_from, func.date(StockTransfer.dispatched_at) <= date_to, *dist_scope)
                             .group_by(StockTransferLine.product_id)).all()
    sold_scope = [Sale.branch_id == branch_id] if branch_id else []
    sold = db.execute(select(SaleLine.product_id, func.sum(SaleLine.quantity), func.sum(SaleLine.line_total_reporting)).join(Sale, Sale.id == SaleLine.sale_id)
                      .where(Sale.status == SaleStatus.completed, Sale.business_date >= date_from, Sale.business_date <= date_to, *sold_scope).group_by(SaleLine.product_id)).all()
    by_product: dict[int, dict[str, float]] = defaultdict(lambda: {"produced": 0.0, "bought": 0.0, "bought_value": 0.0, "distributed": 0.0, "sold": 0.0, "sold_value": 0.0})
    for pid, src, q, v in intake:
        by_product[pid]["bought" if src == "bought" else "produced"] += float(q or 0)
        if src == "bought":
            by_product[pid]["bought_value"] += float(v or 0)
    for pid, q in distributed:
        by_product[pid]["distributed"] += float(q or 0)
    for pid, q, v in sold:
        by_product[pid]["sold"] += float(q or 0)
        by_product[pid]["sold_value"] += float(v or 0)
    by_category: dict[str, dict[str, float]] = defaultdict(lambda: {"produced": 0.0, "bought": 0.0, "distributed": 0.0, "sold": 0.0})
    rows = []
    for pid, v in by_product.items():
        p = products.get(pid)
        if not p:
            continue
        for k in ("produced", "bought", "distributed", "sold"):
            by_category[p.category][k] += v[k]
        rows.append({"product_id": pid, "product": p.name, "sku": p.sku, "category": p.category, "unit": p.unit, "sourcing": p.sourcing, **{k: _f(x, 1) for k, x in v.items()}})
    rows.sort(key=lambda r: -(r["sold"] + r["distributed"]))

    def _tot(subset):
        t = {k: _f(sum(r[k] for r in subset), 1) for k in ("produced", "bought", "distributed", "sold", "sold_value", "bought_value")}
        return {**t, "intake": _f(t["produced"] + t["bought"], 1), "bought_share_pct": _f(t["bought"] / (t["produced"] + t["bought"]) * 100 if (t["produced"] + t["bought"]) else 0, 1)}

    is_feed = lambda r: "feed" in r["category"].lower()  # noqa: E731  (bags of feed; chicks, medicines and equipment are counted separately)
    return {
        "date_from": str(date_from), "date_to": str(date_to), "branch_id": branch_id,
        "totals": _tot([r for r in rows if is_feed(r)]), "totals_other": _tot([r for r in rows if not is_feed(r)]), "totals_all": _tot(rows),
        "by_category": [{"category": k, "is_feed": "feed" in k.lower(), **{x: _f(y, 1) for x, y in v.items()}} for k, v in sorted(by_category.items(), key=lambda kv: -(kv[1]["sold"] + kv[1]["distributed"]))],
        "by_product": rows,
        "sourcing_mix": {"produced_skus": sum(1 for p in products.values() if p.active and p.sourcing == "produced"), "bought_skus": sum(1 for p in products.values() if p.active and p.sourcing == "bought")},
    }
