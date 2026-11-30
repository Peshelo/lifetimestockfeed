"""Shared domain helpers: configuration, FX, audit logging, notifications, time."""
import json
from dataclasses import dataclass, field
from datetime import date, datetime, time, timezone
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from .config import TZ, settings
from .models import AuditLog, ExchangeRate, Notification, SystemSetting, User
from .ws import hub

CENT = Decimal("0.01")

DEFAULT_CONFIG: dict[str, Any] = {
    "setup_complete": False,
    "organisation_name": "",
    "trading_name": "",
    "registration_number": "",
    "tax_number": "",
    "vat_number": "",
    "address": "",
    "city": "",
    "country": "Zimbabwe",
    "phone": "",
    "email": "",
    "website": "",
    "logo_path": "",
    "logo_dark_path": "",
    "fiscal_year_start_month": 1,
    "reporting_currency": "USD",
    "currencies": ["USD", "ZWG", "ZAR"],
    "categories": ["Mixed", "Feed sales", "Chick sales", "Stock medicine sales", "Supplement sales", "Equipment sales", "Services", "Other income"],
    "product_categories": ["Broiler feed", "Layer feed", "Pig feed", "Beef and dairy feed", "Small stock and pet feed", "Day-old chicks", "Stock medicine", "Supplements", "Equipment"],
    "units": ["bag", "kg", "litre", "unit", "chick"],
    "allow_negative_stock": False,
    "stockout_prompt": True,
    "channels": ["Mixed", "Cash", "Bank transfer", "Mobile money", "Card", "Cheque"],
    "deadline_time": "17:00",
    "pos_auto_close": True,         # auto-submit POS-fed branches at the deadline
    "require_source_reference": False,
    "analytics_window_days": 90,
    "forecast_horizon_days": 30,
}


@dataclass
class Config:
    values: dict[str, Any] = field(default_factory=dict)

    def __getattr__(self, item: str) -> Any:
        if item in self.values:
            return self.values[item]
        if item in DEFAULT_CONFIG:
            return DEFAULT_CONFIG[item]
        raise AttributeError(item)

    def as_dict(self) -> dict[str, Any]:
        return {**DEFAULT_CONFIG, **self.values}


def utcnow_aware() -> datetime:
    return datetime.now(timezone.utc)


def now_local() -> datetime:
    return datetime.now(TZ)


def today_local() -> date:
    return now_local().date()


def load_config(db: Session) -> Config:
    rows = db.scalars(select(SystemSetting)).all()
    values: dict[str, Any] = {}
    for r in rows:
        try:
            values[r.key] = json.loads(r.value)
        except json.JSONDecodeError:
            values[r.key] = r.value
    return Config(values)


def get_setting(db: Session, key: str) -> Any:
    row = db.get(SystemSetting, key)
    if row is None:
        return DEFAULT_CONFIG.get(key)
    try:
        return json.loads(row.value)
    except json.JSONDecodeError:
        return row.value


def set_setting(db: Session, key: str, value: Any) -> None:
    encoded = json.dumps(value)
    row = db.get(SystemSetting, key)
    if row:
        row.value = encoded
    else:
        db.add(SystemSetting(key=key, value=encoded))


def deadline_time(db: Session) -> time:
    hh, mm = str(get_setting(db, "deadline_time")).split(":")
    return time(int(hh), int(mm))


def is_past_deadline(db: Session, for_date: date) -> bool:
    now = now_local()
    if for_date < now.date():
        return True
    if for_date > now.date():
        return False
    return now.time() >= deadline_time(db)


# ---------------- foreign exchange ----------------
def rate_for(db: Session, currency: str, on: date, reporting_currency: str) -> Decimal | None:
    """Latest captured rate (currency units per 1 reporting unit) effective on or before `on`."""
    if currency == reporting_currency:
        return Decimal("1")
    row = db.scalars(
        select(ExchangeRate)
        .where(ExchangeRate.currency == currency, ExchangeRate.rate_date <= on)
        .order_by(ExchangeRate.rate_date.desc())
        .limit(1)
    ).first()
    return Decimal(row.rate) if row else None


def latest_rates(db: Session, reporting_currency: str, currencies: list[str], on: date | None = None) -> dict[str, dict[str, Any]]:
    out: dict[str, dict[str, Any]] = {reporting_currency: {"rate": "1", "rate_date": None, "source": "reporting currency"}}
    on = on or today_local()
    for c in currencies:
        if c == reporting_currency:
            continue
        row = db.scalars(
            select(ExchangeRate).where(ExchangeRate.currency == c, ExchangeRate.rate_date <= on).order_by(ExchangeRate.rate_date.desc()).limit(1)
        ).first()
        out[c] = {"rate": str(row.rate) if row else None, "rate_date": str(row.rate_date) if row else None, "source": row.source if row else None}
    return out


def convert(amount: Decimal, rate: Decimal) -> Decimal:
    if rate == 0:
        return Decimal("0.00")
    return (Decimal(amount) / Decimal(rate)).quantize(CENT, rounding=ROUND_HALF_UP)


# ---------------- audit / notify / publish ----------------
def audit(
    db: Session,
    actor: User | None,
    action: str,
    entity_type: str,
    entity_id: int | None,
    summary: str,
    details: dict[str, Any] | None = None,
    branch_id: int | None = None,
    ip: str | None = None,
    actor_name: str | None = None,
) -> AuditLog:
    entry = AuditLog(
        actor_id=actor.id if actor else None,
        actor_name=actor.full_name if actor else (actor_name or "System"),
        action=action,
        entity_type=entity_type,
        entity_id=entity_id,
        branch_id=branch_id,
        summary=summary,
        details=details,
        ip_address=ip,
    )
    db.add(entry)
    return entry


def notify(
    db: Session,
    kind: str,
    title: str,
    message: str,
    *,
    branch_id: int | None = None,
    for_head_office: bool = False,
    user_id: int | None = None,
    ref_date: date | None = None,
    submission_id: int | None = None,
) -> Notification:
    n = Notification(
        kind=kind, title=title, message=message, branch_id=branch_id, for_head_office=for_head_office,
        user_id=user_id, ref_date=ref_date, submission_id=submission_id, read_by=[],
    )
    db.add(n)
    return n


def publish(event: str, payload: dict[str, Any], branch_id: int | None = None) -> None:
    hub.publish_threadsafe(event, payload, branch_id)


def notification_visible_to(n: Notification, user: User) -> bool:
    from .models import HQ_ROLES

    if n.user_id is not None:
        return n.user_id == user.id
    if n.for_head_office and user.role in HQ_ROLES:
        return True
    if n.branch_id is not None and user.branch_id == n.branch_id:
        return True
    return False


def money(v: Decimal | float | int | None, currency: str = "") -> str:
    v = Decimal(v or 0).quantize(CENT)
    return f"{currency} {v:,.2f}".strip()
