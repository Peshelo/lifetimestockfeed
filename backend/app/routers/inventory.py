"""Products, stock levels, production, dispatches and replenishment."""
from datetime import date
from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy import select
from sqlalchemy.orm import Session, joinedload, selectinload

from ..database import get_db
from ..deps import client_ip, get_current_user, require_reviewer
from ..inventory_logic import (
    adjust_stock,
    cancel_transfer,
    dispatch,
    in_transit,
    product_out,
    receive,
    record_production,
    stock_snapshot,
    transfer_out,
)
from ..models import HQ_LOCATION, HQ_ROLES, Branch, MovementType, Product, ProductionBatch, Role, StockMovement, StockTransfer, StockTransferLine, TransferStatus, User
from ..schemas_inventory import AdjustmentIn, CancelIn, ProductIn, ProductPatch, ProductionIn, ReceiveIn, TransferIn
from ..services import audit, notify, publish, today_local
from ..supply_analytics import inventory_overview, product_performance, replenishment_plan

router = APIRouter(prefix="/inventory", tags=["inventory"])


def _scope_branch(user: User, branch_id: int | None) -> int | None:
    """Branch users are pinned to their own branch; Head Office may pass any branch or none (all)."""
    if user.role not in HQ_ROLES:
        return user.branch_id
    return branch_id


def _branch(db: Session, branch_id: int) -> Branch:
    b = db.get(Branch, branch_id)
    if not b:
        raise HTTPException(404, "Branch not found")
    return b


def _publish_stock(branch_id: int | None, products: list[int], reason: str) -> None:
    publish("stock.updated", {"branch_id": branch_id, "product_ids": products, "reason": reason}, branch_id=branch_id)


