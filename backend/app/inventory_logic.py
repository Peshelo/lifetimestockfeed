"""Stock engine and point-of-sale engine.

Every stock change goes through `move()`, which updates the balance for (product, location) and writes an
immutable ledger row with the balance after the change. Location 0 is the Head Office warehouse; a branch's
location id is its branch id.

A sale rung up on the point of sale:
  1. validates stock for every line (an out-of-stock line is refused so the branch can record it as unmet demand),
  2. prices each line in the tender currency at the rate in force (product prices are kept in the reporting currency),
  3. writes the sale, its lines and one `sale` movement per line,
  4. mirrors the sale into `pos_transactions` (one row per revenue category) so the existing POS day-close, dashboards
     and auto-close keep working unchanged, and
  5. publishes `sale.created`, `stock.updated` and `pos.transaction` events.
"""
from __future__ import annotations

from datetime import date, datetime, timezone
from decimal import ROUND_HALF_UP, Decimal
from typing import Any, Iterable

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .config import TZ
from .models import (
    HQ_LOCATION,
    Branch,
    Customer,
    MovementType,
    PosTransaction,
    Product,
    ProductionBatch,
    Sale,
    SaleLine,
    SaleStatus,
    StockBalance,
    StockMovement,
    StockTransfer,
    StockTransferLine,
    StockoutLog,
    TransferStatus,
    User,
)
from .services import CENT, audit, convert, notify, publish, rate_for, today_local, utcnow_aware

QTY = Decimal("0.01")


def q2(v: Decimal | float | int | str) -> Decimal:
    return Decimal(str(v)).quantize(CENT, rounding=ROUND_HALF_UP)


# ---------------------------------------------------------------------------------- balances and ledger
def get_balance(db: Session, product_id: int, location_id: int, create: bool = True) -> StockBalance | None:
    bal = db.scalars(select(StockBalance).where(StockBalance.product_id == product_id, StockBalance.location_id == location_id)).first()
    if bal is None and create:
        bal = StockBalance(product_id=product_id, location_id=location_id, quantity=Decimal("0"))
        db.add(bal)
        db.flush()
    return bal


def on_hand(db: Session, product_id: int, location_id: int) -> Decimal:
    bal = get_balance(db, product_id, location_id, create=False)
    return Decimal(bal.quantity) if bal else Decimal("0")


def move(
    db: Session,
    product: Product,
    location_id: int,
    movement_type: MovementType,
    quantity: Decimal,
    *,
    actor: User | None = None,
    reference: str | None = None,
    note: str | None = None,
    unit_cost: Decimal | None = None,
    transfer_id: int | None = None,
    sale_id: int | None = None,
    at: datetime | None = None,
    allow_negative: bool = False,
) -> StockMovement:
    """Apply a signed quantity to (product, location). Negative balances are refused unless allowed."""
    quantity = Decimal(quantity).quantize(QTY)
    if quantity == 0:
        raise HTTPException(400, f"{product.name}: quantity must not be zero")
    bal = get_balance(db, product.id, location_id)
    new_qty = (Decimal(bal.quantity) + quantity).quantize(QTY)
    if new_qty < 0 and not allow_negative:
        where = "Head Office warehouse" if location_id == HQ_LOCATION else "this branch"
        raise HTTPException(409, f"Insufficient stock of {product.name} at {where}: {Decimal(bal.quantity):g} {product.unit}(s) on hand, {abs(quantity):g} required")
    bal.quantity = new_qty
    mv = StockMovement(
        at=at or utcnow_aware(), product_id=product.id, location_id=location_id, movement_type=movement_type, quantity=quantity, balance_after=new_qty,
        unit_cost=unit_cost, reference=reference, note=note, actor_id=actor.id if actor else None, transfer_id=transfer_id, sale_id=sale_id,
    )
    db.add(mv)
    return mv


def stock_snapshot(db: Session, location_ids: Iterable[int] | None = None, product_ids: Iterable[int] | None = None) -> dict[tuple[int, int], Decimal]:
    stmt = select(StockBalance.product_id, StockBalance.location_id, StockBalance.quantity)
    if location_ids is not None:
        stmt = stmt.where(StockBalance.location_id.in_(list(location_ids)))
    if product_ids is not None:
        stmt = stmt.where(StockBalance.product_id.in_(list(product_ids)))
    return {(pid, loc): Decimal(qty) for pid, loc, qty in db.execute(stmt).all()}


