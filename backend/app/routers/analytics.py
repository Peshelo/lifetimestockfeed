import io
import re
import time
from datetime import date

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import StreamingResponse
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import ai
from ..analytics import build_metrics, compact_for_llm
from ..config import settings
from ..database import get_db
from ..deps import client_ip, get_current_user
from ..models import HQ_ROLES, AnalyticsSnapshot, Branch, User
from ..schemas import AskIn, BriefIn, NarrativeOut
from ..services import audit, load_config, today_local, utcnow_aware

router = APIRouter(prefix="/analytics", tags=["analytics"])
_cache: dict[str, tuple[float, dict]] = {}


def _scope(user: User, branch_id: int | None, db: Session) -> int | None:
    if user.role not in HQ_ROLES:
        return user.branch_id
    if branch_id is not None and db.get(Branch, branch_id) is None:
        raise HTTPException(404, "Branch not found")
    return branch_id


def metrics_for(db: Session, user: User, branch_id: int | None, as_of: date | None) -> dict:
    scope = _scope(user, branch_id, db)
    d = as_of or today_local()
    key = f"{scope or 'all'}:{d}"
    hit = _cache.get(key)
    if hit and time.time() - hit[0] < 45:
        return hit[1]
    m = build_metrics(db, d, scope)
    _cache[key] = (time.time(), m)
    return m


def invalidate_cache() -> None:
    _cache.clear()


@router.get("/status")
def status(user: User = Depends(get_current_user)):
    return {"ai_enabled": ai.enabled(), "model": settings.openai_model if ai.enabled() else None}


