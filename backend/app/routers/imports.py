"""Excel import centre: downloadable templates, validated preview, then commit."""
import io
from collections import defaultdict
from datetime import date, datetime, time, timedelta
from decimal import Decimal, InvalidOperation
from typing import Any

from fastapi import APIRouter, Depends, File, HTTPException, Request, UploadFile
from fastapi.responses import StreamingResponse
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.datavalidation import DataValidation
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..config import TZ
from ..database import get_db
from ..deps import client_ip, require_admin, require_reviewer
from ..models import Branch, ExchangeRate, ImportBatch, Role, Submission, SubmissionSource, SubmissionStatus, User
from ..schemas import ImportPreview, ImportResult, LineIn
from ..security import hash_password
from ..services import CENT, audit, load_config, publish, today_local
from ..submission_logic import apply_lines, make_reference, snapshot

router = APIRouter(prefix="/imports", tags=["imports"])

TEMPLATES: dict[str, dict[str, Any]] = {
    "branches": {
        "title": "Branches",
        "columns": ["Code", "Name", "Region", "Address", "Manager", "Phone", "Daily target", "POS enabled (Y/N)", "Opened on (YYYY-MM-DD)"],
        "example": ["HRE", "Harare", "Northern", "12 Samora Machel Ave", "F. Ncube", "+263 242 000000", 7000, "Y", "2019-03-01"],
        "notes": "Code is the short identifier used in submission references. Existing codes are updated.",
    },
    "users": {
        "title": "Users",
        "columns": ["Username", "Full name", "Email", "Role (branch_user/reviewer/management/admin)", "Branch code", "Initial password"],
        "example": ["harare", "Farai Ncube", "harare@example.org", "branch_user", "HRE", "ChangeMe@2026"],
        "notes": "Branch code is required for branch_user. Users must change the initial password on first sign-in.",
    },
    "rates": {
        "title": "Exchange rates",
        "columns": ["Currency", "Rate date (YYYY-MM-DD)", "Rate (units per reporting currency)", "Source", "Note"],
        "example": ["ZWG", str(today_local()), 26.85, "RBZ interbank", "Mid-rate"],
        "notes": "Rate is how many units of the currency equal one unit of the reporting currency (e.g. 26.85 ZWG per USD).",
    },
    "submissions": {
        "title": "Revenue submissions",
        "columns": ["Branch code", "Reporting date (YYYY-MM-DD)", "Currency", "Category", "Payment channel", "Gross amount", "Refunds", "Transactions", "Customers", "Staff on duty", "Trading hours", "Source reference", "Comments", "Status (submitted/approved)"],
        "example": ["HRE", str(today_local() - timedelta(days=1)), "USD", "Retail sales", "Cash", 5200.00, 50.00, 212, 180, 6, 9.5, "TILL-0411", "", "approved"],
        "notes": "One row per currency/category/channel line. Rows with the same branch and date are combined into one submission. Status 'approved' is only honoured for administrators (historic backfill).",
    },
}


def _ws_style(ws, columns: list[str]):
    for i, c in enumerate(columns, start=1):
        cell = ws.cell(row=1, column=i, value=c)
        cell.font = Font(bold=True, color="FFFFFF")
        cell.fill = PatternFill("solid", fgColor="161616")
        cell.alignment = Alignment(vertical="center", wrap_text=True)
        ws.column_dimensions[get_column_letter(i)].width = max(16, min(40, len(c) + 4))
    ws.row_dimensions[1].height = 32
    ws.freeze_panes = "A2"


