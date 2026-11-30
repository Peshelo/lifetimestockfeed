import enum
from datetime import date, datetime, timezone
from decimal import Decimal

from sqlalchemy import (
    JSON,
    Boolean,
    Date,
    DateTime,
    Enum,
    ForeignKey,
    Integer,
    Numeric,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .database import Base


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class Role(str, enum.Enum):
    branch_user = "branch_user"   # captures and submits branch revenue
    reviewer = "reviewer"         # Head Office finance: reviews, queries, approves, reconciles
    management = "management"     # Head Office management: read-only consolidated view
    admin = "admin"               # system administrator


HQ_ROLES = {Role.reviewer, Role.management, Role.admin}
REVIEW_ROLES = {Role.reviewer, Role.admin}


class SubmissionStatus(str, enum.Enum):
    draft = "draft"           # built from POS feed, not yet closed by the branch
    submitted = "submitted"   # awaiting Head Office review
    queried = "queried"       # Head Office raised a question, branch to respond
    returned = "returned"     # sent back for correction
    approved = "approved"     # verified and locked


class SubmissionSource(str, enum.Enum):
    manual = "manual"
    import_ = "import"
    pos = "pos"


class Branch(Base):
    __tablename__ = "branches"

    id: Mapped[int] = mapped_column(primary_key=True)
    code: Mapped[str] = mapped_column(String(16), unique=True, nullable=False)
    name: Mapped[str] = mapped_column(String(120), unique=True, nullable=False)
    region: Mapped[str | None] = mapped_column(String(120))
    address: Mapped[str | None] = mapped_column(String(240))
    manager_name: Mapped[str | None] = mapped_column(String(120))
    phone: Mapped[str | None] = mapped_column(String(40))
    daily_target: Mapped[Decimal | None] = mapped_column(Numeric(14, 2))  # in reporting currency
    pos_enabled: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    opened_on: Mapped[date | None] = mapped_column(Date)
    retired_on: Mapped[date | None] = mapped_column(Date)
    retire_reason: Mapped[str | None] = mapped_column(String(240))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    users: Mapped[list["User"]] = relationship(back_populates="branch")
    submissions: Mapped[list["Submission"]] = relationship(back_populates="branch")


class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(primary_key=True)
    username: Mapped[str] = mapped_column(String(64), unique=True, nullable=False, index=True)
    full_name: Mapped[str] = mapped_column(String(120), nullable=False)
    email: Mapped[str | None] = mapped_column(String(200))
    password_hash: Mapped[str] = mapped_column(String(200), nullable=False)
    role: Mapped[Role] = mapped_column(Enum(Role), nullable=False, default=Role.branch_user)
    branch_id: Mapped[int | None] = mapped_column(ForeignKey("branches.id"))
    active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    must_change_password: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    last_login_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # account security
    failed_logins: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    locked_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    token_version: Mapped[int] = mapped_column(Integer, default=0, nullable=False)  # bump to sign the user out everywhere
    last_login_ip: Mapped[str | None] = mapped_column(String(64))

    branch: Mapped[Branch | None] = relationship(back_populates="users")


class ExchangeRate(Base):
    """Units of `currency` per 1 unit of the reporting currency, effective from rate_date."""

    __tablename__ = "exchange_rates"
    __table_args__ = (UniqueConstraint("currency", "rate_date", name="uq_rate_currency_date"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    currency: Mapped[str] = mapped_column(String(3), nullable=False, index=True)
    rate_date: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    rate: Mapped[Decimal] = mapped_column(Numeric(18, 6), nullable=False)
    source: Mapped[str] = mapped_column(String(64), nullable=False, default="RBZ interbank")
    note: Mapped[str | None] = mapped_column(String(240))
    captured_by_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class Submission(Base):
    """One revenue return per branch per reporting date, made up of currency/category/channel lines."""

    __tablename__ = "submissions"
    __table_args__ = (UniqueConstraint("branch_id", "reporting_date", name="uq_branch_date"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    reference: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    branch_id: Mapped[int] = mapped_column(ForeignKey("branches.id"), nullable=False, index=True)
    reporting_date: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    status: Mapped[SubmissionStatus] = mapped_column(Enum(SubmissionStatus), default=SubmissionStatus.submitted, nullable=False, index=True)
    source: Mapped[SubmissionSource] = mapped_column(Enum(SubmissionSource), default=SubmissionSource.manual, nullable=False)
    version: Mapped[int] = mapped_column(Integer, default=1, nullable=False)

    # consolidated figures (reporting currency), recomputed from lines on every change
    reporting_currency: Mapped[str] = mapped_column(String(3), nullable=False, default="USD")
    total_reporting: Mapped[Decimal] = mapped_column(Numeric(16, 2), nullable=False, default=0)   # net, converted
    gross_reporting: Mapped[Decimal] = mapped_column(Numeric(16, 2), nullable=False, default=0)
    refunds_reporting: Mapped[Decimal] = mapped_column(Numeric(16, 2), nullable=False, default=0)
    totals_by_currency: Mapped[dict | None] = mapped_column(JSON)  # {"USD": "1200.00", "ZWG": "35000.00"}

    # operational context for analytics
    transaction_count: Mapped[int | None] = mapped_column(Integer)
    customer_count: Mapped[int | None] = mapped_column(Integer)
    staff_on_duty: Mapped[int | None] = mapped_column(Integer)
    trading_hours: Mapped[Decimal | None] = mapped_column(Numeric(4, 1))
    opening_time: Mapped[str | None] = mapped_column(String(5))
    closing_time: Mapped[str | None] = mapped_column(String(5))
    source_reference: Mapped[str | None] = mapped_column(String(120))  # till / deposit / batch reference
    comments: Mapped[str | None] = mapped_column(Text)

    submitted_by_id: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    submitted_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)

    reviewed_by_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"))
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    review_note: Mapped[str | None] = mapped_column(Text)

    reconciled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    reconciliation_reference: Mapped[str | None] = mapped_column(String(120))
    reconciled_amount: Mapped[Decimal | None] = mapped_column(Numeric(16, 2))  # reporting currency

    branch: Mapped[Branch] = relationship(back_populates="submissions")
    submitted_by: Mapped[User] = relationship(foreign_keys=[submitted_by_id])
    reviewed_by: Mapped[User | None] = relationship(foreign_keys=[reviewed_by_id])
    lines: Mapped[list["SubmissionLine"]] = relationship(back_populates="submission", cascade="all, delete-orphan", order_by="SubmissionLine.id")
    revisions: Mapped[list["SubmissionRevision"]] = relationship(back_populates="submission", order_by="SubmissionRevision.version", cascade="all, delete-orphan")


class SubmissionLine(Base):
    __tablename__ = "submission_lines"

    id: Mapped[int] = mapped_column(primary_key=True)
    submission_id: Mapped[int] = mapped_column(ForeignKey("submissions.id"), nullable=False, index=True)
    currency: Mapped[str] = mapped_column(String(3), nullable=False)
    category: Mapped[str] = mapped_column(String(64), nullable=False)
    payment_channel: Mapped[str] = mapped_column(String(64), nullable=False)
    gross_amount: Mapped[Decimal] = mapped_column(Numeric(16, 2), nullable=False)
    refunds: Mapped[Decimal] = mapped_column(Numeric(16, 2), nullable=False, default=0)
    net_amount: Mapped[Decimal] = mapped_column(Numeric(16, 2), nullable=False)
    transaction_count: Mapped[int | None] = mapped_column(Integer)
    fx_rate: Mapped[Decimal] = mapped_column(Numeric(18, 6), nullable=False, default=1)  # currency units per reporting unit
    reporting_amount: Mapped[Decimal] = mapped_column(Numeric(16, 2), nullable=False)  # net converted

    submission: Mapped[Submission] = relationship(back_populates="lines")


class SubmissionRevision(Base):
    """Immutable snapshot of each version so original values survive amendments."""

    __tablename__ = "submission_revisions"

    id: Mapped[int] = mapped_column(primary_key=True)
    submission_id: Mapped[int] = mapped_column(ForeignKey("submissions.id"), nullable=False, index=True)
    version: Mapped[int] = mapped_column(Integer, nullable=False)
    total_reporting: Mapped[Decimal] = mapped_column(Numeric(16, 2), nullable=False)
    snapshot: Mapped[dict] = mapped_column(JSON, nullable=False)  # header fields + lines
    reason: Mapped[str | None] = mapped_column(Text)
    changed_by_id: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    changed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)

    submission: Mapped[Submission] = relationship(back_populates="revisions")
    changed_by: Mapped[User] = relationship()


class ApiKey(Base):
    """Integration credentials (POS, accounting). Only the SHA-256 hash is stored."""

    __tablename__ = "api_keys"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    prefix: Mapped[str] = mapped_column(String(12), nullable=False, index=True)
    key_hash: Mapped[str] = mapped_column(String(64), nullable=False, unique=True)
    branch_id: Mapped[int | None] = mapped_column(ForeignKey("branches.id"))  # None = all branches
    scopes: Mapped[list] = mapped_column(JSON, nullable=False, default=list)  # pos:write, submissions:read, reports:read, rates:read
    created_by_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    request_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)

    branch: Mapped[Branch | None] = relationship()


class PosTransaction(Base):
    """A sale (or refund) pushed by a branch point-of-sale system."""

    __tablename__ = "pos_transactions"
    __table_args__ = (UniqueConstraint("branch_id", "external_id", name="uq_pos_branch_external"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    branch_id: Mapped[int] = mapped_column(ForeignKey("branches.id"), nullable=False, index=True)
    api_key_id: Mapped[int | None] = mapped_column(ForeignKey("api_keys.id"))
    external_id: Mapped[str] = mapped_column(String(64), nullable=False)
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    business_date: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    currency: Mapped[str] = mapped_column(String(3), nullable=False)
    amount: Mapped[Decimal] = mapped_column(Numeric(16, 2), nullable=False)  # negative for refunds
    payment_channel: Mapped[str] = mapped_column(String(64), nullable=False)
    category: Mapped[str] = mapped_column(String(64), nullable=False)
    terminal_id: Mapped[str | None] = mapped_column(String(64))
    cashier: Mapped[str | None] = mapped_column(String(120))
    items: Mapped[list | None] = mapped_column(JSON)
    sale_id: Mapped[int | None] = mapped_column(Integer, index=True)  # set when the sale was rung up on the built-in point of sale
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    branch: Mapped[Branch] = relationship()


class ImportBatch(Base):
    """Two-step Excel import: upload and validate (preview), then commit."""

    __tablename__ = "import_batches"

    id: Mapped[int] = mapped_column(primary_key=True)
    kind: Mapped[str] = mapped_column(String(32), nullable=False)  # branches | users | rates | submissions
    filename: Mapped[str] = mapped_column(String(240), nullable=False)
    uploaded_by_id: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="previewed")  # previewed | committed | discarded
    rows_total: Mapped[int] = mapped_column(Integer, default=0)
    rows_valid: Mapped[int] = mapped_column(Integer, default=0)
    rows_invalid: Mapped[int] = mapped_column(Integer, default=0)
    payload: Mapped[list] = mapped_column(JSON, nullable=False, default=list)   # validated rows
    errors: Mapped[list] = mapped_column(JSON, nullable=False, default=list)    # [{row, field, message}]
    committed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    result: Mapped[dict | None] = mapped_column(JSON)


class AnalyticsSnapshot(Base):
    """Cached analyst output so the same brief is not regenerated (and billed) repeatedly."""

    __tablename__ = "analytics_snapshots"

    id: Mapped[int] = mapped_column(primary_key=True)
    kind: Mapped[str] = mapped_column(String(32), nullable=False)  # brief | question
    scope_key: Mapped[str] = mapped_column(String(64), nullable=False, index=True)  # e.g. all:2026-11-26
    as_of: Mapped[date] = mapped_column(Date, nullable=False)
    question: Mapped[str | None] = mapped_column(Text)
    metrics: Mapped[dict | None] = mapped_column(JSON)
    narrative: Mapped[str] = mapped_column(Text, nullable=False)
    model: Mapped[str | None] = mapped_column(String(64))
    created_by_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class AuditLog(Base):
    __tablename__ = "audit_log"

    id: Mapped[int] = mapped_column(primary_key=True)
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False, index=True)
    actor_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"))
    actor_name: Mapped[str] = mapped_column(String(120), nullable=False)
    action: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    entity_type: Mapped[str] = mapped_column(String(32), nullable=False)
    entity_id: Mapped[int | None] = mapped_column(Integer)
    branch_id: Mapped[int | None] = mapped_column(ForeignKey("branches.id"))
    summary: Mapped[str] = mapped_column(Text, nullable=False)
    details: Mapped[dict | None] = mapped_column(JSON)
    ip_address: Mapped[str | None] = mapped_column(String(64))


class Notification(Base):
    __tablename__ = "notifications"

    id: Mapped[int] = mapped_column(primary_key=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False, index=True)
    user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), index=True)
    branch_id: Mapped[int | None] = mapped_column(ForeignKey("branches.id"))
    for_head_office: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    kind: Mapped[str] = mapped_column(String(32), nullable=False)
    title: Mapped[str] = mapped_column(String(160), nullable=False)
    message: Mapped[str] = mapped_column(Text, nullable=False)
    ref_date: Mapped[date | None] = mapped_column(Date)
    submission_id: Mapped[int | None] = mapped_column(ForeignKey("submissions.id"))
    read_by: Mapped[list | None] = mapped_column(JSON, default=list)