def in_transit(db: Session, branch_id: int | None = None) -> dict[tuple[int, int], Decimal]:
    """Dispatched but not yet received, keyed by (product_id, branch_id)."""
    stmt = (
        select(StockTransferLine.product_id, StockTransfer.branch_id, func.sum(StockTransferLine.quantity))
        .join(StockTransfer, StockTransfer.id == StockTransferLine.transfer_id)
        .where(StockTransfer.status == TransferStatus.dispatched)
        .group_by(StockTransferLine.product_id, StockTransfer.branch_id)
    )
    if branch_id is not None:
        stmt = stmt.where(StockTransfer.branch_id == branch_id)
    return {(pid, bid): Decimal(q or 0) for pid, bid, q in db.execute(stmt).all()}


# ---------------------------------------------------------------------------------- production
def next_batch_no(db: Session, product: Product, on: date) -> str:
    n = db.scalar(select(func.count(ProductionBatch.id)).where(ProductionBatch.produced_on == on)) or 0
    return f"PB-{on:%Y%m%d}-{n + 1:03d}"


def record_production(db: Session, actor: User | None, product: Product, quantity: Decimal, *, unit_cost: Decimal | None = None, produced_on: date | None = None, batch_no: str | None = None, note: str | None = None, at: datetime | None = None, source: str = "produced", supplier: str | None = None, reference: str | None = None) -> ProductionBatch:
    """Book stock into the warehouse: a production run or a purchase from a supplier."""
    if quantity <= 0:
        raise HTTPException(400, "Quantity must be positive")
    produced_on = produced_on or today_local()
    if produced_on > today_local():
        raise HTTPException(400, "Date cannot be in the future")
    if source == "bought" and not (supplier or product.supplier):
        raise HTTPException(400, "Name the supplier for bought-in stock")
    prefix = "PO" if source == "bought" else "PB"
    n = db.scalar(select(func.count(ProductionBatch.id)).where(ProductionBatch.produced_on == produced_on, ProductionBatch.source == source)) or 0
    batch = ProductionBatch(batch_no=batch_no or f"{prefix}-{produced_on:%Y%m%d}-{n + 1:03d}", product_id=product.id, quantity=Decimal(quantity).quantize(QTY), unit_cost=unit_cost if unit_cost is not None else product.cost, produced_on=produced_on,
                            source=source, supplier=supplier or (product.supplier if source == "bought" else None), reference=reference, note=note, recorded_by_id=actor.id if actor else None)
    if at:
        batch.created_at = at
    db.add(batch)
    db.flush()
    move(db, product, HQ_LOCATION, MovementType.production, batch.quantity, actor=actor, reference=batch.batch_no, note=(f"Bought from {batch.supplier}" if source == "bought" else note), unit_cost=batch.unit_cost, at=at)
    return batch


# ---------------------------------------------------------------------------------- transfers (HQ -> branch)
def next_transfer_reference(db: Session, branch: Branch, on: date) -> str:
    n = db.scalar(select(func.count(StockTransfer.id)).where(StockTransfer.branch_id == branch.id)) or 0
    return f"DN-{on:%Y%m%d}-{branch.code}-{n + 1:03d}"


def dispatch(db: Session, actor: User | None, branch: Branch, lines: list[dict[str, Any]], *, note: str | None = None, auto_receive: bool = False, at: datetime | None = None) -> StockTransfer:
    """Move stock out of the HQ warehouse for a branch. lines: [{product_id, quantity}]."""
    if not branch.active:
        raise HTTPException(400, f"{branch.name} is retired; stock cannot be dispatched to it")
    if not lines:
        raise HTTPException(400, "Add at least one product to the dispatch")
    when = at or utcnow_aware()
    tr = StockTransfer(reference=next_transfer_reference(db, branch, when.astimezone(TZ).date()), branch_id=branch.id, status=TransferStatus.dispatched, note=note, dispatched_by_id=actor.id if actor else None, dispatched_at=when)
    db.add(tr)
    db.flush()
    merged: dict[int, Decimal] = {}
    for ln in lines:
        q = Decimal(str(ln["quantity"])).quantize(QTY)
        if q <= 0:
            raise HTTPException(400, "Dispatch quantities must be positive")
        merged[int(ln["product_id"])] = merged.get(int(ln["product_id"]), Decimal("0")) + q
    for pid, q in merged.items():
        product = db.get(Product, pid)
        if product is None or not product.active:
            raise HTTPException(404, f"Product {pid} not found")
        db.add(StockTransferLine(transfer_id=tr.id, product_id=pid, quantity=q, unit_cost=product.cost))
        move(db, product, HQ_LOCATION, MovementType.dispatch, -q, actor=actor, reference=tr.reference, note=f"To {branch.name}", unit_cost=product.cost, transfer_id=tr.id, at=when)
    db.flush()
    if auto_receive:
        receive(db, actor, tr, None, at=when)
    return tr


