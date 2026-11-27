"""OpenAI-backed financial analyst. Receives only aggregated metrics, never personal data."""
import json
import logging
import re
import ssl
import time
from typing import Any, Callable

import httpx
from fastapi import HTTPException

from .config import settings

log = logging.getLogger("brms.ai")

SYSTEM_PROMPT = """You are the Head Office financial analyst for {org}, writing for the CFO and executive committee.
You are given a JSON pack of metrics computed from the branch revenue system (reporting currency {currency}).
Rules:
- Use only the figures supplied. Never invent numbers. Quote amounts with the currency and percentages to one decimal.
- Think like a financial analyst: separate signal from noise, compare like with like (same weekdays, same number of days), and say when a move is within normal volatility.
- Treat anomalies as leads for verification, not conclusions. Mention data-quality caveats (coverage, imputation, amendments, round numbers, late submissions) where they affect confidence.
- For projections, state the method, the 80% interval, and the backtest accuracy (MAPE and skill versus the seasonal-naive baseline). Be explicit about assumptions.
- Multi-currency: distinguish growth in local-currency terms from growth in reporting-currency terms when the exchange rate has moved.
- Recommendations must be specific, prioritised, and name who should act (branch manager, finance reviewer, management).
Write in concise, formal British English. Use Markdown. Do not add a preamble or sign-off."""

BRIEF_INSTRUCTIONS = """Produce the daily analyst brief with these sections and nothing else:
## Executive summary
Three bullet points: the headline result, the most important risk, the most important opportunity.
## Performance
Period comparisons (7-day, 28-day, month-to-date versus prior month same days), weekday profile, refunds and ticket size where available.
## Branch analysis
League table commentary: leaders and laggards, growth, volatility, target attainment, concentration (HHI) risk.
## Anomalies and data quality
Flagged branch-days with expected versus actual, plus compliance and integrity indicators.
## Currency exposure
Only if more than one currency is present: shares, rate movement, local versus reporting-currency growth.
## Projection
Month-end projection with 80% interval, run-rate comparison, next-7-day outlook, method and backtest accuracy.
## Recommendations
Numbered, at most six, each with an owner.
Keep the whole brief under 550 words."""


def enabled() -> bool:
    return bool(settings.openai_api_key)


def _post(body: dict[str, Any]) -> dict[str, Any]:
    if not enabled():
        raise HTTPException(503, "AI analyst is not configured. Set BRMS_OPENAI_API_KEY on the server.")
    url = f"{settings.openai_base_url}/chat/completions"
    headers = {"Authorization": f"Bearer {settings.openai_api_key}", "Content-Type": "application/json"}
    ctx = ssl.create_default_context()  # OS trust store: works behind corporate TLS inspection
    last_error: Exception | None = None
    r = None
    for attempt in range(5):
        if attempt:
            time.sleep((0.5, 1.0, 2.0, 3.0)[attempt - 1])  # DNS on inspected networks fails in short bursts
        try:
            with httpx.Client(timeout=120, verify=ctx) as client:
                r = client.post(url, headers=headers, json=body)
                if r.status_code == 400 and "reasoning_effort" in body:
                    body.pop("reasoning_effort")
                    r = client.post(url, headers=headers, json=body)
                if r.status_code == 400 and "max_completion_tokens" in body:
                    body["max_tokens"] = body.pop("max_completion_tokens")
                    r = client.post(url, headers=headers, json=body)
            break
        except httpx.HTTPError as e:
            last_error = e
            log.warning("OpenAI request failed (attempt %s): %s", attempt + 1, e)
    if r is None:
        raise HTTPException(502, f"Could not reach the AI service: {last_error}")
    if r.status_code != 200:
        try:
            msg = r.json().get("error", {}).get("message", r.text)
        except Exception:
            msg = r.text
        log.warning("OpenAI error %s: %s", r.status_code, msg[:300])
        raise HTTPException(502, f"AI service error ({r.status_code}): {msg[:300]}")
    return r.json()


