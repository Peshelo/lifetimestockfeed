from datetime import date, datetime
from decimal import Decimal
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, field_validator

from .models import Role, SubmissionSource, SubmissionStatus


class ORM(BaseModel):
    model_config = ConfigDict(from_attributes=True)


# ---- auth ----
class LoginIn(BaseModel):
    username: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=1, max_length=200)


class BranchOut(ORM):
    id: int
    code: str
    name: str
    region: str | None = None
    address: str | None = None
    manager_name: str | None = None
    phone: str | None = None
    daily_target: Decimal | None = None
    pos_enabled: bool = False
    active: bool
    opened_on: date | None = None
    retired_on: date | None = None
    retire_reason: str | None = None


class UserOut(ORM):
    id: int
    username: str
    full_name: str
    email: str | None = None
    role: Role
    branch_id: int | None = None
    branch: BranchOut | None = None
    active: bool
    must_change_password: bool = False
    last_login_at: datetime | None = None
    locked_until: datetime | None = None
    failed_logins: int = 0


class TokenOut(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserOut


class ChangePasswordIn(BaseModel):
    current_password: str
    new_password: str = Field(min_length=8, max_length=200)


# ---- setup / organisation ----
class OrganisationIn(BaseModel):
    organisation_name: str = Field(min_length=2, max_length=160)
    trading_name: str | None = Field(default=None, max_length=160)
    registration_number: str | None = Field(default=None, max_length=64)
    tax_number: str | None = Field(default=None, max_length=64)
    vat_number: str | None = Field(default=None, max_length=64)
    address: str | None = Field(default=None, max_length=240)
    city: str | None = Field(default=None, max_length=80)
    country: str | None = Field(default="Zimbabwe", max_length=80)
    phone: str | None = Field(default=None, max_length=40)
    email: str | None = Field(default=None, max_length=160)
    website: str | None = Field(default=None, max_length=160)
    fiscal_year_start_month: int = Field(default=1, ge=1, le=12)
    reporting_currency: str = Field(default="USD", min_length=3, max_length=3)


class SetupBranchIn(BaseModel):
    code: str = Field(min_length=2, max_length=16)
    name: str = Field(min_length=2, max_length=120)
    region: str | None = None
    daily_target: Decimal | None = Field(default=None, ge=0)
    pos_enabled: bool = False


class SetupIn(BaseModel):
    organisation: OrganisationIn
    admin_username: str = Field(min_length=3, max_length=64, pattern=r"^[a-z0-9._-]+$")
    admin_full_name: str = Field(min_length=2, max_length=120)
    admin_email: str | None = None
    admin_password: str = Field(min_length=8, max_length=200)
    branches: list[SetupBranchIn] = []
    currencies: list[str] = ["USD", "ZWG", "ZAR"]
    deadline_time: str = Field(default="17:00", pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    load_demo_data: bool = False


class SetupStatus(BaseModel):
    setup_complete: bool
    has_users: bool
    organisation_name: str
    logo_url: str | None
    demo_available: bool


class ConfigPatch(BaseModel):
    currencies: list[str] | None = None
    categories: list[str] | None = None
    channels: list[str] | None = None
    deadline_time: str | None = Field(default=None, pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    pos_auto_close: bool | None = None
    require_source_reference: bool | None = None
    analytics_window_days: int | None = Field(default=None, ge=28, le=730)
    forecast_horizon_days: int | None = Field(default=None, ge=7, le=120)

    @field_validator("currencies", "categories", "channels")
    @classmethod
    def _clean(cls, v: list[str] | None) -> list[str] | None:
        if v is None:
            return v
        seen: list[str] = []
        for item in v:
            s = item.strip()
            if s and s not in seen:
                seen.append(s)
        if not seen:
            raise ValueError("list cannot be empty")
        return seen


# ---- branches / users (admin) ----
class BranchIn(BaseModel):
    code: str = Field(min_length=2, max_length=16)
    name: str = Field(min_length=2, max_length=120)
    region: str | None = None
    address: str | None = None
    manager_name: str | None = None
    phone: str | None = None
    daily_target: Decimal | None = Field(default=None, ge=0)
    pos_enabled: bool = False
    active: bool = True
    opened_on: date | None = None


class BranchPatch(BaseModel):
    name: str | None = None
    region: str | None = None
    address: str | None = None
    manager_name: str | None = None
    phone: str | None = None
    daily_target: Decimal | None = Field(default=None, ge=0)
    pos_enabled: bool | None = None
    active: bool | None = None
    opened_on: date | None = None


class UserIn(BaseModel):
    username: str = Field(min_length=3, max_length=64, pattern=r"^[a-z0-9._-]+$")
    full_name: str = Field(min_length=2, max_length=120)
    email: str | None = None
    password: str = Field(min_length=8, max_length=200)
    role: Role
    branch_id: int | None = None
    must_change_password: bool = True


class UserPatch(BaseModel):
    full_name: str | None = None
    email: str | None = None
    role: Role | None = None
    branch_id: int | None = None
    active: bool | None = None
    password: str | None = Field(default=None, min_length=8, max_length=200)
    must_change_password: bool | None = None


# ---- exchange rates ----
class RateIn(BaseModel):
    currency: str = Field(min_length=3, max_length=3)
    rate_date: date
    rate: Decimal = Field(gt=0, decimal_places=6)
    source: str = Field(default="RBZ interbank", max_length=64)
    note: str | None = Field(default=None, max_length=240)

    @field_validator("currency")
    @classmethod
    def _upper(cls, v: str) -> str:
        return v.upper()


class RateOut(ORM):
    id: int
    currency: str
    rate_date: date
    rate: Decimal
    source: str
    note: str | None
    created_at: datetime


# ---- submissions ----
class LineIn(BaseModel):
    currency: str = Field(min_length=3, max_length=3)
    category: str = Field(default="Mixed", max_length=64)
    payment_channel: str = Field(default="Mixed", max_length=64)
    gross_amount: Decimal = Field(ge=0, le=Decimal("999999999999.99"), decimal_places=2)
    refunds: Decimal = Field(default=Decimal("0"), ge=0, decimal_places=2)
    transaction_count: int | None = Field(default=None, ge=0)

    @field_validator("currency")
    @classmethod
    def _upper(cls, v: str) -> str:
        return v.upper()


class SubmissionIn(BaseModel):
    reporting_date: date
    lines: list[LineIn] = Field(min_length=1, max_length=60)
    transaction_count: int | None = Field(default=None, ge=0)
    customer_count: int | None = Field(default=None, ge=0)
    staff_on_duty: int | None = Field(default=None, ge=0)
    trading_hours: Decimal | None = Field(default=None, ge=0, le=24)
    opening_time: str | None = Field(default=None, pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    closing_time: str | None = Field(default=None, pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    source_reference: str | None = Field(default=None, max_length=120)
    comments: str | None = Field(default=None, max_length=2000)
    branch_id: int | None = None  # honoured for Head Office roles capturing on behalf of a branch


class SubmissionAmend(SubmissionIn):
    reporting_date: date | None = None  # cannot be changed on amend; ignored
    reason: str = Field(min_length=3, max_length=500)


class FromPosIn(BaseModel):
    reporting_date: date | None = None
    branch_id: int | None = None
    customer_count: int | None = None
    staff_on_duty: int | None = None
    comments: str | None = None


class ReviewIn(BaseModel):
    note: str | None = Field(default=None, max_length=1000)


class ReconcileIn(BaseModel):
    reconciled_amount: Decimal = Field(ge=0, decimal_places=2)
    reconciliation_reference: str = Field(min_length=1, max_length=120)
    note: str | None = Field(default=None, max_length=1000)


class UserBrief(ORM):
    id: int
    full_name: str
    username: str


class LineOut(ORM):
    id: int
    currency: str
    category: str
    payment_channel: str
    gross_amount: Decimal
    refunds: Decimal
    net_amount: Decimal
    transaction_count: int | None
    fx_rate: Decimal
    reporting_amount: Decimal


class RevisionOut(ORM):
    version: int
    total_reporting: Decimal
    snapshot: dict
    reason: str | None
    changed_by: UserBrief
    changed_at: datetime


class SubmissionOut(ORM):
    id: int
    reference: str
    branch: BranchOut
    reporting_date: date
    status: SubmissionStatus
    source: SubmissionSource
    version: int
    reporting_currency: str
    total_reporting: Decimal
    gross_reporting: Decimal
    refunds_reporting: Decimal
    totals_by_currency: dict | None
    transaction_count: int | None
    customer_count: int | None
    staff_on_duty: int | None
    trading_hours: Decimal | None
    opening_time: str | None
    closing_time: str | None
    source_reference: str | None
    comments: str | None
    submitted_by: UserBrief
    submitted_at: datetime
    updated_at: datetime
    reviewed_by: UserBrief | None
    reviewed_at: datetime | None
    review_note: str | None
    reconciled_at: datetime | None
    reconciliation_reference: str | None
    reconciled_amount: Decimal | None
    lines: list[LineOut]


class SubmissionDetail(SubmissionOut):
    revisions: list[RevisionOut]


class SubmissionPage(BaseModel):
    items: list[SubmissionOut]
    total: int


# ---- POS ----
class PosTransactionIn(BaseModel):
    external_id: str = Field(min_length=1, max_length=64)
    occurred_at: datetime | None = None
    amount: Decimal = Field(decimal_places=2)
    currency: str = Field(min_length=3, max_length=3)
    payment_channel: str = Field(default="Cash", max_length=64)
    category: str = Field(default="Retail sales", max_length=64)
    terminal_id: str | None = Field(default=None, max_length=64)
    cashier: str | None = Field(default=None, max_length=120)
    items: list[dict[str, Any]] | None = None
    branch_code: str | None = None  # required when the API key is not bound to one branch

    @field_validator("currency")
    @classmethod
    def _upper(cls, v: str) -> str:
        return v.upper()


class PosBatchIn(BaseModel):
    transactions: list[PosTransactionIn] = Field(min_length=1, max_length=500)


class PosTransactionOut(ORM):
    id: int
    branch_id: int
    external_id: str
    occurred_at: datetime
    business_date: date
    currency: str
    amount: Decimal
    payment_channel: str
    category: str
    terminal_id: str | None
    cashier: str | None
    items: list | None


class PosSummary(BaseModel):
    branch: BranchOut
    business_date: date
    transactions: int
    refunds: int
    by_currency: dict[str, str]
    total_reporting: Decimal
    last_transaction_at: datetime | None
    submission_id: int | None
    submission_status: str | None
    rates: dict[str, Any]


# ---- API keys ----
class ApiKeyIn(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    branch_id: int | None = None
    scopes: list[str] = ["pos:write"]
    expires_in_days: int | None = Field(default=None, ge=1, le=3650)


class ApiKeyOut(ORM):
    id: int
    name: str
    prefix: str
    branch_id: int | None
    branch: BranchOut | None
    scopes: list
    created_at: datetime
    expires_at: datetime | None
    last_used_at: datetime | None
    revoked_at: datetime | None
    request_count: int


class ApiKeyCreated(BaseModel):
    key: ApiKeyOut
    secret: str  # shown once


# ---- imports ----
class ImportPreview(BaseModel):
    batch_id: int
    kind: str
    filename: str
    rows_total: int
    rows_valid: int
    rows_invalid: int
    errors: list[dict[str, Any]]
    sample: list[dict[str, Any]]
    summary: dict[str, Any]


class ImportResult(BaseModel):
    batch_id: int
    status: str
    result: dict[str, Any]


# ---- dashboard / reports ----
class BranchRow(BaseModel):
    branch: BranchOut
    amount: Decimal
    by_currency: dict[str, str]
    status: str  # draft | submitted | queried | returned | approved | pending | overdue
    submission_id: int | None
    reference: str | None
    submitted_at: datetime | None
    submitted_by: str | None
    online: bool
    pos_live: Decimal | None  # running POS total (reporting currency) when the day is not closed yet
    pos_transactions: int | None
    target: Decimal | None
    attainment: float | None


class TrendPoint(BaseModel):
    date: date
    amount: Decimal
    approved_amount: Decimal
    branches_reported: int


class DashboardOut(BaseModel):
    date: date
    today: date
    deadline: str
    past_deadline: bool
    currency: str
    total: Decimal
    approved_total: Decimal
    pos_live_total: Decimal
    by_currency: dict[str, str]
    rates: dict[str, Any]
    branches_total: int
    branches_reported: int
    awaiting_review: int
    queried: int
    overdue: int
    week_to_date: Decimal
    month_to_date: Decimal
    previous_day_total: Decimal
    target_total: Decimal | None
    rows: list[BranchRow]
    trend: list[TrendPoint]
    presence: dict[str, Any]
    feeds: dict[str, Any] | None = None  # month-to-date units produced, bought, distributed and sold


class ReportRow(BaseModel):
    period: str
    period_start: date
    period_end: date
    branch: BranchOut | None
    submissions: int
    approved: int
    amount: Decimal
    approved_amount: Decimal
    gross: Decimal
    refunds: Decimal
    transactions: int
    by_currency: dict[str, str]


class ReportOut(BaseModel):
    granularity: str
    date_from: date
    date_to: date
    currency: str
    rows: list[ReportRow]
    by_category: list[dict[str, Any]]
    by_channel: list[dict[str, Any]]
    by_currency: list[dict[str, Any]]
    grand_total: Decimal
    grand_approved: Decimal
    grand_gross: Decimal
    grand_refunds: Decimal
    grand_transactions: int


# ---- audit / notifications / settings ----
class AuditOut(ORM):
    id: int
    at: datetime
    actor_name: str
    action: str
    entity_type: str
    entity_id: int | None
    branch_id: int | None
    summary: str
    details: dict | None
    ip_address: str | None


class NotificationOut(ORM):
    id: int
    created_at: datetime
    kind: str
    title: str
    message: str
    ref_date: date | None
    submission_id: int | None
    branch_id: int | None
    read: bool = False


# ---- analytics ----
class BriefIn(BaseModel):
    branch_id: int | None = None
    as_of: date | None = None
    regenerate: bool = False


class AskIn(BaseModel):
    question: str = Field(min_length=3, max_length=1000)
    branch_id: int | None = None
    as_of: date | None = None


class NarrativeOut(BaseModel):
    narrative: str
    model: str | None
    cached: bool
    generated_at: datetime
    ai_enabled: bool
