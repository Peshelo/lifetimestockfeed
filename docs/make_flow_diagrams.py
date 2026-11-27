"""Draw the flow diagrams for the System Flows document (matplotlib, headless). Output: docs/flows/*.png"""
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.patches import FancyArrowPatch, FancyBboxPatch

OUT = Path(__file__).resolve().parent / "flows"
OUT.mkdir(exist_ok=True)
BLUE, INK, GREY, LINE, TEAL, PURPLE, GREEN, RED, MAGENTA = "#0f62fe", "#161616", "#525252", "#8d8d8d", "#009d9a", "#8a3ffc", "#198038", "#da1e28", "#9f1853"
plt.rcParams.update({"font.family": "DejaVu Sans", "font.size": 9})
W = 11.0            # canvas width (inches)
X0, X1 = 1.45, 10.75  # content area inside lanes
TITLE_PT, BODY_PT = 9, 7.4
LINE_H = 0.26


def box(ax, x, y, w, h, title, lines=(), fill="white", edge=LINE, lw=1.2, title_pt=TITLE_PT):
    ax.add_patch(FancyBboxPatch((x, y), w, h, boxstyle="round,pad=0,rounding_size=0.1", linewidth=lw, edgecolor=edge, facecolor=fill))
    ty = y + h - 0.14
    ax.text(x + 0.14, ty, title, fontsize=title_pt, fontweight="bold", color=INK, va="top")
    for i, ln in enumerate(lines):
        ax.text(x + 0.14, ty - 0.3 - i * LINE_H, ln, fontsize=BODY_PT, color=GREY, va="top")


def box_h(lines_max: int) -> float:
    return 0.5 + LINE_H * lines_max + 0.12


def arrow(ax, x1, y1, x2, y2, color=LINE, lw=1.3, conn="arc3,rad=0"):
    ax.add_patch(FancyArrowPatch((x1, y1), (x2, y2), arrowstyle="-|>", mutation_scale=12, linewidth=lw, color=color, connectionstyle=conn, shrinkA=0, shrinkB=0))


def label(ax, x, y, text, color=GREY, ha="center", size=7.4):
    ax.text(x, y, text, fontsize=size, color=color, ha=ha, va="center", bbox=dict(boxstyle="square,pad=0.15", fc="white", ec="none"))


def canvas(h, title):
    fig, ax = plt.subplots(figsize=(W, h), dpi=170)
    ax.set_xlim(0, W)
    ax.set_ylim(0, h)
    ax.axis("off")
    ax.text(0.1, h - 0.08, title, fontsize=11.5, fontweight="bold", color=INK, va="top")
    return fig, ax


def save(fig, name):
    fig.savefig(OUT / name, bbox_inches="tight", facecolor="white")
    plt.close(fig)
    print("wrote", name)


def lane_row(ax, y_top, name, cells, color, gap=0.25, highlight=()):
    """Draw a swimlane whose boxes are auto-sized. cells: list of (title, lines). Returns dict box index -> (x, y, w, h)."""
    n = len(cells)
    lines_max = max(len(l) for _, l in cells)
    h = box_h(lines_max)
    lane_h = h + 0.5
    y = y_top - lane_h
    ax.add_patch(FancyBboxPatch((0.1, y), W - 0.2, lane_h, boxstyle="round,pad=0,rounding_size=0.08", linewidth=0.8, edgecolor="#e0e0e0", facecolor=color))
    ax.text(0.22, y + lane_h / 2, name, fontsize=9, fontweight="bold", color=INK, va="center", wrap=True)
    w = (X1 - X0 - gap * (n - 1)) / n
    pos = {}
    for i, (t, l) in enumerate(cells):
        x = X0 + i * (w + gap)
        hl = i in highlight
        box(ax, x, y + 0.25, w, h, t, l, fill="#edf5ff" if hl else "white", edge=BLUE if hl else LINE, lw=1.6 if hl else 1.2)
        pos[i] = (x, y + 0.25, w, h)
        if i < n - 1:
            arrow(ax, x + w, y + 0.25 + h / 2, x + w + gap, y + 0.25 + h / 2)
    return pos, y


