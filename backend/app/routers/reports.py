import csv
import io
from collections import defaultdict
from datetime import date, timedelta
from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import FileResponse, StreamingResponse
from sqlalchemy import select
from sqlalchemy.orm import Session, joinedload, selectinload

from ..config import UPLOAD_DIR
from ..database import get_db
from ..deps import get_current_user
from ..models import HQ_ROLES, Submission, SubmissionStatus, User
from ..schemas import BranchOut, ReportOut, ReportRow
from ..services import CENT, audit, load_config, today_local

router = APIRouter(prefix="/reports", tags=["reports"])
ZERO = Decimal("0.00")
COUNTED = (SubmissionStatus.submitted, SubmissionStatus.queried, SubmissionStatus.returned, SubmissionStatus.approved)


def _period(d: date, granularity: str) -> tuple[str, date, date]:
    if granularity == "daily":
        return d.strftime("%d %b %Y"), d, d
    if granularity == "weekly":
        start = d - timedelta(days=d.weekday())
        end = start + timedelta(days=6)
        return f"Week {start.isocalendar()[1]} ({start:%d %b} - {end:%d %b %Y})", start, end
    if granularity == "monthly":
        start = d.replace(day=1)
        nxt = start.replace(year=start.year + 1, month=1) if start.month == 12 else start.replace(month=start.month + 1)
        return start.strftime("%B %Y"), start, nxt - timedelta(days=1)
    if granularity == "annual":
        return str(d.year), date(d.year, 1, 1), date(d.year, 12, 31)
    raise HTTPException(400, "granularity must be daily, weekly, monthly or annual")


def build_report(db: Session, user: User, granularity: str, date_from: date, date_to: date, branch_id: int | None, approved_only: bool) -> ReportOut:
    if date_to < date_from:
        raise HTTPException(400, "date_to must be on or after date_from")
    if (date_to - date_from).days > 366 * 3:
        raise HTTPException(400, "Report range is limited to three years")
    if user.role not in HQ_ROLES:
        branch_id = user.branch_id
    cfg = load_config(db)
    stmt = (
        select(Submission).options(joinedload(Submission.branch), selectinload(Submission.lines))
        .where(Submission.reporting_date >= date_from, Submission.reporting_date <= date_to, Submission.status.in_(COUNTED))
    )
    if branch_id is not None:
        stmt = stmt.where(Submission.branch_id == branch_id)
    if approved_only:
        stmt = stmt.where(Submission.status == SubmissionStatus.approved)
    subs = db.scalars(stmt).unique().all()

    groups: dict[tuple[date, int], dict] = {}
    cats: dict[str, Decimal] = defaultdict(lambda: ZERO)
    chans: dict[str, Decimal] = defaultdict(lambda: ZERO)
    curs: dict[str, dict[str, Decimal]] = defaultdict(lambda: {"native": ZERO, "reporting": ZERO})
    for s in subs:
        label, start, end = _period(s.reporting_date, granularity)
        key = (start, s.branch_id)
        g = groups.setdefault(key, {"period": label, "start": start, "end": end, "branch": s.branch, "n": 0, "approved": 0, "amount": ZERO, "approved_amount": ZERO, "gross": ZERO, "refunds": ZERO, "tx": 0, "by_currency": defaultdict(lambda: ZERO)})
        g["n"] += 1
        g["amount"] += s.total_reporting
        g["gross"] += s.gross_reporting
        g["refunds"] += s.refunds_reporting
        g["tx"] += s.transaction_count or 0
        if s.status == SubmissionStatus.approved:
            g["approved"] += 1
            g["approved_amount"] += s.total_reporting
        for ln in s.lines:
            cats[ln.category] += ln.reporting_amount
            chans[ln.payment_channel] += ln.reporting_amount
            curs[ln.currency]["native"] += ln.net_amount
            curs[ln.currency]["reporting"] += ln.reporting_amount
            g["by_currency"][ln.currency] += ln.net_amount

    rows = [
        ReportRow(period=g["period"], period_start=g["start"], period_end=g["end"], branch=BranchOut.model_validate(g["branch"]), submissions=g["n"], approved=g["approved"],
                  amount=g["amount"], approved_amount=g["approved_amount"], gross=g["gross"], refunds=g["refunds"], transactions=g["tx"], by_currency={k: str(v) for k, v in g["by_currency"].items()})
        for (_, _), g in sorted(groups.items(), key=lambda kv: (kv[0][0], kv[1]["branch"].name))
    ]
    grand = sum((r.amount for r in rows), ZERO)
    return ReportOut(
        granularity=granularity, date_from=date_from, date_to=date_to, currency=cfg.reporting_currency, rows=rows,
        by_category=[{"group": k, "value": float(v)} for k, v in sorted(cats.items(), key=lambda kv: -kv[1])],
        by_channel=[{"group": k, "value": float(v)} for k, v in sorted(chans.items(), key=lambda kv: -kv[1])],
        by_currency=[{"group": k, "value": float(v["reporting"]), "native": float(v["native"]), "share": float(v["reporting"] / grand * 100) if grand else 0.0} for k, v in sorted(curs.items(), key=lambda kv: -kv[1]["reporting"])],
        grand_total=grand, grand_approved=sum((r.approved_amount for r in rows), ZERO), grand_gross=sum((r.gross for r in rows), ZERO), grand_refunds=sum((r.refunds for r in rows), ZERO),
        grand_transactions=sum(r.transactions for r in rows),
    )


