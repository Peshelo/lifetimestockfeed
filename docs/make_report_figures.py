"""Figures for the academic report: architecture, data model, control layers, replenishment model."""
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.patches import FancyArrowPatch, FancyBboxPatch

OUT = Path(__file__).resolve().parent / "flows"
OUT.mkdir(exist_ok=True)
INK, GREY, BLUE, TEAL, GREEN, PURPLE, LIGHT = "#161616", "#525252", "#0f62fe", "#009d9a", "#198038", "#8a3ffc", "#f4f4f4"


def box(ax, x, y, w, h, title, body="", fc=LIGHT, ec="#c6c6c6", tc=INK, fs=9.5):
    ax.add_patch(FancyBboxPatch((x, y), w, h, boxstyle="round,pad=0.02,rounding_size=0.08", fc=fc, ec=ec, lw=1))
    ax.text(x + w / 2, y + h - 0.28, title, ha="center", va="top", fontsize=fs, fontweight="bold", color=tc)
    if body:
        ax.text(x + w / 2, y + h - 0.62, body, ha="center", va="top", fontsize=7.6, color=GREY if tc == INK else tc, linespacing=1.35)


def arrow(ax, a, b, color=GREY, style="-|>", lw=1.1, ls="-"):
    ax.add_patch(FancyArrowPatch(a, b, arrowstyle=style, color=color, lw=lw, linestyle=ls, mutation_scale=11, shrinkA=2, shrinkB=2))


def save(fig, name):
    fig.savefig(OUT / name, dpi=170, bbox_inches="tight", facecolor="white")
    plt.close(fig)
    print("written", name)


# ---------------------------------------------------------------- architecture
fig, ax = plt.subplots(figsize=(11, 5.6))
ax.set_xlim(0, 11); ax.set_ylim(0, 5.6); ax.axis("off")
box(ax, 0.3, 3.9, 2.4, 1.4, "Branch till (browser)", "Point of sale, quotations,\nstock, submissions", fc="#e5f6f6", ec=TEAL)
box(ax, 2.95, 3.9, 2.4, 1.4, "Head Office (browser)", "Dashboards, review, supply,\nreports, administration", fc="#edf5ff", ec=BLUE)
box(ax, 5.6, 3.9, 2.4, 1.4, "Third-party POS", "Direct API with scoped key", fc="#fff", ec="#c6c6c6")
box(ax, 8.25, 3.9, 2.4, 1.4, "OpenAI (external)", "Narratives and tool-calling\nover scoped data only", fc="#f6f2ff", ec=PURPLE)
box(ax, 0.3, 1.9, 5.05, 1.5, "Next.js 15 front end · Carbon Design System", "Route middleware (role cookie) · client route guard · SWR cache invalidated by WebSocket events", fc="#fff", ec=INK)
box(ax, 5.6, 1.9, 5.05, 1.5, "FastAPI back end (Python)", "Permission middleware · routers · stock & sales engine · supply analytics\nforecasting & scenarios · PDF engine · WebSocket hub · deadline monitor", fc="#fff", ec=INK)
box(ax, 0.3, 0.2, 3.3, 1.2, "SQLite / PostgreSQL", "25 tables: revenue, stock ledger,\nsales, quotations, customers, audit", fc=LIGHT)
box(ax, 3.85, 0.2, 3.3, 1.2, "File store", "Logos, generated PDF reports", fc=LIGHT)
box(ax, 7.4, 0.2, 3.25, 1.2, "nginx + Let's Encrypt", "HTTPS, /api and /ws routed\nto the back end", fc=LIGHT)
for x in (1.5, 4.15):
    arrow(ax, (x, 3.9), (x, 3.4), BLUE)
arrow(ax, (6.8, 3.9), (6.8, 3.4), GREY)
arrow(ax, (9.45, 3.4), (9.45, 3.9), PURPLE, style="<|-|>")
arrow(ax, (5.35, 2.65), (5.6, 2.65), BLUE, style="<|-|>")
ax.text(5.48, 2.78, "REST + WebSocket", ha="center", fontsize=7.2, color=BLUE)
arrow(ax, (6.3, 1.9), (2.5, 1.4), GREY); arrow(ax, (7.2, 1.9), (5.5, 1.4), GREY); arrow(ax, (8.6, 1.9), (9.0, 1.4), GREY)
ax.set_title("Figure: System architecture", loc="left", fontsize=11, fontweight="bold", color=INK, pad=8)
save(fig, "r01-architecture.png")

# ---------------------------------------------------------------- data model (core entities)
fig, ax = plt.subplots(figsize=(11, 5.8))
ax.set_xlim(0, 11); ax.set_ylim(0, 5.8); ax.axis("off")
ents = {
    "Branch": (0.3, 4.3, "code, name, target, pos_enabled,\nactive, retired_on"),
    "User": (0.3, 2.5, "role, branch, token_version,\nfailed_logins, locked_until"),
    "Product": (3.0, 4.3, "sku, price, cost, category,\nrevenue_category, sourcing, cover"),
    "StockBalance": (3.0, 2.5, "product × location (0 = warehouse)\nquantity"),
    "StockMovement": (3.0, 0.7, "signed qty, balance_after, type,\nreference, sale/transfer link"),
    "Sale / SaleLine": (5.7, 4.3, "receipt_no, customer, currency,\nfx_rate, total, status; lines"),
    "Quotation / Line": (5.7, 2.5, "quote_no, customer or name,\nstatus, outcome, stock_short"),
    "Customer": (5.7, 0.7, "type (individual/company),\nphone, reference, home branch"),
    "Submission / Line": (8.4, 4.3, "reference, date, status, source,\nlines by currency×category×channel"),
    "StockTransfer / Line": (8.4, 2.5, "DN reference, branch, status,\nqty dispatched / received"),
    "AuditLog": (8.4, 0.7, "actor, action, entity, ip,\ndetails (every mutation)"),
}
for name, (x, y, body) in ents.items():
    box(ax, x, y, 2.4, 1.3, name, body, fc="#fff", ec=INK if name in ("Sale / SaleLine", "Submission / Line") else "#8d8d8d")
