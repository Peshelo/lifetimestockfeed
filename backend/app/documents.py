"""Printable till documents: receipts (80 mm thermal format) and quotations (A4 letterhead)."""
from __future__ import annotations

import io
from datetime import datetime
from decimal import Decimal
from typing import Any

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.units import mm
from reportlab.pdfgen import canvas as rl_canvas

from .config import TZ
from .models import Quotation, Sale
from .pdf_engine import PdfReport

RECEIPT_W = 80 * mm


def _local(dt: datetime | None) -> str:
    if not dt:
        return ""
    if dt.tzinfo is None:
        from datetime import timezone

        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(TZ).strftime("%d %b %Y %H:%M")


def _money(v: Any, cur: str) -> str:
    return f"{cur} {Decimal(str(v or 0)):,.2f}"


def receipt_pdf(sale: Sale, lh: dict[str, Any], *, reporting: str, copy: str = "CUSTOMER COPY") -> bytes:
    """Narrow thermal-style receipt. Height grows with the number of lines."""
    lines = sale.lines
    height = (62 + 7 * len(lines) + (8 if sale.customer else 0) + (6 if sale.currency != reporting else 0) + (6 if Decimal(sale.discount) > 0 else 0) + 30) * mm
    buf = io.BytesIO()
    c = rl_canvas.Canvas(buf, pagesize=(RECEIPT_W, height))
    y = height - 8 * mm
    x0, x1 = 4 * mm, RECEIPT_W - 4 * mm

    def line(text: str, size: float = 8, bold: bool = False, align: str = "left", dy: float = 4.2 * mm):
        nonlocal y
        c.setFont("Helvetica-Bold" if bold else "Helvetica", size)
        if align == "center":
            c.drawCentredString(RECEIPT_W / 2, y, text)
        elif align == "right":
            c.drawRightString(x1, y, text)
        else:
            c.drawString(x0, y, text)
        y -= dy

    def rule():
        nonlocal y
        c.setStrokeColor(colors.black)
        c.setDash(1, 2)
        c.line(x0, y + 1.5 * mm, x1, y + 1.5 * mm)
        c.setDash()
        y -= 2.5 * mm

    logo = lh.get("logo")
    if logo:
        try:
            from reportlab.lib.utils import ImageReader

            img = ImageReader(str(logo))
            iw, ih = img.getSize()
            w = 40 * mm
            h = w * ih / iw
            c.drawImage(img, (RECEIPT_W - w) / 2, y - h + 2 * mm, width=w, height=h, mask="auto")
            y -= h + 2 * mm
        except Exception:
            pass
    line((lh.get("name") or "")[:40], 9, True, "center")
    if lh.get("address"):
        line(lh["address"][:46], 6.5, False, "center", 3.4 * mm)
    if lh.get("contact"):
        line(lh["contact"][:46], 6.5, False, "center", 3.4 * mm)
    if lh.get("vat"):
        line(f"VAT {lh['vat']} · Reg {lh.get('reg') or ''}", 6.5, False, "center", 3.4 * mm)
    rule()
    line(f"{sale.branch.name} branch", 8, True)
    line(f"Receipt {sale.receipt_no}", 8)
    line(f"{_local(sale.occurred_at)}   Cashier: {(sale.cashier_name or '')[:18]}", 7)
    if sale.customer:
        line(f"Customer: {sale.customer.name[:34]}", 7)
        line(f"{sale.customer.customer_type.value.title()}{(' · ' + sale.customer.phone) if sale.customer.phone else ''}", 6.5, False, "left", 3.6 * mm)
    rule()
    c.setFont("Helvetica-Bold", 7)
    c.drawString(x0, y, "Item")
    c.drawRightString(x1, y, "Amount")
    y -= 4 * mm
    for l in lines:
        c.setFont("Helvetica", 7.5)
        name = l.product_name[:30]
        c.drawString(x0, y, name)
        c.drawRightString(x1, y, f"{Decimal(l.line_total):,.2f}")
        y -= 3.4 * mm
        c.setFont("Helvetica", 6.5)
        c.setFillColor(colors.HexColor("#525252"))
        c.drawString(x0 + 2 * mm, y, f"{Decimal(l.quantity):g} x {Decimal(l.unit_price):,.2f}  ({l.sku})")
        c.setFillColor(colors.black)
        y -= 3.6 * mm
    rule()
    if Decimal(sale.discount) > 0:
        line(f"Subtotal {_money(sale.subtotal, sale.currency)}", 7.5, False, "right")
        line(f"Discount -{_money(sale.discount, sale.currency)}", 7.5, False, "right")
    line(f"TOTAL {_money(sale.total, sale.currency)}", 11, True, "right", 6 * mm)
    line(f"Paid by {sale.payment_channel}{(' · ref ' + sale.payment_reference) if sale.payment_reference else ''}", 7)
    if sale.currency != reporting:
        line(f"Rate {Decimal(sale.fx_rate):,.4f} {sale.currency}/{reporting} = {_money(sale.total_reporting, reporting)}", 6.5)
    if sale.status.value == "voided":
        line("*** VOIDED ***" + (f" {sale.void_reason}" if sale.void_reason else ""), 9, True, "center")
    rule()
    line("Thank you for your business", 7.5, False, "center")
    line("Goods sold are not returnable once opened", 6, False, "center", 3.4 * mm)
    line(copy, 6, False, "center", 3.4 * mm)
    c.setTitle(f"Receipt {sale.receipt_no}")
    c.showPage()
    c.save()
    return buf.getvalue()


