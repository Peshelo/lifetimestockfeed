# Centralised Branch Revenue Management System (BRMS)

Web system that lets every branch submit its daily revenue, in any currency, to Head Office, where Finance
reviews, approves, consolidates, reconciles and analyses it on a live dashboard. Branches with a point-of-sale
system push sales straight into the API and the day closes itself.

| Layer | Stack |
| --- | --- |
| Frontend | Next.js 15 (App Router) + IBM Carbon Design System (`@carbon/react`, `@carbon/charts-react`), SWR, react-markdown |
| Backend | FastAPI + SQLAlchemy 2 (SQLite by default, PostgreSQL ready), PyJWT + bcrypt, numpy/pandas analytics, openpyxl, reportlab |
| Real time | Every mutation is broadcast over `ws://…/ws`; browsers invalidate their SWR caches and show Carbon toasts instantly. Branch users receive only their branch's events; Head Office receives everything. |
| AI analyst | OpenAI (default model `gpt-5.4-mini`, configurable). It receives only aggregated metrics, never personal data. Optional: without a key the statistical analytics still run. |

## Run it

Backend (port 8000):

```powershell
cd backend; pip install -r requirements.txt; python -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
```

Frontend (port 3000):

```powershell
cd frontend; npm install; npm run dev
```

Open http://localhost:3000. The frontend proxies `/api/*` to the backend (`frontend/next.config.ts`) and connects
the WebSocket directly to `NEXT_PUBLIC_WS_URL` (`frontend/.env.local`). Interactive API documentation is at
http://127.0.0.1:8000/api/docs.

### Fresh production database (no seed data)

An empty database opens the **setup wizard** at `/setup`: company registration (name, registration number, tax and
VAT numbers, address, fiscal year, reporting currency), the first administrator, branches, accepted currencies and
the daily deadline. Nothing is pre-loaded. Then, under **Administration → Import centre**, load the rest from the
Excel templates in this order: branches → users → exchange rates → historic revenue. Each upload is validated row by
row and previewed; nothing is written until it passes and you commit.

### Demo data (evaluation only)

Either set `BRMS_DEMO_SEED=true` in `backend/.env` before the first start, or choose **Load demo data instead** on
the setup wizard. This creates the demo organisation (Lifetime Stock Feeds, Ruwa Industrial Area), six POS-enabled branches (Hatcliffe,
Makoni, Domboshava, Bindura, Glendale, Dema), the company's 15-line price list (produced and bought-in), 480 customers,
six months of till sales with the revenue submissions that aggregate them, quotations, dispatches, production runs and
purchases, unmet-demand records, ZWG/ZAR rate history and a live POS feed for today. Delete `backend/brms.db` to start over.

| Username | Role | Password |
| --- | --- | --- |
| `admin` | System administrator | `Admin@2026` |
| `finance`, `reviewer2` | Head Office finance reviewer | `Finance@2026` |
| `management` | Head Office management (read-only) | `Manage@2026` |
| `hatcliffe`, `makoni`, `domboshava`, `bindura`, `glendale`, `dema` | Branch user | `Branch@2026` |

Change these before any real use.

## Configuration (`backend/.env`, prefix `BRMS_`)

| Variable | Purpose |
| --- | --- |
| `BRMS_SECRET_KEY` | JWT signing key. Set a long random value in production. |
| `BRMS_DATABASE_URL` | SQLAlchemy URL. Default SQLite file; e.g. `postgresql+psycopg://user:pass@host/brms`. |
| `BRMS_CORS_ORIGINS` | JSON list of allowed browser origins. |
| `BRMS_OPENAI_API_KEY` | Enables the AI analyst. Keep it on the server only. |
| `BRMS_OPENAI_MODEL` | Default `gpt-5.4-mini`. |
| `BRMS_DEMO_SEED` | `true` loads demo data on an empty database. |
| `BRMS_TIMEZONE` | Reporting calendar, default `Africa/Harare`. |

## What it does

- **Setup wizard and organisation profile**: company registration details, logo upload (header, sign-in page,
  printed reports, PDF and Excel letterheads), fiscal year, reporting currency.
- **Roles**: branch user, finance reviewer, management (read-only), administrator. Users can be flagged to change
  their password at next sign-in.
- **Multi-currency submissions**: one return per branch per date made of lines (currency × category × channel) with
  gross, refunds and transaction counts, plus operational context (customers, staff on duty, trading hours).
  Each line is converted to the reporting currency at the bank rate effective on the reporting date; the rate used
  is stored on the line. A duplicate return is rejected with the existing reference.
