"""PDF report engine: letterheaded A4 documents with cover page, running header and footer,
"Page x of y", KPI grids, zebra tables, markdown paragraphs and matplotlib charts.

Reports are built server-side from the same data the pages use; nothing is rendered from the browser.
"""
from __future__ import annotations

import io
import re
from datetime import date, datetime
from pathlib import Path
from typing import Any, Iterable

from reportlab.lib import colors
from reportlab.lib.enums import TA_LEFT
from reportlab.lib.pagesizes import A4, landscape
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.pdfgen import canvas as rl_canvas
from reportlab.platypus import BaseDocTemplate, Frame, Image, KeepTogether, NextPageTemplate, PageBreak, PageTemplate, Paragraph, Spacer, Table, TableStyle

INK = colors.HexColor("#161616")
GREY = colors.HexColor("#6f6f6f")
LINE = colors.HexColor("#e0e0e0")
ZEBRA = colors.HexColor("#f4f4f4")
BLUE = colors.HexColor("#0f62fe")
PALETTE = ["#0f62fe", "#8a3ffc", "#ff832b", "#198038", "#da1e28", "#1192e8", "#a56eff", "#009d9a", "#f1c21b", "#6929c4"]


# ---------------------------------------------------------------- charts (matplotlib, headless)
def _plt():
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    plt.rcParams.update({
        "font.family": "DejaVu Sans", "font.size": 8, "axes.edgecolor": "#8d8d8d", "axes.labelcolor": "#525252", "xtick.color": "#525252", "ytick.color": "#525252",
        "axes.spines.top": False, "axes.spines.right": False, "axes.grid": True, "grid.color": "#e0e0e0", "grid.linewidth": 0.6, "axes.titlesize": 9, "axes.titleweight": "bold", "axes.titlelocation": "left",
        "legend.frameon": False, "legend.fontsize": 7.5,
    })
    return plt


def _fig_bytes(fig) -> io.BytesIO:
    buf = io.BytesIO()
    fig.savefig(buf, format="png", dpi=170, bbox_inches="tight", facecolor="white")
    buf.seek(0)
    import matplotlib.pyplot as plt

    plt.close(fig)
    return buf


def _compact(v: float, _pos=None) -> str:
    a = abs(v)
    if a >= 1_000_000:
        return f"{v / 1_000_000:.1f}M"
    if a >= 1_000:
        return f"{v / 1_000:.0f}k"
    return f"{v:.0f}"


def chart_line(series: dict[str, list[tuple[Any, float]]], title: str = "", ylabel: str = "", band: tuple[list[Any], list[float], list[float]] | None = None, size=(7.2, 2.6), colors_map: dict[str, str] | None = None) -> io.BytesIO:
    """series: name -> [(x, y)] where x is a date or label. band: (xs, lows, highs) shaded."""
    plt = _plt()
    from matplotlib.ticker import FuncFormatter

    fig, ax = plt.subplots(figsize=size)
    if band:
        xs, lo, hi = band
        xs = [datetime.fromisoformat(str(x)) if not isinstance(x, (date, datetime)) else x for x in xs]
        ax.fill_between(xs, lo, hi, color="#a8a8a8", alpha=0.25, linewidth=0, label="80% interval")
    for i, (name, pts) in enumerate(series.items()):
        if not pts:
            continue
        xs = [p[0] for p in pts]
        if not isinstance(xs[0], (date, datetime)):
            try:
                xs = [datetime.fromisoformat(str(x)) for x in xs]
            except ValueError:
                pass
        color = (colors_map or {}).get(name, PALETTE[i % len(PALETTE)])
        ax.plot(xs, [p[1] for p in pts], color=color, linewidth=1.6, label=name, marker="o", markersize=2 if len(pts) <= 60 else 0)
    ax.set_title(title)
    ax.set_ylabel(ylabel)
    ax.yaxis.set_major_formatter(FuncFormatter(_compact))
    ax.set_ylim(bottom=0)
    try:
        import matplotlib.dates as mdates

        if any(isinstance(p[0], (date, datetime)) or re.match(r"^\d{4}-\d{2}-\d{2}$", str(p[0])) for pts in series.values() for p in pts[:1]):
            ax.xaxis.set_major_locator(mdates.AutoDateLocator(minticks=4, maxticks=9))
            ax.xaxis.set_major_formatter(mdates.DateFormatter("%d %b"))
    except Exception:
        pass
    fig.autofmt_xdate(rotation=0, ha="center")
    if len(series) > 1 or band:
        ax.legend(loc="upper left", ncol=4)
    return _fig_bytes(fig)


