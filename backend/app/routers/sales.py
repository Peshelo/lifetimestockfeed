"""Branch point of sale: catalogue with live stock, customers, sales, voids and unmet-demand (stock-out) log."""
from datetime import date, timedelta
from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session, joinedload, selectinload

from ..database import get_db
from ..deps import client_ip, get_current_user
from ..inventory_logic import customer_out, in_transit, price_in, product_out, record_sale, record_stockout, sale_out, stock_snapshot, void_sale
from ..models import HQ_ROLES, Branch, Customer, CustomerType, Product, Role, Sale, SaleLine, SaleStatus, StockoutLog, User
from ..schemas import BranchOut
from ..schemas_inventory import CustomerIn, CustomerPatch, SaleIn, StockoutIn, VoidIn
from ..services import CENT, audit, latest_rates, load_config, notify, publish, rate_for, today_local, utcnow_aware
from ..supply_analytics import customer_history, customer_insights
from .pos import summarise

router = APIRouter(tags=["point of sale"])


def _selling_branch(db: Session, user: User, branch_id: int | None) -> Branch:
    if user.role == Role.management:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Management accounts are read-only")
    if user.role == Role.branch_user:
        b = db.get(Branch, user.branch_id) if user.branch_id else None
    else:
        if branch_id is None:
            raise HTTPException(400, "Choose the branch you are selling for")
        b = db.get(Branch, branch_id)
    if b is None or not b.active:
        raise HTTPException(404, "Branch not found or retired")
    return b


def _view_branch(db: Session, user: User, branch_id: int | None) -> Branch | None:
    if user.role not in HQ_ROLES:
        return db.get(Branch, user.branch_id) if user.branch_id else None
    return db.get(Branch, branch_id) if branch_id else None


