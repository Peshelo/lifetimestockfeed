"""Quotations: priced offers prepared at the till, convertible to sales, analysed as a demand signal."""
from collections import defaultdict
from datetime import date, timedelta
from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import Response
from sqlalchemy import func, select
from sqlalchemy.orm import Session, joinedload, selectinload

from ..database import get_db
from ..deps import client_ip, get_current_user
from ..documents import quotation_pdf, receipt_pdf
from ..inventory_logic import price_in, record_sale, sale_out, stock_snapshot
from ..models import HQ_ROLES, Branch, Customer, CustomerType, Product, Quotation, QuotationLine, QuotationStatus, Role, Sale, User
from ..schemas import BranchOut
from ..schemas_inventory import QuotationIn, QuoteOutcomeIn, QuoteConvertIn
from ..services import CENT, audit, convert, load_config, notify, publish, rate_for, today_local, utcnow_aware
from .pos import summarise

router = APIRouter(tags=["quotations"])


def _letterhead(db: Session) -> dict:
    from .reports import letterhead

    return letterhead(db)


def _selling_branch(db: Session, user: User, branch_id: int | None) -> Branch:
    if user.role == Role.management:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Management accounts are read-only")
    b = db.get(Branch, user.branch_id) if user.role == Role.branch_user else (db.get(Branch, branch_id) if branch_id else None)
    if b is None or not b.active:
        raise HTTPException(400 if user.role != Role.branch_user else 404, "Choose an active branch")
    return b


def quote_out(q: Quotation) -> dict:
    return {
        "id": q.id, "quote_no": q.quote_no, "branch_id": q.branch_id, "branch": {"id": q.branch.id, "code": q.branch.code, "name": q.branch.name} if q.branch else None, "business_date": str(q.business_date),
        "created_at": q.created_at.isoformat() if q.created_at else None, "prepared_by": q.prepared_by, "customer": {"id": q.customer.id, "name": q.customer.name, "customer_type": q.customer.customer_type.value, "phone": q.customer.phone} if q.customer else None,
        "customer_name": q.customer.name if q.customer else q.customer_name, "customer_phone": q.customer.phone if q.customer else q.customer_phone, "currency": q.currency, "fx_rate": str(q.fx_rate), "subtotal": str(q.subtotal), "discount": str(q.discount), "total": str(q.total), "total_reporting": str(q.total_reporting),
        "valid_until": str(q.valid_until) if q.valid_until else None, "status": q.status.value, "note": q.note, "outcome_reason": q.outcome_reason, "stock_short": q.stock_short, "converted_sale_id": q.converted_sale_id, "closed_at": q.closed_at.isoformat() if q.closed_at else None,
        "lines": [{"product_id": l.product_id, "sku": l.sku, "name": l.product_name, "quantity": str(l.quantity), "unit_price": str(l.unit_price), "line_total": str(l.line_total), "on_hand_at_quote": str(l.on_hand_at_quote) if l.on_hand_at_quote is not None else None} for l in q.lines],
        "pdf": f"/api/quotations/{q.id}/pdf",
    }


def _next_quote_no(db: Session, b: Branch, d: date) -> str:
    n = db.scalar(select(func.count(Quotation.id)).where(Quotation.branch_id == b.id, Quotation.business_date == d)) or 0
    return f"Q-{b.code}-{d:%y%m%d}-{n + 1:03d}"


