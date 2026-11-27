"""Point-of-sale integration: transaction ingest (API key or signed-in branch user) and live running totals."""
from datetime import date, datetime, timezone
from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..config import TZ
from ..database import get_db
from ..deps import Principal, client_ip, get_current_user, user_or_api_key
from ..models import HQ_ROLES, Branch, PosTransaction, Role, Submission, User
from ..schemas import BranchOut, PosBatchIn, PosSummary, PosTransactionIn, PosTransactionOut
from ..services import CENT, audit, convert, latest_rates, load_config, publish, rate_for, today_local, utcnow_aware

router = APIRouter(prefix="/pos", tags=["pos"])


def _branch_for(db: Session, principal: Principal, branch_code: str | None, branch_id: int | None = None) -> Branch:
    if principal.api_key:
        key = principal.api_key
        if key.branch_id:
            b = db.get(Branch, key.branch_id)
        else:
            if not branch_code:
                raise HTTPException(400, "branch_code is required for an organisation-wide API key")
            b = db.scalars(select(Branch).where(Branch.code == branch_code.upper())).first()
    else:
        user = principal.user
        assert user is not None
        if user.role == Role.branch_user:
            b = db.get(Branch, user.branch_id) if user.branch_id else None
        elif user.role == Role.management:
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Management accounts are read-only")
        else:
            if branch_id is None and not branch_code:
                raise HTTPException(400, "Specify the branch")
            b = db.get(Branch, branch_id) if branch_id else db.scalars(select(Branch).where(Branch.code == branch_code.upper())).first()
    if b is None or not b.active:
        raise HTTPException(404, "Branch not found or inactive")
    if not b.pos_enabled:
        raise HTTPException(400, f"{b.name} is not enabled for POS integration. Enable it under Administration > Branches.")
    return b


def summarise(db: Session, branch: Branch, business_date: date) -> PosSummary:
    cfg = load_config(db)
    reporting = cfg.reporting_currency
    rows = db.execute(
        select(PosTransaction.currency, func.sum(PosTransaction.amount), func.count(PosTransaction.id), func.sum(func.iif(PosTransaction.amount < 0, 1, 0)), func.max(PosTransaction.occurred_at))
        .where(PosTransaction.branch_id == branch.id, PosTransaction.business_date == business_date)
        .group_by(PosTransaction.currency)
    ).all()
    by_currency: dict[str, str] = {}
    total = Decimal("0.00")
    n = refunds = 0
    last: datetime | None = None
    for currency, amount, count, nref, last_at in rows:
        amt = Decimal(amount or 0).quantize(CENT)
        by_currency[currency] = str(amt)
        rate = rate_for(db, currency, business_date, reporting)
        if rate:
            total += convert(amt, rate)
        n += int(count or 0)
        refunds += int(nref or 0)
        if last_at:
            la = last_at if isinstance(last_at, datetime) else datetime.fromisoformat(str(last_at))
            if la.tzinfo is None:
                la = la.replace(tzinfo=timezone.utc)
            last = max(last, la) if last else la
    sub = db.scalars(select(Submission).where(Submission.branch_id == branch.id, Submission.reporting_date == business_date)).first()
    return PosSummary(
        branch=BranchOut.model_validate(branch), business_date=business_date, transactions=n - refunds, refunds=refunds,
        by_currency=by_currency, total_reporting=total, last_transaction_at=last,
        submission_id=sub.id if sub else None, submission_status=sub.status.value if sub else None,
        rates=latest_rates(db, reporting, cfg.currencies, business_date),
    )


def _ingest(db: Session, principal: Principal, branch: Branch, items: list[PosTransactionIn], cfg, ip: str | None) -> tuple[list[PosTransaction], int]:
    allowed = set(cfg.currencies)
    created: list[PosTransaction] = []
    duplicates = 0
    existing_ids = set(db.scalars(select(PosTransaction.external_id).where(PosTransaction.branch_id == branch.id, PosTransaction.external_id.in_([t.external_id for t in items]))).all())
    for t in items:
        if t.currency not in allowed:
            raise HTTPException(400, f"Currency {t.currency} is not enabled")
        if t.amount == 0:
            raise HTTPException(400, f"Transaction {t.external_id} has a zero amount")
        if t.external_id in existing_ids:
            duplicates += 1
            continue
        occurred = t.occurred_at or utcnow_aware()
        if occurred.tzinfo is None:
            occurred = occurred.replace(tzinfo=TZ)
        business_date = occurred.astimezone(TZ).date()
        if business_date > today_local():
            raise HTTPException(400, f"Transaction {t.external_id} is dated in the future")
        tx = PosTransaction(
            branch_id=branch.id, api_key_id=principal.api_key.id if principal.api_key else None, external_id=t.external_id,
            occurred_at=occurred.astimezone(timezone.utc), business_date=business_date, currency=t.currency, amount=t.amount.quantize(CENT),
            payment_channel=t.payment_channel, category=t.category, terminal_id=t.terminal_id, cashier=t.cashier, items=t.items,
        )
        db.add(tx)
        created.append(tx)
        existing_ids.add(t.external_id)
    if principal.api_key:
        principal.api_key.last_used_at = utcnow_aware()
        principal.api_key.request_count += 1
    return created, duplicates


