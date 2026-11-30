from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.orm import Session, joinedload

from ..database import get_db
from ..deps import client_ip, get_current_user
from ..models import User
from datetime import timedelta, timezone

from ..permissions import permissions_for
from ..schemas import ChangePasswordIn, LoginIn, TokenOut, UserOut
from ..security import create_access_token, hash_password, verify_password
from ..services import audit, notify, publish, utcnow_aware

LOCK_THRESHOLD = 5
LOCK_MINUTES = 15

router = APIRouter(prefix="/auth", tags=["auth"])


@router.post("/login", response_model=TokenOut)
def login(body: LoginIn, request: Request, db: Session = Depends(get_db)):
    user = db.scalars(
        select(User).options(joinedload(User.branch)).where(User.username == body.username.lower().strip())
    ).first()
    now = utcnow_aware()
    if user is not None and user.locked_until is not None:
        lu = user.locked_until if user.locked_until.tzinfo else user.locked_until.replace(tzinfo=timezone.utc)
        if lu > now:
            audit(db, None, "auth.login_failed", "user", user.id, f"Failed sign-in for '{body.username}' (account locked)", ip=client_ip(request))
            db.commit()
            mins = int((lu - now).total_seconds() // 60) + 1
            raise HTTPException(status.HTTP_423_LOCKED, f"This account is locked{f' for another {mins} minute(s)' if mins < 60 * 24 else ''}. Contact your administrator")
    if user is None or not verify_password(body.password, user.password_hash):
        audit(db, None, "auth.login_failed", "user", user.id if user else None, f"Failed sign-in for '{body.username}'", ip=client_ip(request))
        if user is not None:
            user.failed_logins = (user.failed_logins or 0) + 1
            if user.failed_logins >= LOCK_THRESHOLD:
                user.locked_until = now + timedelta(minutes=LOCK_MINUTES)
                user.failed_logins = 0
                audit(db, None, "auth.locked", "user", user.id, f"Account '{user.username}' locked for {LOCK_MINUTES} minutes after {LOCK_THRESHOLD} failed sign-ins", ip=client_ip(request), actor_name="Security")
                notify(db, "security", f"Account locked: {user.username}", f"{LOCK_THRESHOLD} failed sign-in attempts from {client_ip(request) or 'an unknown address'}. Unlock it under Administration → Security if this was the genuine user.", for_head_office=True)
                db.commit()
                publish("security.violation", {"user": user.username, "role": user.role.value, "method": "LOGIN", "path": "/auth/login", "policy": "account lockout", "ip": client_ip(request)})
                raise HTTPException(status.HTTP_423_LOCKED, f"Too many failed attempts. The account is locked for {LOCK_MINUTES} minutes")
        db.commit()
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Incorrect username or password")
    if not user.active:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "This account has been deactivated")
    user.last_login_at = now
    user.last_login_ip = client_ip(request)
    user.failed_logins = 0
    user.locked_until = None
    audit(db, user, "auth.login", "user", user.id, f"{user.full_name} signed in", branch_id=user.branch_id, ip=client_ip(request))
    db.commit()
    token = create_access_token(user.id, user.role.value, user.branch_id, user.token_version or 0)
    return TokenOut(access_token=token, user=UserOut.model_validate(user))


@router.get("/permissions")
def my_permissions(user: User = Depends(get_current_user)):
    """Capability flags for the signed-in role, derived from the same policy table the API enforces."""
    return {"role": user.role.value, "branch_id": user.branch_id, "permissions": permissions_for(user.role)}


@router.post("/logout", status_code=204)
def logout(request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    audit(db, user, "auth.logout", "user", user.id, f"{user.full_name} signed out", branch_id=user.branch_id, ip=client_ip(request))
    db.commit()


@router.get("/me", response_model=UserOut)
def me(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    db.refresh(user, attribute_names=["branch"])
    return user


@router.post("/change-password", status_code=204)
def change_password(body: ChangePasswordIn, request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if not verify_password(body.current_password, user.password_hash):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Current password is incorrect")
    user.password_hash = hash_password(body.new_password)
    user.must_change_password = False
    audit(db, user, "auth.password_changed", "user", user.id, f"{user.full_name} changed their password", ip=client_ip(request))
    db.commit()
