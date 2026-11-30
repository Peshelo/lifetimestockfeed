from datetime import date, timedelta
from decimal import Decimal

from fastapi import APIRouter, Depends
from sqlalchemy import func, select
from sqlalchemy.orm import Session, joinedload

from ..database import get_db
from ..deps import get_current_user
from ..models import HQ_ROLES, Branch, PosTransaction, Submission, SubmissionStatus, User
from ..schemas import BranchOut, BranchRow, DashboardOut, TrendPoint
from ..services import CENT, convert, is_past_deadline, latest_rates, load_config, rate_for, today_local
from ..ws import hub

router = APIRouter(prefix="/dashboard", tags=["dashboard"])
ZERO = Decimal("0.00")
COUNTED = (SubmissionStatus.submitted, SubmissionStatus.queried, SubmissionStatus.returned, SubmissionStatus.approved)


def _sum(db: Session, start: date, end: date, branch_ids: list[int], approved_only: bool = False) -> Decimal:
    stmt = select(func.coalesce(func.sum(Submission.total_reporting), 0)).where(
        Submission.reporting_date >= start, Submission.reporting_date <= end, Submission.branch_id.in_(branch_ids), Submission.status.in_(COUNTED)
    )
    if approved_only:
        stmt = stmt.where(Submission.status == SubmissionStatus.approved)
    return Decimal(db.scalar(stmt) or 0).quantize(CENT)


def pos_live(db: Session, branch_ids: list[int], d: date, reporting: str) -> dict[int, tuple[Decimal, int]]:
    rows = db.execute(
        select(PosTransaction.branch_id, PosTransaction.currency, func.sum(PosTransaction.amount), func.count(PosTransaction.id))
        .where(PosTransaction.business_date == d, PosTransaction.branch_id.in_(branch_ids))
        .group_by(PosTransaction.branch_id, PosTransaction.currency)
    ).all()
    out: dict[int, tuple[Decimal, int]] = {}
    for bid, cur, amt, n in rows:
        rate = rate_for(db, cur, d, reporting)
        total, count = out.get(bid, (ZERO, 0))
        out[bid] = (total + (convert(Decimal(amt or 0), rate) if rate else ZERO), count + int(n or 0))
    return out


@router.get("", response_model=DashboardOut)
def dashboard(for_date: date | None = None, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    cfg = load_config(db)
    reporting = cfg.reporting_currency
    today = today_local()
    d = for_date or today
    branches = db.scalars(select(Branch).where(Branch.active.is_(True)).order_by(Branch.name)).all()
    if user.role not in HQ_ROLES:
        branches = [b for b in branches if b.id == user.branch_id]
    branch_ids = [b.id for b in branches] or [-1]

    subs = db.scalars(
        select(Submission).options(joinedload(Submission.branch), joinedload(Submission.submitted_by))
        .where(Submission.reporting_date == d, Submission.branch_id.in_(branch_ids))
    ).all()
    by_branch = {s.branch_id: s for s in subs}
    past_deadline = is_past_deadline(db, d)
    presence = hub.presence()
    online = set(presence["branches_online"])
    live = pos_live(db, branch_ids, d, reporting)

    rows: list[BranchRow] = []
    by_currency: dict[str, Decimal] = {}
    for b in branches:
        s = by_branch.get(b.id)
        lv = live.get(b.id)
        target = Decimal(b.daily_target) if b.daily_target else None
        if s and s.status != SubmissionStatus.draft:
            for c, v in (s.totals_by_currency or {}).items():
                by_currency[c] = by_currency.get(c, ZERO) + Decimal(v)
            rows.append(BranchRow(
                branch=BranchOut.model_validate(b), amount=s.total_reporting, by_currency=s.totals_by_currency or {}, status=s.status.value, submission_id=s.id,
                reference=s.reference, submitted_at=s.submitted_at, submitted_by=s.submitted_by.full_name, online=b.id in online,
                pos_live=None, pos_transactions=None, target=target, attainment=float(s.total_reporting / target * 100) if target else None,
            ))
        else:
            amt = lv[0] if lv else ZERO
            rows.append(BranchRow(
                branch=BranchOut.model_validate(b), amount=ZERO, by_currency={}, status="overdue" if past_deadline else "pending",
                submission_id=s.id if s else None, reference=s.reference if s else None, submitted_at=None, submitted_by=None, online=b.id in online,
                pos_live=amt if lv else None, pos_transactions=lv[1] if lv else None, target=target, attainment=float(amt / target * 100) if (target and lv) else None,
            ))
    rows.sort(key=lambda r: (-(r.amount or r.pos_live or ZERO), r.branch.name))

    counted = [s for s in subs if s.status != SubmissionStatus.draft]
    total = sum((s.total_reporting for s in counted), ZERO)
    approved_total = sum((s.total_reporting for s in counted if s.status == SubmissionStatus.approved), ZERO)
    pos_live_total = sum((r.pos_live for r in rows if r.pos_live is not None), ZERO)

    start = d - timedelta(days=13)
    trend_rows = db.execute(
        select(Submission.reporting_date, func.sum(Submission.total_reporting),
               func.sum(func.iif(Submission.status == SubmissionStatus.approved, Submission.total_reporting, 0)), func.count(Submission.id))
        .where(Submission.reporting_date >= start, Submission.reporting_date <= d, Submission.branch_id.in_(branch_ids), Submission.status.in_(COUNTED))
        .group_by(Submission.reporting_date)
    ).all()
    trend_map = {r[0]: r for r in trend_rows}
    trend = []
    for i in range(14):
        day = start + timedelta(days=i)
        r = trend_map.get(day)
        trend.append(TrendPoint(date=day, amount=Decimal(r[1] or 0).quantize(CENT) if r else ZERO, approved_amount=Decimal(r[2] or 0).quantize(CENT) if r else ZERO, branches_reported=int(r[3]) if r else 0))

    week_start = d - timedelta(days=d.weekday())
    month_start = d.replace(day=1)
    targets = [Decimal(b.daily_target) for b in branches if b.daily_target]
    try:
        from ..supply_analytics import feed_flow

        flow = feed_flow(db, month_start, d, None if user.role in HQ_ROLES else user.branch_id)
        feeds = {"period": f"{month_start:%d %b} to {d:%d %b}", **flow["totals"], "other": flow["totals_other"], "top_categories": [c for c in flow["by_category"] if c["is_feed"]][:4]}
    except Exception:  # never let the supply block break the revenue dashboard
        feeds = None
    return DashboardOut(
        feeds=feeds,
        date=d, today=today, deadline=cfg.deadline_time, past_deadline=past_deadline, currency=reporting,
        total=total, approved_total=approved_total, pos_live_total=pos_live_total,
        by_currency={k: str(v) for k, v in sorted(by_currency.items())}, rates=latest_rates(db, reporting, cfg.currencies, d),
        branches_total=len(branches), branches_reported=len(counted),
        awaiting_review=sum(1 for s in counted if s.status == SubmissionStatus.submitted),
        queried=sum(1 for s in counted if s.status in (SubmissionStatus.queried, SubmissionStatus.returned)),
        overdue=sum(1 for r in rows if r.status == "overdue"),
        week_to_date=_sum(db, week_start, d, branch_ids), month_to_date=_sum(db, month_start, d, branch_ids),
        previous_day_total=_sum(db, d - timedelta(days=1), d - timedelta(days=1), branch_ids),
        target_total=sum(targets, ZERO) if targets else None,
        rows=rows, trend=trend, presence=presence,
    )