# ---------------------------------------------------------------- catalogue
@router.get("/pos/catalog")
def catalog(branch_id: int | None = None, currency: str | None = None, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Products with on-hand stock at the branch and prices in every enabled currency at the rates in force today."""
    b = _view_branch(db, user, branch_id)
    if b is None:
        raise HTTPException(400, "Choose a branch")
    cfg = load_config(db)
    today = today_local()
    rates = {c: rate_for(db, c, today, cfg.reporting_currency) for c in cfg.currencies}
    products = db.scalars(select(Product).where(Product.active.is_(True)).order_by(Product.category, Product.name)).all()
    stock = stock_snapshot(db, location_ids=[b.id], product_ids=[p.id for p in products])
    transit = in_transit(db, b.id)
    rows = []
    for p in products:
        rows.append(product_out(p, {
            "on_hand": float(stock.get((p.id, b.id), 0)), "in_transit": float(transit.get((p.id, b.id), 0)),
            "prices": {c: str(price_in(p, c, r)) for c, r in rates.items() if r is not None},
        }))
    return {"branch": BranchOut.model_validate(b).model_dump(mode="json"), "reporting_currency": cfg.reporting_currency, "currencies": cfg.currencies, "channels": [c for c in cfg.channels if c != "Mixed"],
            "rates": latest_rates(db, cfg.reporting_currency, cfg.currencies, today), "categories": sorted({p.category for p in products}), "products": rows}


# ---------------------------------------------------------------- customers
def _customer_stats(db: Session, ids: list[int]) -> dict[int, dict]:
    if not ids:
        return {}
    rows = db.execute(
        select(Sale.customer_id, func.count(Sale.id), func.sum(Sale.total_reporting), func.max(Sale.business_date))
        .where(Sale.customer_id.in_(ids), Sale.status == SaleStatus.completed).group_by(Sale.customer_id)
    ).all()
    return {cid: {"purchases": int(n or 0), "lifetime_revenue": str(Decimal(t or 0).quantize(CENT)), "last_purchase": str(last) if last else None} for cid, n, t, last in rows}


@router.get("/customers")
def list_customers(q: str | None = None, customer_type: str | None = None, branch_id: int | None = None, limit: int = Query(default=50, ge=1, le=500), user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    stmt = select(Customer).options(joinedload(Customer.branch)).where(Customer.active.is_(True)).order_by(Customer.name)
    if q:
        like = f"%{q.strip()}%"
        stmt = stmt.where(or_(Customer.name.ilike(like), Customer.phone.ilike(like), Customer.reference_number.ilike(like), Customer.email.ilike(like)))
    if customer_type:
        stmt = stmt.where(Customer.customer_type == CustomerType(customer_type))
    if branch_id and user.role in HQ_ROLES:
        stmt = stmt.where(Customer.branch_id == branch_id)
    rows = db.scalars(stmt.limit(limit)).all()
    stats = _customer_stats(db, [c.id for c in rows])
    return [customer_out(c, stats.get(c.id, {"purchases": 0, "lifetime_revenue": "0.00", "last_purchase": None})) for c in rows]


@router.post("/customers", status_code=201)
def create_customer(body: CustomerIn, request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if user.role == Role.management:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Management accounts are read-only")
    if body.phone:
        dup = db.scalars(select(Customer).where(Customer.phone == body.phone.strip(), Customer.active.is_(True))).first()
        if dup:
            raise HTTPException(status.HTTP_409_CONFLICT, f"A customer with phone {body.phone} already exists: {dup.name}")
    c = Customer(**{**body.model_dump(), "name": body.name.strip(), "phone": body.phone.strip() if body.phone else None}, branch_id=user.branch_id, created_by_id=user.id)
    db.add(c)
    db.flush()
    audit(db, user, "customer.created", "customer", c.id, f"{c.customer_type.value.title()} customer {c.name} registered", branch_id=user.branch_id, ip=client_ip(request))
    db.commit()
    return customer_out(c, {"purchases": 0, "lifetime_revenue": "0.00", "last_purchase": None})


@router.get("/customers/insights")
def insights(branch_id: int | None = None, days: int = Query(default=90, ge=7, le=365), user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    scoped = user.branch_id if user.role not in HQ_ROLES else branch_id
    return customer_insights(db, today_local(), days, scoped)


@router.get("/customers/{customer_id}")
def get_customer(customer_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    c = db.get(Customer, customer_id)
    if not c:
        raise HTTPException(404, "Customer not found")
    hist = customer_history(db, c)
    if user.role not in HQ_ROLES:
        # branch users see the customer's history at their own branch only
        hist["recent_sales"] = [s for s in hist["recent_sales"] if s["branch"] == (user.branch.name if user.branch else None)]
    return customer_out(c, hist)


@router.patch("/customers/{customer_id}")
def update_customer(customer_id: int, body: CustomerPatch, request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if user.role == Role.management:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Management accounts are read-only")
    c = db.get(Customer, customer_id)
    if not c:
        raise HTTPException(404, "Customer not found")
    changes = body.model_dump(exclude_unset=True)
    for k, v in changes.items():
        setattr(c, k, v)
    audit(db, user, "customer.updated", "customer", c.id, f"Customer {c.name} updated", details={k: str(v) for k, v in changes.items()}, ip=client_ip(request))
    db.commit()
    return customer_out(c)


# ---------------------------------------------------------------- sales
@router.post("/sales", status_code=201)
def create_sale(body: SaleIn, request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    b = _selling_branch(db, user, body.branch_id)
    cfg = load_config(db)
    customer = None
    if body.customer_id:
        customer = db.get(Customer, body.customer_id)
        if not customer:
            raise HTTPException(404, "Customer not found")
    elif body.new_customer:
        nc = body.new_customer
        existing = db.scalars(select(Customer).where(Customer.phone == nc.phone.strip())).first() if nc.phone else None
        customer = existing or Customer(**{**nc.model_dump(), "name": nc.name.strip(), "phone": nc.phone.strip() if nc.phone else None}, branch_id=b.id, created_by_id=user.id)
        if not existing:
            db.add(customer)
            db.flush()
            audit(db, user, "customer.created", "customer", customer.id, f"{customer.customer_type.value.title()} customer {customer.name} registered at the till", branch_id=b.id, ip=client_ip(request))
    sale = record_sale(db, user, b, cfg, currency=body.currency, payment_channel=body.payment_channel, lines=[l.model_dump() for l in body.lines], customer=customer, discount=body.discount,
                       payment_reference=body.payment_reference, note=body.note, terminal_id=body.terminal_id or "BRMS-POS")
    audit(db, user, "sale.created", "sale", sale.id, f"{b.name} sale {sale.receipt_no}: {sale.currency} {sale.total:,.2f} ({cfg.reporting_currency} {sale.total_reporting:,.2f}) by {sale.payment_channel}{' to ' + customer.name if customer else ''}",
          details={"lines": len(sale.lines), "customer_id": customer.id if customer else None}, branch_id=b.id, ip=client_ip(request))
    db.commit()
    db.refresh(sale)
    out = sale_out(sale)
    summary = summarise(db, b, sale.business_date)
    publish("sale.created", {"sale": out, "summary": summary.model_dump(mode="json")}, branch_id=b.id)
    publish("pos.transaction", {"branch": BranchOut.model_validate(b).model_dump(mode="json"), "summary": summary.model_dump(mode="json"), "sale_id": sale.id}, branch_id=b.id)
    publish("stock.updated", {"branch_id": b.id, "product_ids": [l.product_id for l in sale.lines], "reason": "sale"}, branch_id=b.id)
    # low-stock alert after the sale
    levels = stock_snapshot(db, [b.id], [l.product_id for l in sale.lines])
    low = [l for l in sale.lines if float(levels.get((l.product_id, b.id), 0)) <= float(l.product.min_stock or 0)]
    for l in low:
        notify(db, "stock", f"{l.product_name} is at or below minimum at {b.name}", f"{float(levels.get((l.product_id, b.id), 0)):g} {l.product.unit}(s) left. Consider a dispatch from Head Office.", for_head_office=True, branch_id=b.id)
    if low:
        db.commit()
    return out


@router.get("/sales")
def list_sales(branch_id: int | None = None, business_date: date | None = None, date_from: date | None = None, date_to: date | None = None, customer_id: int | None = None, status_filter: str | None = Query(default=None, alias="status"), limit: int = Query(default=50, ge=1, le=500), user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    stmt = select(Sale).options(joinedload(Sale.branch), joinedload(Sale.customer), selectinload(Sale.lines)).order_by(Sale.occurred_at.desc())
    if user.role not in HQ_ROLES:
        stmt = stmt.where(Sale.branch_id == user.branch_id)
    elif branch_id:
        stmt = stmt.where(Sale.branch_id == branch_id)
    if business_date:
        stmt = stmt.where(Sale.business_date == business_date)
    if date_from:
        stmt = stmt.where(Sale.business_date >= date_from)
    if date_to:
        stmt = stmt.where(Sale.business_date <= date_to)
    if customer_id:
        stmt = stmt.where(Sale.customer_id == customer_id)
    if status_filter:
        stmt = stmt.where(Sale.status == SaleStatus(status_filter))
    return [sale_out(s) for s in db.scalars(stmt.limit(limit)).unique().all()]


@router.get("/sales/today")
def today_summary(branch_id: int | None = None, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Live till summary for the point-of-sale screen: counts, revenue by category, top products, payment split."""
    b = _view_branch(db, user, branch_id)
    if b is None:
        raise HTTPException(400, "Choose a branch")
    today = today_local()
    cfg = load_config(db)
    sales = db.scalars(select(Sale).options(selectinload(Sale.lines), joinedload(Sale.customer)).where(Sale.branch_id == b.id, Sale.business_date == today)).unique().all()
    done = [s for s in sales if s.status == SaleStatus.completed]
    by_cat: dict[str, Decimal] = {}
    by_prod: dict[str, dict] = {}
    by_channel: dict[str, Decimal] = {}
    for s in done:
        by_channel[s.payment_channel] = by_channel.get(s.payment_channel, Decimal("0")) + Decimal(s.total_reporting)
        for l in s.lines:
            by_cat[l.revenue_category] = by_cat.get(l.revenue_category, Decimal("0")) + Decimal(l.line_total_reporting)
            bp = by_prod.setdefault(l.product_name, {"product": l.product_name, "units": Decimal("0"), "revenue": Decimal("0")})
            bp["units"] += Decimal(l.quantity)
            bp["revenue"] += Decimal(l.line_total_reporting)
    stockouts = db.scalars(select(StockoutLog).options(joinedload(StockoutLog.product)).where(StockoutLog.branch_id == b.id, StockoutLog.business_date == today)).all()
    total = sum((Decimal(s.total_reporting) for s in done), Decimal("0"))
    return {
        "branch": BranchOut.model_validate(b).model_dump(mode="json"), "business_date": str(today), "currency": cfg.reporting_currency, "sales": len(done), "voided": len(sales) - len(done),
        "total_reporting": str(total.quantize(CENT)), "margin_reporting": str(sum((Decimal(s.total_reporting) - Decimal(s.cost_reporting) for s in done), Decimal("0")).quantize(CENT)),
        "units": str(sum((Decimal(l.quantity) for s in done for l in s.lines), Decimal("0"))), "customers_identified": sum(1 for s in done if s.customer_id), "companies": sum(1 for s in done if s.customer and s.customer.customer_type == CustomerType.company),
        "target": str(b.daily_target) if b.daily_target else None, "attainment_pct": round(float(total / Decimal(b.daily_target) * 100), 1) if b.daily_target else None,
        "by_category": [{"category": k, "revenue": str(v.quantize(CENT))} for k, v in sorted(by_cat.items(), key=lambda kv: -kv[1])],
        "by_channel": [{"channel": k, "revenue": str(v.quantize(CENT))} for k, v in sorted(by_channel.items(), key=lambda kv: -kv[1])],
        "top_products": sorted([{"product": v["product"], "units": str(v["units"]), "revenue": str(v["revenue"].quantize(CENT))} for v in by_prod.values()], key=lambda r: -Decimal(r["revenue"]))[:6],
        "stockouts_today": [{"product": s.product.name, "quantity": str(s.quantity_requested), "at": s.at.isoformat()} for s in stockouts],
        "pos": summarise(db, b, today).model_dump(mode="json") if b.pos_enabled else None,
    }


@router.get("/sales/{sale_id}")
def get_sale(sale_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    s = db.get(Sale, sale_id)
    if not s or (user.role not in HQ_ROLES and s.branch_id != user.branch_id):
        raise HTTPException(404, "Sale not found")
    return sale_out(s)


@router.post("/sales/{sale_id}/void")
def void(sale_id: int, body: VoidIn, request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    s = db.get(Sale, sale_id)
    if not s or (user.role not in HQ_ROLES and s.branch_id != user.branch_id):
        raise HTTPException(404, "Sale not found")
    if user.role == Role.management:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Management accounts are read-only")
    if user.role == Role.branch_user and s.business_date != today_local():
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only today's sales can be voided at the branch; ask Head Office for earlier receipts")
    void_sale(db, user, s, body.reason)
    audit(db, user, "sale.voided", "sale", s.id, f"Receipt {s.receipt_no} voided ({s.currency} {s.total:,.2f}): {body.reason}", branch_id=s.branch_id, ip=client_ip(request))
    notify(db, "sale", f"Sale voided at {s.branch.name}", f"{s.receipt_no} for {s.currency} {s.total:,.2f}: {body.reason}", for_head_office=True, branch_id=s.branch_id)
    db.commit()
    db.refresh(s)
    out = sale_out(s)
    summary = summarise(db, s.branch, today_local())
    publish("sale.voided", {"sale": out, "summary": summary.model_dump(mode="json")}, branch_id=s.branch_id)
    publish("pos.transaction", {"branch": BranchOut.model_validate(s.branch).model_dump(mode="json"), "summary": summary.model_dump(mode="json"), "sale_id": s.id}, branch_id=s.branch_id)
    publish("stock.updated", {"branch_id": s.branch_id, "product_ids": [l.product_id for l in s.lines], "reason": "void"}, branch_id=s.branch_id)
    return out


# ---------------------------------------------------------------- unmet demand
@router.post("/stockouts", status_code=201)
def add_stockout(body: StockoutIn, request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    b = _selling_branch(db, user, body.branch_id)
    p = db.get(Product, body.product_id)
    if not p:
        raise HTTPException(404, "Product not found")
    customer = db.get(Customer, body.customer_id) if body.customer_id else None
    row = record_stockout(db, user, b, p, body.quantity_requested, customer=customer, note=body.note)
    db.flush()
    audit(db, user, "stock.stockout", "product", p.id, f"{b.name} could not supply {body.quantity_requested:g} {p.unit}(s) of {p.name}{' to ' + customer.name if customer else ''}", details={"quantity": str(body.quantity_requested)}, branch_id=b.id, ip=client_ip(request))
    notify(db, "stock", f"Unmet demand at {b.name}: {p.name}", f"{body.quantity_requested:g} {p.unit}(s) requested but out of stock{' (' + body.note + ')' if body.note else ''}.", for_head_office=True, branch_id=b.id)
    db.commit()
    publish("stock.stockout", {"branch_id": b.id, "branch": b.name, "product": p.name, "quantity": str(body.quantity_requested)}, branch_id=b.id)
    return {"id": row.id, "branch": b.name, "product": p.name, "quantity_requested": str(row.quantity_requested), "at": row.at.isoformat()}


@router.get("/stockouts")
def list_stockouts(branch_id: int | None = None, days: int = Query(default=28, ge=1, le=365), limit: int = Query(default=200, ge=1, le=1000), user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    start = today_local() - timedelta(days=days - 1)
    stmt = select(StockoutLog).options(joinedload(StockoutLog.product), joinedload(StockoutLog.branch), joinedload(StockoutLog.customer)).where(StockoutLog.business_date >= start).order_by(StockoutLog.at.desc())
    if user.role not in HQ_ROLES:
        stmt = stmt.where(StockoutLog.branch_id == user.branch_id)
    elif branch_id:
        stmt = stmt.where(StockoutLog.branch_id == branch_id)
    return [{"id": r.id, "at": r.at.isoformat(), "business_date": str(r.business_date), "branch_id": r.branch_id, "branch": r.branch.name, "product_id": r.product_id, "sku": r.product.sku, "product": r.product.name, "unit": r.product.unit,
             "quantity_requested": str(r.quantity_requested), "lost_revenue": str((Decimal(r.quantity_requested) * Decimal(r.product.price)).quantize(CENT)), "customer": r.customer.name if r.customer else None, "note": r.note, "resolved": r.resolved} for r in db.scalars(stmt.limit(limit)).all()]