def chart_bar(labels: list[str], values: list[float], title: str = "", ylabel: str = "", color: str = "#0f62fe", size=(7.2, 2.4), horizontal: bool = False, negative_color: str = "#da1e28") -> io.BytesIO:
    plt = _plt()
    from matplotlib.ticker import FuncFormatter

    fig, ax = plt.subplots(figsize=size)
    cols = [negative_color if v < 0 else color for v in values]
    # shorten ISO dates used as category labels
    labels = [datetime.fromisoformat(str(l)).strftime("%d %b") if re.match(r"^\d{4}-\d{2}-\d{2}$", str(l)) else str(l) for l in labels]
    if horizontal:
        ax.barh(labels, values, color=cols)
        ax.invert_yaxis()
        ax.xaxis.set_major_formatter(FuncFormatter(_compact))
        ax.grid(axis="y", visible=False)
    else:
        ax.bar(labels, values, color=cols, width=0.6)
        ax.yaxis.set_major_formatter(FuncFormatter(_compact))
        ax.grid(axis="x", visible=False)
        if len(labels) > 8:
            plt.setp(ax.get_xticklabels(), rotation=30, ha="right")
    ax.set_title(title)
    ax.set_ylabel(ylabel)
    for i, v in enumerate(values):
        if horizontal:
            ax.text(v, i, f" {_compact(v)}", va="center", fontsize=7, color="#525252")
        else:
            ax.text(i, v, _compact(v), ha="center", va="bottom", fontsize=7, color="#525252")
    return _fig_bytes(fig)


def chart_donut(labels: list[str], values: list[float], title: str = "", size=(3.4, 2.6)) -> io.BytesIO:
    plt = _plt()
    fig, ax = plt.subplots(figsize=size)
    total = sum(values) or 1
    wedges, _ = ax.pie(values, colors=PALETTE[: len(values)], startangle=90, counterclock=False, wedgeprops={"width": 0.38, "edgecolor": "white"})
    ax.set_title(title)
    ax.legend(wedges, [f"{l} {v / total * 100:.0f}%" for l, v in zip(labels, values)], loc="center left", bbox_to_anchor=(1, 0.5))
    ax.set_aspect("equal")
    return _fig_bytes(fig)


# ---------------------------------------------------------------- canvas with page x of y
class _NumberedCanvas(rl_canvas.Canvas):
    def __init__(self, *args, **kwargs):
        self._decorate = kwargs.pop("decorate", None)
        super().__init__(*args, **kwargs)
        self._saved = []

    def showPage(self):
        self._saved.append(dict(self.__dict__))
        self._startPage()

    def save(self):
        total = len(self._saved)
        for state in self._saved:
            self.__dict__.update(state)
            if self._decorate:
                self._decorate(self, self._pageNumber, total)
            super().showPage()
        super().save()