def receive(db: Session, actor: User | None, tr: StockTransfer, received: dict[int, Decimal] | None, *, at: datetime | None = None) -> StockTransfer:
    """Book a dispatched transfer into the branch. received: {product_id: quantity} overrides (short deliveries)."""
    if tr.status != TransferStatus.dispatched:
        raise HTTPException(409, f"Transfer {tr.reference} is already {tr.status.value}")
    when = at or utcnow_aware()
    branch = db.get(Branch, tr.branch_id)
    for ln in tr.lines:
        q = Decimal(received.get(ln.product_id, ln.quantity)) if received else Decimal(ln.quantity)
        q = q.quantize(QTY)
        if q < 0 or q > Decimal(ln.quantity):
            raise HTTPException(400, f"Received quantity for {ln.product.name} must be between 0 and {ln.quantity}")
        ln.quantity_received = q
        if q > 0:
            move(db, ln.product, tr.branch_id, MovementType.receipt, q, actor=actor, reference=tr.reference, note=f"From Head Office{' (short delivery)' if q < ln.quantity else ''}", unit_cost=ln.unit_cost, transfer_id=tr.id, at=when)
        short = Decimal(ln.quantity) - q
        if short > 0:
            # the shortfall goes back to HQ stock (it never left, or was lost in transit and is written off by HQ later)
            move(db, ln.product, HQ_LOCATION, MovementType.adjustment, short, actor=actor, reference=tr.reference, note=f"Short delivery to {branch.name if branch else tr.branch_id}: {short:g} returned to warehouse balance", transfer_id=tr.id, at=when)
    tr.status = TransferStatus.received
    tr.received_by_id = actor.id if actor else None
    tr.received_at = when
    return tr


def cancel_transfer(db: Session, actor: User | None, tr: StockTransfer, reason: str) -> StockTransfer:
    if tr.status != TransferStatus.dispatched:
        raise HTTPException(409, f"Transfer {tr.reference} is already {tr.status.value}")
    for ln in tr.lines:
        move(db, ln.product, HQ_LOCATION, MovementType.adjustment, Decimal(ln.quantity), actor=actor, reference=tr.reference, note=f"Dispatch cancelled: {reason}", transfer_id=tr.id)
    tr.status = TransferStatus.cancelled
    tr.note = f"{tr.note + ' · ' if tr.note else ''}Cancelled: {reason}"
    return tr


def adjust_stock(db: Session, actor: User | None, product: Product, location_id: int, delta: Decimal, reason: str, *, write_off: bool = False) -> StockMovement:
    if not reason or len(reason.strip()) < 3:
        raise HTTPException(400, "Give a reason for the stock adjustment")
    mt = MovementType.write_off if write_off else MovementType.adjustment
    return move(db, product, location_id, mt, Decimal(delta), actor=actor, reference=None, note=reason.strip())


def return_branch_stock_to_hq(db: Session, actor: User | None, branch: Branch, reason: str) -> list[dict[str, Any]]:
    """Used when a branch is retired: every remaining unit goes back to the warehouse."""
    moved = []
    for bal in db.scalars(select(StockBalance).where(StockBalance.location_id == branch.id, StockBalance.quantity != 0)).all():
        product = db.get(Product, bal.product_id)
        qty = Decimal(bal.quantity)
        move(db, product, branch.id, MovementType.return_to_hq, -qty, actor=actor, note=reason, allow_negative=True)
        move(db, product, HQ_LOCATION, MovementType.return_to_hq, qty, actor=actor, note=f"Returned from {branch.name}: {reason}")
        moved.append({"product": product.name, "sku": product.sku, "quantity": float(qty)})
    # cancel anything still in transit to the branch
    for tr in db.scalars(select(StockTransfer).where(StockTransfer.branch_id == branch.id, StockTransfer.status == TransferStatus.dispatched)).all():
        cancel_transfer(db, actor, tr, f"Branch retired: {reason}")
    return moved