def down(ax, a, b, color=BLUE):
    """Arrow from the bottom centre of box a to the top centre of box b."""
    ax_, ay, aw, ah = a
    bx, by, bw, bh = b
    arrow(ax, ax_ + aw / 2, ay, bx + bw / 2, by + bh, color=color)


# ---------------- 1. End-to-end overview
fig, ax = canvas(4.8, "Figure 1. End-to-end flow: from the sale to the board pack")
srcs = [("Branch manual entry", ["Keyed before the deadline"]), ("Excel import", ["Historic backfill"]), ("POS feed via API", ["Posted as sales happen"])]
for i, (t, l) in enumerate(srcs):
    box(ax, 0.3, 3.35 - i * 1.1, 2.6, 0.85, t, l)
    arrow(ax, 2.9, 3.775 - i * 1.1, 3.8, 3.775 - i * 1.1)
box(ax, 3.8, 0.75, 3.2, 3.55, "Branch Revenue System", ["Validates and de-duplicates", "Converts at the bank rate", "One return per branch per day", "Pushes updates live (WebSocket)", "Keeps every version", "Records the audit trail", "Scopes each user to a role", "Flags overdue branches", "Auto-closes POS days"], fill="#edf5ff", edge=BLUE, lw=1.8, title_pt=10.5)
outs = [("Live dashboards", ["Finance, executive, branch"]), ("Finance review", ["Approve, query, return, reconcile"]), ("Reports and board pack", ["PDF, Excel, CSV"]), ("Analytics and Revi", ["Forecasts, scenarios, chat"])]
for i, (t, l) in enumerate(outs):
    box(ax, 8.0, 3.45 - i * 0.95, 2.7, 0.8, t, l)
    arrow(ax, 7.0, 3.85 - i * 0.95, 8.0, 3.85 - i * 0.95)
save(fig, "01-overview.png")

# ---------------- 2. Manual submission
fig, ax = canvas(5.4, "Figure 2. Manual daily submission")
p1, y1 = lane_row(ax, 5.05, "Branch user", [("1. Open the form", ["Date defaults to today"]), ("2. Enter revenue lines", ["Currency, category, channel,", "gross, refunds, transactions"]), ("3. Add context", ["Customers, staff, hours,", "till or deposit reference"]), ("4. Submit", ["Converted total shown;", "before the 17:00 deadline"])], "#f2fafa")
p2, y2 = lane_row(ax, y1 - 0.15, "System", [("Rate lookup", ["Rate in force on the", "reporting date"]), ("Validate", ["Enabled currency, refunds", "not above gross, no future date"]), ("Duplicate check", ["One return per branch", "per day, else refused (409)"]), ("Store and convert", ["Reference, lines, version 1,", "audit entry, notifications"])], "#f4f4f4", highlight=(3,))
p3, y3 = lane_row(ax, y2 - 0.15, "Head Office", [("Dashboard updates live", ["Total, branches reporting,", "notification badge"]), ("Awaiting review", ["Appears in the review", "queue with its lines"]), ("Branch confirmation", ["Reference REV-YYYYMMDD-CODE-nnnn", "shown and notified"])], "#edf5ff")
down(ax, p1[3], p2[3])
down(ax, p2[3], p3[2])
save(fig, "02-manual-submission.png")

# ---------------- 3. POS flow
fig, ax = canvas(5.4, "Figure 3. POS-fed branch: from the till to a closed day")
p1, y1 = lane_row(ax, 5.05, "POS at the branch", [("Sale rung up", ["Items, tender currency,", "payment method, cashier"]), ("POST /api/pos/transactions", ["X-API-Key; external_id, amount,", "currency, channel, category"]), ("Refund", ["Negative amount with", "its own external_id"]), ("Offline", ["Queue locally, flush in", "order with /batch (500)"])], "#f2fafa")
p2, y2 = lane_row(ax, y1 - 0.15, "Revenue API", [("Authenticate and scope", ["Key hash, pos:write scope,", "branch binding"]), ("De-duplicate and convert", ["external_id unique per branch;", "rate for the business date"]), ("Running total pushed live", ["pos.transaction event over", "WebSocket within a second"])], "#f4f4f4", highlight=(2,))
p3, y3 = lane_row(ax, y2 - 0.15, "Dashboard and close", [("POS live on the dashboard", ["Per branch and in total,", "before the day is closed"]), ("Close the day", ["One click by the branch user,", "or automatic at 17:00"]), ("Submission created", ["Lines aggregated by currency,", "category and channel; review starts"])], "#edf5ff", highlight=(2,))
down(ax, p1[1], p2[1])
down(ax, p2[2], p3[2])
save(fig, "03-pos-flow.png")