class SystemSetting(Base):
    """Key/value configuration. Values are JSON-encoded so lists and objects can be stored."""

    __tablename__ = "system_settings"

    key: Mapped[str] = mapped_column(String(64), primary_key=True)
    value: Mapped[str] = mapped_column(Text, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)


class ChatMessage(Base):
    """Assistant conversation history per user (one rolling session each)."""

    __tablename__ = "chat_messages"

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False, index=True)
    role: Mapped[str] = mapped_column(String(16), nullable=False)  # user | assistant
    content: Mapped[str] = mapped_column(Text, nullable=False)       # user text or assistant markdown reply
    payload: Mapped[dict | None] = mapped_column(JSON)               # charts, tables, actions, suggestions, tool trace
    page: Mapped[str | None] = mapped_column(String(120))
    model: Mapped[str | None] = mapped_column(String(64))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)


class GeneratedReport(Base):
    """A PDF report produced by the report engine (from a page, the API or the assistant)."""

    __tablename__ = "generated_reports"

    id: Mapped[int] = mapped_column(primary_key=True)
    kind: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    params: Mapped[dict | None] = mapped_column(JSON)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False, index=True)
    branch_id: Mapped[int | None] = mapped_column(ForeignKey("branches.id"))  # scope the report was produced under
    filename: Mapped[str] = mapped_column(String(240), nullable=False)
    path: Mapped[str] = mapped_column(String(400), nullable=False)
    size_bytes: Mapped[int] = mapped_column(Integer, default=0)
    pages: Mapped[int] = mapped_column(Integer, default=0)
    ai_used: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    source: Mapped[str] = mapped_column(String(16), nullable=False, default="page")  # page | assistant | api
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)