# ---------------------------------------------------------------------------------- point of sale
def next_receipt_no(db: Session, branch: Branch, on: date) -> str:
    n = db.scalar(select(func.count(Sale.id)).where(Sale.branch_id == branch.id, Sale.business_date == on)) or 0
    return f"{branch.code}-{on:%y%m%d}-{n + 1:04d}"


def price_in(product: Product, currency: str, fx: Decimal) -> Decimal:
    """Selling price in the tender currency at the rate in force (prices are held in the reporting currency)."""
    return (Decimal(product.price) * Decimal(fx)).quantize(CENT, rounding=ROUND_HALF_UP)


def record_sale(
    db: Session,
    actor: User | None,
    branch: Branch,
    cfg,
    *,
    currency: str,
    payment_channel: str,
    lines: list[dict[str, Any]],
    customer: Customer | None = None,
    discount: Decimal | None = None,
    payment_reference: str | None = None,
    note: str | None = None,
    terminal_id: str | None = None,
    cashier_name: str | None = None,
    occurred_at: datetime | None = None,
    source: str = "pos",
    mirror_pos: bool = True,
) -> Sale:
    if not branch.active:
        raise HTTPException(400, f"{branch.name} is retired")
    if currency not in cfg.currencies:
        raise HTTPException(400, f"Currency {currency} is not enabled")
    if payment_channel not in cfg.channels or payment_channel == "Mixed":
        raise HTTPException(400, f"Payment method {payment_channel} is not configured")
    if not lines:
        raise HTTPException(400, "The sale has no items")
    when = occurred_at or utcnow_aware()
    if when.tzinfo is None:
        when = when.replace(tzinfo=TZ)
    business_date = when.astimezone(TZ).date()
    if business_date > today_local():
        raise HTTPException(400, "Sale is dated in the future")
    reporting = cfg.reporting_currency
    fx = rate_for(db, currency, business_date, reporting)
    if fx is None:
        raise HTTPException(400, f"No {currency} exchange rate is captured for {business_date:%d %b %Y}; ask Finance to capture today's rate")

    # merge duplicate products and validate stock before writing anything
    merged: dict[int, dict[str, Any]] = {}
    for ln in lines:
        pid = int(ln["product_id"])
        q = Decimal(str(ln["quantity"])).quantize(QTY)
        if q <= 0:
            raise HTTPException(400, "Quantities must be positive")
        m = merged.setdefault(pid, {"quantity": Decimal("0"), "unit_price": ln.get("unit_price")})
        m["quantity"] += q
        if ln.get("unit_price") is not None:
            m["unit_price"] = ln["unit_price"]
    products = {p.id: p for p in db.scalars(select(Product).where(Product.id.in_(list(merged)))).all()}
    shortages = []
    for pid, m in merged.items():
        p = products.get(pid)
        if p is None or not p.active:
            raise HTTPException(404, f"Product {pid} is not available")
        have = on_hand(db, pid, branch.id)
        if have < m["quantity"]:
            shortages.append({"product_id": pid, "sku": p.sku, "name": p.name, "requested": float(m["quantity"]), "on_hand": float(have)})
    if shortages:
        raise HTTPException(409, {"message": "Insufficient stock for " + ", ".join(f"{s['name']} ({s['on_hand']:g} of {s['requested']:g})" for s in shortages), "shortages": shortages})

    sale = Sale(
        receipt_no=next_receipt_no(db, branch, business_date), branch_id=branch.id, business_date=business_date, occurred_at=when.astimezone(timezone.utc),
        cashier_id=actor.id if actor else None, cashier_name=cashier_name or (actor.full_name if actor else None), customer_id=customer.id if customer else None,
        currency=currency, fx_rate=fx, payment_channel=payment_channel, payment_reference=payment_reference, note=note, source=source, terminal_id=terminal_id,
    )
    db.add(sale)
    db.flush()
    subtotal = Decimal("0")
    cost_total = Decimal("0")
    for pid, m in merged.items():
        p = products[pid]
        unit_price = q2(m["unit_price"]) if m["unit_price"] is not None else price_in(p, currency, fx)
        if unit_price < 0:
            raise HTTPException(400, "Unit price cannot be negative")
        line_total = (unit_price * m["quantity"]).quantize(CENT, rounding=ROUND_HALF_UP)
        subtotal += line_total
        cost_total += (Decimal(p.cost) * m["quantity"]).quantize(CENT, rounding=ROUND_HALF_UP)
        db.add(SaleLine(sale_id=sale.id, product_id=pid, sku=p.sku, product_name=p.name, revenue_category=p.revenue_category, quantity=m["quantity"], unit_price=unit_price,
                        line_total=line_total, line_total_reporting=convert(line_total, fx), unit_cost_reporting=p.cost))
        move(db, p, branch.id, MovementType.sale, -m["quantity"], actor=actor, reference=sale.receipt_no, sale_id=sale.id, at=when.astimezone(timezone.utc))
    disc = q2(discount or 0)
    if disc < 0 or disc > subtotal:
        raise HTTPException(400, "Discount must be between 0 and the subtotal")
    sale.subtotal = subtotal
    sale.discount = disc
    sale.total = (subtotal - disc).quantize(CENT)
    sale.total_reporting = convert(sale.total, fx)
    sale.cost_reporting = cost_total
    db.flush()

    if mirror_pos:
        _mirror_to_pos(db, sale, branch)
    return sale