def chat_completion(messages: list[dict[str, Any]], *, tools: list[dict[str, Any]] | None = None, json_mode: bool = False, max_tokens: int = 1800, effort: str = "low") -> tuple[dict[str, Any], str]:
    """One model call. Returns (assistant message dict, model name)."""
    body: dict[str, Any] = {"model": settings.openai_model, "messages": messages, "max_completion_tokens": max_tokens}
    if settings.openai_model.startswith(("gpt-5", "o")):
        body["reasoning_effort"] = effort
    else:
        body["temperature"] = 0.3
    if tools:
        body["tools"] = tools
        body["tool_choice"] = "auto"
    if json_mode:
        body["response_format"] = {"type": "json_object"}
    data = _post(body)
    msg = (data.get("choices") or [{}])[0].get("message", {}) or {}
    return msg, data.get("model", settings.openai_model)


def _call(messages: list[dict[str, str]], max_tokens: int = 1800) -> tuple[str, str]:
    msg, model = chat_completion(messages, max_tokens=max_tokens)
    return (msg.get("content") or "").strip(), model


def run_agent(
    messages: list[dict[str, Any]],
    tools: list[dict[str, Any]],
    execute: Callable[[str, dict[str, Any]], Any],
    *,
    max_rounds: int = 5,
    max_tokens: int = 2200,
) -> tuple[str, str, list[dict[str, Any]]]:
    """Tool-calling loop. The final answer is requested as a JSON object. Returns (content, model, tool trace)."""
    trace: list[dict[str, Any]] = []
    model = settings.openai_model
    convo = list(messages)
    for _ in range(max_rounds):
        msg, model = chat_completion(convo, tools=tools, max_tokens=max_tokens)
        calls = msg.get("tool_calls") or []
        if not calls:
            content = (msg.get("content") or "").strip()
            if not _looks_like_json(content):
                convo.append({"role": "assistant", "content": content})
                convo.append({"role": "user", "content": "Return that answer now strictly as the JSON object described in the system prompt (same content, no prose outside the JSON)."})
                msg2, model = chat_completion(convo, json_mode=True, max_tokens=max_tokens)
                content = (msg2.get("content") or content).strip()
            return content, model, trace
        convo.append({"role": "assistant", "content": msg.get("content") or None, "tool_calls": calls})
        for call in calls:
            name = call.get("function", {}).get("name", "")
            raw = call.get("function", {}).get("arguments") or "{}"
            try:
                args = json.loads(raw)
            except json.JSONDecodeError:
                args = {}
            try:
                result = execute(name, args)
            except HTTPException as e:
                result = {"error": e.detail}
            except Exception as e:  # a tool bug must not kill the conversation
                log.exception("tool %s failed", name)
                result = {"error": f"{type(e).__name__}: {e}"}
            trace.append({"tool": name, "args": args, "ok": not (isinstance(result, dict) and "error" in result)})
            convo.append({"role": "tool", "tool_call_id": call.get("id"), "content": json.dumps(result, default=str)[:60000]})
    convo.append({"role": "user", "content": "Stop calling tools and answer now using what you already have, strictly as the JSON object described in the system prompt."})
    msg, model = chat_completion(convo, json_mode=True, max_tokens=max_tokens)
    return (msg.get("content") or "").strip(), model, trace


def _looks_like_json(s: str) -> bool:
    s = s.strip()
    return s.startswith("{") and s.endswith("}")


def extract_json(text: str) -> dict[str, Any] | None:
    """Parse a JSON object from model output, tolerating code fences and prose around it."""
    if not text:
        return None
    t = text.strip()
    if t.startswith("```"):
        t = re.sub(r"^```(?:json)?\s*", "", t)
        t = re.sub(r"\s*```$", "", t)
    try:
        v = json.loads(t)
        return v if isinstance(v, dict) else None
    except json.JSONDecodeError:
        pass
    m = re.search(r"\{.*\}", t, re.S)
    if m:
        try:
            v = json.loads(m.group(0))
            return v if isinstance(v, dict) else None
        except json.JSONDecodeError:
            return None
    return None


