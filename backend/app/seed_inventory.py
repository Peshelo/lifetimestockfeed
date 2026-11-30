"""Demo inventory, point-of-sale and quotation history for Lifetime Stock Feeds.

Products (the company's price list, produced in-house or bought in for resale), customers, warehouse intake
(production runs and purchases), weekly dispatches, daily till sales per branch with deliberate shortages and
oversupply, unmet-demand records and quotations. Everything is written with bulk inserts; the main seed asks the
simulator for each branch-day so the revenue submissions it creates are the exact aggregate of the sales rung up.
"""
from __future__ import annotations

import math
import random
from collections import defaultdict
from datetime import date, datetime, time, timedelta, timezone
from decimal import Decimal
from typing import Any

from sqlalchemy import insert
from sqlalchemy.orm import Session

from .config import TZ
from .models import (
    HQ_LOCATION,
    Customer,
    CustomerType,
    MovementType,
    PosTransaction,
    Product,
    ProductionBatch,
    Quotation,
    QuotationLine,
    QuotationStatus,
    Sale,
    SaleLine,
    SaleStatus,
    StockBalance,
    StockMovement,
    StockTransfer,
    StockTransferLine,
    StockoutLog,
    TransferStatus,
)
from .schemas import LineIn

# sku, name, category, unit, pack, price, cost, revenue_category, icon, cover_days, min_stock, sourcing, supplier
PRODUCTS: list[tuple] = [
    ("BRS-50", "Broiler Starter 50 kg", "Broiler feed", "bag", "50 kg", 36.0, 28.5, "Feed sales", "poultry", 14, 25, "produced", None),
    ("BRG-50", "Broiler Grower 50 kg", "Broiler feed", "bag", "50 kg", 35.0, 27.5, "Feed sales", "poultry", 14, 25, "produced", None),
    ("BRF-50", "Broiler Finisher 50 kg", "Broiler feed", "bag", "50 kg", 34.0, 26.5, "Feed sales", "poultry", 14, 25, "produced", None),
    ("LSM-50", "Layers Standard Lay Mash 50 kg", "Layer feed", "bag", "50 kg", 27.0, 21.0, "Feed sales", "poultry", 14, 20, "produced", None),
    ("LEM-50", "Layers Early Lay Mash 50 kg", "Layer feed", "bag", "50 kg", 28.0, 22.0, "Feed sales", "poultry", 14, 15, "produced", None),
    ("RRM-50", "Road Runner Layer and Breeder Mash 50 kg", "Layer feed", "bag", "50 kg", 29.0, 22.5, "Feed sales", "poultry", 14, 12, "produced", None),
    ("HYL-50", "Hyline Hybrid Layer Mash 50 kg", "Layer feed", "bag", "50 kg", 28.0, 22.0, "Feed sales", "poultry", 14, 12, "produced", None),
    ("PGG-50", "Pig Grower 50 kg", "Pig feed", "bag", "50 kg", 29.0, 22.5, "Feed sales", "pig", 14, 12, "produced", None),
    ("BDF-50", "Beef and Dairy Meal 50 kg", "Beef and dairy feed", "bag", "50 kg", 26.0, 20.0, "Feed sales", "cattle", 14, 15, "produced", None),
    ("RAB-25", "Rabbit Feed 25 kg", "Small stock and pet feed", "bag", "25 kg", 20.0, 16.0, "Feed sales", "goat", 21, 6, "bought", "Profeeds"),
    ("DOG-25", "Dog Feed 25 kg", "Small stock and pet feed", "bag", "25 kg", 19.0, 15.0, "Feed sales", "dog", 21, 8, "bought", "National Foods"),
    ("DOC-01", "Day Old Chicks", "Day-old chicks", "chick", "each", 0.90, 0.72, "Chick sales", "poultry", 7, 200, "bought", "Irvines Hatchery"),
    ("DEW-1L", "Broad-spectrum Dewormer 1 L", "Stock medicine", "litre", "1 L", 18.0, 12.0, "Stock medicine sales", "medicine", 21, 6, "bought", "Fivet Animal Health"),
    ("VIT-1K", "Vitamin and Mineral Premix 1 kg", "Supplements", "unit", "1 kg", 11.0, 7.0, "Supplement sales", "supplement", 21, 8, "bought", "Fivet Animal Health"),
    ("FDR-01", "Poultry Feeder 6 kg", "Equipment", "unit", "1 unit", 8.0, 5.5, "Equipment sales", "equipment", 28, 6, "bought", "Agri Equipment Zimbabwe"),
]