arrow(ax, (2.7, 4.95), (3.0, 4.95), GREY); arrow(ax, (5.4, 4.95), (5.7, 4.95), GREY); arrow(ax, (8.1, 4.95), (8.4, 4.95), GREY)
ax.text(6.9, 5.72, "sale lines aggregate into the day's return (by currency, category, channel)", ha="center", fontsize=7.2, color=GREY)
arrow(ax, (4.2, 4.3), (4.2, 3.8), GREY); arrow(ax, (4.2, 2.5), (4.2, 2.0), GREY)
arrow(ax, (5.7, 4.6), (5.4, 3.5), TEAL); ax.text(5.0, 3.95, "sale\nmovement", fontsize=6.8, color=TEAL, ha="center")
arrow(ax, (6.9, 2.5), (6.9, 2.0), GREY); arrow(ax, (6.9, 4.3), (6.9, 3.8), GREY)
arrow(ax, (8.4, 3.0), (5.4, 3.0), GREY, ls="--"); ax.text(6.9, 3.08, "receipt movement into branch", fontsize=6.8, color=GREY, ha="center")
arrow(ax, (1.5, 4.3), (1.5, 3.8), GREY)
ax.set_title("Figure: Core entities (simplified)", loc="left", fontsize=11, fontweight="bold", color=INK, pad=8)
save(fig, "r02-data-model.png")

# ---------------------------------------------------------------- defence in depth
fig, ax = plt.subplots(figsize=(11, 3.6))
ax.set_xlim(0, 11); ax.set_ylim(0, 3.6); ax.axis("off")
layers = [
    ("1 · Navigation", "Only links the role may\nopen are rendered", "#e5f6f6", TEAL),
    ("2 · Edge middleware", "Role cookie checked before\nany page code runs", "#edf5ff", BLUE),
    ("3 · Route guard", "Page refuses to render for\na disallowed role", "#edf5ff", BLUE),
    ("4 · API middleware", "Policy table on method + path;\nrefusals audited, broadcast", "#fff1f1", "#da1e28"),
    ("5 · Router scoping", "Branch users pinned to their\nbranch in every query", "#fff1f1", "#da1e28"),
    ("6 · Tokens & lockout", "token_version, 15-minute\nlockout, forced sign-out", "#f6f2ff", PURPLE),
]
for i, (title, body, fc, ec) in enumerate(layers):
    x = 0.3 + i * 1.78
    box(ax, x, 1.0, 1.62, 1.6, title, body, fc=fc, ec=ec, fs=8.6)
    if i < len(layers) - 1:
        arrow(ax, (x + 1.62, 1.8), (x + 1.78, 1.8), GREY)
ax.text(5.5, 0.45, "A request must pass every layer; layers 4 to 6 hold even if the browser is bypassed entirely.", ha="center", fontsize=8.2, color=GREY)
ax.set_title("Figure: Access control, defence in depth", loc="left", fontsize=11, fontweight="bold", color=INK, pad=8)
save(fig, "r03-defence.png")

# ---------------------------------------------------------------- replenishment model
import numpy as np

fig, ax = plt.subplots(figsize=(11, 4.2))
days = np.arange(0, 35)
rate = 12.0
on_hand = 180 - rate * days
on_hand = np.where(on_hand < 0, 0, on_hand)
ax.plot(days, on_hand, color=BLUE, lw=2, label="On hand at current demand (12 units/day)")
ax.axhline(rate * 3, color="#da1e28", lw=1.2, ls="--", label="Lead-time demand (3 days)")
safety = 1.28 * 4.5 * np.sqrt(3)
ax.axhline(rate * 3 + safety, color="#ff832b", lw=1.2, ls="-.", label=f"Reorder point = lead-time demand + safety stock ({safety:.0f})")
target = rate * (3 + 14) + safety
ax.axhline(target, color=GREEN, lw=1.2, ls=":", label=f"Target stock = demand × (lead + 14 cover days) + safety = {target:.0f}")
ax.fill_between(days, 0, rate * 3 + safety, color="#fff1f1", alpha=0.6)
ax.annotate("shortage zone (< 7 days)", xy=(20, 30), fontsize=8, color="#a2191f")
ax.annotate(f"suggested dispatch today = target − on hand − in transit = {target - 180:.0f}", xy=(0.5, target + 6), fontsize=8, color=GREEN)
ax.set_xlabel("Days from today"); ax.set_ylabel("Units")
ax.set_xlim(0, 34); ax.set_ylim(0, 270)
ax.legend(fontsize=7.6, loc="upper right", frameon=False)
for s in ("top", "right"):
    ax.spines[s].set_visible(False)
ax.set_title("Figure: Replenishment logic for one branch × product line", loc="left", fontsize=11, fontweight="bold", color=INK, pad=8)
save(fig, "r04-replenishment.png")