# =====================================================================================
# Products, inventory, point of sale and customers
# =====================================================================================
HQ_LOCATION = 0  # location_id of the Head Office warehouse (branches use their branch id)


class MovementType(str, enum.Enum):
    opening = "opening"            # opening balance / import
    production = "production"      # produced into the HQ warehouse
    dispatch = "dispatch"          # left HQ for a branch (in transit)
    receipt = "receipt"            # received at the branch
    sale = "sale"                  # sold at the point of sale
    sale_void = "sale_void"        # sale voided, stock restored
    adjustment = "adjustment"      # stock count correction (signed)
    write_off = "write_off"        # damaged / expired
    return_to_hq = "return_to_hq"  # branch stock returned (e.g. on retirement)


class Product(Base):
    __tablename__ = "products"

    id: Mapped[int] = mapped_column(primary_key=True)
    sku: Mapped[str] = mapped_column(String(32), unique=True, nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    category: Mapped[str] = mapped_column(String(64), nullable=False, default="Poultry feed")
    unit: Mapped[str] = mapped_column(String(16), nullable=False, default="bag")   # bag | litre | kg | unit
    pack_size: Mapped[str | None] = mapped_column(String(32))                       # e.g. "50 kg"
    price: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False, default=0)   # selling price, reporting currency
    cost: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False, default=0)    # production / purchase cost, reporting currency
    revenue_category: Mapped[str] = mapped_column(String(64), nullable=False, default="Feed sales")  # submission line category
    reorder_days_cover: Mapped[int] = mapped_column(Integer, nullable=False, default=14)
    min_stock: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False, default=0)
    icon: Mapped[str | None] = mapped_column(String(32))  # picture key used by the point of sale
    description: Mapped[str | None] = mapped_column(Text)
    sourcing: Mapped[str] = mapped_column(String(16), nullable=False, default="produced")  # produced | bought
    supplier: Mapped[str | None] = mapped_column(String(120))                             # usual supplier for bought-in lines
    active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)


