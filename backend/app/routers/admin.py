import secrets
from datetime import date, timedelta
from pathlib import Path

from fastapi import APIRouter, Depends, File, HTTPException, Request, UploadFile, status
from sqlalchemy import select
from sqlalchemy.orm import Session, joinedload

from ..config import UPLOAD_DIR, settings as app_settings
from ..database import get_db
from ..deps import client_ip, get_current_user, hash_api_key, require_admin, require_reviewer
from ..models import ApiKey, Branch, ExchangeRate, Role, User
from ..schemas_inventory import RetireBranchIn
from ..schemas import (
    ApiKeyCreated,
    ApiKeyIn,
    ApiKeyOut,
    BranchIn,
    BranchOut,
    BranchPatch,
    ConfigPatch,
    OrganisationIn,
    RateIn,
    RateOut,
    UserIn,
    UserOut,
    UserPatch,
)
from ..security import hash_password
from ..services import audit, get_setting, latest_rates, load_config, publish, set_setting, today_local, utcnow_aware

router = APIRouter(tags=["administration"])

SCOPES = ["pos:write", "submissions:read", "reports:read", "rates:read"]


# ---------- branches ----------
@router.get("/branches", response_model=list[BranchOut])
def list_branches(include_inactive: bool = False, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    stmt = select(Branch).order_by(Branch.name)
    if not include_inactive:
        stmt = stmt.where(Branch.active.is_(True))
    return db.scalars(stmt).all()


@router.post("/branches", response_model=BranchOut, status_code=201)
def create_branch(body: BranchIn, request: Request, user: User = Depends(require_admin), db: Session = Depends(get_db)):
    code = body.code.upper().strip()
    if db.scalars(select(Branch).where((Branch.code == code) | (Branch.name == body.name.strip()))).first():
        raise HTTPException(status.HTTP_409_CONFLICT, "A branch with that code or name already exists")
    branch = Branch(**{**body.model_dump(), "code": code, "name": body.name.strip()})
    db.add(branch)
    db.flush()
    audit(db, user, "branch.created", "branch", branch.id, f"Branch {branch.name} ({code}) created", branch_id=branch.id, ip=client_ip(request))
    db.commit()
    publish("branch.changed", {"id": branch.id, "name": branch.name})
    return branch


@router.patch("/branches/{branch_id}", response_model=BranchOut)
def update_branch(branch_id: int, body: BranchPatch, request: Request, user: User = Depends(require_admin), db: Session = Depends(get_db)):
    branch = db.get(Branch, branch_id)
    if not branch:
        raise HTTPException(404, "Branch not found")
    changes = body.model_dump(exclude_unset=True)
    for k, v in changes.items():
        setattr(branch, k, v)
    audit(db, user, "branch.updated", "branch", branch.id, f"Branch {branch.name} updated", details={k: str(v) for k, v in changes.items()}, branch_id=branch.id, ip=client_ip(request))
    db.commit()
    publish("branch.changed", {"id": branch.id, "name": branch.name})
    return branch


@router.post("/branches/{branch_id}/retire", response_model=BranchOut)
def retire_branch(branch_id: int, body: RetireBranchIn, request: Request, user: User = Depends(require_admin), db: Session = Depends(get_db)):
    """Retire a branch: stock returns to the warehouse, in-transit dispatches are cancelled, its users are deactivated,
    and it drops out of dashboards, the deadline monitor and the point of sale. History is kept."""
    from ..inventory_logic import return_branch_stock_to_hq

    branch = db.get(Branch, branch_id)
    if not branch:
        raise HTTPException(404, "Branch not found")
    if not branch.active:
        raise HTTPException(409, f"{branch.name} is already retired")
    moved = return_branch_stock_to_hq(db, user, branch, body.reason)
    users = db.scalars(select(User).where(User.branch_id == branch.id, User.active.is_(True))).all()
    for u in users:
        u.active = False
        u.token_version += 1
    branch.active = False
    branch.pos_enabled = False
    branch.retired_on = body.retired_on or today_local()
    branch.retire_reason = body.reason
    audit(db, user, "branch.retired", "branch", branch.id, f"Branch {branch.name} ({branch.code}) retired: {body.reason}. {len(moved)} product line(s) returned to the warehouse, {len(users)} account(s) deactivated",
          details={"reason": body.reason, "stock_returned": moved, "users_deactivated": [u.username for u in users]}, branch_id=branch.id, ip=client_ip(request))
    db.commit()
    publish("branch.changed", {"id": branch.id, "name": branch.name, "retired": True})
    publish("stock.updated", {"branch_id": None, "product_ids": [], "reason": "branch retired"})
    return branch


@router.post("/branches/{branch_id}/reactivate", response_model=BranchOut)
def reactivate_branch(branch_id: int, request: Request, user: User = Depends(require_admin), db: Session = Depends(get_db)):
    branch = db.get(Branch, branch_id)
    if not branch:
        raise HTTPException(404, "Branch not found")
    branch.active = True
    branch.retired_on = None
    branch.retire_reason = None
    audit(db, user, "branch.reactivated", "branch", branch.id, f"Branch {branch.name} ({branch.code}) reactivated; re-enable its user accounts and dispatch opening stock", branch_id=branch.id, ip=client_ip(request))
    db.commit()
    publish("branch.changed", {"id": branch.id, "name": branch.name})
    return branch


# ---------- users ----------
@router.get("/users", response_model=list[UserOut])
def list_users(user: User = Depends(require_admin), db: Session = Depends(get_db)):
    return db.scalars(select(User).options(joinedload(User.branch)).order_by(User.role, User.full_name)).all()


@router.post("/users", response_model=UserOut, status_code=201)
def create_user(body: UserIn, request: Request, user: User = Depends(require_admin), db: Session = Depends(get_db)):
    if body.role == Role.branch_user and body.branch_id is None:
        raise HTTPException(400, "Branch users must be assigned to a branch")
    if body.role != Role.branch_user:
        body.branch_id = None
    if body.branch_id is not None and db.get(Branch, body.branch_id) is None:
        raise HTTPException(404, "Branch not found")
    if db.scalars(select(User).where(User.username == body.username)).first():
        raise HTTPException(status.HTTP_409_CONFLICT, "Username already taken")
    new = User(username=body.username, full_name=body.full_name.strip(), email=body.email, password_hash=hash_password(body.password), role=body.role, branch_id=body.branch_id, must_change_password=body.must_change_password)
    db.add(new)
    db.flush()
    audit(db, user, "user.created", "user", new.id, f"User {new.username} created with role {new.role.value}", branch_id=new.branch_id, ip=client_ip(request))
    db.commit()
    db.refresh(new, attribute_names=["branch"])
    return new


@router.patch("/users/{user_id}", response_model=UserOut)
def update_user(user_id: int, body: UserPatch, request: Request, user: User = Depends(require_admin), db: Session = Depends(get_db)):
    target = db.get(User, user_id)
    if not target:
        raise HTTPException(404, "User not found")
    changes = body.model_dump(exclude_unset=True)
    pw = changes.pop("password", None)
    if pw:
        target.password_hash = hash_password(pw)
        changes["password"] = "(reset)"
    if target.id == user.id and changes.get("active") is False:
        raise HTTPException(400, "You cannot deactivate your own account")
    for k, v in changes.items():
        if k != "password":
            setattr(target, k, v)
    if target.role != Role.branch_user:
        target.branch_id = None
    audit(db, user, "user.updated", "user", target.id, f"User {target.username} updated", details=changes, branch_id=target.branch_id, ip=client_ip(request))
    db.commit()
    db.refresh(target, attribute_names=["branch"])
    return target


# ---------- organisation & configuration ----------
def config_out(db: Session) -> dict:
    cfg = load_config(db).as_dict()
    cfg["logo_url"] = "/api/branding/logo" if cfg.get("logo_path") and (UPLOAD_DIR / cfg["logo_path"]).exists() else None
    cfg["logo_dark_url"] = "/api/branding/logo-dark" if cfg.get("logo_dark_path") and (UPLOAD_DIR / cfg["logo_dark_path"]).exists() else None
    cfg.pop("logo_path", None)
    cfg.pop("logo_dark_path", None)
    cfg["timezone"] = app_settings.timezone
    cfg["ai_enabled"] = bool(app_settings.openai_api_key)
    cfg["ai_model"] = app_settings.openai_model if app_settings.openai_api_key else None
    return cfg


@router.get("/config")
def read_config(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return config_out(db)


@router.patch("/config")
def patch_config(body: ConfigPatch, request: Request, user: User = Depends(require_admin), db: Session = Depends(get_db)):
    changes = body.model_dump(exclude_unset=True, exclude_none=True)
    cfg = load_config(db)
    if "currencies" in changes:
        changes["currencies"] = [c.upper() for c in changes["currencies"]]
        if cfg.reporting_currency not in changes["currencies"]:
            changes["currencies"].insert(0, cfg.reporting_currency)
    for k, v in changes.items():
        set_setting(db, k, v)
    audit(db, user, "settings.updated", "settings", None, "Configuration updated", details=changes, ip=client_ip(request))
    db.commit()
    out = config_out(db)
    publish("settings.updated", {"deadline_time": out["deadline_time"]})
    return out


@router.patch("/organisation")
def patch_organisation(body: OrganisationIn, request: Request, user: User = Depends(require_admin), db: Session = Depends(get_db)):
    changes = body.model_dump()
    changes["reporting_currency"] = changes["reporting_currency"].upper()
    cfg = load_config(db)
    if changes["reporting_currency"] not in cfg.currencies:
        set_setting(db, "currencies", [changes["reporting_currency"], *cfg.currencies])
    for k, v in changes.items():
        set_setting(db, k, v)
    audit(db, user, "settings.organisation", "settings", None, "Organisation profile updated", details={k: v for k, v in changes.items() if v}, ip=client_ip(request))
    db.commit()
    publish("settings.updated", {"organisation_name": changes["organisation_name"]})
    return config_out(db)


@router.post("/organisation/logo")
async def upload_logo(request: Request, file: UploadFile = File(...), variant: str = "light", user: User = Depends(require_admin), db: Session = Depends(get_db)):
    """variant=light: used on white surfaces (reports, PDFs). variant=dark: used on the dark header and sign-in panel."""
    key = "logo_dark_path" if variant == "dark" else "logo_path"
    if file.content_type not in {"image/png", "image/jpeg", "image/svg+xml", "image/webp"}:
        raise HTTPException(400, "Upload a PNG, JPEG, WebP or SVG image")
    data = await file.read()
    if len(data) > 2 * 1024 * 1024:
        raise HTTPException(400, "Logo must be smaller than 2 MB")
    ext = {"image/png": "png", "image/jpeg": "jpg", "image/svg+xml": "svg", "image/webp": "webp"}[file.content_type]
    if ext != "svg":
        from io import BytesIO

        from PIL import Image

        try:
            img = Image.open(BytesIO(data))
            img.verify()
        except Exception:
            raise HTTPException(400, "The file is not a valid image")
    name = f"logo-{'dark-' if variant == 'dark' else ''}{secrets.token_hex(4)}.{ext}"
    (UPLOAD_DIR / name).write_bytes(data)
    old = get_setting(db, key)
    if old and (UPLOAD_DIR / old).exists():
        try:
            (UPLOAD_DIR / old).unlink()
        except OSError:
            pass
    set_setting(db, key, name)
    audit(db, user, "settings.logo", "settings", None, f"{'Dark-surface logo' if variant == 'dark' else 'Logo'} uploaded ({file.filename})", ip=client_ip(request))
    db.commit()
    publish("settings.updated", {"logo": True})
    return {"logo_url": "/api/branding/logo-dark" if variant == "dark" else "/api/branding/logo"}


@router.delete("/organisation/logo", status_code=204)
def remove_logo(request: Request, variant: str = "light", user: User = Depends(require_admin), db: Session = Depends(get_db)):
    key = "logo_dark_path" if variant == "dark" else "logo_path"
    old = get_setting(db, key)
    if old and (UPLOAD_DIR / old).exists():
        (UPLOAD_DIR / old).unlink()
    set_setting(db, key, "")
    audit(db, user, "settings.logo", "settings", None, f"{'Dark-surface logo' if variant == 'dark' else 'Logo'} removed", ip=client_ip(request))
    db.commit()
    publish("settings.updated", {"logo": True})


# ---------- exchange rates ----------
@router.get("/rates", response_model=list[RateOut])
def list_rates(currency: str | None = None, date_from: date | None = None, date_to: date | None = None, limit: int = 400, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    stmt = select(ExchangeRate).order_by(ExchangeRate.rate_date.desc(), ExchangeRate.currency)
    if currency:
        stmt = stmt.where(ExchangeRate.currency == currency.upper())
    if date_from:
        stmt = stmt.where(ExchangeRate.rate_date >= date_from)
    if date_to:
        stmt = stmt.where(ExchangeRate.rate_date <= date_to)
    return db.scalars(stmt.limit(min(limit, 2000))).all()


@router.get("/rates/latest")
def rates_latest(on: date | None = None, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    cfg = load_config(db)
    return {"reporting_currency": cfg.reporting_currency, "as_of": str(on or today_local()), "rates": latest_rates(db, cfg.reporting_currency, cfg.currencies, on)}


@router.post("/rates", response_model=RateOut, status_code=201)
def capture_rate(body: RateIn, request: Request, user: User = Depends(require_reviewer), db: Session = Depends(get_db)):
    cfg = load_config(db)
    if body.currency == cfg.reporting_currency:
        raise HTTPException(400, f"{body.currency} is the reporting currency; its rate is always 1")
    if body.currency not in cfg.currencies:
        raise HTTPException(400, f"{body.currency} is not an enabled currency")
    if body.rate_date > today_local():
        raise HTTPException(400, "Rate date cannot be in the future")
    row = db.scalars(select(ExchangeRate).where(ExchangeRate.currency == body.currency, ExchangeRate.rate_date == body.rate_date)).first()
    action = "rate.updated" if row else "rate.captured"
    if row:
        before = str(row.rate)
        row.rate, row.source, row.note, row.captured_by_id = body.rate, body.source, body.note, user.id
    else:
        before = None
        row = ExchangeRate(currency=body.currency, rate_date=body.rate_date, rate=body.rate, source=body.source, note=body.note, captured_by_id=user.id)
        db.add(row)
    db.flush()
    audit(db, user, action, "rate", row.id, f"{body.currency} rate for {body.rate_date:%d %b %Y} set to {body.rate} per {cfg.reporting_currency} ({body.source})", details={"before": before, "after": str(body.rate)}, ip=client_ip(request))
    db.commit()
    publish("rates.updated", {"currency": body.currency, "rate_date": str(body.rate_date), "rate": str(body.rate)})
    return row


@router.delete("/rates/{rate_id}", status_code=204)
def delete_rate(rate_id: int, request: Request, user: User = Depends(require_admin), db: Session = Depends(get_db)):
    row = db.get(ExchangeRate, rate_id)
    if not row:
        raise HTTPException(404, "Rate not found")
    audit(db, user, "rate.deleted", "rate", row.id, f"{row.currency} rate for {row.rate_date} ({row.rate}) deleted", ip=client_ip(request))
    db.delete(row)
    db.commit()
    publish("rates.updated", {"currency": row.currency})


# ---------- API keys ----------
@router.get("/api-keys", response_model=list[ApiKeyOut])
def list_keys(user: User = Depends(require_admin), db: Session = Depends(get_db)):
    return db.scalars(select(ApiKey).options(joinedload(ApiKey.branch)).order_by(ApiKey.created_at.desc())).all()


@router.get("/api-keys/scopes")
def list_scopes(user: User = Depends(require_admin)):
    return {"scopes": SCOPES}


@router.post("/api-keys", response_model=ApiKeyCreated, status_code=201)
def create_key(body: ApiKeyIn, request: Request, user: User = Depends(require_admin), db: Session = Depends(get_db)):
    bad = [s for s in body.scopes if s not in SCOPES]
    if bad:
        raise HTTPException(400, f"Unknown scope(s): {', '.join(bad)}")
    if body.branch_id is not None and db.get(Branch, body.branch_id) is None:
        raise HTTPException(404, "Branch not found")
    secret = "brms_" + secrets.token_urlsafe(32)
    key = ApiKey(
        name=body.name.strip(), prefix=secret[:12], key_hash=hash_api_key(secret), branch_id=body.branch_id, scopes=body.scopes,
        created_by_id=user.id, expires_at=(utcnow_aware() + timedelta(days=body.expires_in_days)) if body.expires_in_days else None,
    )
    db.add(key)
    db.flush()
    audit(db, user, "apikey.created", "apikey", key.id, f"API key '{key.name}' created ({key.prefix}…) scopes {', '.join(body.scopes)}", branch_id=body.branch_id, ip=client_ip(request))
    db.commit()
    db.refresh(key, attribute_names=["branch"])
    return ApiKeyCreated(key=ApiKeyOut.model_validate(key), secret=secret)


@router.post("/api-keys/{key_id}/revoke", response_model=ApiKeyOut)
def revoke_key(key_id: int, request: Request, user: User = Depends(require_admin), db: Session = Depends(get_db)):
    key = db.get(ApiKey, key_id)
    if not key:
        raise HTTPException(404, "API key not found")
    key.revoked_at = utcnow_aware()
    audit(db, user, "apikey.revoked", "apikey", key.id, f"API key '{key.name}' ({key.prefix}…) revoked", branch_id=key.branch_id, ip=client_ip(request))
    db.commit()
    db.refresh(key, attribute_names=["branch"])
    return key
