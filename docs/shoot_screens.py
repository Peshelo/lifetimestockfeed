"""Capture high-resolution screenshots of the running system for the flows document.

Requires both servers running (backend :8000, frontend :3000) and the demo seed.
Usage: python shoot_screens.py
"""
from __future__ import annotations

import json
import os
import re
import sys
import time

from playwright.sync_api import sync_playwright

BASE = "http://localhost:3000"
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "screens")
os.makedirs(OUT, exist_ok=True)

USERS = {
    "admin": "Admin@2026",
    "finance": "Finance@2026",
    "management": "Manage@2026",
    "dema": "Branch@2026",
}


def log(msg: str) -> None:
    print(msg, flush=True)


def wait_no_skeleton(page, timeout_s: int = 45) -> None:
    deadline = time.time() + timeout_s
    while time.time() < deadline:
        if page.locator("main .cds--skeleton, main .cds--skeleton__text").count() == 0:
            return
        page.wait_for_timeout(1000)


def shot(page, name: str, settle: float = 1.0) -> None:
    wait_no_skeleton(page)
    time.sleep(settle)
    path = os.path.join(OUT, f"{name}.png")
    page.screenshot(path=path, type="png")
    log(f"  saved {name}.png")


def login(page, user: str) -> None:
    page.goto(f"{BASE}/login", wait_until="domcontentloaded")
    page.wait_for_selector("#username", timeout=30000)
    page.wait_for_load_state("networkidle")
    page.wait_for_timeout(2000)
    page.click("#username")
    page.keyboard.type(user, delay=20)
    page.click("#password")
    page.keyboard.type(USERS[user], delay=20)
    page.wait_for_timeout(300)
    page.keyboard.press("Enter")
    page.wait_for_url(re.compile(r".*/dashboard.*"), timeout=30000)
    page.wait_for_timeout(5000)


def logout(context) -> None:
    context.clear_cookies()
    page = context.pages[0]
    page.evaluate("() => { try { localStorage.clear(); sessionStorage.clear(); } catch (e) {} }")


def scroll_to_text(page, text: str, offset: int = 90) -> None:
    loc = page.get_by_text(text, exact=False).first
    try:
        loc.wait_for(timeout=15000)
        page.evaluate(
            "([el, off]) => { const r = el.getBoundingClientRect(); window.scrollBy({ top: r.top - off, behavior: 'instant' }); }",
            [loc.element_handle(), offset],
        )
    except Exception as exc:  # noqa: BLE001
        log(f"  (could not scroll to {text!r}: {exc})")
    page.wait_for_timeout(1200)


def ask_revi(page, question: str, wait_for: str, timeout_s: int) -> None:
    if page.locator("#revi-input").count() == 0:
        page.get_by_label("Ask Revi").first.click()
        page.wait_for_selector("#revi-input", timeout=15000)
    page.fill("#revi-input", question)
    page.press("#revi-input", "Enter")
    deadline = time.time() + timeout_s
    while time.time() < deadline:
        if page.locator(wait_for).count() > 0 and page.locator("#revi-input").is_enabled():
            page.wait_for_timeout(2500)
            return
        page.wait_for_timeout(1000)
    log(f"  (timed out waiting for {wait_for!r})")


