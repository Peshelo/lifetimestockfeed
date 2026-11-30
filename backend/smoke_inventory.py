"""End-to-end smoke test of the inventory, point-of-sale, customer, security and report APIs against a running backend.
Run: python smoke_inventory.py  (expects http://127.0.0.1:8000 and the demo seed)
"""
import json
import sys

import httpx

BASE = "http://127.0.0.1:8000/api"
c = httpx.Client(base_url=BASE, timeout=120)
fails = 0


def check(label, cond, extra=""):
    global fails
    print(("PASS " if cond else "FAIL ") + label + (f"  {extra}" if extra else ""))
    if not cond:
        fails += 1


def login(u, p):
    r = c.post("/auth/login", json={"username": u, "password": p})
    r.raise_for_status()
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


msv = login("dema", "Branch@2026")
fin = login("finance", "Finance@2026")
adm = login("admin", "Admin@2026")
mgt = login("management", "Manage@2026")

# permissions endpoint
r = c.get("/auth/permissions", headers=msv)
check("permissions for branch user", r.status_code == 200 and r.json()["permissions"]["pos"] and not r.json()["permissions"]["admin"])

# catalogue
r = c.get("/pos/catalog", headers=msv)
check("branch catalogue", r.status_code == 200 and len(r.json()["products"]) == 15, f"rates {list(r.json().get('rates', {}))}")
cat = r.json()
in_stock = [p for p in cat["products"] if p["on_hand"] >= 3]
out = [p for p in cat["products"] if p["on_hand"] <= 0]
print("   in stock:", len(in_stock), "out of stock:", [p["sku"] for p in out][:6])

# customer search + create
r = c.get("/customers?q=Dema", headers=msv)
check("customer search", r.status_code == 200 and len(r.json()) >= 1, r.json()[0]["name"] if r.json() else "")
r = c.post("/customers", headers=msv, json={"customer_type": "company", "name": "Smoke Test Farm", "phone": "+263 77 0000001", "reference_number": "CR 2026/0001"})
check("customer create", r.status_code == 201, r.text[:120])
cust_id = r.json().get("id")

# sale in ZWG by mobile money
lines = [{"product_id": in_stock[0]["id"], "quantity": 2}, {"product_id": in_stock[1]["id"], "quantity": 1}]
r = c.post("/sales", headers=msv, json={"currency": "ZWG", "payment_channel": "Mobile money", "customer_id": cust_id, "lines": lines, "discount": "0"})
check("sale created", r.status_code == 201, r.text[:160])
sale = r.json()
print("   receipt", sale.get("receipt_no"), "total", sale.get("currency"), sale.get("total"), "=", sale.get("total_reporting"), "USD; fx", sale.get("fx_rate"))
r = c.get("/pos/catalog", headers=msv)
after = {p["id"]: p["on_hand"] for p in r.json()["products"]}
check("stock reduced by the sale", after[in_stock[0]["id"]] == in_stock[0]["on_hand"] - 2 and after[in_stock[1]["id"]] == in_stock[1]["on_hand"] - 1)

# POS mirror and today summary
r = c.get("/sales/today", headers=msv)
check("today summary", r.status_code == 200 and r.json()["sales"] >= 1, f"sales {r.json().get('sales')} total {r.json().get('total_reporting')}")
r = c.get("/pos/summary", headers=msv)
check("POS feed mirrors sale", r.status_code == 200 and r.json() and r.json()[0]["transactions"] >= 1, f"pos transactions {r.json()[0]['transactions'] if r.json() else None}")

# insufficient stock -> 409 with shortages
if out:
    r = c.post("/sales", headers=msv, json={"currency": "USD", "payment_channel": "Cash", "lines": [{"product_id": out[0]["id"], "quantity": 1}]})
    check("out-of-stock sale refused", r.status_code == 409, str(r.json().get("detail"))[:120])
    r = c.post("/stockouts", headers=msv, json={"product_id": out[0]["id"], "quantity_requested": 3, "customer_id": cust_id, "note": "smoke"})
    check("stock-out recorded", r.status_code == 201, r.text[:100])

# void
r = c.post(f"/sales/{sale['id']}/void", headers=msv, json={"reason": "Smoke test void"})
check("sale voided", r.status_code == 200 and r.json()["status"] == "voided")
r = c.get("/pos/catalog", headers=msv)
restored = {p["id"]: p["on_hand"] for p in r.json()["products"]}
check("stock restored after void", restored[in_stock[0]["id"]] == in_stock[0]["on_hand"])

# management is read-only
r = c.post("/sales", headers=mgt, json={"currency": "USD", "payment_channel": "Cash", "branch_id": 1, "lines": lines})
check("management refused at POS (middleware)", r.status_code == 403, r.json().get("detail", "")[:90])
r = c.get("/users", headers=msv)
check("branch user refused user admin", r.status_code == 403)
r = c.get("/inventory/overview", headers=msv)
check("branch user inventory overview (own branch)", r.status_code == 200 and len(r.json()["branches"]) == 1)