class StockBalance(Base):
    """Quantity on hand per product per location (0 = Head Office warehouse)."""

    __tablename__ = "stock_balances"
    __table_args__ = (UniqueConstraint("product_id", "location_id", name="uq_stock_product_location"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id"), nullable=False, index=True)
    location_id: Mapped[int] = mapped_column(Integer, nullable=False, default=HQ_LOCATION, index=True)
    quantity: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False, default=0)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)

    product: Mapped[Product] = relationship()


class StockMovement(Base):
    """Immutable stock ledger: every change of a balance, with the balance after the change."""

    __tablename__ = "stock_movements"

    id: Mapped[int] = mapped_column(primary_key=True)
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False, index=True)
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id"), nullable=False, index=True)
    location_id: Mapped[int] = mapped_column(Integer, nullable=False, index=True)
    movement_type: Mapped[MovementType] = mapped_column(Enum(MovementType), nullable=False, index=True)
    quantity: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False)  # signed
    balance_after: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False)
    unit_cost: Mapped[Decimal | None] = mapped_column(Numeric(14, 2))
    reference: Mapped[str | None] = mapped_column(String(64), index=True)
    note: Mapped[str | None] = mapped_column(String(240))
    actor_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"))
    transfer_id: Mapped[int | None] = mapped_column(ForeignKey("stock_transfers.id"))
    sale_id: Mapped[int | None] = mapped_column(ForeignKey("sales.id"))

    product: Mapped[Product] = relationship()


