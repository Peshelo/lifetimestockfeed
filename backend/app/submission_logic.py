"""Building and recomputing submissions from lines: FX conversion, totals, references, snapshots."""
from collections import defaultdict
from datetime import date
from decimal import Decimal

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .models import Branch, PosTransaction, Submission, SubmissionLine, SubmissionRevision, User
from .schemas import LineIn
from .services import CENT, Config, convert, rate_for


def make_reference(db: Session, branch: Branch, reporting_date: date) -> str:
    n = db.scalar(select(func.count()).select_from(Submission).where(Submission.branch_id == branch.id)) or 0
    return f"REV-{reporting_date:%Y%m%d}-{branch.code}-{n + 1:04d}"


def merge_lines(lines: list[LineIn]) -> list[LineIn]:
    """Combine duplicate currency/category/channel rows into one."""
    merged: dict[tuple[str, str, str], LineIn] = {}
    for ln in lines:
        key = (ln.currency, ln.category, ln.payment_channel)
        if key in merged:
            m = merged[key]
            m.gross_amount += ln.gross_amount
            m.refunds += ln.refunds
            if ln.transaction_count is not None:
                m.transaction_count = (m.transaction_count or 0) + ln.transaction_count
        else:
            merged[key] = ln.model_copy()
    return list(merged.values())


def validate_lines(lines: list[LineIn], cfg: Config) -> None:
    allowed = set(cfg.currencies)
    for ln in lines:
        if ln.currency not in allowed:
            raise HTTPException(400, f"Currency {ln.currency} is not enabled. Enabled: {', '.join(cfg.currencies)}")
        if ln.refunds > ln.gross_amount:
            raise HTTPException(400, f"Refunds cannot exceed gross amount ({ln.currency} {ln.category})")
    if sum((ln.gross_amount for ln in lines), Decimal(0)) <= 0:
        raise HTTPException(400, "Enter at least one revenue amount greater than zero")


def apply_lines(db: Session, sub: Submission, lines: list[LineIn], cfg: Config) -> None:
    """Replace the submission's lines, converting each at the rate effective on the reporting date."""
    reporting = cfg.reporting_currency
    sub.reporting_currency = reporting
    sub.lines.clear()
    total = gross_total = refunds_total = Decimal("0.00")
    by_currency: dict[str, Decimal] = defaultdict(lambda: Decimal("0.00"))
    tx = 0
    tx_any = False
    for ln in merge_lines(lines):
        rate = rate_for(db, ln.currency, sub.reporting_date, reporting)
        if rate is None:
            raise HTTPException(
                400,
                f"No exchange rate captured for {ln.currency} on or before {sub.reporting_date:%d %b %Y}. "
                "Head Office must capture the rate before this currency can be reported.",
            )
        net = (ln.gross_amount - ln.refunds).quantize(CENT)
        rep = convert(net, rate)
        sub.lines.append(SubmissionLine(
            currency=ln.currency, category=ln.category, payment_channel=ln.payment_channel,
            gross_amount=ln.gross_amount.quantize(CENT), refunds=ln.refunds.quantize(CENT), net_amount=net,
            transaction_count=ln.transaction_count, fx_rate=rate, reporting_amount=rep,
        ))
        total += rep
        gross_total += convert(ln.gross_amount, rate)
        refunds_total += convert(ln.refunds, rate)
        by_currency[ln.currency] += net
        if ln.transaction_count is not None:
            tx += ln.transaction_count
            tx_any = True
    sub.total_reporting = total
    sub.gross_reporting = gross_total
    sub.refunds_reporting = refunds_total
    sub.totals_by_currency = {k: str(v) for k, v in by_currency.items()}
    if sub.transaction_count is None and tx_any:
        sub.transaction_count = tx


def snapshot(sub: Submission, actor: User, reason: str | None) -> SubmissionRevision:
    return SubmissionRevision(
        submission_id=sub.id,
        version=sub.version,
        total_reporting=sub.total_reporting,
        snapshot={
            "reporting_currency": sub.reporting_currency,
            "total_reporting": str(sub.total_reporting),
            "gross_reporting": str(sub.gross_reporting),
            "refunds_reporting": str(sub.refunds_reporting),
            "totals_by_currency": sub.totals_by_currency,
            "transaction_count": sub.transaction_count,
            "customer_count": sub.customer_count,
            "staff_on_duty": sub.staff_on_duty,
            "trading_hours": str(sub.trading_hours) if sub.trading_hours is not None else None,
            "source_reference": sub.source_reference,
            "comments": sub.comments,
            "lines": [
                {
                    "currency": l.currency, "category": l.category, "payment_channel": l.payment_channel,
                    "gross_amount": str(l.gross_amount), "refunds": str(l.refunds), "net_amount": str(l.net_amount),
                    "transaction_count": l.transaction_count, "fx_rate": str(l.fx_rate), "reporting_amount": str(l.reporting_amount),
                }
                for l in sub.lines
            ],
        },
        reason=reason,
        changed_by_id=actor.id,
    )


def lines_from_pos(db: Session, branch_id: int, business_date: date) -> tuple[list[LineIn], int, int]:
    """Aggregate a day's POS transactions into submission lines. Returns (lines, sales_count, refund_count)."""
    rows = db.execute(
        select(
            PosTransaction.currency, PosTransaction.category, PosTransaction.payment_channel,
            func.sum(func.iif(PosTransaction.amount > 0, PosTransaction.amount, 0)),
            func.sum(func.iif(PosTransaction.amount < 0, -PosTransaction.amount, 0)),
            func.sum(func.iif(PosTransaction.amount > 0, 1, 0)),
            func.sum(func.iif(PosTransaction.amount < 0, 1, 0)),
        )
        .where(PosTransaction.branch_id == branch_id, PosTransaction.business_date == business_date)
        .group_by(PosTransaction.currency, PosTransaction.category, PosTransaction.payment_channel)
    ).all()
    lines: list[LineIn] = []
    sales = refunds = 0
    for currency, category, channel, gross, refund, n_sales, n_refunds in rows:
        lines.append(LineIn(
            currency=currency, category=category, payment_channel=channel,
            gross_amount=Decimal(gross or 0).quantize(CENT), refunds=Decimal(refund or 0).quantize(CENT),
            transaction_count=int(n_sales or 0),
        ))
        sales += int(n_sales or 0)
        refunds += int(n_refunds or 0)
    return lines, sales, refunds
