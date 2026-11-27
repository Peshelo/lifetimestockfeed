from datetime import date
from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session, joinedload, selectinload

from ..database import get_db
from ..deps import client_ip, get_current_user, require_admin, require_reviewer
from ..models import HQ_ROLES, Branch, Role, Submission, SubmissionRevision, SubmissionSource, SubmissionStatus, User
from ..schemas import FromPosIn, ReconcileIn, ReviewIn, SubmissionAmend, SubmissionDetail, SubmissionIn, SubmissionOut, SubmissionPage
from ..services import audit, load_config, notify, publish, today_local, utcnow_aware
from ..submission_logic import apply_lines, lines_from_pos, make_reference, snapshot, validate_lines

router = APIRouter(prefix="/submissions", tags=["submissions"])

EDITABLE = {SubmissionStatus.draft, SubmissionStatus.submitted, SubmissionStatus.queried, SubmissionStatus.returned}


def _load_options():
    return (
        joinedload(Submission.branch),
        joinedload(Submission.submitted_by),
        joinedload(Submission.reviewed_by),
        selectinload(Submission.lines),
    )


def get_submission(db: Session, submission_id: int, user: User, with_revisions: bool = False) -> Submission:
    stmt = select(Submission).options(*_load_options()).where(Submission.id == submission_id)
    if with_revisions:
        stmt = stmt.options(selectinload(Submission.revisions).joinedload(SubmissionRevision.changed_by))
    sub = db.scalars(stmt).first()
    if not sub:
        raise HTTPException(404, "Submission not found")
    if user.role not in HQ_ROLES and sub.branch_id != user.branch_id:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "This submission belongs to another branch")
    return sub


def out(sub: Submission) -> dict:
    return SubmissionOut.model_validate(sub).model_dump(mode="json")


def _resolve_branch(db: Session, user: User, branch_id: int | None) -> Branch:
    if user.role == Role.management:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Management accounts are read-only")
    if user.role == Role.branch_user:
        branch_id = user.branch_id
    elif branch_id is None:
        raise HTTPException(400, "Select the branch you are capturing for")
    branch = db.get(Branch, branch_id) if branch_id else None
    if branch is None or not branch.active:
        raise HTTPException(400, "Branch is not available for submissions")
    return branch


def _header(sub: Submission, body: SubmissionIn) -> None:
    sub.transaction_count = body.transaction_count
    sub.customer_count = body.customer_count
    sub.staff_on_duty = body.staff_on_duty
    sub.trading_hours = body.trading_hours
    sub.opening_time = body.opening_time
    sub.closing_time = body.closing_time
    sub.source_reference = body.source_reference
    sub.comments = body.comments


def _notify_created(db: Session, sub: Submission, branch: Branch) -> None:
    notify(
        db, "submission", f"{branch.name} submitted revenue",
        f"{sub.reporting_currency} {sub.total_reporting:,.2f} for {sub.reporting_date:%d %b %Y} is awaiting review ({sub.reference}).",
        for_head_office=True, ref_date=sub.reporting_date, submission_id=sub.id,
    )
    notify(
        db, "submission", "Submission received",
        f"Your revenue return for {sub.reporting_date:%d %b %Y} was received. Reference {sub.reference}.",
        branch_id=branch.id, ref_date=sub.reporting_date, submission_id=sub.id,
    )