# ---------------------------------------------------------------- create / list / read
@router.post("/quotations", status_code=201)
def create_quotation(body: QuotationIn, request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    b = _selling_branch(db, user, body.branch_id)
    cfg = load_config(db)
    if body.currency not in cfg.currencies:
        raise HTTPException(400, f"Currency {body.currency} is not enabled")
    today = today_local()
    fx = rate_for(db, body.currency, today, cfg.reporting_currency)
    if fx is None:
        raise HTTPException(400, f"No {body.currency} rate captured for today")
    customer = db.get(Customer, body.customer_id) if body.customer_id else None
    if body.customer_id and not customer:
        raise HTTPException(404, "Customer not found")
    products = {p.id: p for p in db.scalars(select(Product).where(Product.id.in_([l.product_id for l in body.lines]))).all()}
    stock = stock_snapshot(db, [b.id], list(products))
    q = Quotation(quote_no=_next_quote_no(db, b, today), branch_id=b.id, business_date=today, created_by_id=user.id, prepared_by=user.full_name, customer_id=customer.id if customer else None,
                  customer_name=None if customer else (body.customer_name or None), customer_phone=None if customer else (body.customer_phone or None), currency=body.currency, fx_rate=fx,
                  valid_until=body.valid_until or (today + timedelta(days=7)), note=body.note)
    db.add(q)
    db.flush()
    subtotal = Decimal("0")
    short = False
    for l in body.lines:
        p = products.get(l.product_id)
        if not p or not p.active:
            raise HTTPException(404, f"Product {l.product_id} not found")
        unit = Decimal(str(l.unit_price)).quantize(CENT) if l.unit_price is not None else price_in(p, body.currency, fx)
        total = (unit * l.quantity).quantize(CENT)
        on_hand = stock.get((p.id, b.id), Decimal("0"))
        if on_hand < l.quantity:
            short = True
        db.add(QuotationLine(quotation_id=q.id, product_id=p.id, sku=p.sku, product_name=p.name, quantity=l.quantity, unit_price=unit, line_total=total, line_total_reporting=convert(total, fx), on_hand_at_quote=on_hand))
        subtotal += total
    disc = Decimal(str(body.discount or 0)).quantize(CENT)
    if disc < 0 or disc > subtotal:
        raise HTTPException(400, "Discount must be between 0 and the subtotal")
    q.subtotal, q.discount, q.total, q.total_reporting, q.stock_short = subtotal, disc, (subtotal - disc).quantize(CENT), convert(subtotal - disc, fx), short
    audit(db, user, "quotation.created", "quotation", q.id, f"{b.name} quotation {q.quote_no}: {q.currency} {q.total:,.2f} for {customer.name if customer else (body.customer_name or 'walk-in customer')}{' (stock short)' if short else ''}", branch_id=b.id, ip=client_ip(request))
    db.commit()
    db.refresh(q)
    out = quote_out(q)
    publish("quotation.created", {"quotation": out}, branch_id=b.id)
    return out


@router.get("/quotations")
def list_quotations(branch_id: int | None = None, status_filter: str | None = Query(default=None, alias="status"), date_from: date | None = None, date_to: date | None = None, customer_id: int | None = None, limit: int = Query(default=50, ge=1, le=500), user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    stmt = select(Quotation).options(joinedload(Quotation.branch), joinedload(Quotation.customer), selectinload(Quotation.lines)).order_by(Quotation.created_at.desc())
    if user.role not in HQ_ROLES:
        stmt = stmt.where(Quotation.branch_id == user.branch_id)
    elif branch_id:
        stmt = stmt.where(Quotation.branch_id == branch_id)
    if status_filter:
        stmt = stmt.where(Quotation.status == QuotationStatus(status_filter))
    if date_from:
        stmt = stmt.where(Quotation.business_date >= date_from)
    if date_to:
        stmt = stmt.where(Quotation.business_date <= date_to)
    if customer_id:
        stmt = stmt.where(Quotation.customer_id == customer_id)
    return [quote_out(q) for q in db.scalars(stmt.limit(limit)).unique().all()]


def _analytics(db: Session, as_of: date, days: int, branch_id: int | None) -> dict:
    start = as_of - timedelta(days=days - 1)
    scope = [Quotation.branch_id == branch_id] if branch_id else []
    quotes = db.scalars(select(Quotation).options(selectinload(Quotation.lines), joinedload(Quotation.customer), joinedload(Quotation.branch)).where(Quotation.business_date >= start, Quotation.business_date <= as_of, *scope)).unique().all()
    n = len(quotes)
    conv = [q for q in quotes if q.status == QuotationStatus.converted]
    declined = [q for q in quotes if q.status == QuotationStatus.declined]
    open_ = [q for q in quotes if q.status == QuotationStatus.open]
    by_product: dict[int, dict] = {}
    by_branch: dict[int, dict] = defaultdict(lambda: {"quotes": 0, "converted": 0, "value": 0.0, "won_value": 0.0, "stock_short": 0})
    reasons = defaultdict(int)
    by_type = defaultdict(lambda: {"quotes": 0, "converted": 0, "value": 0.0})
    for q in quotes:
        bb = by_branch[q.branch_id]
        bb["branch"] = q.branch.name
        bb["quotes"] += 1
        bb["value"] += float(q.total_reporting)
        if q.status == QuotationStatus.converted:
            bb["converted"] += 1
            bb["won_value"] += float(q.total_reporting)
        if q.stock_short:
            bb["stock_short"] += 1
        if q.outcome_reason:
            reasons[q.outcome_reason] += 1
        seg = q.customer.customer_type.value if q.customer else ("named" if q.customer_name else "walk_in")
        by_type[seg]["quotes"] += 1
        by_type[seg]["value"] += float(q.total_reporting)
        if q.status == QuotationStatus.converted:
            by_type[seg]["converted"] += 1
        for l in q.lines:
            bp = by_product.setdefault(l.product_id, {"product_id": l.product_id, "product": l.product_name, "sku": l.sku, "quotes": 0, "units_quoted": 0.0, "units_won": 0.0, "value_quoted": 0.0, "value_won": 0.0, "short_quotes": 0})
            bp["quotes"] += 1
            bp["units_quoted"] += float(l.quantity)
            bp["value_quoted"] += float(l.line_total_reporting)
            if q.status == QuotationStatus.converted:
                bp["units_won"] += float(l.quantity)
                bp["value_won"] += float(l.line_total_reporting)
            if l.on_hand_at_quote is not None and Decimal(l.on_hand_at_quote) < Decimal(l.quantity):
                bp["short_quotes"] += 1
    products = sorted(by_product.values(), key=lambda r: -r["value_quoted"])
    for r in products:
        r["conversion_pct"] = round(r["units_won"] / r["units_quoted"] * 100, 1) if r["units_quoted"] else 0.0
        r["unconverted_units"] = round(r["units_quoted"] - r["units_won"], 1)
        for k in ("units_quoted", "units_won", "value_quoted", "value_won"):
            r[k] = round(r[k], 2)
    total_value = sum(float(q.total_reporting) for q in quotes)
    return {
        "as_of": str(as_of), "window_days": days, "quotes": n, "converted": len(conv), "declined": len(declined), "open": len(open_), "expired": n - len(conv) - len(declined) - len(open_),
        "conversion_pct": round(len(conv) / n * 100, 1) if n else 0.0, "value_quoted": round(total_value, 2), "value_won": round(sum(float(q.total_reporting) for q in conv), 2),
        "value_lost_stock": round(sum(float(q.total_reporting) for q in quotes if q.stock_short and q.status != QuotationStatus.converted), 2),
        "avg_quote": round(total_value / n, 2) if n else 0.0, "products": products[:30], "by_branch": sorted(by_branch.values(), key=lambda r: -r["value"]),
        "decline_reasons": sorted(({"reason": k, "count": v} for k, v in reasons.items()), key=lambda r: -r["count"]), "by_customer_type": [{"segment": k, **v} for k, v in by_type.items()],
        "most_requested_not_bought": sorted([r for r in products if r["unconverted_units"] > 0], key=lambda r: -r["unconverted_units"])[:10],
    }


@router.get("/quotations/analytics")
def quotation_analytics(branch_id: int | None = None, days: int = Query(default=90, ge=7, le=365), user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    scoped = user.branch_id if user.role not in HQ_ROLES else branch_id
    return _analytics(db, today_local(), days, scoped)


@router.get("/quotations/{quote_id}")
def get_quotation(quote_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    q = db.get(Quotation, quote_id)
    if not q or (user.role not in HQ_ROLES and q.branch_id != user.branch_id):
        raise HTTPException(404, "Quotation not found")
    return quote_out(q)


@router.get("/quotations/{quote_id}/pdf")
def quotation_document(quote_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    q = db.get(Quotation, quote_id)
    if not q or (user.role not in HQ_ROLES and q.branch_id != user.branch_id):
        raise HTTPException(404, "Quotation not found")
    cfg = load_config(db)
    data = quotation_pdf(q, _letterhead(db), reporting=cfg.reporting_currency, prepared_by=user.full_name)
    return Response(content=data, media_type="application/pdf", headers={"Content-Disposition": f'inline; filename="{q.quote_no}.pdf"'})


@router.post("/quotations/{quote_id}/convert")
def convert_quotation(quote_id: int, body: QuoteConvertIn, request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    q = db.get(Quotation, quote_id)
    if not q or (user.role not in HQ_ROLES and q.branch_id != user.branch_id):
        raise HTTPException(404, "Quotation not found")
    if q.status != QuotationStatus.open:
        raise HTTPException(409, f"Quotation is already {q.status.value}")
    b = _selling_branch(db, user, q.branch_id)
    cfg = load_config(db)
    customer = q.customer
    if customer is None and body.register_customer and q.customer_name:
        customer = Customer(customer_type=CustomerType(body.customer_type or "individual"), name=q.customer_name, phone=q.customer_phone, branch_id=b.id, created_by_id=user.id)
        db.add(customer)
        db.flush()
    lines = [{"product_id": l.product_id, "quantity": Decimal(l.quantity), "unit_price": Decimal(l.unit_price)} for l in q.lines]
    # today's rate may differ from the quote's; the quoted native prices are honoured
    sale = record_sale(db, user, b, cfg, currency=q.currency, payment_channel=body.payment_channel, lines=lines, customer=customer, discount=Decimal(q.discount), payment_reference=body.payment_reference, note=f"From quotation {q.quote_no}", terminal_id="BRMS-POS")
    q.status = QuotationStatus.converted
    q.converted_sale_id = sale.id
    q.closed_at = utcnow_aware()
    audit(db, user, "quotation.converted", "quotation", q.id, f"{q.quote_no} converted to sale {sale.receipt_no} ({sale.currency} {sale.total:,.2f})", branch_id=b.id, ip=client_ip(request))
    audit(db, user, "sale.created", "sale", sale.id, f"{b.name} sale {sale.receipt_no}: {sale.currency} {sale.total:,.2f} ({cfg.reporting_currency} {sale.total_reporting:,.2f}) by {sale.payment_channel} from quotation {q.quote_no}", branch_id=b.id, ip=client_ip(request))
    db.commit()
    db.refresh(sale)
    db.refresh(q)
    summary = summarise(db, b, sale.business_date)
    publish("sale.created", {"sale": sale_out(sale), "summary": summary.model_dump(mode="json")}, branch_id=b.id)
    publish("pos.transaction", {"branch": BranchOut.model_validate(b).model_dump(mode="json"), "summary": summary.model_dump(mode="json"), "sale_id": sale.id}, branch_id=b.id)
    publish("stock.updated", {"branch_id": b.id, "product_ids": [l.product_id for l in sale.lines], "reason": "sale"}, branch_id=b.id)
    publish("quotation.updated", {"quotation": quote_out(q)}, branch_id=b.id)
    return {"quotation": quote_out(q), "sale": sale_out(sale)}


@router.post("/quotations/{quote_id}/outcome")
def quotation_outcome(quote_id: int, body: QuoteOutcomeIn, request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Record that the customer did not take the quotation (and why), or reopen it."""
    q = db.get(Quotation, quote_id)
    if not q or (user.role not in HQ_ROLES and q.branch_id != user.branch_id):
        raise HTTPException(404, "Quotation not found")
    if user.role == Role.management:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Management accounts are read-only")
    if body.status == "open":
        q.status, q.outcome_reason, q.closed_at = QuotationStatus.open, None, None
    else:
        if q.status == QuotationStatus.converted:
            raise HTTPException(409, "A converted quotation cannot be declined")
        q.status = QuotationStatus(body.status)
        q.outcome_reason = body.reason
        q.closed_at = utcnow_aware()
    audit(db, user, f"quotation.{q.status.value}", "quotation", q.id, f"{q.quote_no} marked {q.status.value}{': ' + body.reason if body.reason else ''}", branch_id=q.branch_id, ip=client_ip(request))
    db.commit()
    db.refresh(q)
    out = quote_out(q)
    publish("quotation.updated", {"quotation": out}, branch_id=q.branch_id)
    return out


# ---------------------------------------------------------------- receipts
@router.get("/sales/{sale_id}/receipt.pdf")
def receipt_document(sale_id: int, copy: str = "customer", user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    s = db.get(Sale, sale_id)
    if not s or (user.role not in HQ_ROLES and s.branch_id != user.branch_id):
        raise HTTPException(404, "Sale not found")
    cfg = load_config(db)
    data = receipt_pdf(s, _letterhead(db), reporting=cfg.reporting_currency, copy="MERCHANT COPY" if copy == "merchant" else "CUSTOMER COPY")
    return Response(content=data, media_type="application/pdf", headers={"Content-Disposition": f'inline; filename="receipt-{s.receipt_no}.pdf"'})
