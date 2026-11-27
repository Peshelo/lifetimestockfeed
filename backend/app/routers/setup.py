"""First-run setup (no seed data needed in production) and public branding."""
from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.responses import FileResponse
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..config import UPLOAD_DIR, settings
from ..database import get_db
from ..deps import client_ip
from ..models import Branch, Role, User
from ..schemas import SetupIn, SetupStatus
from ..security import hash_password
from ..services import audit, get_setting, load_config, set_setting

router = APIRouter(tags=["setup"])


def logo_url(db: Session) -> str | None:
    path = get_setting(db, "logo_path")
    return "/api/branding/logo" if path and (UPLOAD_DIR / path).exists() else None


def logo_dark_url(db: Session) -> str | None:
    path = get_setting(db, "logo_dark_path")
    return "/api/branding/logo-dark" if path and (UPLOAD_DIR / path).exists() else None


@router.get("/setup/status", response_model=SetupStatus)
def setup_status(db: Session = Depends(get_db)):
    has_users = db.scalar(select(User.id).limit(1)) is not None
    return SetupStatus(
        setup_complete=bool(get_setting(db, "setup_complete")) and has_users,
        has_users=has_users,
        organisation_name=get_setting(db, "organisation_name") or "",
        logo_url=logo_url(db),
        demo_available=True,
    )


@router.post("/setup", response_model=SetupStatus, status_code=201)
def run_setup(body: SetupIn, request: Request, db: Session = Depends(get_db)):
    if db.scalar(select(User.id).limit(1)) is not None:
        raise HTTPException(status.HTTP_409_CONFLICT, "Setup has already been completed. Sign in as an administrator to change settings.")
    if body.load_demo_data:
        from ..seed import seed

        seed(db, force=True)
        db.commit()
        return setup_status(db)

    org = body.organisation.model_dump()
    for k, v in org.items():
        set_setting(db, k, v)
    set_setting(db, "currencies", [c.upper() for c in body.currencies] or ["USD"])
    if body.organisation.reporting_currency.upper() not in [c.upper() for c in body.currencies]:
        set_setting(db, "currencies", [body.organisation.reporting_currency.upper(), *[c.upper() for c in body.currencies]])
    set_setting(db, "deadline_time", body.deadline_time)

    admin = User(username=body.admin_username, full_name=body.admin_full_name.strip(), email=body.admin_email, password_hash=hash_password(body.admin_password), role=Role.admin, active=True)
    db.add(admin)
    db.flush()
    for b in body.branches:
        db.add(Branch(code=b.code.upper().strip(), name=b.name.strip(), region=b.region, daily_target=b.daily_target, pos_enabled=b.pos_enabled, active=True))
    set_setting(db, "setup_complete", True)
    audit(db, admin, "system.setup", "system", None, f"System set up for {body.organisation.organisation_name} with {len(body.branches)} branches", ip=client_ip(request))
    db.commit()
    return setup_status(db)


@router.get("/branding")
def branding(db: Session = Depends(get_db)):
    cfg = load_config(db)
    return {
        "organisation_name": cfg.organisation_name or "Head Office",
        "trading_name": cfg.trading_name,
        "logo_url": logo_url(db),
        "logo_dark_url": logo_dark_url(db),
        "reporting_currency": cfg.reporting_currency,
        "app_name": settings.app_name,
        "setup_complete": bool(cfg.setup_complete),
    }


@router.get("/branding/logo")
def logo(db: Session = Depends(get_db)):
    path = get_setting(db, "logo_path")
    if not path or not (UPLOAD_DIR / path).exists():
        raise HTTPException(404, "No logo uploaded")
    return FileResponse(UPLOAD_DIR / path, headers={"Cache-Control": "no-cache"})


@router.get("/branding/logo-dark")
def logo_dark(db: Session = Depends(get_db)):
    path = get_setting(db, "logo_dark_path")
    if not path or not (UPLOAD_DIR / path).exists():
        raise HTTPException(404, "No dark-surface logo uploaded")
    return FileResponse(UPLOAD_DIR / path, headers={"Cache-Control": "no-cache"})
