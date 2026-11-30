"""Assistant: page-aware chat with tools, page summaries, forecast insight and scenario simulation."""
import hashlib
import json
import time
from datetime import date
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from .. import ai
from ..ai_tools import TOOLS, ToolRunner
from ..analytics import build_metrics, compact_for_llm
from ..config import settings
from ..database import get_db
from ..deps import client_ip, get_current_user
from ..models import HQ_ROLES, ChatMessage, User
from ..scenario import SCENARIO_PRESETS, simulate
from ..services import audit, load_config, today_local, utcnow_aware

router = APIRouter(prefix="/ai", tags=["assistant"])
_summary_cache: dict[str, tuple[float, dict]] = {}

ASSISTANT_SYSTEM = """You are Revi, the revenue assistant and financial analyst inside {org}'s Branch Revenue Management System (reporting currency {currency}, today {today}).
The user is {name} ({role}{branch}). The organisation produces and sells stock feed (and stock medicine, supplements and equipment) through branches; each branch sells from its own inventory on the built-in point of sale, Head Office produces into a warehouse and dispatches to branches. You can call tools to read live data: metrics, revenue queries, forecasts, what-if scenarios, the dashboard, submissions, exchange rates, POS feeds and branches; inventory position, replenishment plan (who needs what, oversupply, production), feed flow (produced vs bought vs distributed vs sold), quotation insights (what customers ask for but do not buy), product performance by branch, customer insights (company vs individual, top and at-risk), sales queries and customer lookup; security overview (administrators); and generate_report to produce formal PDF reports (daily, period, branch, board pack, submission statement, scenario, supply, customers, audit). Never guess numbers: call a tool. Prefer one or two well-chosen tool calls. When asked whether a branch needs more or less of a product, use get_replenishment_plan and quote on hand, days of cover, demand rate and the suggested quantity.
Access scope: {scope_note} Never describe, compare or speculate about data outside that scope, even if asked; say it is outside the user's access.
When the user asks for a report, document, PDF, pack or statement, call generate_report (with_ai true unless told otherwise) and put the returned link in "files" with a one-line description of what it contains.
Page context (what the user is looking at right now) is supplied in the first user message; use it to resolve references like "this branch", "this chart" or "today".
Answer like a sharp, friendly financial analyst: direct, specific, quantified, with one clear recommendation when relevant. British English. Keep replies under 220 words unless the user asks for depth.

Respond ONLY with a JSON object of this shape:
{{
  "reply": "Markdown answer",
  "charts": ["c1"],                          // ids of chart candidates returned by tools that best support the answer (0-2), or []
  "custom_charts": [{{"type": "bar|line|donut", "title": "...", "series": [{{"name": "...", "points": [{{"x": "label or YYYY-MM-DD", "y": 123.4}}]}}]}}],  // only for small tables you computed from tool data; usually []
  "tables": [{{"title": "...", "columns": ["Branch", "Total"], "rows": [["Harare", 1234.5]]}}],  // 0-1 compact tables
  "actions": [{{"label": "Open analytics", "href": "/analytics"}}],  // links inside the app: /dashboard, /analytics, /reports, /submissions, /submissions/{{id}}, /pos, /quotations, /inventory, /inventory?tab=replenishment, /customers, /customers?id={{id}}, /pos-demo, /admin?tab=rates, /admin?tab=security
  "files": [{{"label": "Board pack November 2026 (PDF, 9 pages)", "href": "/api/reports/files/12/download"}}],  // only links returned by generate_report; usually []
  "suggestions": ["two or three short follow-up questions the user might ask next"],
  "mood": "neutral|happy|concerned|thinking"   // how the mascot should look: happy for good news, concerned for risks
}}"""