def quotation_pdf(q: Quotation, lh: dict[str, Any], *, reporting: str, prepared_by: str) -> bytes:
    cur = q.currency
    r = PdfReport(title=f"Quotation {q.quote_no}", subtitle=f"{q.branch.name} branch · {q.business_date:%d %B %Y}", letterhead=lh, prepared_by=prepared_by, scope=q.branch.name, confidential=False)
    cust = q.customer.name if q.customer else (q.customer_name or "Walk-in customer")
    phone = (q.customer.phone if q.customer else q.customer_phone) or ""
    r.cover([("Quotation", q.quote_no), ("Date", f"{q.business_date:%d %B %Y}"), ("Valid until", f"{q.valid_until:%d %B %Y}" if q.valid_until else "7 days"), ("Customer", cust + (f" · {phone}" if phone else "")), ("Branch", f"{q.branch.name}{(' · ' + q.branch.address) if q.branch.address else ''}"), ("Prepared by", q.prepared_by or prepared_by), ("Status", q.status.value.title())],
            [f"Total **{_money(q.total, cur)}**" + (f" (≈ {_money(q.total_reporting, reporting)} at {Decimal(q.fx_rate):,.4f} {cur}/{reporting})" if cur != reporting else ""), f"{len(q.lines)} line(s); prices include the discount shown and are valid for the period stated"])
    r.h1("Items quoted")
    rows = [[l.sku, l.product_name, float(l.quantity), float(l.unit_price), float(l.line_total), ("in stock" if (l.on_hand_at_quote is None or Decimal(l.on_hand_at_quote) >= Decimal(l.quantity)) else f"{Decimal(l.on_hand_at_quote):g} available, balance to follow")] for l in q.lines]
    r.table(["SKU", "Product", "Qty", f"Unit price ({cur})", f"Total ({cur})", "Availability"], rows, numeric_from=2)
    if Decimal(q.discount) > 0:
        r.p(f"Subtotal {_money(q.subtotal, cur)} · Discount {_money(q.discount, cur)} · **Total {_money(q.total, cur)}**")
    else:
        r.p(f"**Total {_money(q.total, cur)}**")
    if q.note:
        r.p(f"**Note:** {q.note}")
    r.h2("Terms")
    r.markdown("- Prices are quoted in the currency shown; other currencies are accepted at the bank rate in force on the day of payment.\n- Stock is allocated on payment. Items marked as partly available are supplied as soon as the next delivery arrives.\n- Payment by cash, mobile money, card or bank transfer at the branch. Quote the quotation number on bank transfers.\n- This quotation does not reserve stock and is not an invoice.")
    r.h2("Acceptance")
    r.table(["Customer signature", "Date", "Accepted by (branch)", "Date"], [["", "", "", ""]], numeric_from=99)
    data, _ = r.build()
    return data
