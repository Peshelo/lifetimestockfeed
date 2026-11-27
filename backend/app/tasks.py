"""Background monitor: overdue alerts and automatic day-close for POS-fed branches."""
import asyncio
import logging

from sqlalchemy import select

from .config import settings
from .database import SessionLocal
from .models import Branch, Notification, PosTransaction, Role, Submission, SubmissionSource, SubmissionStatus, User
from .services import audit, is_past_deadline, load_config, notify, publish, today_local, utcnow_aware
from .submission_logic import apply_lines, lines_from_pos, make_reference, snapshot

log = logging.getLogger("brms.tasks")


def _system_actor(db, branch: Branch) -> User | None:
    u = db.scalars(select(User).where(User.branch_id == branch.id, User.active.is_(True), User.role == Role.branch_user).order_by(User.id)).first()
    return u or db.scalars(select(User).where(User.role == Role.admin, User.active.is_(True)).order_by(User.id)).first()


def auto_close_pos(db, cfg, today) -> list[dict]:
    """At the deadline, submit the day for POS-enabled branches that have transactions but no submission."""
    closed = []
    branches = db.scalars(select(Branch).where(Branch.active.is_(True), Branch.pos_enabled.is_(True))).all()
    for b in branches:
        existing = db.scalars(select(Submission).where(Submission.branch_id == b.id, Submission.reporting_date == today)).first()
        if existing and existing.status != SubmissionStatus.draft:
            continue
        lines, sales, refunds = lines_from_pos(db, b.id, today)
        if not lines:
            continue
        actor = _system_actor(db, b)
        if actor is None:
            continue
        sub = existing or Submission(reference=make_reference(db, b, today), branch_id=b.id, reporting_date=today, version=0)
        if not existing:
            db.add(sub)
        sub.version += 1
        sub.source = SubmissionSource.pos
        sub.status = SubmissionStatus.submitted
        sub.submitted_by_id = actor.id
        sub.submitted_at = utcnow_aware()
        sub.transaction_count = sales
        sub.source_reference = f"POS feed {sales} sales / {refunds} refunds"
        sub.comments = "Automatically closed from the POS feed at the submission deadline."
        try:
            apply_lines(db, sub, lines, cfg)
        except Exception as e:  # e.g. missing FX rate
            log.warning("Auto-close skipped for %s: %s", b.name, e)
            db.expunge(sub) if not existing else None
            continue
        db.flush()
        db.add(snapshot(sub, actor, "Auto-closed from POS feed at deadline"))
        audit(db, None, "submission.created", "submission", sub.id, f"{b.name} auto-closed {today:%d %b %Y} from POS: {sub.reporting_currency} {sub.total_reporting:,.2f} ({sub.reference})",
              details={"total_reporting": str(sub.total_reporting), "source": "pos", "auto": True}, branch_id=b.id)
        notify(db, "submission", f"{b.name} day auto-closed from POS", f"{sub.reporting_currency} {sub.total_reporting:,.2f} for {today:%d %b %Y} ({sub.reference}) is awaiting review.", for_head_office=True, ref_date=today, submission_id=sub.id)
        notify(db, "submission", "Your day was closed from the POS feed", f"{sub.reference}: {sub.reporting_currency} {sub.total_reporting:,.2f}. Review it and amend if the POS total is incomplete.", branch_id=b.id, ref_date=today, submission_id=sub.id)
        closed.append({"branch_id": b.id, "submission_id": sub.id, "branch": b.name})
    return closed


def check_overdue_once() -> list[str]:
    flagged: list[str] = []
    closed: list[dict] = []
    with SessionLocal() as db:
        cfg = load_config(db)
        today = today_local()
        if not is_past_deadline(db, today):
            return flagged
        if cfg.pos_auto_close:
            closed = auto_close_pos(db, cfg, today)
        branches = db.scalars(select(Branch).where(Branch.active.is_(True))).all()
        submitted = set(db.scalars(select(Submission.branch_id).where(Submission.reporting_date == today, Submission.status != SubmissionStatus.draft)).all())
        already = set(db.scalars(select(Notification.branch_id).where(Notification.kind == "overdue", Notification.ref_date == today, Notification.for_head_office.is_(True))).all())
        for b in branches:
            if b.id in submitted or b.id in already:
                continue
            msg = f"{b.name} has not submitted revenue for {today:%d %b %Y} by the deadline."
            notify(db, "overdue", f"{b.name} overdue", msg, for_head_office=True, branch_id=b.id, ref_date=today)
            notify(db, "overdue", "Revenue submission overdue", f"Your branch has not submitted revenue for {today:%d %b %Y}. Please submit now.", branch_id=b.id, ref_date=today)
            audit(db, None, "branch.overdue", "branch", b.id, msg, branch_id=b.id)
            flagged.append(b.name)
        db.commit()
        for c in closed:
            from .routers.submissions import get_submission, out

            actor = db.scalars(select(User).where(User.role == Role.admin).limit(1)).first()
            if actor:
                publish("submission.created", out(get_submission(db, c["submission_id"], actor)), branch_id=c["branch_id"])
    for name in flagged:
        publish("branch.overdue", {"branch": name, "date": str(today_local())})
    return flagged


async def overdue_monitor() -> None:
    while True:
        try:
            flagged = await asyncio.to_thread(check_overdue_once)
            if flagged:
                log.info("Overdue branches flagged: %s", ", ".join(flagged))
        except Exception:
            log.exception("Overdue check failed")
        await asyncio.sleep(settings.overdue_check_seconds)