SUMMARY_INSTRUCTIONS = {
    "dashboard": "Summarise today's position for Head Office: total vs previous day and target, who has not reported, POS live totals, anything overdue, and the exchange rate in force. Be concrete about which branch needs attention.",
    "branch_dashboard": "Summarise this branch's position today for its manager: amount vs target, status, POS running total if any, what to do before the deadline.",
    "analytics": "Give the analyst's read of the window: momentum, the single biggest risk, the projection with its interval and backtest skill, and one recommendation.",
    "forecast": "Interpret this forecast for a CFO: direction and size of the trend, the weekday pattern, how wide the uncertainty is relative to the level, what the backtest says about trust, the month-end projection versus prior month and target, and two scenarios worth testing (name the lever and size).",
    "reports": "Summarise the report: total, approved share, top and bottom branches, currency mix, notable period changes.",
    "submission": "Review this submission like a finance reviewer: size versus the branch's typical day, currency mix, refunds, ticket size, anything worth querying, and whether to approve.",
    "pos": "Summarise today's POS trading for this branch: sales count, running total, currency split, pace versus target, and whether the day can be closed.",
    "scenario": "Explain the scenario result: what changed versus baseline in money and percent, which branches drive it, the key assumption that could be wrong, and whether the outcome justifies the action.",
    "inventory": "You are the supply planner. From the stock position and replenishment data, say which branch needs which product first and how many units, where stock is oversupplied and should be held or rebalanced, what unmet demand is costing, and what the warehouse should produce next. Name branches, products and quantities.",
    "replenishment": "Summarise the replenishment plan for the operations manager: urgent dispatches (branch, product, units), oversupply to hold back, lost revenue from stock-outs, and production needed. Be specific.",
    "pos_till": "Summarise today's trading at this till for the cashier and branch manager: sales count, revenue versus target, best-selling products, payment split, customers identified, anything out of stock that customers asked for, and what to do next.",
    "customers": "You are the commercial analyst. Explain who is buying: company versus individual share and ticket size, repeat behaviour, the customers that matter most, regulars who have gone quiet, and which products drive each segment. End with two commercial actions.",
    "security": "You are the internal auditor. Assess authentication hygiene, access-policy refusals, integrity events and account housekeeping from the data. Rank findings by severity, say which need follow-up this week, and recommend specific control actions. Do not invent events.",
    "quotations": "You are the commercial analyst. From the quotation data, explain what customers are asking for versus what they buy: conversion rate, the products most requested but not converted, value lost because stock was short, decline reasons, differences between branches and customer types. Recommend stock and pricing actions.",
    "feed_flow": "Explain the flow of feed for the period: how much was produced versus bought in, how much went out to branches and how much the branches sold, by product type; flag categories where bought-in volume is high or where distribution runs ahead of or behind sales.",
    "products": "Explain product performance: best sellers by revenue and margin, which branch sells which product disproportionately (affinity), category mix shifts, slow movers tying up stock, and stock-outs that cost sales.",
}


class ChatIn(BaseModel):
    message: str = Field(min_length=1, max_length=2000)
    page: dict[str, Any] | None = None  # {route, title, summary, params}
    history_limit: int = Field(default=12, ge=0, le=30)


class SummaryIn(BaseModel):
    kind: str = Field(max_length=32)
    payload: dict[str, Any]
    branch_id: int | None = None


class ScenarioIn(BaseModel):
    levers: dict[str, Any]
    horizon_days: int = Field(default=30, ge=7, le=120)
    branch_id: int | None = None
    narrate: bool = True


def _scope(user: User, branch_id: int | None) -> int | None:
    return branch_id if user.role in HQ_ROLES else user.branch_id


def _scope_note(user: User, db: Session) -> str:
    if user.role in HQ_ROLES:
        if user.role == "management" or getattr(user.role, "value", "") == "management":
            return "Head Office management: may see all branches, read-only (cannot submit, approve or administer)."
        return "Head Office: all branches and all administration data."
    b = user.branch
    return f"Branch user: ONLY {b.name if b else 'their own'} branch (id {user.branch_id}). Other branches, organisation totals and Head Office administration are outside their access."


def scope_payload(user: User, payload: Any) -> Any:
    """Defence in depth for client-supplied context: branch users may not pass other branches' rows to the model."""
    if user.role in HQ_ROLES or payload is None:
        return payload
    own = {str(user.branch_id)}
    if user.branch:
        own |= {user.branch.name.lower(), user.branch.code.lower()}

    def keep(item: Any) -> bool:
        if not isinstance(item, dict):
            return True
        for k in ("branch", "code", "branch_id", "branch_code", "name"):
            v = item.get(k)
            if v is None:
                continue
            if isinstance(v, dict):
                v = v.get("name") or v.get("code") or v.get("id")
            if str(v).lower() in own:
                return True
            if k in ("branch", "branch_id", "branch_code") and str(v).lower() not in own:
                return False
        return True

    def walk(v: Any) -> Any:
        if isinstance(v, list):
            return [walk(x) for x in v if keep(x)]
        if isinstance(v, dict):
            return {k: walk(x) for k, x in v.items() if k not in ("by_branch", "top_branches", "league", "branches") or user.role in HQ_ROLES}
        return v

    return walk(payload)


@router.get("/status")
def status(user: User = Depends(get_current_user)):
    return {"ai_enabled": ai.enabled(), "model": settings.openai_model if ai.enabled() else None, "name": "Revi"}