def _mirror_to_pos(db: Session, sale: Sale, branch: Branch, negate: bool = False) -> list[PosTransaction]:
    """One pos_transactions row per revenue category so the day-close lines stay by category."""
    by_cat: dict[str, Decimal] = {}
    for ln in sale.lines:
        by_cat[ln.revenue_category] = by_cat.get(ln.revenue_category, Decimal("0")) + Decimal(ln.line_total)
    subtotal = sum(by_cat.values(), Decimal("0"))
    rows: list[PosTransaction] = []
    remaining = Decimal(sale.total)
    cats = list(by_cat.items())
    for i, (cat, amt) in enumerate(cats):
        # spread the discount proportionally; last category takes the rounding remainder
        share = (Decimal(sale.total) * amt / subtotal).quantize(CENT) if subtotal and i < len(cats) - 1 else remaining
        remaining -= share
        tx = PosTransaction(
            branch_id=branch.id, external_id=f"{sale.receipt_no}{'-V' if negate else ''}-{i + 1}", occurred_at=utcnow_aware() if negate else sale.occurred_at,
            business_date=today_local() if negate else sale.business_date, currency=sale.currency, amount=-share if negate else share, payment_channel=sale.payment_channel,
            category=cat, terminal_id=sale.terminal_id or "BRMS-POS", cashier=sale.cashier_name, sale_id=sale.id,
            items=[{"sku": ln.sku, "name": ln.product_name, "qty": float(ln.quantity), "unit_price": float(ln.unit_price)} for ln in sale.lines if ln.revenue_category == cat],
        )
        db.add(tx)
        rows.append(tx)
    return rows


def void_sale(db: Session, actor: User, sale: Sale, reason: str) -> Sale:
    if sale.status == SaleStatus.voided:
        raise HTTPException(409, f"Receipt {sale.receipt_no} is already voided")
    if not reason or len(reason.strip()) < 3:
        raise HTTPException(400, "Give a reason for voiding the sale")
    branch = db.get(Branch, sale.branch_id)
    for ln in sale.lines:
        move(db, ln.product, sale.branch_id, MovementType.sale_void, Decimal(ln.quantity), actor=actor, reference=sale.receipt_no, note=reason.strip(), sale_id=sale.id)
    sale.status = SaleStatus.voided
    sale.voided_at = utcnow_aware()
    sale.voided_by_id = actor.id
    sale.void_reason = reason.strip()
    _mirror_to_pos(db, sale, branch, negate=True)
    return sale


def record_stockout(db: Session, actor: User | None, branch: Branch, product: Product, quantity: Decimal, *, customer: Customer | None = None, note: str | None = None, at: datetime | None = None) -> StockoutLog:
    if quantity <= 0:
        raise HTTPException(400, "Quantity requested must be positive")
    when = at or utcnow_aware()
    row = StockoutLog(at=when, business_date=when.astimezone(TZ).date(), branch_id=branch.id, product_id=product.id, quantity_requested=Decimal(quantity).quantize(QTY), customer_id=customer.id if customer else None, recorded_by_id=actor.id if actor else None, note=note)
    db.add(row)
    return row