@router.get("/templates/{kind}")
def template(kind: str, db: Session = Depends(get_db), user: User = Depends(require_reviewer)):
    if kind not in TEMPLATES:
        raise HTTPException(404, "Unknown template")
    t = TEMPLATES[kind]
    cfg = load_config(db)
    wb = Workbook()
    ws = wb.active
    ws.title = t["title"][:30]
    _ws_style(ws, t["columns"])
    ws.append(t["example"])
    for c in ws[2]:
        c.font = Font(italic=True, color="6F6F6F")
    if kind == "submissions":
        dv_cur = DataValidation(type="list", formula1='"' + ",".join(cfg.currencies) + '"', allow_blank=False)
        dv_cat = DataValidation(type="list", formula1='"' + ",".join(cfg.categories) + '"', allow_blank=False)
        dv_ch = DataValidation(type="list", formula1='"' + ",".join(cfg.channels) + '"', allow_blank=False)
        for dv, col in ((dv_cur, "C"), (dv_cat, "D"), (dv_ch, "E")):
            ws.add_data_validation(dv)
            dv.add(f"{col}2:{col}5000")
    if kind == "rates":
        dv_cur = DataValidation(type="list", formula1='"' + ",".join(c for c in cfg.currencies if c != cfg.reporting_currency) + '"', allow_blank=False)
        ws.add_data_validation(dv_cur)
        dv_cur.add("A2:A5000")
    ref = wb.create_sheet("Reference")
    ref.append(["How to use this template"])
    ref["A1"].font = Font(bold=True, size=12)
    ref.append([t["notes"]])
    ref.append(["Delete the grey example row before importing. Keep the header row unchanged."])
    ref.append([])
    ref.append(["Reporting currency", cfg.reporting_currency])
    ref.append(["Enabled currencies", ", ".join(cfg.currencies)])
    ref.append(["Categories", ", ".join(cfg.categories)])
    ref.append(["Payment channels", ", ".join(cfg.channels)])
    ref.append(["Branch codes", ", ".join(b.code for b in db.scalars(select(Branch).where(Branch.active.is_(True)).order_by(Branch.code)).all()) or "(none yet)"])
    ref.column_dimensions["A"].width = 24
    ref.column_dimensions["B"].width = 90
    out = io.BytesIO()
    wb.save(out)
    out.seek(0)
    return StreamingResponse(out, media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", headers={"Content-Disposition": f'attachment; filename="brms-{kind}-template.xlsx"'})


# ---------------- parsing helpers ----------------
def _s(v: Any) -> str:
    if v is None:
        return ""
    return str(v).strip()


def _dec(v: Any, field: str, errors: list, row: int, allow_blank=False, minimum: Decimal | None = Decimal("0")) -> Decimal | None:
    if v is None or _s(v) == "":
        if allow_blank:
            return None
        errors.append({"row": row, "field": field, "message": "required"})
        return None
    try:
        d = Decimal(str(v).replace(",", "")).quantize(Decimal("0.000001"))
    except (InvalidOperation, ValueError):
        errors.append({"row": row, "field": field, "message": f"not a number: {v}"})
        return None
    if minimum is not None and d < minimum:
        errors.append({"row": row, "field": field, "message": f"must be >= {minimum}"})
        return None
    return d


def _int(v: Any, field: str, errors: list, row: int) -> int | None:
    if v is None or _s(v) == "":
        return None
    try:
        return int(float(str(v)))
    except ValueError:
        errors.append({"row": row, "field": field, "message": f"not a whole number: {v}"})
        return None


def _date(v: Any, field: str, errors: list, row: int, required=True) -> date | None:
    if v is None or _s(v) == "":
        if required:
            errors.append({"row": row, "field": field, "message": "required"})
        return None
    if isinstance(v, datetime):
        return v.date()
    if isinstance(v, date):
        return v
    s = _s(v)
    for fmt in ("%Y-%m-%d", "%d/%m/%Y", "%d-%m-%Y", "%d %b %Y", "%d %B %Y"):
        try:
            return datetime.strptime(s, fmt).date()
        except ValueError:
            continue
    errors.append({"row": row, "field": field, "message": f"unrecognised date: {s} (use YYYY-MM-DD)"})
    return None


def _read_rows(data: bytes, expected_cols: int) -> list[tuple[int, list[Any]]]:
    try:
        wb = load_workbook(io.BytesIO(data), data_only=True, read_only=True)
    except Exception:
        raise HTTPException(400, "Could not read the file. Upload the .xlsx template.")
    ws = wb.worksheets[0]
    rows: list[tuple[int, list[Any]]] = []
    for i, r in enumerate(ws.iter_rows(min_row=2, values_only=True), start=2):
        vals = list(r)[:expected_cols] + [None] * max(0, expected_cols - len(r))
        if all(v is None or _s(v) == "" for v in vals):
            continue
        rows.append((i, vals))
    if not rows:
        raise HTTPException(400, "The sheet has no data rows under the header")
    if len(rows) > 5000:
        raise HTTPException(400, "Limit imports to 5,000 rows per file")
    return rows


# ---------------- validators per kind ----------------
def validate_branches(db: Session, rows, cfg) -> tuple[list[dict], list[dict], dict]:
    valid, errors = [], []
    seen = set()
    existing = {b.code for b in db.scalars(select(Branch)).all()}
    for i, v in rows:
        e: list = []
        code = _s(v[0]).upper()
        name = _s(v[1])
        if not code or len(code) > 16:
            e.append({"row": i, "field": "Code", "message": "required, max 16 characters"})
        if code in seen:
            e.append({"row": i, "field": "Code", "message": "duplicated in file"})
        if not name:
            e.append({"row": i, "field": "Name", "message": "required"})
        target = _dec(v[6], "Daily target", e, i, allow_blank=True)
        pos = _s(v[7]).upper() in {"Y", "YES", "TRUE", "1"}
        opened = _date(v[8], "Opened on", e, i, required=False)
        if e:
            errors.extend(e)
            continue
        seen.add(code)
        valid.append({"row": i, "code": code, "name": name, "region": _s(v[2]) or None, "address": _s(v[3]) or None, "manager_name": _s(v[4]) or None, "phone": _s(v[5]) or None, "daily_target": str(target) if target is not None else None, "pos_enabled": pos, "opened_on": str(opened) if opened else None, "exists": code in existing})
    return valid, errors, {"new": sum(1 for r in valid if not r["exists"]), "updated": sum(1 for r in valid if r["exists"])}


def validate_users(db: Session, rows, cfg) -> tuple[list[dict], list[dict], dict]:
    valid, errors = [], []
    branches = {b.code: b.id for b in db.scalars(select(Branch)).all()}
    existing = {u.username for u in db.scalars(select(User)).all()}
    seen = set()
    for i, v in rows:
        e: list = []
        username = _s(v[0]).lower()
        role = _s(v[3]).lower()
        code = _s(v[4]).upper()
        pw = _s(v[5])
        if not username or len(username) < 3:
            e.append({"row": i, "field": "Username", "message": "at least 3 characters"})
        if username in seen or username in existing:
            e.append({"row": i, "field": "Username", "message": "already exists"})
        if not _s(v[1]):
            e.append({"row": i, "field": "Full name", "message": "required"})
        if role not in {r.value for r in Role}:
            e.append({"row": i, "field": "Role", "message": "must be branch_user, reviewer, management or admin"})
        if role == "branch_user" and code not in branches:
            e.append({"row": i, "field": "Branch code", "message": "unknown branch code (import branches first)"})
        if len(pw) < 8:
            e.append({"row": i, "field": "Initial password", "message": "at least 8 characters"})
        if e:
            errors.extend(e)
            continue
        seen.add(username)
        valid.append({"row": i, "username": username, "full_name": _s(v[1]), "email": _s(v[2]) or None, "role": role, "branch_id": branches.get(code) if role == "branch_user" else None, "password": pw})
    return valid, errors, {"new": len(valid)}


def validate_rates(db: Session, rows, cfg) -> tuple[list[dict], list[dict], dict]:
    valid, errors = [], []
    seen = set()
    for i, v in rows:
        e: list = []
        cur = _s(v[0]).upper()
        d = _date(v[1], "Rate date", e, i)
        rate = _dec(v[2], "Rate", e, i, minimum=Decimal("0.000001"))
        if cur == cfg.reporting_currency:
            e.append({"row": i, "field": "Currency", "message": "reporting currency rate is always 1"})
        elif cur not in cfg.currencies:
            e.append({"row": i, "field": "Currency", "message": f"not enabled ({', '.join(cfg.currencies)})"})
        if d and d > today_local():
            e.append({"row": i, "field": "Rate date", "message": "cannot be in the future"})
        if (cur, str(d)) in seen:
            e.append({"row": i, "field": "Rate date", "message": "duplicate currency/date in file"})
        if e:
            errors.extend(e)
            continue
        seen.add((cur, str(d)))
        valid.append({"row": i, "currency": cur, "rate_date": str(d), "rate": str(rate), "source": _s(v[3]) or "Imported", "note": _s(v[4]) or None})
    return valid, errors, {"rates": len(valid), "currencies": sorted({r["currency"] for r in valid})}


def validate_submissions(db: Session, rows, cfg, actor: User) -> tuple[list[dict], list[dict], dict]:
    valid, errors = [], []
    branches = {b.code: b for b in db.scalars(select(Branch).where(Branch.active.is_(True))).all()}
    existing = {(s.branch_id, s.reporting_date) for s in db.scalars(select(Submission)).all()}
    groups: dict[tuple[str, str], list[dict]] = defaultdict(list)
    for i, v in rows:
        e: list = []
        code = _s(v[0]).upper()
        d = _date(v[1], "Reporting date", e, i)
        cur = _s(v[2]).upper()
        cat = _s(v[3]) or "Mixed"
        ch = _s(v[4]) or "Mixed"
        gross = _dec(v[5], "Gross amount", e, i)
        refunds = _dec(v[6], "Refunds", e, i, allow_blank=True) or Decimal(0)
        tx = _int(v[7], "Transactions", e, i)
        status_s = (_s(v[13]).lower() or "submitted")
        if code not in branches:
            e.append({"row": i, "field": "Branch code", "message": "unknown or inactive branch"})
        if d and d > today_local():
            e.append({"row": i, "field": "Reporting date", "message": "cannot be in the future"})
        if cur not in cfg.currencies:
            e.append({"row": i, "field": "Currency", "message": f"not enabled ({', '.join(cfg.currencies)})"})
        if cat not in cfg.categories:
            e.append({"row": i, "field": "Category", "message": f"unknown category '{cat}'"})
        if ch not in cfg.channels:
            e.append({"row": i, "field": "Payment channel", "message": f"unknown channel '{ch}'"})
        if gross is not None and refunds > gross:
            e.append({"row": i, "field": "Refunds", "message": "exceeds gross"})
        if status_s not in {"submitted", "approved"}:
            e.append({"row": i, "field": "Status", "message": "submitted or approved"})
        if status_s == "approved" and actor.role != Role.admin:
            e.append({"row": i, "field": "Status", "message": "only administrators may import approved figures"})
        if code in branches and d and (branches[code].id, d) in existing:
            e.append({"row": i, "field": "Reporting date", "message": f"{code} already has a submission for {d} (amend it in the system instead)"})
        if d and cur in cfg.currencies and cur != cfg.reporting_currency:
            has_rate = db.scalars(select(ExchangeRate.id).where(ExchangeRate.currency == cur, ExchangeRate.rate_date <= d).limit(1)).first()
            if not has_rate:
                e.append({"row": i, "field": "Currency", "message": f"no {cur} exchange rate on or before {d}; import rates first"})
        if e:
            errors.extend(e)
            continue
        groups[(code, str(d))].append({
            "row": i, "currency": cur, "category": cat, "payment_channel": ch, "gross_amount": str(gross.quantize(CENT)), "refunds": str(refunds.quantize(CENT)), "transaction_count": tx,
            "customer_count": _int(v[8], "Customers", e, i), "staff_on_duty": _int(v[9], "Staff on duty", e, i), "trading_hours": str(_dec(v[10], "Trading hours", e, i, allow_blank=True) or "") or None,
            "source_reference": _s(v[11]) or None, "comments": _s(v[12]) or None, "status": status_s,
        })
    for (code, d), lines in groups.items():
        valid.append({"branch_code": code, "reporting_date": d, "lines": lines, "status": "approved" if all(l["status"] == "approved" for l in lines) else "submitted"})
    total_lines = sum(len(g["lines"]) for g in valid)
    return valid, errors, {"submissions": len(valid), "lines": total_lines, "branches": sorted({g["branch_code"] for g in valid}), "date_from": min((g["reporting_date"] for g in valid), default=None), "date_to": max((g["reporting_date"] for g in valid), default=None)}


@router.post("/{kind}", response_model=ImportPreview)
async def preview(kind: str, request: Request, file: UploadFile = File(...), user: User = Depends(require_reviewer), db: Session = Depends(get_db)):
    if kind not in TEMPLATES:
        raise HTTPException(404, "Unknown import kind")
    if kind in ("branches", "users") and user.role != Role.admin:
        raise HTTPException(403, "Only administrators can import branches and users")
    data = await file.read()
    if len(data) > 10 * 1024 * 1024:
        raise HTTPException(400, "File is larger than 10 MB")
    rows = _read_rows(data, len(TEMPLATES[kind]["columns"]))
    cfg = load_config(db)
    if kind == "branches":
        valid, errors, summary = validate_branches(db, rows, cfg)
    elif kind == "users":
        valid, errors, summary = validate_users(db, rows, cfg)
    elif kind == "rates":
        valid, errors, summary = validate_rates(db, rows, cfg)
    else:
        valid, errors, summary = validate_submissions(db, rows, cfg, user)
    batch = ImportBatch(kind=kind, filename=file.filename or f"{kind}.xlsx", uploaded_by_id=user.id, rows_total=len(rows), rows_valid=len(valid) if kind != "submissions" else summary.get("lines", 0), rows_invalid=len({e["row"] for e in errors}), payload=valid, errors=errors)
    db.add(batch)
    db.flush()
    audit(db, user, "import.previewed", "import", batch.id, f"{kind} import previewed: {batch.rows_valid} valid, {batch.rows_invalid} invalid rows ({batch.filename})", ip=client_ip(request))
    db.commit()
    sample = valid[:10]
    if kind == "users":
        sample = [{k: v for k, v in r.items() if k != "password"} for r in sample]
    return ImportPreview(batch_id=batch.id, kind=kind, filename=batch.filename, rows_total=batch.rows_total, rows_valid=batch.rows_valid, rows_invalid=batch.rows_invalid, errors=errors[:200], sample=sample, summary=summary)


@router.post("/{batch_id}/commit", response_model=ImportResult)
def commit(batch_id: int, request: Request, user: User = Depends(require_reviewer), db: Session = Depends(get_db)):
    batch = db.get(ImportBatch, batch_id)
    if not batch or batch.uploaded_by_id != user.id:
        raise HTTPException(404, "Import batch not found")
    if batch.status != "previewed":
        raise HTTPException(400, f"Batch already {batch.status}")
    if batch.errors:
        raise HTTPException(400, "Fix the errors in the file and upload again; only error-free files are committed")
    cfg = load_config(db)
    result: dict[str, Any] = {}
    if batch.kind == "branches":
        created = updated = 0
        for r in batch.payload:
            b = db.scalars(select(Branch).where(Branch.code == r["code"])).first()
            fields = dict(name=r["name"], region=r["region"], address=r["address"], manager_name=r["manager_name"], phone=r["phone"], daily_target=Decimal(r["daily_target"]) if r["daily_target"] else None, pos_enabled=r["pos_enabled"], opened_on=date.fromisoformat(r["opened_on"]) if r["opened_on"] else None)
            if b:
                for k, v in fields.items():
                    setattr(b, k, v)
                updated += 1
            else:
                db.add(Branch(code=r["code"], active=True, **fields))
                created += 1
        result = {"created": created, "updated": updated}
    elif batch.kind == "users":
        for r in batch.payload:
            db.add(User(username=r["username"], full_name=r["full_name"], email=r["email"], role=Role(r["role"]), branch_id=r["branch_id"], password_hash=hash_password(r["password"]), must_change_password=True, active=True))
        result = {"created": len(batch.payload)}
    elif batch.kind == "rates":
        created = updated = 0
        for r in batch.payload:
            d = date.fromisoformat(r["rate_date"])
            row = db.scalars(select(ExchangeRate).where(ExchangeRate.currency == r["currency"], ExchangeRate.rate_date == d)).first()
            if row:
                row.rate, row.source, row.note = Decimal(r["rate"]), r["source"], r["note"]
                updated += 1
            else:
                db.add(ExchangeRate(currency=r["currency"], rate_date=d, rate=Decimal(r["rate"]), source=r["source"], note=r["note"], captured_by_id=user.id))
                created += 1
        result = {"created": created, "updated": updated}
    else:
        branches = {b.code: b for b in db.scalars(select(Branch)).all()}
        created = 0
        total = Decimal("0.00")
        for g in batch.payload:
            b = branches[g["branch_code"]]
            d = date.fromisoformat(g["reporting_date"])
            if db.scalars(select(Submission.id).where(Submission.branch_id == b.id, Submission.reporting_date == d)).first():
                continue  # created since preview
            first = g["lines"][0]
            sub = Submission(reference=make_reference(db, b, d), branch_id=b.id, reporting_date=d, source=SubmissionSource.import_, version=1, submitted_by_id=user.id,
                             status=SubmissionStatus.approved if g["status"] == "approved" else SubmissionStatus.submitted,
                             customer_count=first.get("customer_count"), staff_on_duty=first.get("staff_on_duty"), trading_hours=Decimal(first["trading_hours"]) if first.get("trading_hours") else None,
                             source_reference=first.get("source_reference"), comments=first.get("comments"))
            tx_total = sum((l["transaction_count"] or 0) for l in g["lines"])
            sub.transaction_count = tx_total if any(l["transaction_count"] is not None for l in g["lines"]) else None
            db.add(sub)
            db.flush()
            apply_lines(db, sub, [LineIn(currency=l["currency"], category=l["category"], payment_channel=l["payment_channel"], gross_amount=Decimal(l["gross_amount"]), refunds=Decimal(l["refunds"]), transaction_count=l["transaction_count"]) for l in g["lines"]], cfg)
            if sub.status == SubmissionStatus.approved:
                sub.reviewed_by_id = user.id
                sub.reviewed_at = datetime.now(TZ)
                sub.review_note = f"Imported as approved from {batch.filename}"
            db.add(snapshot(sub, user, f"Imported from {batch.filename}"))
            created += 1
            total += sub.total_reporting
        result = {"created": created, "total_reporting": str(total), "currency": cfg.reporting_currency}
    batch.status = "committed"
    batch.committed_at = datetime.now(TZ)
    batch.result = result
    audit(db, user, "import.committed", "import", batch.id, f"{batch.kind} import committed from {batch.filename}: {result}", details=result, ip=client_ip(request))
    db.commit()
    publish("import.committed", {"kind": batch.kind, "result": result})
    return ImportResult(batch_id=batch.id, status=batch.status, result=result)


@router.get("")
def history(user: User = Depends(require_reviewer), db: Session = Depends(get_db)):
    rows = db.scalars(select(ImportBatch).order_by(ImportBatch.created_at.desc()).limit(50)).all()
    return [{"id": b.id, "kind": b.kind, "filename": b.filename, "status": b.status, "created_at": b.created_at, "rows_total": b.rows_total, "rows_valid": b.rows_valid, "rows_invalid": b.rows_invalid, "result": b.result} for b in rows]