class ProductionBatch(Base):
    """Stock intake into the warehouse: a production run (source=produced) or a purchase from a supplier (source=bought)."""

    __tablename__ = "production_batches"

    id: Mapped[int] = mapped_column(primary_key=True)
    batch_no: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id"), nullable=False, index=True)
    quantity: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False)
    unit_cost: Mapped[Decimal | None] = mapped_column(Numeric(14, 2))
    produced_on: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    source: Mapped[str] = mapped_column(String(16), nullable=False, default="produced")  # produced | bought
    supplier: Mapped[str | None] = mapped_column(String(120))
    reference: Mapped[str | None] = mapped_column(String(64))  # supplier invoice / GRN
    note: Mapped[str | None] = mapped_column(String(240))
    recorded_by_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    product: Mapped[Product] = relationship()


class TransferStatus(str, enum.Enum):
    dispatched = "dispatched"
    received = "received"
    cancelled = "cancelled"


class StockTransfer(Base):
    """A dispatch of stock from the Head Office warehouse to a branch."""

    __tablename__ = "stock_transfers"

    id: Mapped[int] = mapped_column(primary_key=True)
    reference: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    branch_id: Mapped[int] = mapped_column(ForeignKey("branches.id"), nullable=False, index=True)
    status: Mapped[TransferStatus] = mapped_column(Enum(TransferStatus), nullable=False, default=TransferStatus.dispatched, index=True)
    note: Mapped[str | None] = mapped_column(String(240))
    dispatched_by_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"))
    dispatched_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    received_by_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"))
    received_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    branch: Mapped[Branch] = relationship()
    lines: Mapped[list["StockTransferLine"]] = relationship(back_populates="transfer", cascade="all, delete-orphan", order_by="StockTransferLine.id")


class StockTransferLine(Base):
    __tablename__ = "stock_transfer_lines"

    id: Mapped[int] = mapped_column(primary_key=True)
    transfer_id: Mapped[int] = mapped_column(ForeignKey("stock_transfers.id"), nullable=False, index=True)
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id"), nullable=False)
    quantity: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False)
    quantity_received: Mapped[Decimal | None] = mapped_column(Numeric(14, 2))
    unit_cost: Mapped[Decimal | None] = mapped_column(Numeric(14, 2))

    transfer: Mapped[StockTransfer] = relationship(back_populates="lines")
    product: Mapped[Product] = relationship()