# Relative demand weight per branch per SKU (scaled to units/day so that mix × price ≈ the branch's daily revenue).
BRANCH_MIX: dict[str, dict[str, float]] = {
    "HAT": {"BRS-50": 12, "BRG-50": 11, "BRF-50": 11, "LSM-50": 9, "LEM-50": 4, "RRM-50": 3, "HYL-50": 3, "PGG-50": 2, "BDF-50": 1.5, "RAB-25": 1.2, "DOG-25": 4, "DOC-01": 260, "DEW-1L": 1.5, "VIT-1K": 2.5, "FDR-01": 3},
    "MAK": {"BRS-50": 11, "BRG-50": 10, "BRF-50": 10, "LSM-50": 7, "LEM-50": 3, "RRM-50": 2.5, "HYL-50": 2.5, "PGG-50": 2.5, "BDF-50": 1, "RAB-25": 0.8, "DOG-25": 3, "DOC-01": 220, "DEW-1L": 1.2, "VIT-1K": 2, "FDR-01": 2.5},
    "DOM": {"BRS-50": 7, "BRG-50": 6, "BRF-50": 6, "LSM-50": 6, "LEM-50": 3, "RRM-50": 4, "HYL-50": 2, "PGG-50": 4, "BDF-50": 3, "RAB-25": 0.6, "DOG-25": 1, "DOC-01": 150, "DEW-1L": 1.2, "VIT-1K": 1.2, "FDR-01": 1.5},
    "BIN": {"BRS-50": 5, "BRG-50": 4.5, "BRF-50": 4.5, "LSM-50": 6, "LEM-50": 2.5, "RRM-50": 2.5, "HYL-50": 2, "PGG-50": 2.5, "BDF-50": 7, "RAB-25": 0.4, "DOG-25": 1, "DOC-01": 110, "DEW-1L": 1.8, "VIT-1K": 1.5, "FDR-01": 1},
    "GLD": {"BRS-50": 4.5, "BRG-50": 4, "BRF-50": 4, "LSM-50": 4.5, "LEM-50": 2, "RRM-50": 2.5, "HYL-50": 1.5, "PGG-50": 2.5, "BDF-50": 4, "RAB-25": 0.3, "DOG-25": 0.6, "DOC-01": 90, "DEW-1L": 1.2, "VIT-1K": 1, "FDR-01": 0.8},
    "DEM": {"BRS-50": 5, "BRG-50": 4.5, "BRF-50": 4.5, "LSM-50": 3.5, "LEM-50": 1.5, "RRM-50": 2, "HYL-50": 1.2, "PGG-50": 1.5, "BDF-50": 2, "RAB-25": 0.5, "DOG-25": 1.8, "DOC-01": 100, "DEW-1L": 0.8, "VIT-1K": 1, "FDR-01": 1.2},
}

# Supply bias: how generously Head Office has been dispatching relative to demand (1.0 = right-sized).
SUPPLY_BIAS: dict[str, dict[str, float]] = {
    "DEM": {"LSM-50": 0.55, "BDF-50": 0.7, "DOC-01": 0.65},
    "GLD": {"BRS-50": 0.75, "RRM-50": 0.7, "DEW-1L": 0.6},
    "BIN": {"PGG-50": 2.8, "DOG-25": 3.0, "LEM-50": 0.8},
    "HAT": {"RRM-50": 2.6, "HYL-50": 0.85},
    "MAK": {"BDF-50": 0.7, "LEM-50": 2.5, "RAB-25": 3.2},
    "DOM": {"HYL-50": 0.65, "DOG-25": 2.4},
}