def _defaults(date_from: date | None, date_to: date | None) -> tuple[date, date]:
    today = today_local()
    return (date_from or today - timedelta(days=29)), (date_to or today)


@router.get("", response_model=ReportOut)
def report(granularity: str = "daily", date_from: date | None = None, date_to: date | None = None, branch_id: int | None = None, approved_only: bool = False,
           user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    f, t = _defaults(date_from, date_to)
    return build_report(db, user, granularity, f, t, branch_id, approved_only)


def letterhead(db: Session) -> dict:
    cfg = load_config(db)
    logo = UPLOAD_DIR / cfg.logo_path if cfg.logo_path else None
    return {
        "name": cfg.organisation_name or "Head Office", "trading": cfg.trading_name, "reg": cfg.registration_number, "tax": cfg.tax_number, "vat": cfg.vat_number,
        "address": ", ".join(x for x in [cfg.address, cfg.city, cfg.country] if x), "contact": " · ".join(x for x in [cfg.phone, cfg.email, cfg.website] if x),
        "logo": logo if logo and logo.exists() and logo.suffix != ".svg" else None,
    }


@router.get("/export")
def export(fmt: str = Query(default="xlsx", alias="format"), granularity: str = "daily", date_from: date | None = None, date_to: date | None = None, branch_id: int | None = None,
           approved_only: bool = False, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    f, t = _defaults(date_from, date_to)
    rep = build_report(db, user, granularity, f, t, branch_id, approved_only)
    lh = letterhead(db)
    currencies = sorted({c for r in rep.rows for c in r.by_currency})
    headers = ["Period", "Start", "End", "Branch", "Code", "Submissions", "Approved", "Transactions", *[f"{c} (native)" for c in currencies], f"Gross ({rep.currency})", f"Refunds ({rep.currency})", f"Net ({rep.currency})", f"Approved ({rep.currency})"]
    data = [[r.period, r.period_start.isoformat(), r.period_end.isoformat(), r.branch.name if r.branch else "All", r.branch.code if r.branch else "", r.submissions, r.approved, r.transactions,
             *[float(r.by_currency.get(c, "0")) for c in currencies], float(r.gross), float(r.refunds), float(r.amount), float(r.approved_amount)] for r in rep.rows]
    totals = ["Grand total", "", "", "", "", sum(r.submissions for r in rep.rows), sum(r.approved for r in rep.rows), rep.grand_transactions, *[sum(float(r.by_currency.get(c, "0")) for r in rep.rows) for c in currencies], float(rep.grand_gross), float(rep.grand_refunds), float(rep.grand_total), float(rep.grand_approved)]
    fname = f"revenue-{granularity}-{f}-to-{t}"
    title = f"{lh['name']} - Branch revenue report ({granularity})"
    subtitle = f"{f:%d %b %Y} to {t:%d %b %Y} · Reporting currency {rep.currency}" + (" · approved figures only" if approved_only else "")
    audit(db, user, "report.exported", "report", None, f"Exported {granularity} report {f} to {t} as {fmt}", details={"format": fmt, "branch_id": branch_id}, branch_id=branch_id)
    db.commit()

    if fmt == "csv":
        buf = io.StringIO()
        w = csv.writer(buf)
        w.writerow([title])
        w.writerow([subtitle])
        w.writerow(headers)
        w.writerows(data)
        w.writerow(totals)
        return StreamingResponse(iter([buf.getvalue()]), media_type="text/csv", headers={"Content-Disposition": f'attachment; filename="{fname}.csv"'})

    if fmt == "xlsx":
        from openpyxl import Workbook
        from openpyxl.drawing.image import Image as XLImage
        from openpyxl.styles import Alignment, Font, PatternFill
        from openpyxl.utils import get_column_letter

        wb = Workbook()
        ws = wb.active
        ws.title = "Revenue"
        start_row = 1
        if lh["logo"]:
            try:
                img = XLImage(str(lh["logo"]))
                ratio = img.height / img.width if img.width else 0.3
                img.width, img.height = 140, int(140 * ratio)
                ws.add_image(img, "A1")
                start_row = 5
            except Exception:
                start_row = 1
        ws.cell(row=start_row, column=1, value=title).font = Font(bold=True, size=13)
        ws.cell(row=start_row + 1, column=1, value=subtitle).font = Font(color="6F6F6F")
        ws.cell(row=start_row + 2, column=1, value=" · ".join(x for x in [f"Reg {lh['reg']}" if lh["reg"] else "", f"Tax {lh['tax']}" if lh["tax"] else "", lh["address"], lh["contact"]] if x)).font = Font(color="6F6F6F", size=9)
        hr = start_row + 4
        for i, h in enumerate(headers, start=1):
            c = ws.cell(row=hr, column=i, value=h)
            c.font = Font(bold=True, color="FFFFFF")
            c.fill = PatternFill("solid", fgColor="161616")
            ws.column_dimensions[get_column_letter(i)].width = 30 if i == 1 else 16
        for row in data:
            ws.append(row)
        ws.append(totals)
        for c in ws[ws.max_row]:
            c.font = Font(bold=True)
        for row in ws.iter_rows(min_row=hr + 1, min_col=9, max_col=len(headers)):
            for c in row:
                c.number_format = "#,##0.00"
                c.alignment = Alignment(horizontal="right")
        for name, items, key in (("By category", rep.by_category, "value"), ("By channel", rep.by_channel, "value"), ("By currency", rep.by_currency, "value")):
            w2 = wb.create_sheet(name)
            w2.append([name, f"Net ({rep.currency})", "Native" if name == "By currency" else "", "Share %" if name == "By currency" else ""])
            for it in items:
                w2.append([it["group"], it[key], it.get("native", ""), round(it.get("share", 0), 1) if name == "By currency" else ""])
            w2.column_dimensions["A"].width = 28
        out = io.BytesIO()
        wb.save(out)
        out.seek(0)
        return StreamingResponse(out, media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", headers={"Content-Disposition": f'attachment; filename="{fname}.xlsx"'})

    if fmt == "pdf":
        # A proper generated report (cover, letterhead, charts, commentary), not a table dump.
        from ..models import GeneratedReport
        from ..report_kinds import generate

        rec = generate(db, user, "period", {"granularity": granularity, "date_from": str(f), "date_to": str(t), "branch_id": branch_id, "approved_only": approved_only}, with_ai=True, source="api")
        db.commit()
        row = db.get(GeneratedReport, rec["id"])
        return FileResponse(row.path, media_type="application/pdf", filename=rec["filename"], headers={"Content-Disposition": f'attachment; filename="{rec["filename"]}"'})

    raise HTTPException(400, "format must be xlsx, csv or pdf")