@router.get("/overview")
def overview(branch_id: int | None = None, as_of: date | None = None, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return metrics_for(db, user, branch_id, as_of)


def _scope_key(user: User, branch_id: int | None, as_of: date, db: Session) -> tuple[str, date]:
    scope = _scope(user, branch_id, db)
    return f"{scope or 'all'}:{as_of}", as_of


@router.post("/brief", response_model=NarrativeOut)
def brief(body: BriefIn, request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    d = body.as_of or today_local()
    key, _ = _scope_key(user, body.branch_id, d, db)
    if not body.regenerate:
        cached = db.scalars(select(AnalyticsSnapshot).where(AnalyticsSnapshot.kind == "brief", AnalyticsSnapshot.scope_key == key).order_by(AnalyticsSnapshot.created_at.desc()).limit(1)).first()
        if cached:
            return NarrativeOut(narrative=cached.narrative, model=cached.model, cached=True, generated_at=cached.created_at, ai_enabled=ai.enabled())
    cfg = load_config(db)
    metrics = metrics_for(db, user, body.branch_id, d)
    if not ai.enabled():
        return NarrativeOut(narrative=fallback_brief(metrics), model=None, cached=False, generated_at=utcnow_aware(), ai_enabled=False)
    text, model = ai.generate_brief(compact_for_llm(metrics), cfg.organisation_name, cfg.reporting_currency)
    snap = AnalyticsSnapshot(kind="brief", scope_key=key, as_of=d, metrics=compact_for_llm(metrics), narrative=text, model=model, created_by_id=user.id)
    db.add(snap)
    audit(db, user, "analytics.brief", "analytics", None, f"Analyst brief generated for {metrics['scope']} as of {d}", details={"model": model}, ip=client_ip(request))
    db.commit()
    return NarrativeOut(narrative=text, model=model, cached=False, generated_at=snap.created_at, ai_enabled=True)


@router.post("/ask", response_model=NarrativeOut)
def ask(body: AskIn, request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    d = body.as_of or today_local()
    key, _ = _scope_key(user, body.branch_id, d, db)
    cfg = load_config(db)
    metrics = metrics_for(db, user, body.branch_id, d)
    if not ai.enabled():
        raise HTTPException(503, "AI analyst is not configured. Set BRMS_OPENAI_API_KEY on the server.")
    text, model = ai.answer_question(body.question, compact_for_llm(metrics), cfg.organisation_name, cfg.reporting_currency)
    snap = AnalyticsSnapshot(kind="question", scope_key=key, as_of=d, question=body.question, narrative=text, model=model, created_by_id=user.id)
    db.add(snap)
    audit(db, user, "analytics.question", "analytics", None, f"Analyst question: {body.question[:120]}", details={"model": model}, ip=client_ip(request))
    db.commit()
    return NarrativeOut(narrative=text, model=model, cached=False, generated_at=snap.created_at, ai_enabled=True)


@router.get("/history")
def history(limit: int = 20, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    rows = db.scalars(select(AnalyticsSnapshot).order_by(AnalyticsSnapshot.created_at.desc()).limit(min(limit, 100))).all()
    if user.role not in HQ_ROLES:
        rows = [r for r in rows if r.scope_key.startswith(f"{user.branch_id}:")]
    return [{"id": r.id, "kind": r.kind, "scope_key": r.scope_key, "as_of": r.as_of, "question": r.question, "narrative": r.narrative, "model": r.model, "created_at": r.created_at} for r in rows]


def fallback_brief(m: dict) -> str:
    """Deterministic narrative when no AI key is configured."""
    h, p, mp, c = m.get("headline") or {}, m.get("periods") or {}, m.get("month_projection") or {}, m.get("compliance") or {}
    cur = m["currency"]
    lines = [f"## Executive summary (statistical, no AI narration configured)",
             f"- Window total {cur} {h.get('window_total', 0):,.2f} ({h.get('window_change_pct')}% vs prior window). Last 7 days {cur} {p.get('last_7_days', 0):,.2f}, {p.get('wow_change_pct')}% week on week.",
             f"- Month to date {cur} {p.get('month_to_date', 0):,.2f}; projected month end {cur} {mp.get('projected_month_end', 0) or 0:,.2f} (80% interval {mp.get('low80', 0) or 0:,.0f} to {mp.get('high80', 0) or 0:,.0f}).",
             f"- Coverage {c.get('coverage_pct')}% of expected returns, {c.get('on_time_pct')}% on time, {len(m.get('anomalies', []))} anomalies flagged."]
    for b in (m.get("branches") or [])[:5]:
        lines.append(f"- {b['branch']}: {cur} {b.get('total', 0):,.2f} ({b.get('share_pct')}% share, 28-day growth {b.get('growth_28d_pct')}%).")
    return "\n".join(lines)


@router.get("/brief/export")
def export_brief(branch_id: int | None = None, as_of: date | None = None, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Analyst brief as a PDF with letterhead, league table and projection."""
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
    from reportlab.lib.units import mm
    from reportlab.platypus import Image as RLImage, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

    from .reports import letterhead

    d = as_of or today_local()
    key, _ = _scope_key(user, branch_id, d, db)
    snap = db.scalars(select(AnalyticsSnapshot).where(AnalyticsSnapshot.kind == "brief", AnalyticsSnapshot.scope_key == key).order_by(AnalyticsSnapshot.created_at.desc()).limit(1)).first()
    m = metrics_for(db, user, branch_id, d)
    text = snap.narrative if snap else fallback_brief(m)
    lh = letterhead(db)
    styles = getSampleStyleSheet()
    body = ParagraphStyle("b", parent=styles["Normal"], fontSize=9.5, leading=13)
    h2 = ParagraphStyle("h2", parent=styles["Heading2"], fontSize=12, spaceBefore=8, spaceAfter=3)
    out = io.BytesIO()
    doc = SimpleDocTemplate(out, pagesize=A4, leftMargin=16 * mm, rightMargin=16 * mm, topMargin=14 * mm, bottomMargin=14 * mm, title="Analyst brief")
    story = []
    head = []
    if lh["logo"]:
        try:
            head.append(RLImage(str(lh["logo"]), width=36 * mm, height=14 * mm, kind="proportional"))
        except Exception:
            pass
    head.append(Paragraph("<br/>".join([f"<b>{lh['name']}</b>"] + [x for x in [lh["address"], lh["contact"]] if x]), body))
    story.append(Table([head], colWidths=[42 * mm if lh["logo"] else 0, None]))
    story.append(Spacer(1, 6))
    story.append(Paragraph(f"Revenue analyst brief - {m['scope']}", styles["Title"]))
    story.append(Paragraph(f"As of {d:%d %b %Y} · {m['window_days']}-day window · reporting currency {m['currency']}" + (f" · narrative by {snap.model}" if snap and snap.model else " · statistical summary"), body))
    story.append(Spacer(1, 8))

    def md_to_para(txt: str):
        for raw in txt.splitlines():
            line = raw.strip()
            if not line:
                continue
            line = re.sub(r"\*\*(.+?)\*\*", r"<b>\1</b>", line)
            line = re.sub(r"(?<!\*)\*(?!\*)(.+?)\*(?!\*)", r"<i>\1</i>", line)
            if line.startswith("## "):
                story.append(Paragraph(line[3:], h2))
            elif line.startswith("# "):
                story.append(Paragraph(line[2:], h2))
            elif re.match(r"^[-*] ", line):
                story.append(Paragraph("&bull; " + line[2:], body))
            elif re.match(r"^\d+\. ", line):
                story.append(Paragraph(line, body))
            else:
                story.append(Paragraph(line, body))

    md_to_para(text)
    story.append(Spacer(1, 10))
    story.append(Paragraph("Branch league table", h2))
    rows = [["#", "Branch", f"Total ({m['currency']})", "Share %", "Avg/day", "28d growth %", "CV %", "Coverage %", "On time %", "Target %"]]
    for b in m.get("branches") or []:
        rows.append([b.get("rank"), b["branch"], f"{(b.get('total') or 0):,.0f}", b.get("share_pct"), f"{(b.get('avg_per_day') or 0):,.0f}", b.get("growth_28d_pct"), b.get("volatility_cv_pct"), b.get("coverage_pct"), b.get("on_time_pct"), b.get("target_attainment_pct") or "-"])
    t = Table(rows, repeatRows=1)
    t.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#161616")), ("TEXTCOLOR", (0, 0), (-1, 0), colors.white), ("FONTSIZE", (0, 0), (-1, -1), 7.5), ("ALIGN", (2, 1), (-1, -1), "RIGHT"),
                           ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#f4f4f4")]), ("LINEBELOW", (0, 0), (-1, -1), 0.25, colors.HexColor("#e0e0e0"))]))
    story.append(t)
    mp = m.get("month_projection") or {}
    if mp:
        story.append(Spacer(1, 8))
        story.append(Paragraph("Month-end projection", h2))
        bt = (m.get("forecast") or {}).get("backtest") or {}
        story.append(Paragraph(f"{mp.get('month')}: month to date {m['currency']} {mp.get('month_to_date', 0):,.2f}; projected {m['currency']} {mp.get('projected_month_end', 0):,.2f} "
                               f"(80% interval {mp.get('low80', 0):,.0f} to {mp.get('high80', 0):,.0f}); simple run-rate {mp.get('simple_run_rate', 0) or 0:,.0f}; prior month {mp.get('prior_month_full', 0) or 0:,.0f}. "
                               f"Method: {(m.get('forecast') or {}).get('method')}. Backtest MAPE {bt.get('mape_pct')}% vs seasonal-naive {bt.get('naive_mape_pct')}% (skill {bt.get('skill_vs_naive_pct')}%).", body))
    story.append(Spacer(1, 10))
    story.append(Paragraph(f"Generated {utcnow_aware():%d %b %Y %H:%M} UTC for {user.full_name}. Statistical methods: weekday-seasonal trend forecast, robust (median/MAD) anomaly detection, HHI concentration. AI narrative, where present, is generated from these metrics only and should be read as analysis support, not audited fact.", ParagraphStyle("f", parent=body, fontSize=7.5, textColor=colors.HexColor("#6f6f6f"))))
    doc.build(story)
    out.seek(0)
    audit(db, user, "report.exported", "analytics", None, f"Analyst brief PDF exported ({m['scope']}, {d})")
    db.commit()
    return StreamingResponse(out, media_type="application/pdf", headers={"Content-Disposition": f'attachment; filename="analyst-brief-{d}.pdf"'})