# head office inventory
r = c.get("/inventory/overview", headers=fin)
ov = r.json()
check("HQ inventory overview", r.status_code == 200 and len(ov["branches"]) == 6, json.dumps(ov["kpis"])[:200])
r = c.get("/inventory/replenishment", headers=fin)
plan = r.json()
check("replenishment plan", r.status_code == 200 and plan["rows"], f"summary {json.dumps(plan['summary'])[:160]}")
urgent = [x for x in plan["rows"] if x["status"] in ("stockout", "shortage")][:3]
print("   urgent:", [(x["branch"], x["product"], x["on_hand"], x["suggested_dispatch"]) for x in urgent])
over = [x for x in plan["rows"] if x["status"] == "oversupply"][:3]
print("   oversupply:", [(x["branch"], x["product"], x["days_cover"]) for x in over])
r = c.get("/inventory/performance?days=90", headers=fin)
perf = r.json()
check("product performance", r.status_code == 200 and perf["products"], f"top {perf['products'][0]['product'] if perf['products'] else None}; leaders {len(perf['product_leaders'])}")
r = c.get("/customers/insights", headers=fin)
ci = r.json()
check("customer insights", r.status_code == 200 and ci["segments"], f"identified {ci.get('identified_share_pct')}% repeat {ci.get('repeat_rate_pct')}% at-risk {len(ci.get('at_risk', []))}")

# production + dispatch + receive
prod = perf["products"][0]
r = c.post("/inventory/production", headers=fin, json={"product_id": prod["product_id"], "quantity": 100, "note": "smoke"})
check("production recorded", r.status_code == 201, r.text[:100])
msv_branch = next(b for b in ov["branches"] if b["code"] == "DEM")
r = c.post("/inventory/transfers", headers=fin, json={"branch_id": msv_branch["id"], "lines": [{"product_id": prod["product_id"], "quantity": 10}], "note": "smoke dispatch"})
check("dispatch created", r.status_code == 201, r.json().get("reference"))
tr = r.json()
r = c.post(f"/inventory/transfers/{tr['id']}/receive", headers=msv, json={})
check("branch received dispatch", r.status_code == 200 and r.json()["status"] == "received")
r = c.post("/inventory/transfers", headers=msv, json={"branch_id": msv_branch["id"], "lines": [{"product_id": prod["product_id"], "quantity": 1}]})
check("branch user cannot dispatch", r.status_code == 403)

# security admin
r = c.get("/security/overview?days=7", headers=adm)
sec = r.json()
check("security overview", r.status_code == 200, f"kpis {json.dumps(sec.get('kpis'))[:200]}")
print("   findings:", [(f["rule"], f["severity"], f["title"][:50]) for f in sec.get("findings", [])[:5]])
r = c.get("/security/overview", headers=fin)
check("reviewer refused security overview", r.status_code == 403)
# lockout: 5 bad passwords
for _ in range(5):
    c.post("/auth/login", json={"username": "bindura", "password": "wrong-password"})
r = c.post("/auth/login", json={"username": "bindura", "password": "Branch@2026"})
check("account locked after 5 failures", r.status_code == 423, r.json().get("detail", "")[:80])
gw = next(a for a in c.get("/security/overview", headers=adm).json()["accounts"] if a["username"] == "bindura")
r = c.post(f"/security/accounts/{gw['id']}/unlock", headers=adm, json={"reason": "smoke"})
check("admin unlock", r.status_code == 200)
r = c.post("/auth/login", json={"username": "bindura", "password": "Branch@2026"})
check("login works after unlock", r.status_code == 200)
gw_tok = {"Authorization": f"Bearer {r.json()['access_token']}"}
r = c.post(f"/security/accounts/{gw['id']}/sign-out", headers=adm, json={"reason": "smoke"})
check("force sign-out", r.status_code == 200)
r = c.get("/auth/me", headers=gw_tok)
check("old token rejected after sign-out", r.status_code == 401, r.json().get("detail", "")[:80])

# reports
for kind, hdr, params in (("supply", fin, {}), ("customers", fin, {"days": 90}), ("audit", adm, {}), ("supply", msv, {})):
    r = c.post("/reports/generate", headers=hdr, json={"kind": kind, "params": params, "with_ai": False})
    check(f"report {kind} ({'branch' if hdr is msv else 'hq'})", r.status_code in (200, 201), f"{r.json().get('pages') if r.status_code in (200, 201) else r.text[:120]} pages")
r = c.post("/reports/generate", headers=fin, json={"kind": "audit", "params": {}, "with_ai": False})
check("reviewer refused audit report", r.status_code == 403)

# branch retire / reactivate (use a temporary branch)
r = c.post("/branches", headers=adm, json={"code": "TST", "name": "Smoke Branch", "region": "Test", "daily_target": 100, "pos_enabled": True})
check("branch created", r.status_code == 201)
bid = r.json()["id"]
c.post("/inventory/transfers", headers=fin, json={"branch_id": bid, "lines": [{"product_id": prod["product_id"], "quantity": 5}], "auto_receive": True})
r = c.post(f"/branches/{bid}/retire", headers=adm, json={"reason": "Smoke retirement"})
check("branch retired", r.status_code == 200 and r.json()["active"] is False and r.json()["retired_on"])
r = c.get("/inventory/stock?branch_id=0", headers=fin)
check("retired stock back at warehouse", r.status_code == 200)
r = c.post(f"/branches/{bid}/reactivate", headers=adm)
check("branch reactivated", r.status_code == 200 and r.json()["active"] is True)

print("\nFAILS:", fails)
sys.exit(1 if fails else 0)