COMPANY_NAMES = [
    "Hatcliffe Poultry Traders", "Mt Hampden Broiler Co-op", "Borrowdale Brooke Layers", "Vainona Egg Farm", "Glen Forest Piggery", "Domboshava Agricultural College", "Goromonzi Women's Poultry Club", "Chinamhora Broiler Project", "Showgrounds Layers (Pvt) Ltd",
    "Chitungwiza Market Vendors Association", "Seke Broiler Project", "Zengeza Layers Co-op", "St Marys Piggery", "Unit L Feed Traders", "Manyame Poultry Farms", "Dema Growth Point Traders", "Damafalls Broilers", "Ruwa Rehabilitation Centre Farm", "Zimre Park Egg Supplies",
    "Bindura University Farm", "Bindura Dairy Co-op", "Shamva Smallholder Scheme", "Mazowe Citrus Estates Livestock", "Concession Beef Producers", "Trojan Mine Farm", "Glendale Farmers Union", "Mvurwi Layers Project", "Nzvimbo Piggery", "Chiweshe Poultry Women's Club",
    "Mashonaland Veterinary Supplies", "Epworth Poultry Club", "Harare Dog Training School", "Caledonia Growers Association", "Arcturus Mine Farm", "Melfort Broilers", "Marondera Road Layers", "Juru Growth Point Traders", "Nyabira Pig Farm", "Mapinga Dairy",
    "Norton Fish and Feed", "Chinhoyi Road Rabbitry", "Highfield Egg Vendors", "Waterfalls Pet Supplies", "Southerton Hardware and Feeds", "Mabvuku Broiler Club", "Tafara Poultry Project", "Greendale Hobby Farm", "Chishawasha Mission Farm", "Kuwadzana Broiler Vendors",
    "Budiriro Layers Co-op", "Dzivarasekwa Piggery", "Mufakose Broiler Traders", "Warren Park Egg Centre", "Mbare Musika Feed Dealers", "Hopley Poultry Project", "Ushewokunze Co-op", "Stoneridge Broilers", "Southlea Park Layers", "Chikurubi Farm",
]
FIRST = ["Tendai", "Rudo", "Farai", "Nomsa", "Tatenda", "Kudzai", "Blessing", "Tinashe", "Chipo", "Simba", "Nyasha", "Thandiwe", "Sibusiso", "Precious", "Tafadzwa", "Rutendo", "Munyaradzi", "Vimbai", "Takudzwa", "Shamiso", "Panashe", "Ruvimbo", "Anesu", "Tanaka", "Nokuthula", "Munashe", "Sipho", "Lindiwe", "Kuda", "Tsitsi", "Garikai", "Memory", "Gift", "Privilege", "Tapiwa", "Loveness", "Tonderai", "Fungai", "Admire", "Chenai"]
LAST = ["Moyo", "Ncube", "Dube", "Sibanda", "Mutasa", "Shumba", "Zhou", "Chikwanha", "Mpofu", "Nyoni", "Chirwa", "Makoni", "Gumbo", "Mandaza", "Chigumba", "Mashingaidze", "Marufu", "Nhamo", "Chidziva", "Mhlanga", "Ndengu", "Mlambo", "Chikafu", "Muzenda", "Masuku", "Zvobgo", "Bhebhe", "Dziva", "Chitima", "Mukwena"]
CITY_BY_BRANCH = {"HAT": "Harare", "MAK": "Chitungwiza", "DOM": "Domboshava", "BIN": "Bindura", "GLD": "Glendale", "DEM": "Ruwa"}
CASHIERS = {"HAT": ["Farai Ncube", "T. Chari", "L. Moyo"], "MAK": ["Nomsa Dube", "P. Sibanda"], "DOM": ["Tatenda Mutasa", "R. Makoni"], "BIN": ["Kudzai Shumba", "M. Gumbo"], "GLD": ["Blessing Zhou", "N. Zvobgo"], "DEM": ["Tinashe Marufu", "S. Nyoni"]}
REGION_KEYS = {"HAT": ("Hatcliffe", "Mt Hampden", "Borrowdale", "Vainona", "Glen Forest", "Showgrounds", "Highfield", "Waterfalls", "Southerton", "Mabvuku", "Tafara", "Greendale", "Kuwadzana", "Budiriro", "Dzivarasekwa", "Mufakose", "Warren Park", "Mbare", "Epworth", "Harare Dog"),
               "MAK": ("Chitungwiza", "Seke", "Zengeza", "St Marys", "Unit L", "Manyame", "Hopley", "Ushewokunze", "Stoneridge", "Southlea"),
               "DOM": ("Domboshava", "Goromonzi", "Chinamhora", "Chishawasha", "Juru", "Nyabira", "Mapinga", "Norton", "Chinhoyi Road"),
               "BIN": ("Bindura", "Shamva", "Mazowe", "Trojan", "Mashonaland"),
               "GLD": ("Glendale", "Mvurwi", "Nzvimbo", "Chiweshe", "Concession"),
               "DEM": ("Dema", "Damafalls", "Ruwa", "Zimre", "Caledonia", "Arcturus", "Melfort", "Marondera Road", "Chikurubi")}
DECLINE_REASONS = ["Price too high", "Found cheaper elsewhere", "Needed stock we did not have", "Will buy next month", "Wanted credit terms", "Transport not available"]
UNIT_QTY = {"bag": (1, 4), "litre": (1, 2), "kg": (1, 2), "unit": (1, 3), "chick": (10, 60)}
COMPANY_QTY = {"bag": (5, 40), "litre": (3, 12), "kg": (3, 12), "unit": (3, 12), "chick": (100, 600)}


def _dt(d: date, h: int, m: int = 0, s: int = 0) -> datetime:
    return datetime.combine(d, time(h, m, s), TZ).astimezone(timezone.utc)