class CustomerType(str, enum.Enum):
    individual = "individual"
    company = "company"


class Customer(Base):
    __tablename__ = "customers"

    id: Mapped[int] = mapped_column(primary_key=True)
    customer_type: Mapped[CustomerType] = mapped_column(Enum(CustomerType), nullable=False, default=CustomerType.individual, index=True)
    name: Mapped[str] = mapped_column(String(160), nullable=False, index=True)
    phone: Mapped[str | None] = mapped_column(String(40), index=True)
    email: Mapped[str | None] = mapped_column(String(200))
    reference_number: Mapped[str | None] = mapped_column(String(64))  # national ID or company registration number
    tax_number: Mapped[str | None] = mapped_column(String(64))
    address: Mapped[str | None] = mapped_column(String(240))
    city: Mapped[str | None] = mapped_column(String(120))
    branch_id: Mapped[int | None] = mapped_column(ForeignKey("branches.id"), index=True)  # home branch (where first registered)
    notes: Mapped[str | None] = mapped_column(Text)
    active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    created_by_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    branch: Mapped[Branch | None] = relationship()


class SaleStatus(str, enum.Enum):
    completed = "completed"
    voided = "voided"


class Sale(Base):
    """A till transaction rung up on the branch point of sale (or posted by an integrated POS with line items)."""

    __tablename__ = "sales"

    id: Mapped[int] = mapped_column(primary_key=True)
    receipt_no: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    branch_id: Mapped[int] = mapped_column(ForeignKey("branches.id"), nullable=False, index=True)
    business_date: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False, index=True)
    cashier_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"))
    cashier_name: Mapped[str | None] = mapped_column(String(120))
    customer_id: Mapped[int | None] = mapped_column(ForeignKey("customers.id"), index=True)
    currency: Mapped[str] = mapped_column(String(3), nullable=False)
    fx_rate: Mapped[Decimal] = mapped_column(Numeric(18, 6), nullable=False, default=1)
    subtotal: Mapped[Decimal] = mapped_column(Numeric(16, 2), nullable=False, default=0)       # native, before discount
    discount: Mapped[Decimal] = mapped_column(Numeric(16, 2), nullable=False, default=0)       # native
    total: Mapped[Decimal] = mapped_column(Numeric(16, 2), nullable=False, default=0)          # native, after discount
    total_reporting: Mapped[Decimal] = mapped_column(Numeric(16, 2), nullable=False, default=0)
    cost_reporting: Mapped[Decimal] = mapped_column(Numeric(16, 2), nullable=False, default=0)
    payment_channel: Mapped[str] = mapped_column(String(64), nullable=False)
    payment_reference: Mapped[str | None] = mapped_column(String(120))
    status: Mapped[SaleStatus] = mapped_column(Enum(SaleStatus), nullable=False, default=SaleStatus.completed, index=True)
    voided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    voided_by_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"))
    void_reason: Mapped[str | None] = mapped_column(String(240))
    note: Mapped[str | None] = mapped_column(String(240))
    source: Mapped[str] = mapped_column(String(16), nullable=False, default="pos")  # pos | api
    terminal_id: Mapped[str | None] = mapped_column(String(64))

    branch: Mapped[Branch] = relationship()
    customer: Mapped[Customer | None] = relationship()
    cashier: Mapped[User | None] = relationship(foreign_keys=[cashier_id])
    lines: Mapped[list["SaleLine"]] = relationship(back_populates="sale", cascade="all, delete-orphan", order_by="SaleLine.id")


class SaleLine(Base):
    __tablename__ = "sale_lines"

    id: Mapped[int] = mapped_column(primary_key=True)
    sale_id: Mapped[int] = mapped_column(ForeignKey("sales.id"), nullable=False, index=True)
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id"), nullable=False, index=True)
    sku: Mapped[str] = mapped_column(String(32), nullable=False)
    product_name: Mapped[str] = mapped_column(String(120), nullable=False)
    revenue_category: Mapped[str] = mapped_column(String(64), nullable=False)
    quantity: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False)
    unit_price: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False)           # native currency
    line_total: Mapped[Decimal] = mapped_column(Numeric(16, 2), nullable=False)           # native
    line_total_reporting: Mapped[Decimal] = mapped_column(Numeric(16, 2), nullable=False)
    unit_cost_reporting: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False, default=0)

    sale: Mapped[Sale] = relationship(back_populates="lines")
    product: Mapped[Product] = relationship()