# ---------------------------------------------------------------- the report
class PdfReport:
    def __init__(self, *, title: str, subtitle: str = "", letterhead: dict[str, Any], prepared_by: str = "", scope: str = "", confidential: bool = True, landscape_pages: bool = False):
        self.title = title
        self.subtitle = subtitle
        self.lh = letterhead
        self.prepared_by = prepared_by
        self.scope = scope
        self.confidential = confidential
        self.pagesize = landscape(A4) if landscape_pages else A4
        self.story: list[Any] = []
        self.generated_at = datetime.now()
        ss = getSampleStyleSheet()
        self.s = {
            "cover_title": ParagraphStyle("ct", parent=ss["Title"], fontSize=24, leading=30, alignment=TA_LEFT, textColor=INK, spaceAfter=6),
            "cover_sub": ParagraphStyle("cs", parent=ss["Normal"], fontSize=12, leading=16, textColor=GREY),
            "h1": ParagraphStyle("h1", parent=ss["Heading1"], fontSize=15, leading=19, textColor=INK, spaceBefore=10, spaceAfter=6, keepWithNext=1),
            "h2": ParagraphStyle("h2", parent=ss["Heading2"], fontSize=11.5, leading=15, textColor=INK, spaceBefore=8, spaceAfter=4, keepWithNext=1),
            "body": ParagraphStyle("b", parent=ss["Normal"], fontSize=9, leading=13, textColor=INK),
            "small": ParagraphStyle("sm", parent=ss["Normal"], fontSize=7.5, leading=10, textColor=GREY),
            "bullet": ParagraphStyle("bl", parent=ss["Normal"], fontSize=9, leading=13, leftIndent=10, bulletIndent=0, textColor=INK),
            "kpi_label": ParagraphStyle("kl", parent=ss["Normal"], fontSize=7, leading=9, textColor=GREY),
            "kpi_value": ParagraphStyle("kv", parent=ss["Normal"], fontSize=14, leading=17, textColor=INK),
            "kpi_foot": ParagraphStyle("kf", parent=ss["Normal"], fontSize=7, leading=9, textColor=GREY),
            "cell": ParagraphStyle("cell", parent=ss["Normal"], fontSize=7.5, leading=9.5, textColor=INK),
            "cell_head": ParagraphStyle("cellh", parent=ss["Normal"], fontSize=7.5, leading=9.5, textColor=colors.white),
        }

    # ---- text helpers
    @staticmethod
    def esc(t: Any) -> str:
        s = str(t if t is not None else "")
        s = s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
        return s

    def md_inline(self, t: str) -> str:
        t = self.esc(t)
        t = re.sub(r"\*\*(.+?)\*\*", r"<b>\1</b>", t)
        t = re.sub(r"(?<![*\w])\*(?!\*)(.+?)\*(?!\*)", r"<i>\1</i>", t)
        t = re.sub(r"`(.+?)`", r"<font face='Courier'>\1</font>", t)
        return t

    def markdown(self, text: str | None) -> None:
        """Render a Markdown block (headings, bullets, numbered lists, paragraphs)."""
        if not text:
            return
        for raw in str(text).splitlines():
            line = raw.rstrip()
            if not line.strip():
                continue
            s = line.strip()
            if s.startswith("### "):
                self.story.append(Paragraph(self.md_inline(s[4:]), self.s["h2"]))
            elif s.startswith("## "):
                self.story.append(Paragraph(self.md_inline(s[3:]), self.s["h2"]))
            elif s.startswith("# "):
                self.story.append(Paragraph(self.md_inline(s[2:]), self.s["h1"]))
            elif re.match(r"^[-*•] ", s):
                self.story.append(Paragraph(self.md_inline(s[2:]), self.s["bullet"], bulletText="•"))
            elif re.match(r"^\d+[.)] ", s):
                num, rest = re.split(r"[.)] ", s, maxsplit=1)
                self.story.append(Paragraph(self.md_inline(rest), self.s["bullet"], bulletText=f"{num}."))
            else:
                self.story.append(Paragraph(self.md_inline(s), self.s["body"]))
        self.story.append(Spacer(1, 4))

    # ---- structure
    def cover(self, meta: list[tuple[str, str]], summary_lines: Iterable[str] = ()) -> None:
        lh = self.lh
        self.story.append(Spacer(1, 18 * mm))
        if lh.get("logo"):
            try:
                self.story.append(Image(str(lh["logo"]), width=45 * mm, height=18 * mm, kind="proportional", hAlign="LEFT"))
                self.story.append(Spacer(1, 6 * mm))
            except Exception:
                pass
        self.story.append(Paragraph(self.esc(lh.get("name", "")), ParagraphStyle("org", parent=self.s["cover_sub"], textColor=INK, fontSize=13)))
        self.story.append(Spacer(1, 14 * mm))
        self.story.append(Paragraph(self.esc(self.title), self.s["cover_title"]))
        if self.subtitle:
            self.story.append(Paragraph(self.esc(self.subtitle), self.s["cover_sub"]))
        self.story.append(Spacer(1, 10 * mm))
        rows = [[Paragraph(f"<b>{self.esc(k)}</b>", self.s["body"]), Paragraph(self.esc(v), self.s["body"])] for k, v in meta]
        t = Table(rows, colWidths=[45 * mm, 110 * mm])
        t.setStyle(TableStyle([("LINEBELOW", (0, 0), (-1, -1), 0.25, LINE), ("VALIGN", (0, 0), (-1, -1), "TOP"), ("BOTTOMPADDING", (0, 0), (-1, -1), 5), ("TOPPADDING", (0, 0), (-1, -1), 5)]))
        self.story.append(t)
        lines = list(summary_lines)
        if lines:
            self.story.append(Spacer(1, 10 * mm))
            self.story.append(Paragraph("At a glance", self.s["h2"]))
            for ln in lines:
                self.story.append(Paragraph(self.md_inline(ln), self.s["bullet"], bulletText="•"))
        self.story.append(Spacer(1, 16 * mm))
        self.story.append(Paragraph(self.esc(" · ".join(x for x in [f"Reg {lh.get('reg')}" if lh.get("reg") else "", f"Tax {lh.get('tax')}" if lh.get("tax") else "", lh.get("address") or "", lh.get("contact") or ""] if x)), self.s["small"]))
        if self.confidential:
            self.story.append(Paragraph("CONFIDENTIAL. Prepared for internal management use. Figures are as submitted and reviewed in the Branch Revenue Management System; approved figures are verified against source records. AI-generated commentary, where present, is analysis support and not audited fact.", self.s["small"]))
        self.story.append(NextPageTemplate("main"))
        self.story.append(PageBreak())

    def h1(self, text: str) -> None:
        self.story.append(Paragraph(self.esc(text), self.s["h1"]))

    def h2(self, text: str) -> None:
        self.story.append(Paragraph(self.esc(text), self.s["h2"]))

    def p(self, text: str, style: str = "body") -> None:
        self.story.append(Paragraph(self.md_inline(text), self.s[style]))

    def note(self, text: str) -> None:
        self.story.append(Paragraph(self.md_inline(text), self.s["small"]))
        self.story.append(Spacer(1, 4))

    def spacer(self, h: float = 6) -> None:
        self.story.append(Spacer(1, h))

    def page_break(self) -> None:
        self.story.append(PageBreak())

    def kpis(self, items: list[tuple[str, str, str]], per_row: int = 4) -> None:
        """items: (label, value, foot)."""
        cells, row = [], []
        small_value = ParagraphStyle("kvs", parent=self.s["kpi_value"], fontSize=10.5, leading=13)
        for label, value, foot in items:
            row.append([Paragraph(self.esc(label).upper(), self.s["kpi_label"]), Paragraph(self.esc(value), small_value if len(str(value)) > 15 else self.s["kpi_value"]), Paragraph(self.md_inline(foot), self.s["kpi_foot"])])
            if len(row) == per_row:
                cells.append(row)
                row = []
        if row:
            row += [""] * (per_row - len(row))
            cells.append(row)
        width = (self.pagesize[0] - 32 * mm) / per_row
        t = Table(cells, colWidths=[width] * per_row)
        t.setStyle(TableStyle([("BOX", (0, 0), (-1, -1), 0.5, LINE), ("INNERGRID", (0, 0), (-1, -1), 0.5, LINE), ("VALIGN", (0, 0), (-1, -1), "TOP"), ("TOPPADDING", (0, 0), (-1, -1), 6), ("BOTTOMPADDING", (0, 0), (-1, -1), 6), ("LEFTPADDING", (0, 0), (-1, -1), 7)]))
        self.story.append(t)
        self.story.append(Spacer(1, 8))

    def table(self, headers: list[str], rows: list[list[Any]], col_widths: list[float] | None = None, numeric_from: int | None = None, total_row: bool = False, font_size: float = 7.5) -> None:
        def fmt(v: Any) -> str:
            if isinstance(v, float):
                return f"{v:,.2f}"
            if isinstance(v, int) and not isinstance(v, bool):
                return f"{v:,}"
            return self.md_inline(v) if isinstance(v, str) else self.esc(v)

        cs = ParagraphStyle("c", parent=self.s["cell"], fontSize=font_size, leading=font_size + 2)
        csr = ParagraphStyle("cr", parent=cs, alignment=2)
        ch = ParagraphStyle("chh", parent=self.s["cell_head"], fontSize=font_size, leading=font_size + 2)
        chr_ = ParagraphStyle("chr", parent=ch, alignment=2)
        n = len(headers)
        nf = numeric_from if numeric_from is not None else n
        data = [[Paragraph(self.esc(h), chr_ if i >= nf else ch) for i, h in enumerate(headers)]]
        for r in rows:
            data.append([Paragraph(fmt(v), csr if (i >= nf or isinstance(v, (int, float)) and not isinstance(v, bool)) else cs) for i, v in enumerate(list(r) + [""] * (n - len(r)))])
        avail = self.pagesize[0] - 32 * mm
        if not col_widths:
            first = min(avail * 0.3, 60 * mm) if n > 2 else avail / n
            rest = (avail - first) / max(n - 1, 1)
            col_widths = [first] + [rest] * (n - 1)
        t = Table(data, colWidths=col_widths, repeatRows=1)
        style = [("BACKGROUND", (0, 0), (-1, 0), INK), ("LINEBELOW", (0, 0), (-1, -1), 0.25, LINE), ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, ZEBRA]), ("VALIGN", (0, 0), (-1, -1), "MIDDLE"), ("TOPPADDING", (0, 0), (-1, -1), 3), ("BOTTOMPADDING", (0, 0), (-1, -1), 3)]
        if total_row and rows:
            style += [("BACKGROUND", (0, -1), (-1, -1), colors.HexColor("#e8e8e8")), ("LINEABOVE", (0, -1), (-1, -1), 0.8, INK)]
        t.setStyle(TableStyle(style))
        self.story.append(t)
        self.story.append(Spacer(1, 8))

    def image(self, buf: io.BytesIO, width_mm: float | None = None, caption: str | None = None) -> None:
        from reportlab.lib.utils import ImageReader

        ir = ImageReader(buf)
        iw, ih = ir.getSize()
        w = (width_mm or (self.pagesize[0] / mm - 32)) * mm
        h = w * ih / iw
        buf.seek(0)
        items: list[Any] = [Image(buf, width=w, height=h)]
        if caption:
            items.append(Paragraph(self.md_inline(caption), self.s["small"]))
        items.append(Spacer(1, 6))
        self.story.append(KeepTogether(items))

    def two_images(self, a: io.BytesIO, b: io.BytesIO, captions: tuple[str, str] = ("", "")) -> None:
        from reportlab.lib.utils import ImageReader

        avail = self.pagesize[0] - 32 * mm
        w = avail / 2 - 3 * mm
        cells = []
        for buf, cap in ((a, captions[0]), (b, captions[1])):
            ir = ImageReader(buf)
            iw, ih = ir.getSize()
            buf.seek(0)
            cells.append([Image(buf, width=w, height=w * ih / iw), Paragraph(self.md_inline(cap), self.s["small"])])
        t = Table([cells], colWidths=[w + 3 * mm, w + 3 * mm])
        t.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"), ("LEFTPADDING", (0, 0), (-1, -1), 0), ("RIGHTPADDING", (0, 0), (-1, -1), 0)]))
        self.story.append(t)
        self.story.append(Spacer(1, 6))

    # ---- page decoration
    def _decorate(self, c: rl_canvas.Canvas, page: int, total: int) -> None:
        w, h = self.pagesize
        c.saveState()
        if page > 1:
            c.setStrokeColor(LINE)
            c.setLineWidth(0.5)
            c.line(16 * mm, h - 14 * mm, w - 16 * mm, h - 14 * mm)
            c.setFillColor(GREY)
            c.setFont("Helvetica", 7.5)
            c.drawString(16 * mm, h - 11 * mm, (self.lh.get("name") or "")[:70])
            c.drawRightString(w - 16 * mm, h - 11 * mm, self.title[:80])
        c.setStrokeColor(LINE)
        c.line(16 * mm, 12 * mm, w - 16 * mm, 12 * mm)
        c.setFillColor(GREY)
        c.setFont("Helvetica", 7)
        foot = f"Generated {self.generated_at:%d %b %Y %H:%M}" + (f" by {self.prepared_by}" if self.prepared_by else "") + (f" · {self.scope}" if self.scope else "") + (" · Confidential" if self.confidential else "")
        c.drawString(16 * mm, 8 * mm, foot[:140])
        c.drawRightString(w - 16 * mm, 8 * mm, f"Page {page} of {total}")
        c.restoreState()

    def build(self) -> tuple[bytes, int]:
        buf = io.BytesIO()
        doc = BaseDocTemplate(buf, pagesize=self.pagesize, leftMargin=16 * mm, rightMargin=16 * mm, topMargin=18 * mm, bottomMargin=16 * mm, title=self.title, author=self.lh.get("name") or "")
        w, h = self.pagesize
        cover_frame = Frame(16 * mm, 16 * mm, w - 32 * mm, h - 32 * mm, id="cover")
        main_frame = Frame(16 * mm, 16 * mm, w - 32 * mm, h - 36 * mm, id="main")
        doc.addPageTemplates([PageTemplate(id="cover", frames=[cover_frame]), PageTemplate(id="main", frames=[main_frame])])
        pages = {"n": 0}

        def canvasmaker(*args, **kwargs):
            return _NumberedCanvas(*args, decorate=self._decorate, **kwargs)

        doc.build(self.story, canvasmaker=canvasmaker)
        data = buf.getvalue()
        pages["n"] = data.count(b"/Type /Page") - data.count(b"/Type /Pages")
        return data, max(pages["n"], 1)


def slugify(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")[:60] or "report"


def ensure_dir(p: Path) -> Path:
    p.mkdir(parents=True, exist_ok=True)
    return p
