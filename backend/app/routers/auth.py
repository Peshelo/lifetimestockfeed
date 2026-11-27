from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.orm import Session, joinedload

from ..database import get_db
from ..deps import client_ip, get_current_user
from ..models import User
from ..schemas import ChangePasswordIn, LoginIn, TokenOut, UserOut
from ..security import create_access_token, hash_password, verify_password
from ..services import audit, utcnow_aware

router = APIRouter(prefix="/auth", tags=["auth"])


@router.post("/login", response_model=TokenOut)
def login(body: LoginIn, request: Request, db: Session = Depends(get_db)):
    user = db.scalars(
        select(User).options(joinedload(User.branch)).where(User.username == body.username.lower().strip())
    ).first()
    if user is None or not verify_password(body.password, user.password_hash):
        audit(db, None, "auth.login_failed", "user", None, f"Failed sign-in for '{body.username}'", ip=client_ip(request))
        db.commit()
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Incorrect username or password")
    if not user.active:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "This account has been deactivated")
    user.last_login_at = utcnow_aware()
    audit(db, user, "auth.login", "user", user.id, f"{user.full_name} signed in", branch_id=user.branch_id, ip=client_ip(request))
    db.commit()
    token = create_access_token(user.id, user.role.value, user.branch_id)
    return TokenOut(access_token=token, user=UserOut.model_validate(user))


@router.get("/me", response_model=UserOut)
def me(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    db.refresh(user, attribute_names=["branch"])
    return user


@router.post("/change-password", status_code=204)
def change_password(body: ChangePasswordIn, request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if not verify_password(body.current_password, user.password_hash):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Current password is incorrect")
    user.password_hash = hash_password(body.new_password)
    audit(db, user, "auth.password_changed", "user", user.id, f"{user.full_name} changed their password", ip=client_ip(request))
    db.commit()