# ---------------- 4. Status lifecycle
fig, ax = canvas(4.6, "Figure 4. Submission status lifecycle")
S = {}
def state(key, x, y, t, s, f, e):
    box(ax, x, y, 2.1, 0.85, t, [s], fill=f, edge=e, lw=1.6)
    S[key] = (x, y, 2.1, 0.85)
state("draft", 0.3, 1.7, "POS draft", "Feed arriving, day not closed", "#f4f4f4", LINE)
state("sub", 2.9, 1.7, "Awaiting review", "Submitted or amended", "#edf5ff", BLUE)
state("q", 5.6, 3.0, "Queried", "Clarification requested", "#fff0f7", MAGENTA)
state("r", 5.6, 0.4, "Returned", "Correction required", "#fff1f1", RED)
state("a", 8.4, 1.7, "Approved", "Locked; reconcilable", "#defbe6", GREEN)
arrow(ax, 2.4, 2.125, 2.9, 2.125); label(ax, 2.65, 2.3, "close day")
arrow(ax, 5.0, 2.55, 5.6, 3.25); label(ax, 5.05, 3.0, "query", ha="right")
arrow(ax, 5.6, 3.05, 4.8, 2.4, color=TEAL); label(ax, 5.45, 2.6, "respond or amend", ha="left", color=TEAL)
arrow(ax, 5.0, 1.7, 5.6, 1.05); label(ax, 5.05, 1.35, "return", ha="right")
arrow(ax, 5.6, 0.85, 4.8, 1.55, color=TEAL); label(ax, 5.45, 0.55, "amend with reason", ha="right", color=TEAL)
arrow(ax, 5.0, 2.125, 8.4, 2.125, color=GREEN); label(ax, 6.7, 2.3, "approve (reviewer did not capture it)", color=GREEN)
arrow(ax, 7.7, 3.0, 8.9, 2.55, color=GREEN); label(ax, 8.55, 2.95, "approve", color=GREEN, ha="left")
# admin reopen: route above everything
ax.plot([9.45, 9.45, 3.95, 3.95], [2.55, 4.15, 4.15, 2.62], color=GREY, lw=1.1, ls="--")
arrow(ax, 3.95, 2.75, 3.95, 2.56, color=GREY)
label(ax, 6.7, 4.15, "administrator reopens with a reason (rare)", color=GREY)
label(ax, 9.45, 1.5, "then reconcile: deposit reference + variance", color=GREEN, size=7)
save(fig, "04-status-lifecycle.png")

# ---------------- 5. Review flow
fig, ax = canvas(5.2, "Figure 5. Review, query, amendment and approval")
p1, y1 = lane_row(ax, 4.85, "Finance reviewer", [("Open the submission", ["Lines, rates used, versions,", "audit trail, branch context"]), ("Decide", ["Approve, query or return,", "each with a note"]), ("Approve", ["Figure locks and counts", "as approved"]), ("Reconcile", ["Deposit or till reference;", "variance recorded"])], "#edf5ff", highlight=(2, 3))
p2, y2 = lane_row(ax, y1 - 0.15, "System", [("Segregation check", ["A reviewer may not approve", "a figure they captured"]), ("Status and notification", ["Branch and Head Office notified;", "event pushed live"]), ("Audit trail", ["Who, when, note,", "before and after values"])], "#f4f4f4", highlight=(1,))
p3, y3 = lane_row(ax, y2 - 0.15, "Branch user", [("Respond to a query", ["Explanation, figures unchanged;", "back to Awaiting review"]), ("Amend", ["New version with a reason;", "original kept; back to review"]), ("See the outcome", ["Approved, queried or returned,", "in the workspace and by notification"])], "#f2fafa")
down(ax, p1[1], p2[1])
down(ax, p2[1], p3[1])
save(fig, "05-review-flow.png")