def generate_brief(metrics: dict[str, Any], org: str, currency: str) -> tuple[str, str]:
    messages = [
        {"role": "system", "content": SYSTEM_PROMPT.format(org=org or "the organisation", currency=currency)},
        {"role": "user", "content": BRIEF_INSTRUCTIONS + "\n\nMETRICS JSON:\n" + json.dumps(metrics, default=str)},
    ]
    return _call(messages)


def answer_question(question: str, metrics: dict[str, Any], org: str, currency: str) -> tuple[str, str]:
    messages = [
        {"role": "system", "content": SYSTEM_PROMPT.format(org=org or "the organisation", currency=currency)},
        {"role": "user", "content": "Answer the question below using the metrics pack. If the pack does not contain what is needed, say what data would be required. Keep it under 250 words, Markdown allowed.\n\nQUESTION: " + question + "\n\nMETRICS JSON:\n" + json.dumps(metrics, default=str)},
    ]
    return _call(messages, max_tokens=900)


def summarise(kind: str, payload: dict[str, Any], org: str, currency: str, instructions: str) -> tuple[str, str]:
    """Short page-level summary: 3-5 bullets, each a complete sentence with a number, then one 'Next:' line."""
    messages = [
        {"role": "system", "content": SYSTEM_PROMPT.format(org=org or "the organisation", currency=currency)},
        {"role": "user", "content": f"{instructions}\n\nWrite 3 to 5 Markdown bullet points, each one sentence with at least one figure, then one line starting with **Next:** giving the single most useful action and who should do it. No headings. Under 140 words.\n\nPAGE: {kind}\nDATA JSON:\n" + json.dumps(payload, default=str)[:40000]},
    ]
    return _call(messages, max_tokens=700)


BOARD_INSTRUCTIONS = """You are preparing the narrative sections of the monthly revenue board pack for {period}.
Use only the figures in the pack. Respond ONLY as a JSON object with these keys:
{{
  "executive_summary": ["4 to 6 bullet sentences, each with a figure: result vs prior month, projection vs target, concentration, compliance, the one risk and the one opportunity"],
  "performance": "Markdown, 2 short paragraphs: month result, momentum (7-day, 28-day), ticket size and refunds, weekday pattern",
  "branches": "Markdown, 1-2 paragraphs: leaders and laggards with numbers, growth and volatility, target attainment, what the dispersion implies",
  "currency": "Markdown, 1 paragraph: currency mix, rate movement, local-currency versus reporting-currency growth and what it means for pricing and cash",
  "outlook": "Markdown, 1 paragraph: month-end projection with interval, run-rate comparison, model trust from the backtest, next-7-day view",
  "risks": [{{"risk": "...", "impact": "quantified where possible", "mitigation": "...", "owner": "role"}}],   // 3 to 5
  "recommendations": [{{"action": "specific", "owner": "role", "timing": "e.g. this week / by month end", "expected_impact": "quantified where possible"}}]  // 4 to 6, prioritised
}}
Formal British English, concise, no preamble."""


def board_narrative(pack: dict[str, Any], org: str, currency: str, period: str) -> tuple[dict[str, Any], str]:
    messages = [
        {"role": "system", "content": SYSTEM_PROMPT.format(org=org or "the organisation", currency=currency)},
        {"role": "user", "content": BOARD_INSTRUCTIONS.format(period=period) + "\n\nBOARD PACK DATA JSON:\n" + json.dumps(pack, default=str)[:60000]},
    ]
    msg, model = chat_completion(messages, json_mode=True, max_tokens=2600)
    parsed = extract_json(msg.get("content") or "") or {}
    return parsed, model