@router.get("", response_model=SubmissionPage)
def list_submissions(
    date_from: date | None = None,
    date_to: date | None = None,
    branch_id: int | None = None,
    status_filter: SubmissionStatus | None = Query(default=None, alias="status"),
    source: SubmissionSource | None = None,
    q: str | None = None,
    limit: int = Query(default=50, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    stmt = select(Submission).options(*_load_options())
    if user.role not in HQ_ROLES:
        branch_id = user.branch_id
    if branch_id is not None:
        stmt = stmt.where(Submission.branch_id == branch_id)
    if date_from:
        stmt = stmt.where(Submission.reporting_date >= date_from)
    if date_to:
        stmt = stmt.where(Submission.reporting_date <= date_to)
    if status_filter:
        stmt = stmt.where(Submission.status == status_filter)
    if source:
        stmt = stmt.where(Submission.source == source)
    if q:
        stmt = stmt.where(Submission.reference.ilike(f"%{q.strip()}%"))
    total = db.scalar(select(func.count()).select_from(stmt.order_by(None).subquery())) or 0
    items = db.scalars(stmt.order_by(Submission.reporting_date.desc(), Submission.submitted_at.desc()).limit(limit).offset(offset)).unique().all()
    return SubmissionPage(items=items, total=total)


@router.post("", response_model=SubmissionOut, status_code=201)
def create_submission(body: SubmissionIn, request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    cfg = load_config(db)
    branch = _resolve_branch(db, user, body.branch_id)
    if body.reporting_date > today_local():
        raise HTTPException(400, "Reporting date cannot be in the future")
    if cfg.require_source_reference and not body.source_reference:
        raise HTTPException(400, "A source reference (till report or deposit slip) is required")
    validate_lines(body.lines, cfg)

    existing = db.scalars(select(Submission).where(Submission.branch_id == branch.id, Submission.reporting_date == body.reporting_date)).first()
    if existing and existing.status != SubmissionStatus.draft:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            f"{branch.name} has already submitted revenue for {body.reporting_date:%d %b %Y} ({existing.reference}). "
            "Amend the existing submission instead of submitting again.",
        )
    if existing:  # a POS draft exists: the manual submission closes the day over it
        sub = existing
        sub.version += 1
        sub.source = SubmissionSource.manual
    else:
        sub = Submission(reference=make_reference(db, branch, body.reporting_date), branch_id=branch.id, reporting_date=body.reporting_date, version=1, source=SubmissionSource.manual)
        db.add(sub)
    sub.status = SubmissionStatus.submitted
    sub.submitted_by_id = user.id
    sub.submitted_at = utcnow_aware()
    _header(sub, body)
    apply_lines(db, sub, body.lines, cfg)
    db.flush()
    db.add(snapshot(sub, user, "Original submission" if sub.version == 1 else "Day closed over POS draft"))
    audit(
        db, user, "submission.created", "submission", sub.id,
        f"{branch.name} submitted {sub.reporting_currency} {sub.total_reporting:,.2f} for {sub.reporting_date:%d %b %Y} ({sub.reference})",
        details={"total_reporting": str(sub.total_reporting), "by_currency": sub.totals_by_currency, "reporting_date": str(sub.reporting_date), "lines": len(sub.lines)},
        branch_id=branch.id, ip=client_ip(request),
    )
    _notify_created(db, sub, branch)
    db.commit()
    sub = get_submission(db, sub.id, user)
    publish("submission.created", out(sub), branch_id=branch.id)
    return sub


@router.post("/from-pos", response_model=SubmissionOut, status_code=201)
def close_day_from_pos(body: FromPosIn, request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Close the trading day using the POS feed: aggregate transactions into lines and submit."""
    cfg = load_config(db)
    branch = _resolve_branch(db, user, body.branch_id)
    d = body.reporting_date or today_local()
    if d > today_local():
        raise HTTPException(400, "Reporting date cannot be in the future")
    lines, sales, refunds = lines_from_pos(db, branch.id, d)
    if not lines:
        raise HTTPException(400, f"No POS transactions recorded for {branch.name} on {d:%d %b %Y}")
    existing = db.scalars(select(Submission).where(Submission.branch_id == branch.id, Submission.reporting_date == d)).first()
    if existing and existing.status not in (SubmissionStatus.draft,):
        raise HTTPException(status.HTTP_409_CONFLICT, f"{branch.name} already closed {d:%d %b %Y} ({existing.reference}).")
    sub = existing or Submission(reference=make_reference(db, branch, d), branch_id=branch.id, reporting_date=d, version=0)
    if not existing:
        db.add(sub)
    sub.version += 1
    sub.source = SubmissionSource.pos
    sub.status = SubmissionStatus.submitted
    sub.submitted_by_id = user.id
    sub.submitted_at = utcnow_aware()
    sub.transaction_count = sales
    sub.customer_count = body.customer_count
    sub.staff_on_duty = body.staff_on_duty
    sub.comments = body.comments
    sub.source_reference = f"POS feed {sales} sales / {refunds} refunds"
    apply_lines(db, sub, lines, cfg)
    db.flush()
    db.add(snapshot(sub, user, "Day closed from POS feed"))
    audit(db, user, "submission.created", "submission", sub.id,
          f"{branch.name} closed {d:%d %b %Y} from POS: {sub.reporting_currency} {sub.total_reporting:,.2f} ({sub.reference})",
          details={"total_reporting": str(sub.total_reporting), "sales": sales, "refunds": refunds, "source": "pos"}, branch_id=branch.id, ip=client_ip(request))
    _notify_created(db, sub, branch)
    db.commit()
    sub = get_submission(db, sub.id, user)
    publish("submission.created", out(sub), branch_id=branch.id)
    return sub


@router.get("/{submission_id}", response_model=SubmissionDetail)
def read_submission(submission_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return get_submission(db, submission_id, user, with_revisions=True)


@router.put("/{submission_id}", response_model=SubmissionOut)
def amend_submission(submission_id: int, body: SubmissionAmend, request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if user.role == Role.management:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Management accounts are read-only")
    cfg = load_config(db)
    sub = get_submission(db, submission_id, user)
    if sub.status not in EDITABLE:
        raise HTTPException(400, "Approved submissions are locked. Ask an administrator to reopen it first.")
    validate_lines(body.lines, cfg)
    before = {"total_reporting": str(sub.total_reporting), "by_currency": sub.totals_by_currency}
    previous_status = sub.status
    _header(sub, body)
    apply_lines(db, sub, body.lines, cfg)
    sub.version += 1
    sub.status = SubmissionStatus.submitted
    sub.reviewed_by_id = None
    sub.reviewed_at = None
    db.add(snapshot(sub, user, body.reason))
    audit(
        db, user, "submission.amended", "submission", sub.id,
        f"{sub.reference} amended to {sub.reporting_currency} {sub.total_reporting:,.2f} (v{sub.version}): {body.reason}",
        details={"before": before, "after": {"total_reporting": str(sub.total_reporting), "by_currency": sub.totals_by_currency}, "reason": body.reason, "previous_status": previous_status.value},
        branch_id=sub.branch_id, ip=client_ip(request),
    )
    notify(db, "submission", f"{sub.branch.name} amended a submission",
           f"{sub.reference} is now {sub.reporting_currency} {sub.total_reporting:,.2f} (version {sub.version}) and awaits review. Reason: {body.reason}",
           for_head_office=True, ref_date=sub.reporting_date, submission_id=sub.id)
    db.commit()
    sub = get_submission(db, sub.id, user)
    publish("submission.updated", out(sub), branch_id=sub.branch_id)
    return sub


def _review(db: Session, request: Request, sub: Submission, user: User, new_status: SubmissionStatus, note: str | None, action: str, title: str, kind: str) -> Submission:
    sub.status = new_status
    sub.reviewed_by_id = user.id
    sub.reviewed_at = utcnow_aware()
    sub.review_note = note
    audit(db, user, action, "submission", sub.id,
          f"{sub.reference} {new_status.value} by {user.full_name}" + (f": {note}" if note else ""),
          details={"note": note, "total_reporting": str(sub.total_reporting), "version": sub.version}, branch_id=sub.branch_id, ip=client_ip(request))
    notify(db, kind, title,
           f"{sub.reference} for {sub.reporting_date:%d %b %Y} was {new_status.value} by {user.full_name}." + (f" Note: {note}" if note else ""),
           branch_id=sub.branch_id, ref_date=sub.reporting_date, submission_id=sub.id)
    db.commit()
    sub = get_submission(db, sub.id, user)
    publish(f"submission.{new_status.value}", out(sub), branch_id=sub.branch_id)
    return sub


@router.post("/{submission_id}/approve", response_model=SubmissionOut)
def approve(submission_id: int, body: ReviewIn, request: Request, user: User = Depends(require_reviewer), db: Session = Depends(get_db)):
    sub = get_submission(db, submission_id, user)
    if sub.status == SubmissionStatus.approved:
        raise HTTPException(400, "Already approved")
    if sub.status in (SubmissionStatus.returned, SubmissionStatus.draft):
        raise HTTPException(400, "The branch must submit or correct this return before it can be approved")
    if sub.submitted_by_id == user.id:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "You cannot approve a submission you captured yourself")
    return _review(db, request, sub, user, SubmissionStatus.approved, body.note, "submission.approved", "Submission approved", "approval")


@router.post("/{submission_id}/query", response_model=SubmissionOut)
def query(submission_id: int, body: ReviewIn, request: Request, user: User = Depends(require_reviewer), db: Session = Depends(get_db)):
    sub = get_submission(db, submission_id, user)
    if not body.note:
        raise HTTPException(400, "Describe what needs clarification")
    if sub.status in (SubmissionStatus.approved, SubmissionStatus.draft):
        raise HTTPException(400, "Only submitted returns can be queried")
    return _review(db, request, sub, user, SubmissionStatus.queried, body.note, "submission.queried", "Query raised on your submission", "query")


@router.post("/{submission_id}/return", response_model=SubmissionOut)
def return_for_correction(submission_id: int, body: ReviewIn, request: Request, user: User = Depends(require_reviewer), db: Session = Depends(get_db)):
    sub = get_submission(db, submission_id, user)
    if not body.note:
        raise HTTPException(400, "Explain what must be corrected")
    if sub.status in (SubmissionStatus.approved, SubmissionStatus.draft):
        raise HTTPException(400, "Only submitted returns can be returned")
    return _review(db, request, sub, user, SubmissionStatus.returned, body.note, "submission.returned", "Submission returned for correction", "returned")


@router.post("/{submission_id}/reopen", response_model=SubmissionOut)
def reopen(submission_id: int, body: ReviewIn, request: Request, user: User = Depends(require_admin), db: Session = Depends(get_db)):
    sub = get_submission(db, submission_id, user)
    if sub.status != SubmissionStatus.approved:
        raise HTTPException(400, "Only approved submissions can be reopened")
    if not body.note:
        raise HTTPException(400, "A reason is required to reopen an approved submission")
    sub.reconciled_at = None
    return _review(db, request, sub, user, SubmissionStatus.submitted, body.note, "submission.reopened", "Approved submission reopened", "system")


@router.post("/{submission_id}/respond", response_model=SubmissionOut)
def respond_to_query(submission_id: int, body: ReviewIn, request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    sub = get_submission(db, submission_id, user)
    if user.role == Role.management:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Management accounts are read-only")
    if sub.status != SubmissionStatus.queried:
        raise HTTPException(400, "Only queried submissions can be responded to")
    if not body.note:
        raise HTTPException(400, "Enter your response to the query")
    sub.version += 1
    sub.status = SubmissionStatus.submitted
    db.add(snapshot(sub, user, f"Response to query: {body.note}"))
    audit(db, user, "submission.responded", "submission", sub.id, f"{sub.reference} query answered: {body.note}", details={"note": body.note}, branch_id=sub.branch_id, ip=client_ip(request))
    notify(db, "submission", f"{sub.branch.name} responded to a query", f"{sub.reference}: {body.note}", for_head_office=True, ref_date=sub.reporting_date, submission_id=sub.id)
    db.commit()
    sub = get_submission(db, sub.id, user)
    publish("submission.updated", out(sub), branch_id=sub.branch_id)
    return sub


@router.post("/{submission_id}/reconcile", response_model=SubmissionOut)
def reconcile(submission_id: int, body: ReconcileIn, request: Request, user: User = Depends(require_reviewer), db: Session = Depends(get_db)):
    sub = get_submission(db, submission_id, user)
    if sub.status != SubmissionStatus.approved:
        raise HTTPException(400, "Only approved submissions can be reconciled")
    sub.reconciled_at = utcnow_aware()
    sub.reconciled_amount = body.reconciled_amount
    sub.reconciliation_reference = body.reconciliation_reference
    variance = Decimal(body.reconciled_amount) - Decimal(sub.total_reporting)
    audit(db, user, "submission.reconciled", "submission", sub.id,
          f"{sub.reference} reconciled to {sub.reporting_currency} {body.reconciled_amount:,.2f} ({body.reconciliation_reference}); variance {variance:+,.2f}",
          details={"reconciled_amount": str(body.reconciled_amount), "variance": str(variance), "reference": body.reconciliation_reference, "note": body.note},
          branch_id=sub.branch_id, ip=client_ip(request))
    db.commit()
    sub = get_submission(db, sub.id, user)
    publish("submission.reconciled", out(sub), branch_id=sub.branch_id)
    return sub