- **Exchange rates**: capture the RBZ interbank (or treasury) rate per currency per day, with history chart and audit
  trail, or import historic rates from Excel. Submissions in a currency without a rate are blocked with a clear message.
- **Review workflow**: approve, query, return; branches respond or amend with a reason; every version is kept.
  A reviewer cannot approve a figure they captured. Approved figures lock; an administrator can reopen with a reason.
  Approved returns are reconciled to a deposit reference and the variance recorded.
- **POS integration**: `POST /api/pos/transactions` (or `/batch`) with an `X-API-Key`. Refunds are negative amounts,
  `external_id` makes calls idempotent. Running totals per currency appear on the dashboard instantly. The branch
  closes the day with one click (transactions aggregated into lines), or the system auto-closes at the deadline.
- **API keys**: created under Administration, hashed at rest, optionally bound to a branch, scoped
  (`pos:write`, `submissions:read`, `reports:read`, `rates:read`), with expiry, usage count and revocation.
- **POS integration page**: the mock terminal is a demonstration only; production POS systems call the API directly.
  An **API documentation side sheet** on that page (and a vendor-facing PDF, "POS integration guide", from the
  report engine) covers architecture, authentication, endpoints, payload, retries and offline queues, refunds,
  day close, errors, a go-live checklist and copyable samples in curl, Python, Node.js, C# and PHP.
- **Role-specific dashboards**: finance reviewers get the revenue control dashboard, management an executive
  overview (read-only, leaders and attention lists, no review actions), administrators the control dashboard with
  configuration access, and branch users a task-first branch workspace (today's position and target, what needs
  doing before the deadline, POS panel, own trend and returns). A coloured role strip identifies each workspace.
- **Logo set**: `backend/assets/make_logo.py` generates transparent PNGs for light surfaces (reports) and the dark
  header; both are uploaded under Administration → Organisation and loaded automatically with the demo data.
- **Zoomable charts**: time-series charts carry a zoom bar and zoom in / out / reset controls.
- **POS demo page**: a mock terminal with product pictures. Ring up sales in USD, ZWG or ZAR, see the receipt, the
  live "today so far" panel and the Head Office dashboard moving in real time, then close the day.
- **Dashboard**: consolidated total in the reporting currency with native-currency breakdown, POS live total,
  branches reporting, awaiting review, overdue, week and month to date, per-branch target attainment, rate chips,
  branch comparison chart, 14-day trend and a live activity feed.
- **Analytics (financial analyst)**: weekday-seasonal trend forecast with 80% interval and a 14-day hold-out
  backtest against a seasonal-naive baseline (MAPE, skill, interval coverage); month-end projection versus simple
  run-rate, prior month and target; branch league table (share, growth, volatility, target attainment, ticket size,
  refund rate, coverage, on-time rate, approval lag, amendment rate); robust median/MAD anomaly detection by
  same-weekday history; HHI concentration; category and channel mix shift; currency exposure separating
  local-currency growth from reporting-currency growth; compliance and integrity indicators (round-number share,
  amendments, POS share). The **AI analyst** turns the metrics into a CFO brief (cached per day) and answers
  questions; both are exportable as a letterheaded PDF.
- **Revi, the assistant**: an animated mascot (bottom right) opens a chat that knows which page is open and can
  call tools against the live data: metrics, revenue queries by day/week/month/branch/category/channel/currency,
  forecasts, the what-if simulator, the dashboard, submissions, exchange rates, POS feeds and branches. Replies
  include charts and tables rendered in the panel, links into the app and follow-up suggestions. Branch users are
  scoped to their branch. Conversations are stored per user (`chat_messages`) and every exchange is audited.
- **AI summaries on every page**: dashboard, branch overview, reports, submission review and POS trading each carry
  a short "Revi's read" generated from the data on screen (cached 10 minutes server-side).
- **AI on the predictive chart**: the forecast panel carries Revi's interpretation (trend, seasonality, interval
  width, backtest trust, month-end versus target) plus three scenarios the model proposes, runnable with one click.
- **What-if scenario lab**: levers for volume growth (all or one branch), currency depreciation with price
  pass-through, price changes with elasticity, refund rate, Saturday uplift, full reporting compliance, branch
  closures and new branches with a ramp. Results show baseline versus scenario totals, month-end impact, per-branch
  deltas, charts and an AI explanation. Presets are provided and the assistant can run scenarios from chat.