@router.get("/chat/history")
def chat_history(limit: int = 40, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    rows = db.scalars(select(ChatMessage).where(ChatMessage.user_id == user.id).order_by(ChatMessage.created_at.desc(), ChatMessage.id.desc()).limit(min(limit, 100))).all()
    return [{"id": m.id, "role": m.role, "content": m.content, "payload": m.payload, "page": m.page, "model": m.model, "created_at": m.created_at} for m in reversed(rows)]


@router.delete("/chat/history", status_code=204)
def clear_history(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    db.execute(delete(ChatMessage).where(ChatMessage.user_id == user.id))
    db.commit()


@router.post("/chat")
def chat(body: ChatIn, request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if not ai.enabled():
        raise HTTPException(503, "The assistant needs BRMS_OPENAI_API_KEY on the server.")
    cfg = load_config(db)
    runner = ToolRunner(db, user)
    system = ASSISTANT_SYSTEM.format(org=cfg.organisation_name or "the organisation", currency=cfg.reporting_currency, today=today_local().isoformat(), name=user.full_name, role=user.role.value, branch=f", {user.branch.name} branch, id {user.branch_id}" if user.branch else ", Head Office", scope_note=_scope_note(user, db))
    body.page = scope_payload(user, body.page)
    prior = db.scalars(select(ChatMessage).where(ChatMessage.user_id == user.id).order_by(ChatMessage.created_at.desc(), ChatMessage.id.desc()).limit(body.history_limit)).all()
    messages: list[dict[str, Any]] = [{"role": "system", "content": system}]
    for m in reversed(prior):
        messages.append({"role": m.role, "content": m.content if m.role == "user" else (m.payload or {}).get("reply", m.content)})
    page_note = f"PAGE CONTEXT (JSON): {json.dumps(body.page, default=str)[:6000]}\n\n" if body.page else ""
    messages.append({"role": "user", "content": page_note + "USER: " + body.message})

    started = time.time()
    content, model, trace = ai.run_agent(messages, TOOLS, runner.execute)
    parsed = ai.extract_json(content) or {"reply": content}
    chart_ids = set(parsed.get("charts") or [])
    charts = [c for c in runner.charts if c["id"] in chart_ids]
    for c in parsed.get("custom_charts") or []:
        if isinstance(c, dict) and c.get("series"):
            charts.append({"id": f"custom{len(charts)}", **c})
    payload = {
        "reply": parsed.get("reply") or content,
        "charts": charts[:3],
        "tables": [t for t in (parsed.get("tables") or []) if isinstance(t, dict) and t.get("columns")][:2],
        "actions": [a for a in (parsed.get("actions") or []) if isinstance(a, dict) and str(a.get("href", "")).startswith("/")][:4],
        "files": [{**f, "label": next((m.get("label") for m in (parsed.get("files") or []) if isinstance(m, dict) and m.get("href") == f["href"]), f["label"])} for f in runner.files][:4],
        "suggestions": [str(s) for s in (parsed.get("suggestions") or [])][:3],
        "mood": parsed.get("mood") if parsed.get("mood") in ("neutral", "happy", "concerned", "thinking") else "neutral",
        "tools": trace,
        "seconds": round(time.time() - started, 1),
    }
    db.add(ChatMessage(user_id=user.id, role="user", content=body.message, page=(body.page or {}).get("route")))
    db.add(ChatMessage(user_id=user.id, role="assistant", content=payload["reply"], payload=payload, page=(body.page or {}).get("route"), model=model))
    audit(db, user, "analytics.chat", "analytics", None, f"Assistant: {body.message[:120]}", details={"tools": [t["tool"] for t in trace], "model": model}, ip=client_ip(request))
    db.commit()
    return {**payload, "model": model}


@router.post("/summary")
def summary(body: SummaryIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if body.kind not in SUMMARY_INSTRUCTIONS:
        raise HTTPException(400, "Unknown summary kind")
    cfg = load_config(db)
    key = hashlib.sha256(json.dumps({"k": body.kind, "p": body.payload, "u": user.role.value, "b": _scope(user, body.branch_id)}, sort_keys=True, default=str).encode()).hexdigest()
    hit = _summary_cache.get(key)
    if hit and time.time() - hit[0] < 600:
        return {**hit[1], "cached": True}
    if not ai.enabled():
        return {"summary": "", "model": None, "ai_enabled": False, "cached": False}
    text, model = ai.summarise(body.kind, scope_payload(user, body.payload), cfg.organisation_name, cfg.reporting_currency, SUMMARY_INSTRUCTIONS[body.kind] + (" The reader is a branch user who may only see their own branch; do not reference other branches or organisation totals." if user.role not in HQ_ROLES else ""))
    out = {"summary": text, "model": model, "ai_enabled": True, "generated_at": utcnow_aware().isoformat(), "cached": False}
    _summary_cache[key] = (time.time(), out)
    if len(_summary_cache) > 300:
        for k in sorted(_summary_cache, key=lambda k: _summary_cache[k][0])[:100]:
            _summary_cache.pop(k, None)
    return out


@router.get("/forecast-insight")
def forecast_insight(branch_id: int | None = None, as_of: date | None = None, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """AI reading of the predictive chart: narrative plus suggested scenarios the UI can run with one click."""
    cfg = load_config(db)
    m = build_metrics(db, as_of or today_local(), _scope(user, branch_id))
    fc = m.get("forecast") or {}
    pack = {"scope": m["scope"], "currency": m["currency"], "forecast": {k: fc.get(k) for k in ("method", "trend_pct_per_week", "seasonal_index", "sigma", "next_7_days_point", "next_7_days_vs_last_7_pct", "horizon_days")}, "first_14_days": (fc.get("forecast") or [])[:14], "backtest": {k: v for k, v in (fc.get("backtest") or {}).items() if k != "points"}, "month_projection": m.get("month_projection"), "periods": m.get("periods"), "anomalies": (m.get("anomalies") or [])[:5], "fx": m.get("fx", {}).get("rate_moves"), "branches_top": (m.get("branches") or [])[:3]}
    key = hashlib.sha256(json.dumps(pack, sort_keys=True, default=str).encode()).hexdigest()
    hit = _summary_cache.get("fi" + key)
    if hit and time.time() - hit[0] < 900:
        return {**hit[1], "cached": True}
    if not ai.enabled():
        return {"insight": "", "scenarios": SCENARIO_PRESETS[:3], "ai_enabled": False}
    messages = [
        {"role": "system", "content": ai.SYSTEM_PROMPT.format(org=cfg.organisation_name or "the organisation", currency=cfg.reporting_currency)},
        {"role": "user", "content": SUMMARY_INSTRUCTIONS["forecast"] + "\n\nRespond ONLY as JSON: {\"insight\": \"Markdown, 4-6 short bullets then one **Next:** line, under 170 words\", \"risks\": [\"...\", \"...\"], \"scenarios\": [{\"label\": \"short name\", \"why\": \"one sentence\", \"levers\": {...using the simulator lever schema: branch_growth {code|'all': pct}, close_branches [codes], new_branches [{name, daily_revenue, ramp_days}], fx {currency: {rate_change_pct, pass_through_pct}}, price_change_pct, elasticity, refund_rate_change_pp, weekday_uplift {'Sat': pct}, full_compliance true...}}] (exactly 3)}\n\nDATA JSON:\n" + json.dumps(pack, default=str)},
    ]
    msg, model = ai.chat_completion(messages, json_mode=True, max_tokens=1100)
    parsed = ai.extract_json(msg.get("content") or "") or {}
    out = {"insight": parsed.get("insight") or (msg.get("content") or ""), "risks": parsed.get("risks") or [], "scenarios": [s for s in (parsed.get("scenarios") or []) if isinstance(s, dict) and isinstance(s.get("levers"), dict)][:3] or SCENARIO_PRESETS[:3], "model": model, "ai_enabled": True, "cached": False}
    _summary_cache["fi" + key] = (time.time(), out)
    return out


@router.get("/scenario/presets")
def scenario_presets(user: User = Depends(get_current_user)):
    return {"presets": SCENARIO_PRESETS}


@router.post("/scenario")
def scenario(body: ScenarioIn, request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    cfg = load_config(db)
    res = simulate(db, today_local(), body.levers, body.horizon_days, _scope(user, body.branch_id))
    if not res.get("ok"):
        raise HTTPException(400, res.get("reason", "Scenario failed"))
    narrative = ""
    model = None
    if body.narrate and ai.enabled():
        slim = {k: v for k, v in res.items() if k != "daily"}
        try:
            narrative, model = ai.summarise("scenario", slim, cfg.organisation_name, cfg.reporting_currency, SUMMARY_INSTRUCTIONS["scenario"])
        except HTTPException as e:
            narrative = f"_AI commentary unavailable: {e.detail}_"
    audit(db, user, "analytics.scenario", "analytics", None, f"Scenario run: {json.dumps(body.levers)[:160]}", details={"totals": res["totals"]}, ip=client_ip(request))
    db.commit()
    return {**res, "narrative": narrative, "model": model}