@router.post("/transactions", status_code=201)
def post_transaction(body: PosTransactionIn, request: Request, principal: Principal = Depends(user_or_api_key), db: Session = Depends(get_db)):
    """Record one POS sale (positive amount) or refund (negative amount). Idempotent on external_id."""
    if principal.api_key and "pos:write" not in principal.api_key.scopes and "*" not in principal.api_key.scopes:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "API key lacks the pos:write scope")
    cfg = load_config(db)
    branch = _branch_for(db, principal, body.branch_code)
    created, dup = _ingest(db, principal, branch, [body], cfg, client_ip(request))
    db.commit()
    summary = summarise(db, branch, created[0].business_date if created else today_local())
    if created:
        publish("pos.transaction", {"branch": BranchOut.model_validate(branch).model_dump(mode="json"), "transaction": PosTransactionOut.model_validate(created[0]).model_dump(mode="json"), "summary": summary.model_dump(mode="json")}, branch_id=branch.id)
    return {"accepted": len(created), "duplicates": dup, "summary": summary}


@router.post("/transactions/batch", status_code=201)
def post_batch(body: PosBatchIn, request: Request, principal: Principal = Depends(user_or_api_key), db: Session = Depends(get_db)):
    if principal.api_key and "pos:write" not in principal.api_key.scopes and "*" not in principal.api_key.scopes:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "API key lacks the pos:write scope")
    cfg = load_config(db)
    codes = {t.branch_code for t in body.transactions}
    if len(codes) > 1 and (principal.api_key is None or principal.api_key.branch_id is None):
        raise HTTPException(400, "A batch must contain transactions for one branch")
    branch = _branch_for(db, principal, body.transactions[0].branch_code)
    created, dup = _ingest(db, principal, branch, body.transactions, cfg, client_ip(request))
    audit(db, principal.user, "pos.batch", "branch", branch.id, f"{len(created)} POS transactions received for {branch.name} ({dup} duplicates ignored)", details={"accepted": len(created), "duplicates": dup}, branch_id=branch.id, ip=client_ip(request), actor_name=principal.display_name)
    db.commit()
    dates = {t.business_date for t in created} or {today_local()}
    for d in dates:
        publish("pos.batch", {"branch": BranchOut.model_validate(branch).model_dump(mode="json"), "summary": summarise(db, branch, d).model_dump(mode="json")}, branch_id=branch.id)
    return {"accepted": len(created), "duplicates": dup, "summary": summarise(db, branch, max(dates))}


@router.get("/summary", response_model=list[PosSummary])
def pos_summary(business_date: date | None = None, branch_id: int | None = None, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    d = business_date or today_local()
    stmt = select(Branch).where(Branch.active.is_(True), Branch.pos_enabled.is_(True)).order_by(Branch.name)
    if user.role not in HQ_ROLES:
        stmt = stmt.where(Branch.id == user.branch_id)
    elif branch_id is not None:
        stmt = stmt.where(Branch.id == branch_id)
    return [summarise(db, b, d) for b in db.scalars(stmt).all()]


@router.get("/transactions", response_model=list[PosTransactionOut])
def list_transactions(business_date: date | None = None, branch_id: int | None = None, limit: int = Query(default=50, ge=1, le=500), user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    d = business_date or today_local()
    stmt = select(PosTransaction).where(PosTransaction.business_date == d)
    if user.role not in HQ_ROLES:
        stmt = stmt.where(PosTransaction.branch_id == user.branch_id)
    elif branch_id is not None:
        stmt = stmt.where(PosTransaction.branch_id == branch_id)
    return db.scalars(stmt.order_by(PosTransaction.occurred_at.desc()).limit(limit)).all()