- **PDF report engine**: every PDF is generated on the server (reportlab + matplotlib), never a browser print.
  Reports carry a cover page with the organisation's registration details and logo, running header and footer,
  "Page x of y", KPI grids, zebra tables, embedded charts and optional AI commentary. Kinds: daily revenue report,
  revenue report for a period, branch performance report, **board pack** (executive summary, headline
  performance, trend, branch league, currency exposure, projection, risks and controls, scenarios,
  recommendations, methodology appendix), submission statement with sign-off block, and scenario report.
  Generate them from the Report centre on the Reports page, from buttons on the dashboard, analytics, submission
  and scenario pages, from the API (`POST /api/reports/generate`), or by asking Revi ("prepare this month's
  board pack"), who returns a download link in the chat. Generated files are recorded and listed per user.
- **Role scoping of AI**: tools, summaries, reports and the chat system prompt are all scoped server-side.
  Branch users are pinned to their own branch whatever the request says, cannot produce Head Office reports,
  and any page context they send is scrubbed of other branches before it reaches the model. Management is
  read-only across the organisation; finance and administrators see everything.
- **Reports**: daily, weekly, monthly or annual, by branch, all or approved-only, with native-currency columns,
  category/channel/currency breakdowns, print layout with letterhead, and Excel, CSV and PDF exports.
- **Import centre**: Excel templates (with dropdown validation and a reference sheet) for branches, users, exchange
  rates and revenue submissions; validated preview with row-level errors; commit; import history.
- **Overdue monitor**: flags branches with no submission after the deadline, notifies branch and Head Office, logs it.
- **Audit trail and notifications**: time-stamped record of sign-ins, submissions, amendments, reviews,
  reconciliations, rate captures, imports, API keys and administration, with IP address; in-app notifications.
- **Print**: every page has a print stylesheet; reports, submissions and analytics print with the organisation letterhead.

## Inventory, point of sale, customers and security (v6)

The organisation produces stock feed (and sells stock medicine, supplements and equipment) through its branches. Each branch
sells from its own inventory on the built-in **point of sale** (`/pos`); Head Office produces into a warehouse and dispatches
to branches (`/inventory`). Every sale updates Head Office in real time and is mirrored into the POS feed, so the existing
day-close, review and auto-close flow is unchanged.

| Area | Where | Notes |
| --- | --- | --- |
| Products | Inventory → Products (Head Office) | SKU, category, unit, price and cost in the reporting currency, revenue category for the daily return, target cover days, minimum stock, picture |
| Warehouse production | Inventory → Production | Production runs add finished goods to location 0 (Head Office warehouse) |
| Dispatch and receipt | Inventory → Dispatches / Deliveries | Finance dispatches (`DN-…` references); the branch receives, recording short deliveries; cancel returns units to the warehouse |
| Point of sale | `/pos` | Catalogue with live stock badges, prices converted at the rate in force, cart, customer lookup or quick registration (individual / company), discount, payment method and reference, receipt, void with reason, close the day |
| Unmet demand | POS (out-of-stock card) and Inventory → Unmet demand | Requests the branch could not supply are recorded and count towards demand |
| Replenishment | Inventory → Replenishment | EWMA demand (sales + unmet) over 28 days, 3-day lead time, 90% service level; statuses out of stock / shortage / watch / optimal / oversupplied / dormant; tick lines to create dispatches; warehouse production needs |
| Product and customer analytics | Analytics → Products, supply and customers; `/customers` | Revenue by product, category mix, branch × product affinity index, where each product sells best, slow movers, customer segments (company / individual / walk-in), repeat rate, top and at-risk customers |
| Branch lifecycle | Administration → Branches | Retire returns remaining stock to the warehouse, cancels in-transit dispatches, deactivates and signs out the branch accounts; reactivate later |
| Access control | `backend/app/permissions.py`, `frontend/src/lib/routes.ts` | One policy table enforced by an API middleware (denials audited as `security.denied`), the Next.js middleware (role cookie) and a client route guard; navigation shows only links the role may open |
| Account security | Administration → Security & audit | 5 failed sign-ins lock an account for 15 minutes; administrators lock/unlock, issue temporary passwords and sign accounts out everywhere (token version) |
| Violation detection | Administration → Security & audit; report kind `audit` | Rules R1–R11: brute force, access outside role, after-hours sign-in, reopened approvals, reconciliation variance > 5%, segregation of duties, frequent voids, large write-offs, repeated amendments, expired API keys, lockouts |
| Reports | Report centre and Revi | New PDF kinds: `supply`, `customers`, `audit` (administrators) |
| Assistant | Revi | New tools: inventory position, replenishment plan, product performance, customer insights, sales queries, customer lookup, security overview (administrators) |

Smoke test against a running backend with the demo seed: `python backend/smoke_inventory.py`.

### Quotations, receipts and feed flow (v7)

| Area | Where | Notes |
| --- | --- | --- |
| Receipts | POS → Print receipt (PDF); `/api/sales/{id}/receipt.pdf` | 80 mm thermal format with letterhead, also prints on A4; customer or merchant copy |
| Quotations | POS → Quotation PDF; `/quotations`; `/api/quotations` | Saved with the stock position at the time of quoting; convert to a sale at quoted prices, or mark declined with a reason; analytics of units quoted vs won, stock-short quotes, decline reasons, by branch and customer type |
| Stock intake | Inventory → Production → Record intake | Produced in-house (PB-…) or bought from a supplier (PO-…); products carry a sourcing and usual supplier |
| Feed flow | Dashboard tiles; Analytics; `/api/inventory/flow` | Units produced, bought, distributed to branches and sold, by product type; feed categories counted separately from chicks, medicines and equipment |
| Till sales by client | Submission detail and submission statement PDF | Currency, client, product, quantity, unit price, total, receipt |

Documents: `docs/BRMS User Manual.docx`, `docs/BRMS Academic Report.docx` (built by `docs/build_*_docx.js` on `docs/docx_helpers.js`), screenshots by `docs/shoot_screens.py`, figures by `docs/make_report_figures.py` and `docs/make_flow_diagrams.py`.

## Layout

```
backend/app
  main.py             FastAPI app, lifespan (tables, optional demo seed, overdue monitor), WebSocket endpoint
  models.py           Branch, User, ExchangeRate, Submission, SubmissionLine, SubmissionRevision, ApiKey,
                      PosTransaction, ImportBatch, AnalyticsSnapshot, AuditLog, Notification, SystemSetting
  schemas.py          Pydantic request/response models
  services.py         configuration (key/value, JSON), FX lookup and conversion, audit(), notify(), publish()
  submission_logic.py build/recompute submissions from lines, POS aggregation, snapshots, references
  analytics.py        statistical engine (forecast, backtest, anomalies, league table, concentration, FX, compliance)
  ai.py               OpenAI client (chat, tool-calling agent loop, JSON extraction) and analyst prompts
  ai_tools.py         tools the assistant may call, scoped to the user, with chart candidates
  scenario.py         what-if simulator on top of the per-branch seasonal forecast, plus presets
  pdf_engine.py       PDF document engine (letterhead, page numbers, KPI grids, tables, matplotlib charts)
  report_kinds.py     report definitions: daily, period, branch, board pack, submission statement, scenario
  tasks.py            overdue monitor and POS auto-close
  seed.py             demo data
  routers/            setup, auth, admin (branches, users, config, organisation, logo, rates, API keys),
                      submissions, pos, dashboard, reports, imports, analytics, ai (chat, summaries,
                      forecast insight, scenarios), activity (audit, notifications)
frontend/src
  app/                setup, login, (app)/dashboard, submissions, submissions/new, submissions/[id], analytics,
                      reports, audit, pos-demo, admin
  components/         Shell (sectioned side nav, header, mascot), Charts, LinesEditor, LiveFeed, NotificationsPanel,
                      Toasts, Letterhead, Markdown, admin/* (Organisation, Branches, Users, Config, Rates, ApiKeys,
                      Imports), assistant/* (Mascot, AssistantPanel, ChatChart, AiSummary, ForecastInsight, ScenarioLab)
  lib/                api.ts (fetch, upload, download), auth.tsx, realtime.tsx (WebSocket + SWR invalidation),
                      pagecontext.tsx (what the assistant knows about the open page), format.ts, types.ts
```

## Production notes

- Use PostgreSQL (`BRMS_DATABASE_URL`) and add Alembic migrations before the schema changes again; the two SQLite-only
  `iif()` expressions (dashboard trend, POS aggregation) should become `case()` for portability.
- Serve both tiers behind HTTPS. The token lives in browser local storage and the WebSocket uses it as a query parameter.
- Outbound calls to OpenAI use the operating-system trust store and retry on transient DNS or proxy faults.
- Email or SMS delivery of overdue reminders is not wired; notifications are in-app. Hook into `services.notify()`.
- Bank-rate capture is manual or by import. The Reserve Bank does not publish a stable machine-readable feed; if one
  becomes available, add a scheduled fetch that calls the same rate-capture logic.