class StockoutLog(Base):
    """Demand that could not be met: a customer asked for a product the branch did not have."""

    __tablename__ = "stockout_log"

    id: Mapped[int] = mapped_column(primary_key=True)
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False, index=True)
    business_date: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    branch_id: Mapped[int] = mapped_column(ForeignKey("branches.id"), nullable=False, index=True)
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id"), nullable=False, index=True)
    quantity_requested: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False)
    customer_id: Mapped[int | None] = mapped_column(ForeignKey("customers.id"))
    recorded_by_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"))
    note: Mapped[str | None] = mapped_column(String(240))
    resolved: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)

    product: Mapped[Product] = relationship()
    branch: Mapped[Branch] = relationship()
    customer: Mapped[Customer | None] = relationship()


class QuotationStatus(str, enum.Enum):
    open = "open"
    converted = "converted"   # became a sale
    declined = "declined"     # customer did not buy (reason recorded)
    expired = "expired"


class Quotation(Base):
    """A priced offer prepared at the till. Quotations capture what customers ask for, whether or not they buy,
    so demand can be analysed beyond completed sales."""

    __tablename__ = "quotations"

    id: Mapped[int] = mapped_column(primary_key=True)
    quote_no: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    branch_id: Mapped[int] = mapped_column(ForeignKey("branches.id"), nullable=False, index=True)
    business_date: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    created_by_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"))
    prepared_by: Mapped[str | None] = mapped_column(String(120))
    customer_id: Mapped[int | None] = mapped_column(ForeignKey("customers.id"), index=True)
    customer_name: Mapped[str | None] = mapped_column(String(160))   # free text when the customer is not registered
    customer_phone: Mapped[str | None] = mapped_column(String(40))
    currency: Mapped[str] = mapped_column(String(3), nullable=False)
    fx_rate: Mapped[Decimal] = mapped_column(Numeric(18, 6), nullable=False, default=1)
    subtotal: Mapped[Decimal] = mapped_column(Numeric(16, 2), nullable=False, default=0)
    discount: Mapped[Decimal] = mapped_column(Numeric(16, 2), nullable=False, default=0)
    total: Mapped[Decimal] = mapped_column(Numeric(16, 2), nullable=False, default=0)
    total_reporting: Mapped[Decimal] = mapped_column(Numeric(16, 2), nullable=False, default=0)
    valid_until: Mapped[date | None] = mapped_column(Date)
    status: Mapped[QuotationStatus] = mapped_column(Enum(QuotationStatus), nullable=False, default=QuotationStatus.open, index=True)
    note: Mapped[str | None] = mapped_column(String(240))
    outcome_reason: Mapped[str | None] = mapped_column(String(240))  # why it was declined (price, stock, competitor, ...)
    stock_short: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)  # at least one line could not be supplied when quoted
    converted_sale_id: Mapped[int | None] = mapped_column(ForeignKey("sales.id"))
    closed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    branch: Mapped[Branch] = relationship()
    customer: Mapped[Customer | None] = relationship()
    lines: Mapped[list["QuotationLine"]] = relationship(back_populates="quotation", cascade="all, delete-orphan", order_by="QuotationLine.id")


class QuotationLine(Base):
    __tablename__ = "quotation_lines"

    id: Mapped[int] = mapped_column(primary_key=True)
    quotation_id: Mapped[int] = mapped_column(ForeignKey("quotations.id"), nullable=False, index=True)
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id"), nullable=False, index=True)
    sku: Mapped[str] = mapped_column(String(32), nullable=False)
    product_name: Mapped[str] = mapped_column(String(120), nullable=False)
    quantity: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False)
    unit_price: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False)      # native currency
    line_total: Mapped[Decimal] = mapped_column(Numeric(16, 2), nullable=False)
    line_total_reporting: Mapped[Decimal] = mapped_column(Numeric(16, 2), nullable=False)
    on_hand_at_quote: Mapped[Decimal | None] = mapped_column(Numeric(14, 2))

    quotation: Mapped[Quotation] = relationship(back_populates="lines")
    product: Mapped[Product] = relationship()
