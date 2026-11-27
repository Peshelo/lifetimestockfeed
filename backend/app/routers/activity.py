from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from ..database import get_db
from ..deps import get_current_user, require_hq
from ..models import HQ_ROLES, AuditLog, Notification, User
from ..schemas import AuditOut, NotificationOut
from ..services import notification_visible_to

router = APIRouter(tags=["activity"])


@router.get("/audit", response_model=list[AuditOut])
def audit_log(
    limit: int = Query(default=100, ge=1, le=1000),
    offset: int = Query(default=0, ge=0),
    action: str | None = None,
    branch_id: int | None = None,
    q: str | None = None,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    stmt = select(AuditLog).order_by(AuditLog.at.desc(), AuditLog.id.desc())
    if user.role not in HQ_ROLES:
        # branch users see only their branch's trail
        stmt = stmt.where(AuditLog.branch_id == user.branch_id)
    elif branch_id is not None:
        stmt = stmt.where(AuditLog.branch_id == branch_id)
    if action:
        stmt = stmt.where(AuditLog.action.like(f"{action}%"))
    if q:
        stmt = stmt.where(or_(AuditLog.summary.ilike(f"%{q}%"), AuditLog.actor_name.ilike(f"%{q}%")))
    return db.scalars(stmt.limit(limit).offset(offset)).all()


def _to_out(n: Notification, user: User) -> NotificationOut:
    out = NotificationOut.model_validate(n)
    out.read = user.id in (n.read_by or [])
    return out


@router.get("/notifications", response_model=list[NotificationOut])
def notifications(limit: int = Query(default=50, ge=1, le=200), user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    stmt = select(Notification).order_by(Notification.created_at.desc(), Notification.id.desc())
    if user.role in HQ_ROLES:
        stmt = stmt.where(or_(Notification.for_head_office.is_(True), Notification.user_id == user.id))
    else:
        stmt = stmt.where(or_(Notification.branch_id == user.branch_id, Notification.user_id == user.id))
    rows = db.scalars(stmt.limit(limit)).all()
    return [_to_out(n, user) for n in rows if notification_visible_to(n, user)]


@router.post("/notifications/{notification_id}/read", response_model=NotificationOut)
def mark_read(notification_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    n = db.get(Notification, notification_id)
    if not n or not notification_visible_to(n, user):
        raise HTTPException(404, "Notification not found")
    read_by = list(n.read_by or [])
    if user.id not in read_by:
        read_by.append(user.id)
        n.read_by = read_by
        db.commit()
    return _to_out(n, user)


@router.post("/notifications/read-all", status_code=204)
def mark_all_read(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    rows = notifications(limit=200, user=user, db=db)  # type: ignore[arg-type]
    ids = [r.id for r in rows if not r.read]
    for n in db.scalars(select(Notification).where(Notification.id.in_(ids))).all():
        n.read_by = list(n.read_by or []) + [user.id]
    db.commit()
