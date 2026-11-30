"""Request bodies for products, inventory, point of sale, customers and security administration."""
from datetime import date, datetime
from decimal import Decimal

from pydantic import BaseModel, Field, field_validator

from .models import CustomerType


class ProductIn(BaseModel):
    sku: str = Field(min_length=2, max_length=32)
    name: str = Field(min_length=2, max_length=120)
    category: str = Field(default="Poultry feed", max_length=64)
    unit: str = Field(default="bag", max_length=16)
    pack_size: str | None = Field(default=None, max_length=32)
    price: Decimal = Field(ge=0)
    cost: Decimal = Field(default=Decimal("0"), ge=0)
    revenue_category: str = Field(default="Feed sales", max_length=64)
    reorder_days_cover: int = Field(default=14, ge=1, le=180)
    min_stock: Decimal = Field(default=Decimal("0"), ge=0)
    icon: str | None = Field(default=None, max_length=32)
    description: str | None = None
    sourcing: str = Field(default="produced", pattern="^(produced|bought)$")
    supplier: str | None = Field(default=None, max_length=120)
    active: bool = True

    @field_validator("sku")
    @classmethod
    def _sku(cls, v: str) -> str:
        return v.strip().upper()


class ProductPatch(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=120)
    category: str | None = None
    unit: str | None = None
    pack_size: str | None = None
    price: Decimal | None = Field(default=None, ge=0)
    cost: Decimal | None = Field(default=None, ge=0)
    revenue_category: str | None = None
    reorder_days_cover: int | None = Field(default=None, ge=1, le=180)
    min_stock: Decimal | None = Field(default=None, ge=0)
    icon: str | None = None
    description: str | None = None
    sourcing: str | None = Field(default=None, pattern="^(produced|bought)$")
    supplier: str | None = None
    active: bool | None = None


class ProductionIn(BaseModel):
    product_id: int
    quantity: Decimal = Field(gt=0)
    unit_cost: Decimal | None = Field(default=None, ge=0)
    produced_on: date | None = None
    batch_no: str | None = Field(default=None, max_length=32)
    source: str = Field(default="produced", pattern="^(produced|bought)$")
    supplier: str | None = Field(default=None, max_length=120)
    reference: str | None = Field(default=None, max_length=64)
    note: str | None = Field(default=None, max_length=240)


class QuotationLineIn(BaseModel):
    product_id: int
    quantity: Decimal = Field(gt=0)
    unit_price: Decimal | None = Field(default=None, ge=0)


class QuotationIn(BaseModel):
    branch_id: int | None = None
    currency: str = Field(min_length=3, max_length=3)
    customer_id: int | None = None
    customer_name: str | None = Field(default=None, max_length=160)
    customer_phone: str | None = Field(default=None, max_length=40)
    discount: Decimal | None = Field(default=None, ge=0)
    valid_until: date | None = None
    note: str | None = Field(default=None, max_length=240)
    lines: list[QuotationLineIn] = Field(min_length=1)

    @field_validator("currency")
    @classmethod
    def _upper(cls, v: str) -> str:
        return v.upper()


class QuoteConvertIn(BaseModel):
    payment_channel: str = Field(min_length=2, max_length=64)
    payment_reference: str | None = Field(default=None, max_length=120)
    register_customer: bool = False
    customer_type: str | None = Field(default=None, pattern="^(individual|company)$")


class QuoteOutcomeIn(BaseModel):
    status: str = Field(pattern="^(declined|expired|open)$")
    reason: str | None = Field(default=None, max_length=240)


class TransferLineIn(BaseModel):
    product_id: int
    quantity: Decimal = Field(gt=0)


class TransferIn(BaseModel):
    branch_id: int
    lines: list[TransferLineIn] = Field(min_length=1)
    note: str | None = Field(default=None, max_length=240)
    auto_receive: bool = False


class ReceiveIn(BaseModel):
    received: dict[int, Decimal] | None = None  # product_id -> quantity actually received


class CancelIn(BaseModel):
    reason: str = Field(min_length=3, max_length=240)


class AdjustmentIn(BaseModel):
    product_id: int
    location_id: int | None = None  # None = own branch for branch users, HQ warehouse (0) for Head Office
    delta: Decimal
    reason: str = Field(min_length=3, max_length=240)
    write_off: bool = False


class CustomerIn(BaseModel):
    customer_type: CustomerType = CustomerType.individual
    name: str = Field(min_length=2, max_length=160)
    phone: str | None = Field(default=None, max_length=40)
    email: str | None = Field(default=None, max_length=200)
    reference_number: str | None = Field(default=None, max_length=64)
    tax_number: str | None = Field(default=None, max_length=64)
    address: str | None = Field(default=None, max_length=240)
    city: str | None = Field(default=None, max_length=120)
    notes: str | None = None


class CustomerPatch(BaseModel):
    customer_type: CustomerType | None = None
    name: str | None = Field(default=None, min_length=2, max_length=160)
    phone: str | None = None
    email: str | None = None
    reference_number: str | None = None
    tax_number: str | None = None
    address: str | None = None
    city: str | None = None
    notes: str | None = None
    active: bool | None = None


class SaleLineIn(BaseModel):
    product_id: int
    quantity: Decimal = Field(gt=0)
    unit_price: Decimal | None = Field(default=None, ge=0)  # override in the tender currency; default list price at the rate in force


class SaleIn(BaseModel):
    branch_id: int | None = None  # Head Office users choose; branch users are pinned to their branch
    currency: str = Field(min_length=3, max_length=3)
    payment_channel: str = Field(min_length=2, max_length=64)
    payment_reference: str | None = Field(default=None, max_length=120)
    customer_id: int | None = None
    new_customer: CustomerIn | None = None
    discount: Decimal | None = Field(default=None, ge=0)
    lines: list[SaleLineIn] = Field(min_length=1)
    note: str | None = Field(default=None, max_length=240)
    terminal_id: str | None = Field(default=None, max_length=64)

    @field_validator("currency")
    @classmethod
    def _upper(cls, v: str) -> str:
        return v.upper()


class VoidIn(BaseModel):
    reason: str = Field(min_length=3, max_length=240)


class StockoutIn(BaseModel):
    branch_id: int | None = None
    product_id: int
    quantity_requested: Decimal = Field(gt=0)
    customer_id: int | None = None
    note: str | None = Field(default=None, max_length=240)


class RetireBranchIn(BaseModel):
    reason: str = Field(min_length=3, max_length=240)
    retired_on: date | None = None


class AccountActionIn(BaseModel):
    reason: str | None = Field(default=None, max_length=240)
    temporary_password: str | None = Field(default=None, min_length=8, max_length=200)