# ---------------------------------------------------------------- products
@router.get("/products")
def list_products(include_inactive: bool = False, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    stmt = select(Product).order_by(Product.category, Product.name)
    if not include_inactive:
        stmt = stmt.where(Product.active.is_(True))
    products = db.scalars(stmt).all()
    stock = stock_snapshot(db, product_ids=[p.id for p in products])
    loc = user.branch_id if user.role not in HQ_ROLES else None
    out = []
    for p in products:
        extra = {"hq_on_hand": float(stock.get((p.id, HQ_LOCATION), 0)) if user.role in HQ_ROLES else None, "network_on_hand": float(sum(q for (pid, l), q in stock.items() if pid == p.id and l != HQ_LOCATION))}
        if loc is not None:
            extra["on_hand"] = float(stock.get((p.id, loc), 0))
        out.append(product_out(p, extra))
    return out


@router.post("/products", status_code=201)
def create_product(body: ProductIn, request: Request, user: User = Depends(require_reviewer), db: Session = Depends(get_db)):
    if db.scalars(select(Product).where(Product.sku == body.sku)).first():
        raise HTTPException(status.HTTP_409_CONFLICT, f"SKU {body.sku} already exists")
    p = Product(**body.model_dump())
    db.add(p)
    db.flush()
    audit(db, user, "product.created", "product", p.id, f"Product {p.name} ({p.sku}) created at {p.price} per {p.unit}", ip=client_ip(request))
    db.commit()
    publish("catalog.updated", {"product_id": p.id})
    return product_out(p)


@router.patch("/products/{product_id}")
def update_product(product_id: int, body: ProductPatch, request: Request, user: User = Depends(require_reviewer), db: Session = Depends(get_db)):
    p = db.get(Product, product_id)
    if not p:
        raise HTTPException(404, "Product not found")
    changes = body.model_dump(exclude_unset=True)
    before = {k: str(getattr(p, k)) for k in changes}
    for k, v in changes.items():
        setattr(p, k, v)
    audit(db, user, "product.updated", "product", p.id, f"Product {p.name} ({p.sku}) updated", details={"before": before, "after": {k: str(v) for k, v in changes.items()}}, ip=client_ip(request))
    db.commit()
    publish("catalog.updated", {"product_id": p.id})
    return product_out(p)


# ---------------------------------------------------------------- stock position
@router.get("/overview")
def overview(branch_id: int | None = None, as_of: date | None = None, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return inventory_overview(db, as_of or today_local(), _scope_branch(user, branch_id))


@router.get("/stock")
def stock_levels(branch_id: int | None = None, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Balances for one location: a branch (branch users: their own) or the HQ warehouse (branch_id=0, Head Office only)."""
    if user.role not in HQ_ROLES:
        loc = user.branch_id
    else:
        loc = HQ_LOCATION if branch_id in (None, 0) else branch_id
    products = db.scalars(select(Product).where(Product.active.is_(True)).order_by(Product.category, Product.name)).all()
    stock = stock_snapshot(db, location_ids=[loc])
    transit = in_transit(db, loc) if loc != HQ_LOCATION else {}
    plan = replenishment_plan(db, today_local(), loc if loc != HQ_LOCATION else None) if loc != HQ_LOCATION else None
    status_by = {r["product_id"]: r for r in plan["rows"]} if plan else {}
    rows = []
    for p in products:
        r = status_by.get(p.id)
        rows.append(product_out(p, {
            "on_hand": float(stock.get((p.id, loc), 0)), "in_transit": float(transit.get((p.id, loc), 0)), "stock_value": round(float(stock.get((p.id, loc), 0)) * float(p.cost), 2),
            "days_cover": r["days_cover"] if r else None, "daily_rate": r["daily_rate"] if r else None, "status": r["status"] if r else None, "suggested_dispatch": r["suggested_dispatch"] if r else None,
        }))
    return {"location_id": loc, "location": "Head Office warehouse" if loc == HQ_LOCATION else (db.get(Branch, loc).name if db.get(Branch, loc) else str(loc)), "rows": rows}


@router.get("/replenishment")
def replenishment(branch_id: int | None = None, as_of: date | None = None, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return replenishment_plan(db, as_of or today_local(), _scope_branch(user, branch_id))


@router.get("/performance")
def performance(branch_id: int | None = None, days: int = Query(default=90, ge=7, le=365), as_of: date | None = None, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return product_performance(db, as_of or today_local(), days, _scope_branch(user, branch_id))


@router.get("/movements")
def movements(branch_id: int | None = None, product_id: int | None = None, movement_type: str | None = None, limit: int = Query(default=100, ge=1, le=1000), user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    stmt = select(StockMovement).options(joinedload(StockMovement.product)).order_by(StockMovement.at.desc(), StockMovement.id.desc())
    if user.role not in HQ_ROLES:
        stmt = stmt.where(StockMovement.location_id == user.branch_id)
    elif branch_id is not None:
        stmt = stmt.where(StockMovement.location_id == branch_id)
    if product_id:
        stmt = stmt.where(StockMovement.product_id == product_id)
    if movement_type:
        stmt = stmt.where(StockMovement.movement_type == MovementType(movement_type))
    names = {b.id: b.name for b in db.scalars(select(Branch)).all()}
    names[HQ_LOCATION] = "Head Office warehouse"
    return [{"id": m.id, "at": m.at.isoformat(), "product_id": m.product_id, "sku": m.product.sku, "product": m.product.name, "unit": m.product.unit, "location_id": m.location_id, "location": names.get(m.location_id, str(m.location_id)),
             "movement_type": m.movement_type.value, "quantity": str(m.quantity), "balance_after": str(m.balance_after), "unit_cost": str(m.unit_cost) if m.unit_cost is not None else None, "reference": m.reference, "note": m.note} for m in db.scalars(stmt.limit(limit)).all()]


# ---------------------------------------------------------------- production (Head Office)
@router.get("/production")
def list_production(limit: int = Query(default=100, ge=1, le=1000), user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if user.role not in HQ_ROLES:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Production records are a Head Office view")
    rows = db.scalars(select(ProductionBatch).options(joinedload(ProductionBatch.product)).order_by(ProductionBatch.produced_on.desc(), ProductionBatch.id.desc()).limit(limit)).all()
    return [{"id": b.id, "batch_no": b.batch_no, "product_id": b.product_id, "sku": b.product.sku, "product": b.product.name, "unit": b.product.unit, "quantity": str(b.quantity), "unit_cost": str(b.unit_cost) if b.unit_cost is not None else None, "produced_on": str(b.produced_on), "source": b.source, "supplier": b.supplier, "reference": b.reference, "note": b.note} for b in rows]


@router.post("/production", status_code=201)
def add_production(body: ProductionIn, request: Request, user: User = Depends(require_reviewer), db: Session = Depends(get_db)):
    p = db.get(Product, body.product_id)
    if not p or not p.active:
        raise HTTPException(404, "Product not found")
    batch = record_production(db, user, p, body.quantity, unit_cost=body.unit_cost, produced_on=body.produced_on, batch_no=body.batch_no, note=body.note, source=body.source, supplier=body.supplier, reference=body.reference)
    verb = f"Bought {body.quantity:g} {p.unit}(s) of {p.name} from {batch.supplier}" if body.source == "bought" else f"Produced {body.quantity:g} {p.unit}(s) of {p.name}"
    audit(db, user, "stock.purchase" if body.source == "bought" else "stock.production", "product", p.id, f"{verb} ({batch.batch_no})", details={"quantity": str(body.quantity), "batch_no": batch.batch_no, "source": body.source, "supplier": batch.supplier, "reference": body.reference}, ip=client_ip(request))
    db.commit()
    _publish_stock(None, [p.id], body.source)
    return {"id": batch.id, "batch_no": batch.batch_no, "product": p.name, "quantity": str(batch.quantity), "produced_on": str(batch.produced_on), "source": batch.source, "supplier": batch.supplier}


@router.get("/flow")
def feed_flow(date_from: date | None = None, date_to: date | None = None, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Units produced, bought, distributed to branches and sold over a period, in total and by product type (category)."""
    from ..supply_analytics import feed_flow as _flow

    to = date_to or today_local()
    frm = date_from or to.replace(day=1)
    return _flow(db, frm, to, _scope_branch(user, None))


# ---------------------------------------------------------------- transfers
@router.get("/transfers")
def list_transfers(branch_id: int | None = None, status_filter: str | None = Query(default=None, alias="status"), limit: int = Query(default=100, ge=1, le=500), user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    stmt = select(StockTransfer).options(joinedload(StockTransfer.branch), selectinload(StockTransfer.lines).joinedload(StockTransferLine.product)).order_by(StockTransfer.dispatched_at.desc())
    scoped = _scope_branch(user, branch_id)
    if scoped is not None:
        stmt = stmt.where(StockTransfer.branch_id == scoped)
    if status_filter:
        stmt = stmt.where(StockTransfer.status == TransferStatus(status_filter))
    return [transfer_out(t) for t in db.scalars(stmt.limit(limit)).unique().all()]


@router.post("/transfers", status_code=201)
def create_transfer(body: TransferIn, request: Request, user: User = Depends(require_reviewer), db: Session = Depends(get_db)):
    b = _branch(db, body.branch_id)
    tr = dispatch(db, user, b, [l.model_dump() for l in body.lines], note=body.note, auto_receive=body.auto_receive)
    db.flush()
    units = sum((Decimal(l.quantity) for l in body.lines), Decimal("0"))
    audit(db, user, "stock.dispatched", "transfer", tr.id, f"{units:g} units dispatched to {b.name} ({tr.reference}){' and received' if body.auto_receive else ''}", details={"lines": [l.model_dump(mode='json') for l in body.lines]}, branch_id=b.id, ip=client_ip(request))
    notify(db, "stock", f"Stock dispatched: {tr.reference}", f"{units:g} units are on the way from Head Office. Receive them under Stock when they arrive.", branch_id=b.id)
    db.commit()
    db.refresh(tr)
    out = transfer_out(tr)
    publish("stock.transfer", {"transfer": out, "action": "dispatched"}, branch_id=b.id)
    _publish_stock(b.id, [l.product_id for l in body.lines], "dispatch")
    return out


@router.post("/transfers/{transfer_id}/receive")
def receive_transfer(transfer_id: int, body: ReceiveIn, request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    tr = db.get(StockTransfer, transfer_id)
    if not tr:
        raise HTTPException(404, "Transfer not found")
    if user.role == Role.management:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Management accounts are read-only")
    if user.role == Role.branch_user and tr.branch_id != user.branch_id:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "This dispatch is for another branch")
    receive(db, user, tr, {int(k): Decimal(v) for k, v in (body.received or {}).items()} or None)
    audit(db, user, "stock.received", "transfer", tr.id, f"{tr.reference} received at {tr.branch.name}", details={"received": {str(k): str(v) for k, v in (body.received or {}).items()}}, branch_id=tr.branch_id, ip=client_ip(request))
    notify(db, "stock", f"{tr.branch.name} received {tr.reference}", "Stock booked into the branch.", for_head_office=True)
    db.commit()
    db.refresh(tr)
    out = transfer_out(tr)
    publish("stock.transfer", {"transfer": out, "action": "received"}, branch_id=tr.branch_id)
    _publish_stock(tr.branch_id, [l.product_id for l in tr.lines], "receipt")
    return out


@router.post("/transfers/{transfer_id}/cancel")
def cancel(transfer_id: int, body: CancelIn, request: Request, user: User = Depends(require_reviewer), db: Session = Depends(get_db)):
    tr = db.get(StockTransfer, transfer_id)
    if not tr:
        raise HTTPException(404, "Transfer not found")
    cancel_transfer(db, user, tr, body.reason)
    audit(db, user, "stock.dispatch_cancelled", "transfer", tr.id, f"{tr.reference} cancelled: {body.reason}", branch_id=tr.branch_id, ip=client_ip(request))
    db.commit()
    db.refresh(tr)
    out = transfer_out(tr)
    publish("stock.transfer", {"transfer": out, "action": "cancelled"}, branch_id=tr.branch_id)
    _publish_stock(None, [l.product_id for l in tr.lines], "cancel")
    return out


# ---------------------------------------------------------------- adjustments / stock counts
@router.post("/adjustments", status_code=201)
def adjustment(body: AdjustmentIn, request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if user.role == Role.management:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Management accounts are read-only")
    if user.role == Role.branch_user:
        loc = user.branch_id
    else:
        loc = HQ_LOCATION if body.location_id is None else body.location_id
    p = db.get(Product, body.product_id)
    if not p:
        raise HTTPException(404, "Product not found")
    mv = adjust_stock(db, user, p, loc, body.delta, body.reason, write_off=body.write_off)
    where = "Head Office warehouse" if loc == HQ_LOCATION else (_branch(db, loc).name)
    audit(db, user, "stock.write_off" if body.write_off else "stock.adjusted", "product", p.id, f"{p.name} at {where}: {body.delta:+g} {p.unit}(s) ({body.reason})", details={"delta": str(body.delta), "balance_after": str(mv.balance_after), "reason": body.reason}, branch_id=None if loc == HQ_LOCATION else loc, ip=client_ip(request))
    if abs(Decimal(body.delta)) >= 20 or body.write_off:
        notify(db, "stock", f"Stock {'write-off' if body.write_off else 'adjustment'} at {where}", f"{p.name}: {body.delta:+g} {p.unit}(s). Reason: {body.reason}", for_head_office=True)
    db.commit()
    _publish_stock(None if loc == HQ_LOCATION else loc, [p.id], "adjustment")
    return {"product": p.name, "location": where, "delta": str(body.delta), "balance_after": str(mv.balance_after)}