class SalesSimulator:
    """Owns the in-memory stock position and emits rows for bulk insertion."""

    def __init__(self, db: Session, rng: random.Random, branches: dict[str, Any], users: dict[str, Any], start: date, today: date, bases: dict[str, float] | None = None):
        self.db, self.rng, self.branches, self.start, self.today = db, rng, branches, start, today
        self.bases = bases or {}
        self.mix: dict[str, dict[str, float]] = {}
        self.admin = users["admin"]
        self.finance = users["finance"]
        self.branch_user = {code: u for code, u in users.items() if code in branches}
        self.products: dict[str, Product] = {}
        self.pid: dict[str, int] = {}
        self.price: dict[str, float] = {}
        self.cost: dict[str, float] = {}
        self.stock: dict[tuple[int, int], float] = defaultdict(float)
        self.customers: list[dict] = []
        self.sales: list[dict] = []
        self.lines: list[dict] = []
        self.movements: list[dict] = []
        self.stockouts: list[dict] = []
        self.transfers: list[dict] = []
        self.transfer_lines: list[dict] = []
        self.batches: list[dict] = []
        self.pos_rows: list[dict] = []
        self.quotes: list[dict] = []
        self.quote_lines: list[dict] = []
        self.ids = {"sale": 0, "line": 0, "movement": 0, "transfer": 0, "tline": 0, "batch": 0, "stockout": 0, "customer": 0, "quote": 0, "qline": 0}
        self.receipt_seq: dict[tuple[str, date], int] = defaultdict(int)
        self.quote_seq: dict[tuple[str, date], int] = defaultdict(int)
        self.transfer_seq: dict[str, int] = defaultdict(int)
        self.batch_seq: dict[tuple[date, str], int] = defaultdict(int)
        self._setup_products()
        self._calibrate()
        self._setup_customers()
        self._opening_stock()

    # ------------------------------------------------------------------ setup
    def _nid(self, k: str) -> int:
        self.ids[k] += 1
        return self.ids[k]

    def _setup_products(self) -> None:
        for sku, name, cat, unit, pack, price, cost, rc, icon, cover, min_stock, sourcing, supplier in PRODUCTS:
            p = Product(sku=sku, name=name, category=cat, unit=unit, pack_size=pack, price=Decimal(str(price)), cost=Decimal(str(cost)), revenue_category=rc, icon=icon, reorder_days_cover=cover, min_stock=Decimal(min_stock), sourcing=sourcing, supplier=supplier, active=True)
            self.db.add(p)
            self.products[sku] = p
        self.db.flush()
        for sku, p in self.products.items():
            self.pid[sku] = p.id
            self.price[sku] = float(p.price)
            self.cost[sku] = float(p.cost)

    def _calibrate(self) -> None:
        for code in self.branches:
            raw = BRANCH_MIX[code]
            value = sum(raw[s] * self.price[s] for s in raw)
            k = (self.bases.get(code, value) / value) if value else 1.0
            self.mix[code] = {s: raw[s] * k for s in raw}

    def _setup_customers(self) -> None:
        rng = self.rng
        codes = list(self.branches)
        for i, name in enumerate(COMPANY_NAMES):
            code = codes[i % len(codes)]
            for bc, keys in REGION_KEYS.items():
                if any(k in name for k in keys):
                    code = bc
            cid = self._nid("customer")
            self.customers.append({"id": cid, "customer_type": CustomerType.company, "name": name, "phone": f"+263 {rng.choice([71, 77, 78])}{rng.randint(1000000, 9999999)}", "email": f"accounts@{name.split()[0].lower()}.co.zw",
                                   "reference_number": f"CR {rng.randint(2005, 2024)}/{rng.randint(1000, 9999)}", "tax_number": f"200{rng.randint(1000000, 9999999)}", "address": None, "city": CITY_BY_BRANCH[code], "branch_id": self.branches[code].id,
                                   "notes": None, "active": True, "created_by_id": self.branch_user[code].id, "created_at": _dt(self.start + timedelta(days=rng.randint(0, 20)), 9), "_code": code, "_weight": rng.uniform(0.6, 2.4)})
        for i in range(420):
            code = rng.choices(codes, weights=[self.bases.get(c, 1.0) for c in codes])[0]
            cid = self._nid("customer")
            self.customers.append({"id": cid, "customer_type": CustomerType.individual, "name": f"{rng.choice(FIRST)} {rng.choice(LAST)}", "phone": f"+263 {rng.choice([71, 73, 77, 78])}{rng.randint(1000000, 9999999)}", "email": None,
                                   "reference_number": f"{rng.randint(10, 79)}-{rng.randint(100000, 999999)}{rng.choice('ABCDEFGHJKLMNPQRSTVWXYZ')}{rng.randint(10, 79)}" if rng.random() < 0.6 else None, "tax_number": None, "address": None,
                                   "city": CITY_BY_BRANCH[code], "branch_id": self.branches[code].id, "notes": None, "active": True, "created_by_id": self.branch_user[code].id, "created_at": _dt(self.start + timedelta(days=rng.randint(0, 170)), 10), "_code": code, "_weight": rng.uniform(0.3, 1.6)})
        self.cust_by_code: dict[str, dict[str, list[dict]]] = {c: {"company": [], "individual": []} for c in codes}
        for c in self.customers:
            self.cust_by_code[c["_code"]][c["customer_type"].value].append(c)

    def network_rate(self, sku: str) -> float:
        return sum(self.mix[c][sku] for c in self.branches)

    def _move(self, sku: str, loc: int, mtype: MovementType, qty: float, at: datetime, ref: str | None = None, note: str | None = None, actor_id: int | None = None, transfer_id: int | None = None, sale_id: int | None = None) -> None:
        pid = self.pid[sku]
        self.stock[(pid, loc)] = round(self.stock[(pid, loc)] + qty, 2)
        self.movements.append({"id": self._nid("movement"), "at": at, "product_id": pid, "location_id": loc, "movement_type": mtype, "quantity": Decimal(str(round(qty, 2))), "balance_after": Decimal(str(self.stock[(pid, loc)])),
                               "unit_cost": Decimal(str(self.cost[sku])), "reference": ref, "note": note, "actor_id": actor_id, "transfer_id": transfer_id, "sale_id": sale_id})

    def _opening_stock(self) -> None:
        d = self.start - timedelta(days=1)
        for sku in self.products:
            hq = math.ceil(self.network_rate(sku) * 30)
            self._move(sku, HQ_LOCATION, MovementType.opening, hq, _dt(d, 7), ref="OPENING", note="Opening warehouse balance", actor_id=self.admin.id)
            for code, b in self.branches.items():
                q = math.ceil(self.mix[code][sku] * 10 * SUPPLY_BIAS.get(code, {}).get(sku, 1.0))
                if q > 0:
                    self._move(sku, b.id, MovementType.opening, q, _dt(d, 8), ref="OPENING", note="Opening branch balance", actor_id=self.admin.id)

    # ------------------------------------------------------------------ supply events
    def produce(self, d: date) -> None:
        """Weekly intake: production runs for in-house feeds, purchase orders for bought-in lines."""
        for sku, p in self.products.items():
            need = self.network_rate(sku) * 21 * 1.15 - self.stock[(self.pid[sku], HQ_LOCATION)]
            if need <= 5:
                continue
            qty = math.ceil(need / 10) * 10
            source = p.sourcing
            self.batch_seq[(d, source)] += 1
            bid = self._nid("batch")
            ref = f"{'PO' if source == 'bought' else 'PB'}-{d:%Y%m%d}-{self.batch_seq[(d, source)]:03d}"
            self.batches.append({"id": bid, "batch_no": ref, "product_id": self.pid[sku], "quantity": Decimal(qty), "unit_cost": Decimal(str(self.cost[sku])), "produced_on": d, "source": source, "supplier": p.supplier if source == "bought" else None,
                                 "reference": f"INV-{self.rng.randint(10000, 99999)}" if source == "bought" else None, "note": "Weekly production run" if source == "produced" else f"Purchase from {p.supplier}", "recorded_by_id": self.finance.id, "created_at": _dt(d, 7, 30)})
            self._move(sku, HQ_LOCATION, MovementType.production, qty, _dt(d, 7, 30), ref=ref, note="Production run" if source == "produced" else f"Bought from {p.supplier}", actor_id=self.finance.id)

    def dispatch_to(self, code: str, d: date, receive: bool = True) -> None:
        b = self.branches[code]
        lines = []
        for sku in self.products:
            bias = SUPPLY_BIAS.get(code, {}).get(sku, 1.0)
            target = self.mix[code][sku] * 16 * bias * self.rng.uniform(0.92, 1.12)
            have = self.stock[(self.pid[sku], b.id)]
            q = math.ceil(target - have)
            if q < 1:
                continue
            q = min(q, max(0, math.floor(self.stock[(self.pid[sku], HQ_LOCATION)])))
            if q >= 1:
                lines.append((sku, q))
        if not lines:
            return
        self.transfer_seq[code] += 1
        tid = self._nid("transfer")
        ref = f"DN-{d:%Y%m%d}-{code}-{self.transfer_seq[code]:03d}"
        at = _dt(d, 6, 30)
        status = TransferStatus.received if receive else TransferStatus.dispatched
        self.transfers.append({"id": tid, "reference": ref, "branch_id": b.id, "status": status, "note": "Weekly replenishment", "dispatched_by_id": self.finance.id, "dispatched_at": at, "received_by_id": self.branch_user[code].id if receive else None, "received_at": _dt(d, 11) if receive else None})
        for sku, q in lines:
            self.transfer_lines.append({"id": self._nid("tline"), "transfer_id": tid, "product_id": self.pid[sku], "quantity": Decimal(q), "quantity_received": Decimal(q) if receive else None, "unit_cost": Decimal(str(self.cost[sku]))})
            self._move(sku, HQ_LOCATION, MovementType.dispatch, -q, at, ref=ref, note=f"To {b.name}", actor_id=self.finance.id, transfer_id=tid)
            if receive:
                self._move(sku, b.id, MovementType.receipt, q, _dt(d, 11), ref=ref, note="From Head Office", actor_id=self.branch_user[code].id, transfer_id=tid)

    def start_day(self, d: date) -> None:
        if d.weekday() == 4 or d == self.start:  # production and purchasing every Friday, ahead of the Monday dispatches
            self.produce(d)
        in_transit_code = "DEM"
        for code in self.branches:
            if d.weekday() == 0:
                self.dispatch_to(code, d, receive=not (d == self.today and code == in_transit_code))
        if d == self.today and self.today.weekday() != 0:
            self.dispatch_to(in_transit_code, d, receive=False)

    # ------------------------------------------------------------------ selling
    def _pick_customer(self, code: str, company: bool) -> dict | None:
        pool = self.cust_by_code[code]["company" if company else "individual"]
        if not pool:
            return None
        return self.rng.choices(pool, weights=[c["_weight"] for c in pool])[0]

    def _quote(self, code: str, d: date, at: datetime, cust: dict | None, currency: str, fx: float, items: list[tuple[str, int]], status: QuotationStatus, sale_id: int | None = None, cashier: str | None = None) -> int:
        """Record a quotation. items: [(sku, qty)]; stock_short is judged on the branch balance at the time."""
        b = self.branches[code]
        self.quote_seq[(code, d)] += 1
        qid = self._nid("quote")
        subtotal = 0.0
        short = False
        for sku, q in items:
            unit = round(self.price[sku] * fx, 2)
            total = round(unit * q, 2)
            subtotal += total
            on_hand = self.stock[(self.pid[sku], b.id)]
            if on_hand < q:
                short = True
            self.quote_lines.append({"id": self._nid("qline"), "quotation_id": qid, "product_id": self.pid[sku], "sku": sku, "product_name": self.products[sku].name, "quantity": Decimal(q), "unit_price": Decimal(str(unit)), "line_total": Decimal(str(total)), "line_total_reporting": Decimal(str(round(total / fx, 2))), "on_hand_at_quote": Decimal(str(round(max(0.0, on_hand), 2)))})
        reason = None
        if status == QuotationStatus.declined:
            reason = "Needed stock we did not have" if short and self.rng.random() < 0.7 else self.rng.choice(DECLINE_REASONS)
        closed = at + timedelta(hours=self.rng.randint(1, 72)) if status != QuotationStatus.open else None
        self.quotes.append({"id": qid, "quote_no": f"Q-{code}-{d:%y%m%d}-{self.quote_seq[(code, d)]:03d}", "branch_id": b.id, "business_date": d, "created_at": at, "created_by_id": self.branch_user[code].id, "prepared_by": cashier or self.rng.choice(CASHIERS[code]),
                            "customer_id": cust["id"] if cust else None, "customer_name": None if cust else f"{self.rng.choice(FIRST)} {self.rng.choice(LAST)}", "customer_phone": None if cust else f"+263 {self.rng.choice([71, 77, 78])}{self.rng.randint(1000000, 9999999)}",
                            "currency": currency, "fx_rate": Decimal(str(round(fx, 6))), "subtotal": Decimal(str(round(subtotal, 2))), "discount": Decimal("0"), "total": Decimal(str(round(subtotal, 2))), "total_reporting": Decimal(str(round(subtotal / fx, 2))),
                            "valid_until": d + timedelta(days=7), "status": status, "note": None, "outcome_reason": reason, "stock_short": short, "converted_sale_id": sale_id, "closed_at": closed})
        return qid

    def day(self, code: str, d: date, target_usd: float, rates: dict[str, float], until: datetime | None = None, mirror_pos: bool = False) -> dict[str, Any]:
        """Ring up a day's sales for a branch so that revenue approximates target_usd. Returns the aggregate for the submission."""
        rng = self.rng
        b = self.branches[code]
        mix = self.mix[code]
        skus = list(mix)
        weights = [mix[s] for s in skus]
        revenue = 0.0
        n_sales = 0
        agg: dict[tuple[str, str, str], dict[str, float]] = defaultdict(lambda: {"gross": 0.0, "tx": 0})
        open_t, close_t = 8 * 60, 17 * 60 + 15
        if until is not None:
            close_t = min(close_t, until.astimezone(TZ).hour * 60 + until.astimezone(TZ).minute)
        if close_t <= open_t:
            return {"lines": [], "sales": 0, "refunds": 0, "revenue": 0.0}
        minutes = close_t - open_t
        guard = 0
        dry = 0
        day_stockouts: dict[int, dict] = {}
        days_ago = (self.today - d).days
        while revenue < target_usd and guard < 600 and dry < 25:
            guard += 1
            company = rng.random() < (0.18 if code in ("HAT", "MAK") else 0.14)
            registered = company or rng.random() < 0.42
            cust = self._pick_customer(code, company) if registered else None
            n_items = rng.choices([1, 2, 3, 4], weights=[55, 28, 12, 5])[0]
            chosen = set()
            for _ in range(n_items):
                chosen.add(rng.choices(skus, weights=weights)[0])
            currency = "USD"
            r = rng.random()
            zwg_share = 0.28 + 0.14 * (d - self.start).days / max(1, (self.today - self.start).days)
            if r < zwg_share:
                currency = "ZWG"
            elif code in ("BIN", "GLD") and r < zwg_share + 0.06:
                currency = "ZAR"
            fx = rates.get(currency, 1.0) if currency != "USD" else 1.0
            channel = rng.choices(["Cash", "Mobile money", "Card", "Bank transfer"], weights=[50, 30, 12, 8] if not company else [15, 15, 15, 55])[0]
            m = open_t + int(rng.triangular(0, minutes, minutes * (0.25 if rng.random() < 0.5 else 0.8)))
            at = _dt(d, m // 60, m % 60, rng.randint(0, 59))
            cashier = rng.choice(CASHIERS[code])
            requested: list[tuple[str, int]] = []
            sale_lines = []
            subtotal_native = 0.0
            cost_rep = 0.0
            for sku in chosen:
                unit = self.products[sku].unit
                q = rng.randint(*(COMPANY_QTY if company else UNIT_QTY)[unit])
                requested.append((sku, q))
                pid = self.pid[sku]
                have = self.stock[(pid, b.id)]
                if have < q:
                    short = q - max(0.0, have)
                    so = day_stockouts.get(pid)
                    if so is None:
                        so = {"id": self._nid("stockout"), "at": at, "business_date": d, "branch_id": b.id, "product_id": pid, "quantity_requested": Decimal("0"), "customer_id": cust["id"] if cust else None,
                              "recorded_by_id": self.branch_user[code].id, "note": "", "resolved": False, "_asks": 0}
                        day_stockouts[pid] = so
                        self.stockouts.append(so)
                    so["quantity_requested"] += Decimal(str(round(short, 2)))
                    so["_asks"] += 1
                    so["note"] = f"{so['_asks']} customer(s) asked; none on the shelf" if have <= 0 else f"{so['_asks']} customer(s) asked; only part supplied"
                    q = int(max(0.0, have))
                    if q <= 0:
                        continue
                unit_price = round(self.price[sku] * fx, 2)
                line_total = round(unit_price * q, 2)
                subtotal_native += line_total
                cost_rep += self.cost[sku] * q
                sale_lines.append((sku, q, unit_price, line_total))
            # a quotation that did not turn into a sale (about one in twelve enquiries)
            if rng.random() < 0.08:
                recent = days_ago <= 3
                st = QuotationStatus.open if recent and rng.random() < 0.6 else (QuotationStatus.declined if rng.random() < 0.75 else QuotationStatus.expired)
                self._quote(code, d, at - timedelta(minutes=rng.randint(5, 90)), cust, currency, fx, requested, st, cashier=cashier)
            if not sale_lines:
                dry += 1
                continue
            dry = 0
            discount = round(subtotal_native * rng.choice([0, 0, 0, 0, 0.02, 0.05]), 2) if company else 0.0
            total_native = round(subtotal_native - discount, 2)
            total_rep = round(total_native / fx, 2)
            voided = rng.random() < 0.012
            self.receipt_seq[(code, d)] += 1
            sid = self._nid("sale")
            receipt = f"{code}-{d:%y%m%d}-{self.receipt_seq[(code, d)]:04d}"
            self.sales.append({"id": sid, "receipt_no": receipt, "branch_id": b.id, "business_date": d, "occurred_at": at, "cashier_id": self.branch_user[code].id, "cashier_name": cashier, "customer_id": cust["id"] if cust else None,
                               "currency": currency, "fx_rate": Decimal(str(round(fx, 6))), "subtotal": Decimal(str(round(subtotal_native, 2))), "discount": Decimal(str(discount)), "total": Decimal(str(total_native)), "total_reporting": Decimal(str(total_rep)),
                               "cost_reporting": Decimal(str(round(cost_rep, 2))), "payment_channel": channel, "payment_reference": f"{channel[:2].upper()}-{rng.randint(100000, 999999)}" if channel != "Cash" else None,
                               "status": SaleStatus.voided if voided else SaleStatus.completed, "voided_at": at + timedelta(minutes=rng.randint(2, 40)) if voided else None, "voided_by_id": self.branch_user[code].id if voided else None,
                               "void_reason": rng.choice(["Wrong tender currency keyed", "Customer changed order", "Duplicate ring-up"]) if voided else None, "note": None, "source": "pos", "terminal_id": f"{code}-POS-{rng.randint(1, 2)}"})
            # some sales started life as a quotation (company buyers especially)
            if not voided and rng.random() < (0.3 if company else 0.06):
                self._quote(code, d, at - timedelta(minutes=rng.randint(20, 240)), cust, currency, fx, [(s, q) for s, q, _u, _t in sale_lines], QuotationStatus.converted, sale_id=sid, cashier=cashier)
            by_cat: dict[str, float] = defaultdict(float)
            for sku, q, unit_price, line_total in sale_lines:
                p = self.products[sku]
                self.lines.append({"id": self._nid("line"), "sale_id": sid, "product_id": self.pid[sku], "sku": sku, "product_name": p.name, "revenue_category": p.revenue_category, "quantity": Decimal(q), "unit_price": Decimal(str(unit_price)),
                                   "line_total": Decimal(str(line_total)), "line_total_reporting": Decimal(str(round(line_total / fx, 2))), "unit_cost_reporting": Decimal(str(self.cost[sku]))})
                self._move(sku, b.id, MovementType.sale, -q, at, ref=receipt, actor_id=self.branch_user[code].id, sale_id=sid)
                if voided:
                    self._move(sku, b.id, MovementType.sale_void, q, at + timedelta(minutes=5), ref=receipt, note="Sale voided", actor_id=self.branch_user[code].id, sale_id=sid)
                by_cat[p.revenue_category] += line_total
            if voided:
                continue
            n_sales += 1
            revenue += total_rep
            factor = total_native / subtotal_native if subtotal_native else 1.0
            for cat, amt in by_cat.items():
                a = agg[(currency, cat, channel)]
                a["gross"] += amt * factor
                a["tx"] += 1
                if mirror_pos:
                    self.pos_rows.append({"branch_id": b.id, "api_key_id": None, "external_id": f"{receipt}-{list(by_cat).index(cat) + 1}", "occurred_at": at, "business_date": d, "currency": currency, "amount": Decimal(str(round(amt * factor, 2))),
                                          "payment_channel": channel, "category": cat, "terminal_id": f"{code}-POS-1", "cashier": cashier, "sale_id": sid,
                                          "items": [{"sku": s, "name": self.products[s].name, "qty": q, "unit_price": up} for s, q, up, lt in sale_lines if self.products[s].revenue_category == cat]})
        lines = []
        for (currency, cat, channel), a in agg.items():
            gross = round(a["gross"], 2)
            refunds = round(gross * rng.uniform(0, 0.012), 2) if rng.random() < 0.25 else 0.0
            lines.append(LineIn(currency=currency, category=cat, payment_channel=channel, gross_amount=Decimal(str(gross)), refunds=Decimal(str(refunds)), transaction_count=int(a["tx"])))
        return {"lines": lines, "sales": n_sales, "refunds": 0, "revenue": revenue}

    # ------------------------------------------------------------------ persistence
    def flush(self) -> dict[str, int]:
        db = self.db
        rows = [{k: v for k, v in c.items() if not k.startswith("_")} for c in self.customers]
        _bulk(db, Customer, rows)
        _bulk(db, ProductionBatch, self.batches)
        _bulk(db, StockTransfer, self.transfers)
        _bulk(db, StockTransferLine, self.transfer_lines)
        _bulk(db, Sale, self.sales)
        _bulk(db, SaleLine, self.lines)
        _bulk(db, StockMovement, self.movements)
        _bulk(db, StockoutLog, [{k: v for k, v in r.items() if not k.startswith("_")} for r in self.stockouts])
        _bulk(db, PosTransaction, self.pos_rows)
        _bulk(db, Quotation, self.quotes)
        _bulk(db, QuotationLine, self.quote_lines)
        balances = [{"product_id": pid, "location_id": loc, "quantity": Decimal(str(max(0.0, q)))} for (pid, loc), q in self.stock.items()]
        _bulk(db, StockBalance, balances)
        return {"customers": len(rows), "sales": len(self.sales), "sale_lines": len(self.lines), "movements": len(self.movements), "transfers": len(self.transfers), "batches": len(self.batches), "stockouts": len(self.stockouts), "quotations": len(self.quotes)}


def _bulk(db: Session, model, rows: list[dict], chunk: int = 2000) -> None:
    for i in range(0, len(rows), chunk):
        db.execute(insert(model), rows[i:i + chunk])