# ---------------- 6. Revi request flow
fig, ax = canvas(3.6, "Figure 6. How a question to Revi is answered")
p, y = lane_row(ax, 3.25, "Request", [("1. Question", ["Typed or a suggestion chip;", "page context attached"]), ("2. Scope applied", ["Role stated in the prompt;", "other branches scrubbed"]), ("3. Tools called", ["Metrics, revenue query, forecast,", "scenario, dashboard, report"]), ("4. Answer", ["Markdown, charts, tables,", "links and PDF files"]), ("5. Stored", ["Chat history per user;", "audit entry"])], "#faf6ff", highlight=(2,))
ax.text(0.3, y - 0.25, "Every tool enforces the user's scope on the server. The model receives aggregated figures only and never queries the database directly.", fontsize=8, color=GREY, va="top")
save(fig, "06-revi-flow.png")

# ---------------- 7. Import flow
fig, ax = canvas(3.4, "Figure 7. Excel import: template, validate, preview, commit")
p, y = lane_row(ax, 3.05, "Import centre", [("1. Download template", ["Dropdown validation and a", "reference sheet of codes"]), ("2. Fill in Excel", ["One row per line; rows with the", "same branch and date = one return"]), ("3. Upload = validate", ["Row-level errors: codes, currencies,", "missing rates, duplicates"]), ("4. Preview", ["Counts and sample rows;", "any error blocks commit"]), ("5. Commit", ["Written in one go, audited;", "dashboards refresh"])], "#f4f4f4", highlight=(4,))
ax.text(0.3, y - 0.25, "Order for a fresh system: branches, then users, then exchange rates, then revenue. Nothing is written until the file passes validation.", fontsize=8, color=GREY, va="top")
save(fig, "07-import-flow.png")

# ---------------- 8. FX conversion
fig, ax = canvas(3.3, "Figure 8. Multi-currency conversion on a submission line")
box(ax, 0.3, 1.15, 3.0, 1.45, "Finance captures the rate", ["ZWG 28.6994 per USD", "effective 26 Nov 2026", "source: RBZ interbank"], fill="#edf5ff", edge=BLUE)
box(ax, 3.95, 1.15, 3.0, 1.45, "Branch line", ["ZWG 9,800.00 gross, 0.00 refunds", "Retail sales / Mobile money", "net 9,800.00 ZWG"])
box(ax, 7.6, 1.15, 3.1, 1.45, "Stored on the line", ["fx_rate 28.6994", "reporting 341.47 USD", "(9,800.00 / 28.6994)"], fill="#defbe6", edge=GREEN)
arrow(ax, 3.3, 1.875, 3.95, 1.875); label(ax, 3.62, 2.1, "rate for the date")
arrow(ax, 6.95, 1.875, 7.6, 1.875); label(ax, 7.27, 2.1, "net / rate")
ax.text(0.3, 0.75, "The rate used is frozen on the line, so a later rate change never restates a submitted figure. Totals are kept per currency and in the reporting currency.", fontsize=8, color=GREY, va="top")
save(fig, "08-fx-conversion.png")

# ---------------- 9. Overdue monitor
fig, ax = canvas(3.1, "Figure 9. Deadline monitor (runs every 60 seconds)")
lane_row(ax, 2.75, "Monitor", [("Past the deadline?", ["17:00 Africa/Harare;", "configurable"]), ("POS auto-close", ["POS branch with sales but no", "return: submit it from the feed"]), ("Overdue check", ["Any active branch with", "no return for today"]), ("Notify and audit", ["Branch and Head Office alerted;", "dashboard shows Overdue"]), ("Once per day", ["No repeat alerts for the", "same branch and date"])], "#fff8f8", highlight=(3,))
save(fig, "09-overdue-monitor.png")