# ---------------------------------------------------------------------------------- serialisation helpers
def sale_out(sale: Sale) -> dict[str, Any]:
    return {
        "id": sale.id, "receipt_no": sale.receipt_no, "branch_id": sale.branch_id, "branch": {"id": sale.branch.id, "code": sale.branch.code, "name": sale.branch.name} if sale.branch else None,
        "business_date": str(sale.business_date), "occurred_at": sale.occurred_at.isoformat() if sale.occurred_at else None, "cashier": sale.cashier_name,
        "customer": {"id": sale.customer.id, "name": sale.customer.name, "customer_type": sale.customer.customer_type.value, "phone": sale.customer.phone} if sale.customer else None,
        "currency": sale.currency, "fx_rate": str(sale.fx_rate), "subtotal": str(sale.subtotal), "discount": str(sale.discount), "total": str(sale.total), "total_reporting": str(sale.total_reporting),
        "cost_reporting": str(sale.cost_reporting), "margin_reporting": str((Decimal(sale.total_reporting) - Decimal(sale.cost_reporting)).quantize(CENT)),
        "payment_channel": sale.payment_channel, "payment_reference": sale.payment_reference, "status": sale.status.value, "voided_at": sale.voided_at.isoformat() if sale.voided_at else None,
        "void_reason": sale.void_reason, "note": sale.note, "source": sale.source, "terminal_id": sale.terminal_id,
        "lines": [{"id": ln.id, "product_id": ln.product_id, "sku": ln.sku, "name": ln.product_name, "category": ln.revenue_category, "quantity": str(ln.quantity), "unit_price": str(ln.unit_price), "line_total": str(ln.line_total), "line_total_reporting": str(ln.line_total_reporting)} for ln in sale.lines],
    }


def customer_out(c: Customer, stats: dict[str, Any] | None = None) -> dict[str, Any]:
    d = {
        "id": c.id, "customer_type": c.customer_type.value, "name": c.name, "phone": c.phone, "email": c.email, "reference_number": c.reference_number, "tax_number": c.tax_number,
        "address": c.address, "city": c.city, "branch_id": c.branch_id, "branch": c.branch.name if c.branch else None, "notes": c.notes, "active": c.active, "created_at": c.created_at.isoformat() if c.created_at else None,
    }
    if stats:
        d.update(stats)
    return d


def product_out(p: Product, extra: dict[str, Any] | None = None) -> dict[str, Any]:
    d = {
        "id": p.id, "sku": p.sku, "name": p.name, "category": p.category, "unit": p.unit, "pack_size": p.pack_size, "price": str(p.price), "cost": str(p.cost),
        "revenue_category": p.revenue_category, "reorder_days_cover": p.reorder_days_cover, "min_stock": str(p.min_stock), "icon": p.icon, "description": p.description, "active": p.active,
        "sourcing": p.sourcing, "supplier": p.supplier,
    }
    if extra:
        d.update(extra)
    return d


def transfer_out(tr: StockTransfer) -> dict[str, Any]:
    return {
        "id": tr.id, "reference": tr.reference, "branch_id": tr.branch_id, "branch": {"id": tr.branch.id, "code": tr.branch.code, "name": tr.branch.name} if tr.branch else None, "status": tr.status.value, "note": tr.note,
        "dispatched_at": tr.dispatched_at.isoformat() if tr.dispatched_at else None, "received_at": tr.received_at.isoformat() if tr.received_at else None,
        "lines": [{"product_id": ln.product_id, "sku": ln.product.sku, "name": ln.product.name, "unit": ln.product.unit, "quantity": str(ln.quantity), "quantity_received": str(ln.quantity_received) if ln.quantity_received is not None else None, "unit_cost": str(ln.unit_cost) if ln.unit_cost is not None else None} for ln in tr.lines],
        "units": float(sum((Decimal(ln.quantity) for ln in tr.lines), Decimal("0"))),
        "value": float(sum((Decimal(ln.quantity) * Decimal(ln.unit_cost or 0) for ln in tr.lines), Decimal("0"))),
    }
