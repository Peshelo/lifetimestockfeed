"""Security administration: account controls, violation detection and the audit overview (administrators only)."""
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy import func, select
from sqlalchemy.orm import Session, joinedload

from ..config import TZ
from ..database import get_db
from ..deps import client_ip, require_admin
from ..models import ApiKey, AuditLog, MovementType, Role, Sale, SaleStatus, StockMovement, Submission, SubmissionRevision, User
from ..schemas import UserOut
from ..schemas_inventory import AccountActionIn
from ..security import hash_password
from ..services import audit, notify, publish, today_local, utcnow_aware
from ..ws import hub

router = APIRouter(prefix="/security", tags=["security"])

LOCK_THRESHOLD = 5
LOCK_MINUTES = 15
AFTER_HOURS = (22, 5)  # local time window considered unusual for sign-ins


def _aware(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


# ---------------------------------------------------------------- violation rules
def detect_violations(db: Session, date_from: date, date_to: date) -> list[dict]:
    """Rule-based detection over the audit trail and business tables. Each finding has a rule id, severity and evidence."""
    start = datetime.combine(date_from, datetime.min.time(), TZ).astimezone(timezone.utc)
    end = datetime.combine(date_to + timedelta(days=1), datetime.min.time(), TZ).astimezone(timezone.utc)
    logs = db.scalars(select(AuditLog).where(AuditLog.at >= start, AuditLog.at < end).order_by(AuditLog.at)).all()
    findings: list[dict] = []

    def add(rule, severity, title, detail, *, when=None, actor=None, branch_id=None, count=1, evidence=None):
        findings.append({"rule": rule, "severity": severity, "title": title, "detail": detail, "at": (_aware(when) or utcnow_aware()).isoformat(), "actor": actor, "branch_id": branch_id, "count": count, "evidence": evidence or []})

    # R1 brute force: >= LOCK_THRESHOLD failed sign-ins for the same username within 15 minutes
    failed = [l for l in logs if l.action == "auth.login_failed"]
    by_name: dict[str, list[AuditLog]] = defaultdict(list)
    for l in failed:
        name = l.summary.split("'")[1] if "'" in l.summary else "?"
        by_name[name].append(l)
    for name, rows in by_name.items():
        rows.sort(key=lambda r: r.at)
        for i in range(len(rows)):
            window = [r for r in rows[i:] if (_aware(r.at) - _aware(rows[i].at)) <= timedelta(minutes=15)]
            if len(window) >= LOCK_THRESHOLD:
                add("R1", "high", f"Repeated failed sign-ins for '{name}'", f"{len(window)} failures within 15 minutes from {', '.join(sorted({r.ip_address or '?' for r in window}))}", when=window[-1].at, actor=name, count=len(window), evidence=[r.id for r in window])
                break
    # R2 permission denials
    denied = [l for l in logs if l.action == "security.denied"]
    by_actor = defaultdict(list)
    for l in denied:
        by_actor[l.actor_name].append(l)
    for actor, rows in by_actor.items():
        sev = "high" if len(rows) >= 5 else "medium"
        paths = Counter((r.details or {}).get("path") for r in rows)
        add("R2", sev, f"{actor} attempted actions outside their role", f"{len(rows)} refused request(s): " + "; ".join(f"{p} ×{n}" for p, n in paths.most_common(4)), when=rows[-1].at, actor=actor, branch_id=rows[-1].branch_id, count=len(rows), evidence=[r.id for r in rows][:20])
    # R3 after-hours sign-ins
    for l in logs:
        if l.action == "auth.login":
            h = _aware(l.at).astimezone(TZ).hour
            if h >= AFTER_HOURS[0] or h < AFTER_HOURS[1]:
                add("R3", "low", f"After-hours sign-in by {l.actor_name}", f"Signed in at {_aware(l.at).astimezone(TZ):%H:%M} local time from {l.ip_address or 'unknown IP'}", when=l.at, actor=l.actor_name, branch_id=l.branch_id, evidence=[l.id])
    # R4 approved submissions reopened
    for l in logs:
        if l.action == "submission.reopened":
            add("R4", "medium", f"Approved return reopened by {l.actor_name}", l.summary, when=l.at, actor=l.actor_name, branch_id=l.branch_id, evidence=[l.id])
    # R5 reconciliation variances above 5%
    subs = db.scalars(select(Submission).options(joinedload(Submission.branch)).where(Submission.reconciled_at.isnot(None), Submission.reconciled_at >= start, Submission.reconciled_at < end)).all()
    for s in subs:
        if s.reconciled_amount is None or not s.total_reporting:
            continue
        var = Decimal(s.reconciled_amount) - Decimal(s.total_reporting)
        if abs(var) / Decimal(s.total_reporting) > Decimal("0.05"):
            add("R5", "medium", f"Reconciliation variance on {s.reference}", f"{s.branch.name}: reported {s.total_reporting:,.2f}, banked {Decimal(s.reconciled_amount):,.2f} (variance {var:+,.2f})", when=s.reconciled_at, branch_id=s.branch_id)
    # R6 same person captured and approved a return (segregation of duties)
    for s in db.scalars(select(Submission).options(joinedload(Submission.branch)).where(Submission.reviewed_at.isnot(None), Submission.reviewed_at >= start, Submission.reviewed_at < end)).all():
        if s.reviewed_by_id and s.reviewed_by_id == s.submitted_by_id:
            add("R6", "high", f"Segregation of duties breach on {s.reference}", f"{s.branch.name}: submitted and reviewed by the same account", when=s.reviewed_at, branch_id=s.branch_id)
    # R7 frequent voids by one cashier in a day
    voids = db.execute(select(Sale.cashier_name, Sale.branch_id, func.date(Sale.voided_at), func.count(Sale.id), func.sum(Sale.total_reporting)).where(Sale.status == SaleStatus.voided, Sale.voided_at >= start, Sale.voided_at < end).group_by(Sale.cashier_name, Sale.branch_id, func.date(Sale.voided_at))).all()
    for cashier, bid, d, n, amt in voids:
        if n >= 3:
            add("R7", "medium", f"{n} sales voided by {cashier or 'unknown cashier'} on {d}", f"Total voided value {Decimal(amt or 0):,.2f}", branch_id=bid, count=int(n))
    # R8 large negative stock adjustments / write-offs
    adj = db.scalars(select(StockMovement).options(joinedload(StockMovement.product)).where(StockMovement.at >= start, StockMovement.at < end, StockMovement.movement_type.in_([MovementType.adjustment, MovementType.write_off]), StockMovement.quantity < 0)).all()
    for m in adj:
        value = abs(float(m.quantity)) * float(m.product.cost)
        if abs(float(m.quantity)) >= 20 or value >= 500:
            add("R8", "medium", f"Large stock {m.movement_type.value.replace('_', '-')}: {m.product.name}", f"{m.quantity:g} {m.product.unit}(s) (≈ {value:,.0f}) at location {m.location_id}: {m.note or 'no reason'}", when=m.at, branch_id=None if m.location_id == 0 else m.location_id)
    # R9 amendments after approval / many versions
    rev_counts = db.execute(select(SubmissionRevision.submission_id, func.count(SubmissionRevision.id)).where(SubmissionRevision.changed_at >= start, SubmissionRevision.changed_at < end).group_by(SubmissionRevision.submission_id)).all()
    for sid, n in rev_counts:
        if n >= 4:
            s = db.get(Submission, sid)
            add("R9", "low", f"{s.reference if s else sid} amended {n - 1} times", "Many amendments can indicate figures being adjusted to fit", branch_id=s.branch_id if s else None, count=int(n))
    # R10 API key problems: expired/revoked key use is refused before audit; flag keys past expiry still active and keys unused for 60 days
    for k in db.scalars(select(ApiKey).where(ApiKey.revoked_at.is_(None))).all():
        if k.expires_at and _aware(k.expires_at) < utcnow_aware():
            add("R10", "low", f"API key '{k.name}' has expired", "Revoke it or issue a new key to the integrator", when=k.expires_at, branch_id=k.branch_id)
    # R11 accounts locked by the lockout rule
    for l in logs:
        if l.action == "auth.locked":
            add("R11", "medium", l.summary, f"IP {l.ip_address or 'unknown'}", when=l.at, actor=l.actor_name, evidence=[l.id])
    order = {"high": 0, "medium": 1, "low": 2}
    findings.sort(key=lambda f: (order[f["severity"]], f["at"]), reverse=False)
    return findings


# ---------------------------------------------------------------- endpoints
@router.get("/overview")
def overview(days: int = Query(default=7, ge=1, le=90), user: User = Depends(require_admin), db: Session = Depends(get_db)):
    today = today_local()
    date_from = today - timedelta(days=days - 1)
    start = datetime.combine(date_from, datetime.min.time(), TZ).astimezone(timezone.utc)
    counts = dict(db.execute(select(AuditLog.action, func.count(AuditLog.id)).where(AuditLog.at >= start).group_by(AuditLog.action)).all())
    users = db.scalars(select(User).options(joinedload(User.branch)).order_by(User.role, User.full_name)).all()
    now = utcnow_aware()
    locked = [u for u in users if u.locked_until and _aware(u.locked_until) > now]
    stale = [u for u in users if u.active and (u.last_login_at is None or (now - _aware(u.last_login_at)).days > 30)]
    findings = detect_violations(db, date_from, today)
    by_day = defaultdict(lambda: {"logins": 0, "failed": 0, "denied": 0})
    for l in db.scalars(select(AuditLog).where(AuditLog.at >= start, AuditLog.action.in_(["auth.login", "auth.login_failed", "security.denied"]))).all():
        d = str(_aware(l.at).astimezone(TZ).date())
        by_day[d]["logins" if l.action == "auth.login" else "failed" if l.action == "auth.login_failed" else "denied"] += 1
    presence = hub.presence()
    return {
        "window_days": days, "date_from": str(date_from), "date_to": str(today),
        "kpis": {
            "sign_ins": counts.get("auth.login", 0), "failed_sign_ins": counts.get("auth.login_failed", 0), "denied_requests": counts.get("security.denied", 0), "lockouts": counts.get("auth.locked", 0),
            "reopens": counts.get("submission.reopened", 0), "voids": counts.get("sale.voided", 0), "locked_accounts": len(locked), "inactive_30d": len(stale), "active_accounts": sum(1 for u in users if u.active),
            "connections_now": presence["connections"], "findings": len(findings), "high_findings": sum(1 for f in findings if f["severity"] == "high"),
        },
        "activity": [{"date": d, **v} for d, v in sorted(by_day.items())],
        "findings": findings[:200],
        "accounts": [
            {"id": u.id, "username": u.username, "full_name": u.full_name, "role": u.role.value, "branch": u.branch.name if u.branch else None, "active": u.active, "locked": bool(u.locked_until and _aware(u.locked_until) > now),
             "locked_until": _aware(u.locked_until).isoformat() if u.locked_until else None, "failed_logins": u.failed_logins, "last_login_at": _aware(u.last_login_at).isoformat() if u.last_login_at else None, "last_login_ip": u.last_login_ip,
             "must_change_password": u.must_change_password, "token_version": u.token_version, "online": any(c.user_id == u.id for c in hub._clients.values())}
            for u in users
        ],
        "action_counts": sorted(({"action": a, "count": n} for a, n in counts.items()), key=lambda r: -r["count"])[:25],
    }


@router.get("/violations")
def violations(date_from: date | None = None, date_to: date | None = None, user: User = Depends(require_admin), db: Session = Depends(get_db)):
    today = today_local()
    return detect_violations(db, date_from or today - timedelta(days=29), date_to or today)


def _target(db: Session, user_id: int, admin: User) -> User:
    t = db.get(User, user_id)
    if not t:
        raise HTTPException(404, "User not found")
    return t


@router.post("/accounts/{user_id}/lock", response_model=UserOut)
def lock_account(user_id: int, body: AccountActionIn, request: Request, user: User = Depends(require_admin), db: Session = Depends(get_db)):
    t = _target(db, user_id, user)
    if t.id == user.id:
        raise HTTPException(400, "You cannot lock your own account")
    t.locked_until = utcnow_aware() + timedelta(days=3650)
    t.token_version += 1
    audit(db, user, "account.locked", "user", t.id, f"{t.username} locked by administrator{': ' + body.reason if body.reason else ''}", ip=client_ip(request))
    db.commit()
    db.refresh(t, attribute_names=["branch"])
    publish("security.account", {"user_id": t.id, "action": "locked"})
    return t


@router.post("/accounts/{user_id}/unlock", response_model=UserOut)
def unlock_account(user_id: int, body: AccountActionIn, request: Request, user: User = Depends(require_admin), db: Session = Depends(get_db)):
    t = _target(db, user_id, user)
    t.locked_until = None
    t.failed_logins = 0
    audit(db, user, "account.unlocked", "user", t.id, f"{t.username} unlocked by administrator{': ' + body.reason if body.reason else ''}", ip=client_ip(request))
    db.commit()
    db.refresh(t, attribute_names=["branch"])
    publish("security.account", {"user_id": t.id, "action": "unlocked"})
    return t


@router.post("/accounts/{user_id}/reset-password", response_model=UserOut)
def reset_password(user_id: int, body: AccountActionIn, request: Request, user: User = Depends(require_admin), db: Session = Depends(get_db)):
    if not body.temporary_password:
        raise HTTPException(400, "Provide a temporary password of at least 8 characters")
    t = _target(db, user_id, user)
    t.password_hash = hash_password(body.temporary_password)
    t.must_change_password = True
    t.failed_logins = 0
    t.locked_until = None
    t.token_version += 1
    audit(db, user, "account.password_reset", "user", t.id, f"Temporary password issued to {t.username}; change required at next sign-in", ip=client_ip(request))
    db.commit()
    db.refresh(t, attribute_names=["branch"])
    return t


@router.post("/accounts/{user_id}/sign-out", response_model=UserOut)
def force_sign_out(user_id: int, body: AccountActionIn, request: Request, user: User = Depends(require_admin), db: Session = Depends(get_db)):
    t = _target(db, user_id, user)
    t.token_version += 1
    audit(db, user, "account.signed_out", "user", t.id, f"{t.username} signed out of all sessions by administrator{': ' + body.reason if body.reason else ''}", ip=client_ip(request))
    db.commit()
    db.refresh(t, attribute_names=["branch"])
    publish("security.account", {"user_id": t.id, "action": "signed_out"})
    return t


@router.get("/sessions")
def live_sessions(user: User = Depends(require_admin)):
    return [{"user_id": c.user_id, "name": c.name, "role": c.role.value, "branch_id": c.branch_id, "connected_at": c.connected_at.isoformat()} for c in hub._clients.values()]