def main() -> int:
    only = set(sys.argv[1:])

    def want(name: str) -> bool:
        return not only or name in only

    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True)
        context = browser.new_context(viewport={"width": 1440, "height": 900}, device_scale_factor=2, locale="en-GB", timezone_id="Africa/Harare")
        page = context.new_page()

        # ---- finance (Head Office reviewer)
        log("finance")
        login(page, "finance")
        if want("hq-dashboard"):
            shot(page, "hq-dashboard", 2)

        if want("analytics-forecast") or want("scenario-lab"):
            page.goto(f"{BASE}/analytics", wait_until="domcontentloaded")
            page.wait_for_timeout(9000)
            if want("analytics-forecast"):
                scroll_to_text(page, "Forecast")
                shot(page, "analytics-forecast", 1.5)
            if want("scenario-lab"):
                scroll_to_text(page, "What-if scenario lab")
                sel = page.locator("#sc-preset")
                if sel.count():
                    opts = sel.locator("option").all_inner_texts()
                    pick = next((o for o in opts if re.search(r"devalu|ZWG", o, re.I)), None)
                    if pick:
                        sel.select_option(label=pick)
                        deadline = time.time() + 90
                        while time.time() < deadline:
                            if page.get_by_role("button", name="Scenario PDF").count() > 0 and page.get_by_role("button", name=re.compile(r"^Run scenario$")).count() > 0:
                                break
                            page.wait_for_timeout(1000)
                        page.wait_for_timeout(5000)
                scroll_to_text(page, "Scenario lab")
                shot(page, "scenario-lab", 1.5)

        if want("quotations"):
            page.goto(f"{BASE}/quotations", wait_until="domcontentloaded")
            page.wait_for_timeout(9000)
            shot(page, "quotations", 1.5)
        if want("inventory"):
            page.goto(f"{BASE}/inventory", wait_until="domcontentloaded")
            page.wait_for_timeout(9000)
            scroll_to_text(page, "Stock position by branch and product", 80)
            shot(page, "inventory", 1.5)
        if want("replenishment"):
            page.goto(f"{BASE}/inventory?tab=replenishment", wait_until="domcontentloaded")
            page.wait_for_timeout(9000)
            scroll_to_text(page, "Replenishment plan", 80)
            shot(page, "replenishment", 1.5)
        if want("customers"):
            page.goto(f"{BASE}/customers", wait_until="domcontentloaded")
            page.wait_for_timeout(9000)
            shot(page, "customers", 1.5)
        if want("report-centre"):
            page.goto(f"{BASE}/reports", wait_until="domcontentloaded")
            page.wait_for_timeout(8000)
            scroll_to_text(page, "Report centre")
            shot(page, "report-centre", 1.5)

        if want("pos-sale") or want("api-sheet"):
            page.goto(f"{BASE}/pos-demo", wait_until="domcontentloaded")
            page.wait_for_timeout(7000)
            if want("pos-sale"):
                products = page.locator(".brms-pos__product")
                n = products.count()
                for i in range(min(3, n)):
                    products.nth(i).click()
                    page.wait_for_timeout(250)
                charge = page.get_by_role("button", name=re.compile(r"^Charge")).first
                charge.click()
                page.wait_for_timeout(4000)
                scroll_to_text(page, "Current sale", 40)
                shot(page, "pos-sale", 1)
            if want("api-sheet"):
                page.get_by_role("button", name="API documentation").first.click()
                page.wait_for_timeout(2500)
                shot(page, "api-sheet", 1)
                page.keyboard.press("Escape")

        if want("revi-chart") or want("revi-boardpack"):
            page.goto(f"{BASE}/analytics", wait_until="domcontentloaded")
            page.wait_for_timeout(8000)
            if want("revi-chart"):
                ask_revi(page, "Show the 14-day trend by branch as a chart", ".revi-panel svg.cds--cc--chart-svg, .revi-panel .cds--cc--chart-wrapper", 120)
                shot(page, "revi-chart", 1)
            if want("revi-boardpack"):
                ask_revi(page, "Generate the board pack for November 2026 as a PDF", ".revi-panel button:has-text('pp)'), .revi-panel button:has-text('Board')", 240)
                shot(page, "revi-boardpack", 1)

        # ---- administrator (security)
        if want("security"):
            log("admin")
            logout(context)
            login(page, "admin")
            page.goto(f"{BASE}/admin?tab=security", wait_until="domcontentloaded")
            page.wait_for_timeout(9000)
            shot(page, "security", 1.5)

        # ---- management (executive)
        log("management")
        logout(context)
        login(page, "management")
        if want("executive-overview"):
            shot(page, "executive-overview", 2)

        # ---- masvingo (branch user)
        log("dema")
        logout(context)
        login(page, "dema")
        if want("branch-workspace"):
            shot(page, "branch-workspace", 2)
        if want("pos-branch"):
            page.goto(f"{BASE}/pos", wait_until="domcontentloaded")
            page.wait_for_timeout(9000)
            scroll_to_text(page, "Current sale", 40)
            shot(page, "pos-branch", 1)
        if want("branch-stock"):
            page.goto(f"{BASE}/inventory", wait_until="domcontentloaded")
            page.wait_for_timeout(9000)
            scroll_to_text(page, "What is on the shelf", 80)
            shot(page, "branch-stock", 1)
        if want("submission-form"):
            page.goto(f"{BASE}/submissions/new", wait_until="domcontentloaded")
            page.wait_for_timeout(7000)
            shot(page, "submission-form", 1)
        if want("submission-detail"):
            import httpx

            tok = httpx.post(f"{BASE}/api/auth/login", json={"username": "dema", "password": USERS["dema"]}).json()["access_token"]
            items = httpx.get(f"{BASE}/api/submissions?status=queried&limit=1", headers={"Authorization": f"Bearer {tok}"}).json().get("items") or httpx.get(f"{BASE}/api/submissions?limit=1", headers={"Authorization": f"Bearer {tok}"}).json()["items"]
            page.goto(f"{BASE}/submissions/{items[0]['id']}", wait_until="domcontentloaded")
            page.wait_for_timeout(7000)
            shot(page, "submission-detail", 1)

        browser.close()

    # dimensions manifest for the document builder
    from PIL import Image

    dims = {}
    for folder in ("screens", "flows"):
        for f in sorted(os.listdir(os.path.join(HERE, folder))):
            if f.lower().endswith((".png", ".jpg")):
                with Image.open(os.path.join(HERE, folder, f)) as im:
                    dims[f"{folder}/{f}"] = im.size
    with open(os.path.join(HERE, "dims.json"), "w", encoding="utf-8") as fh:
        json.dump(dims, fh, indent=1)
    log("dims.json written")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
