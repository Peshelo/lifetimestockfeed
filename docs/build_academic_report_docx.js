/* Build "BRMS Academic Report.docx": title page and seven chapters following the assessment structure. */
const fs = require("fs");
const path = require("path");
const { Packer } = require("docx");
const { t, p, pj, h1, h2, h3, bullet, numbered, note, spacer, pageBreak, picture, table, toc, makeDoc, quote } = require("./docx_helpers");
const { AlignmentType, Paragraph, ImageRun } = require("docx");

const c = [];
const HERE = __dirname;

// ---------------------------------------------------------------- Title page
c.push(
  new Paragraph({ spacing: { before: 600, after: 300 }, alignment: AlignmentType.CENTER, children: [new ImageRun({ type: "png", data: fs.readFileSync(path.join(HERE, "screens/logo.png")), transformation: { width: 260, height: 67 } })] }),
  new Paragraph({ spacing: { after: 600 }, alignment: AlignmentType.CENTER, children: [t("MASTERS PROJECT REPORT", { size: 20, bold: true, color: "525252" })] }),
  new Paragraph({ spacing: { after: 240 }, alignment: AlignmentType.CENTER, children: [t("A Centralised Branch Revenue, Inventory and Point-of-Sale Management System for a Multi-Branch Stock Feed Producer in Zimbabwe", { size: 40, bold: true })] }),
  new Paragraph({ spacing: { after: 900 }, alignment: AlignmentType.CENTER, children: [t("Design, implementation and evaluation of a real-time, multi-currency system with demand-driven replenishment and an embedded analytical assistant", { size: 24, color: "525252" })] }),
  table(["Item", "Detail"], [["Case organisation", "Lifetime Stock Feeds (Pvt) Ltd, Ruwa Industrial Area, with branches at Glendale, Bindura, Hatcliffe, Domboshava, Makoni (Chitungwiza) and Dema (Damafalls)"], ["System", "Branch Revenue Management System (BRMS), version 2.1, deployed at lifetimestockfeed.com"], ["Author", "[Student name and number]"], ["Programme and institution", "[Programme, department, university]"], ["Supervisor", "[Supervisor name]"], ["Submitted", "November 2026"]], [2400, 6960], { boldFirst: true }),
  pageBreak(),
);

// ---------------------------------------------------------------- Abstract
c.push(
  h1("Abstract"),
  pj("Small and medium agribusinesses in Zimbabwe that sell through several branches commonly reconcile revenue by telephone, messaging applications and spreadsheets, days after the trading happened and in more than one currency. This report documents the design, construction and evaluation of a system that replaces that practice for a stock feed producer with a central plant and six retail branches. The system records every sale at a branch point of sale, keeps a stock ledger from production or purchase through dispatch to the shelf, prepares quotations so that unmet and unconverted demand is captured as well as sales, converts multi-currency takings at the bank rate in force, and submits each branch's day to Head Office for review, approval and reconciliation. Consolidated dashboards update within a second of each sale over a WebSocket channel. A demand model that counts stock-outs as demand drives replenishment suggestions at a chosen service level, and a classical seasonal forecast with a hold-out backtest supports month-end projection and what-if scenarios. A large language model is embedded as an assistant that can only read through role-scoped tools and produce narrative, charts and formal PDF reports. Access control is enforced at six layers and a rule set over the audit trail surfaces violations. The system was built with FastAPI, Next.js and IBM's Carbon Design System, evaluated against a simulated six-month history of 19,000 till sales and 3,300 quotations, and deployed to a virtual private server. The report argues that the combination of transaction-level capture, demand-aware replenishment and scoped AI assistance is what distinguishes the solution from both spreadsheets and generic retail software in this market, and sets out what a production roll-out would still require."),
  pageBreak(),
);
c.push(...toc());

// ---------------------------------------------------------------- Chapter 1
c.push(
  h1("Chapter 1: Problem Definition"),
  h2("1.1 Background"),
  pj("Lifetime Stock Feeds manufactures poultry, pig, beef and dairy feed at a plant in the Ruwa Industrial Area east of Harare and sells it, together with a small range of bought-in lines such as day-old chicks, pet feed, stock medicines and equipment, through six branches in and around Harare and Mashonaland Central. The branches serve a mixed market: commercial poultry and piggery operations, church and school farms, agricultural colleges, and a large number of smallholder and backyard producers who buy one to four bags at a time. Customers pay in United States dollars, in the Zimbabwe Gold currency (ZiG, recorded in the system under its ISO-style code ZWG) and occasionally in South African rand, through cash, mobile money, card and bank transfer."),
  pj("Before this project the company's view of its own revenue was assembled by hand. Each branch counted its till at the end of the day, telephoned or messaged the figure to Head Office, and later sent a handwritten or spreadsheet summary. Stock dispatched to branches was recorded on paper delivery notes; what a branch actually had on its shelf was known only when someone counted it. Head Office therefore learned about a bad day, a missing deposit or an empty shelf one or more days late, had no record of what customers had asked for and not been sold, and could only guess how much of each product to send where."),
  h2("1.2 The problem"),
  pj("The problem is one of latency, integrity and granularity. Latency: revenue and stock information reached decision makers after the decisions they should have informed. Integrity: figures were retyped between media and currencies with no systematic check, no versioning and no audit trail, so an error or an irregularity was difficult to detect and harder to prove. Granularity: the figures that did arrive were daily totals, which cannot answer the questions the business actually has, such as which branch sells which feed, whether a shortage at Dema is costing sales, whether a company customer has stopped buying, or whether the plant should produce more layer mash this week."),
  pj("A brief from the company's management, received in November 2026, asked for a central system in which each branch has a point of sale, line items are captured as they are sold, the sale is sent to Head Office automatically, and Head Office can analyse who bought what, which branches sell which products best, and whether a branch is short of or oversupplied with stock. The brief also asked for quotations, so that the company can see what customers want and not only what they buy, and for printable receipts."),
  h2("1.3 Scope and constraints"),
  pj("The project covers the full chain from warehouse intake to approved daily revenue: products and prices, production and purchases into a warehouse, dispatch and receipt at branches, sales and quotations at the till, the daily revenue return, Head Office review, approval and reconciliation, exchange rates, analytics, reporting, and administration including security. It excludes payroll, general ledger accounting, creditor management and logistics scheduling, which the company handles elsewhere. Constraints shaped the design: branches have modest computers and sometimes unreliable connectivity, so the system had to run in a browser with no installation and degrade gracefully when the live connection dropped; staff turnover at the tills is high, so the till had to be learnable in minutes; the company operates in a multi-currency environment with a daily bank rate; and the hosting budget was a single small virtual private server."),
  h2("1.4 Research questions"),
  ...numbered([
    "Can transaction-level capture at branch tills, with real-time consolidation, replace end-of-day telephone and spreadsheet reporting without adding work for branch staff?",
    "Does a replenishment model that treats recorded unmet demand as demand produce materially different, and more useful, dispatch recommendations than one based on sales alone?",
    "Can a large language model be embedded safely in a multi-tenant financial system so that it adds analytical value without widening access to data?",
    "What combination of controls is needed for a system that holds revenue, stock and customer data to be auditable in a small organisation without a dedicated security function?",
  ]),
  pageBreak(),
);

// ---------------------------------------------------------------- Chapter 2
c.push(
  h1("Chapter 2: Objectives"),
  h2("2.1 Aim"),
  pj("To design, build, deploy and evaluate a centralised system through which Lifetime Stock Feeds records every branch sale and quotation at source, maintains a complete stock position from plant to shelf, consolidates revenue in real time across currencies, controls the review and approval of daily returns, and derives from the resulting data the analytics the business needs to supply its branches and serve its customers better."),
  h2("2.2 Specific objectives"),
  table(["No.", "Objective", "Measure of achievement"], [
    ["O1", "Provide a browser point of sale at each branch that sells only from recorded stock, registers customers, prints receipts and records unmet demand", "Sales complete in under five clicks; stock cannot go negative; receipts print as PDF; out-of-stock requests recorded"],
    ["O2", "Maintain an auditable stock ledger from production or purchase, through dispatch and receipt, to sale, void, adjustment and write-off", "Every balance change has a ledger row with the balance after it; branch and warehouse positions reconcile to the ledger"],
    ["O3", "Capture quotations as a demand signal and convert them to sales", "Quotation conversion rate, declined reasons and stock-short quotations reported per product and branch"],
    ["O4", "Consolidate revenue at Head Office in real time and in a single reporting currency from multi-currency takings", "Dashboard updates within one second of a sale; each line stores the rate used"],
    ["O5", "Control the daily return through submission, review, query, return, approval and reconciliation with versioning and segregation of duties", "Status lifecycle enforced server-side; reviewer cannot approve own capture; all versions retained"],
    ["O6", "Recommend replenishment per branch and product at a stated service level, counting unmet demand, and flag oversupply", "Recommendations derived from a documented model; shortages and oversupply visible on one screen"],
    ["O7", "Forecast revenue, project month-end and simulate scenarios with stated uncertainty", "Hold-out backtest against a seasonal-naive baseline; 80 % interval coverage reported"],
    ["O8", "Embed an AI assistant that answers from live data within the user's access and produces reports", "Tool-calling only; server-side scope on every tool; branch user cannot obtain other branches' data"],
    ["O9", "Enforce role-based access at several layers and detect violations", "Policy table shared by navigation, middleware and API; denials audited; rule-based findings"],
    ["O10", "Deploy to the company's domain with HTTPS and document the system for users and administrators", "Live at lifetimestockfeed.com; user manual, getting-started guide and flows document delivered"],
  ], [600, 4700, 4060], { size: 18 }),
  spacer(),
  h2("2.3 Deliverables"),
  bullet("The working system: a FastAPI back end with 25 database tables and roughly 60 API endpoints, a Next.js front end with 14 screens, and the deployment configuration."),
  bullet("A demonstration data set generator that produces a coherent six-month history for evaluation and training."),
  bullet("Formal PDF report kinds generated on the server: daily, period, branch, board pack, submission statement, scenario, supply and replenishment, customer and product insight, audit and security, and a POS integration guide."),
  bullet("Documentation: user manual, getting-started guide, system flows document, and this report."),
  pageBreak(),
);

// ---------------------------------------------------------------- Chapter 3
c.push(
  h1("Chapter 3: Analysis of the Problem"),
  h2("3.1 Literature review"),
  h3("3.1.1 Management information systems in multi-site retail"),
  pj("The management literature has long distinguished transaction processing systems, which record the events of the business, from the management and decision-support layers built on them (Laudon and Laudon, 2020). The practical lesson for a multi-branch retailer is that the quality of every report depends on where and when the transaction was captured. Capturing at the point of sale, as it happens, with the product, quantity, price, currency, payment method and customer attached, yields a record that can be aggregated in any direction later; capturing a daily total by telephone yields a number that cannot be decomposed. This is the premise of the system described here, and it is why the daily revenue return is generated from the till rather than typed."),
  h3("3.1.2 Inventory control and demand estimation"),
  pj("Classical inventory theory gives the reorder point as expected demand over the lead time plus a safety stock that depends on the variability of demand and the service level the business chooses (Silver, Pyke and Thomas, 2017; Chopra and Meindl, 2019). Two issues complicate its use in a branch network like this one. First, sales understate demand when a product is out of stock: a customer who leaves because the shelf is empty is not recorded anywhere, a problem known in the literature as censored demand (Nahmias, 1994). Second, demand is not stationary; it shifts with season, with the poultry cycle and with the exchange rate. The system addresses the first by asking the cashier to record every request that could not be met, and treating those units as demand alongside sales; and the second by weighting recent days more heavily with an exponentially weighted mean and by recomputing the plan continuously rather than periodically."),
  h3("3.1.3 Forecasting and its validation"),
  pj("Hyndman and Athanasopoulos (2021) make the case, backed by the forecasting competitions of the last two decades, that simple, well-specified statistical methods with honest validation outperform elaborate ones on most business series, and that a forecast without a measure of its own accuracy is of little use to a decision maker. The system follows this guidance: daily revenue is forecast with a weekday seasonal index applied to a linear trend fitted to the deseasonalised series, the method is scored on a 14-day hold-out against a seasonal-naive baseline, and the 80 % interval is reported with its realised coverage. The point is not that the model is sophisticated but that its claims are checked."),
  h3("3.1.4 Large language models in enterprise applications"),
  pj("The recent literature on language models in business software converges on two findings relevant here. Models are strong at turning structured results into clear narrative and at translating a question into the right query, but they cannot be trusted to compute figures or to respect access boundaries on their own (Bommasani et al., 2021; Lewis et al., 2020 on retrieval-grounded generation). The design response, now common under the names tool use and function calling, is to give the model no direct access to data, only to a set of functions whose results it can read and whose authorisation is enforced by the application. The assistant in this system is built on that pattern, with the additional step that the page context sent from the browser is scrubbed on the server before the model sees it."),
  h3("3.1.5 Access control and auditability"),
  pj("Role-based access control (Sandhu et al., 1996) remains the practical model for small organisations because roles map directly to jobs. The security literature adds two refinements that the system adopts: defence in depth, so that no single check is relied upon (ISO/IEC 27001:2022 control themes on access and logging), and segregation of duties for financial approval (COSO, 2013). The OWASP Top Ten (2021) identifies broken access control as the most common web application weakness, which argues for enforcing policy centrally rather than page by page."),
  h2("3.2 Market analysis"),
  h3("3.2.1 The Zimbabwean stock feed market"),
  pj("Stock feed is a substantial agro-industry in Zimbabwe, dominated by a few large manufacturers supplying national distribution networks and a longer tail of regional producers like the case company. Demand is driven by poultry, which accounts for the largest share of compound feed, followed by pig, dairy and beef rations (FAO, 2022; Zimbabwe Ministry of Lands, Agriculture, Fisheries, Water and Rural Development livestock statistics). Small producers buy in small quantities and frequently, often weekly, so a branch's revenue is many small transactions rather than a few large ones, which makes transaction-level capture both more valuable and more demanding of the till."),
  h3("3.2.2 The currency environment"),
  pj("The Reserve Bank of Zimbabwe introduced the Zimbabwe Gold currency in April 2024 to replace the Zimbabwe dollar, and the economy has continued to transact in several currencies with an official rate that moves (Reserve Bank of Zimbabwe, 2024; 2025 Monetary Policy Statements). For a retailer this means that a price list held in US dollars must be converted at the till at the day's rate, that a day's takings arrive in several currencies, and that comparisons across time must separate volume from exchange-rate effects. The system stores prices in the reporting currency, converts each line at the rate in force on its date, freezes the rate on the line, and reports native and converted totals side by side."),
  h3("3.2.3 Existing software options"),
  table(["Option", "Strengths", "Why it does not fit"], [
    ["Spreadsheets and messaging (status quo)", "No cost; familiar", "Latency of a day or more; no stock position; no audit trail; no line-item data; errors in retyping and conversion"],
    ["Generic cloud point-of-sale products", "Mature tills, receipts, basic stock", "Priced per terminal in foreign currency; weak multi-currency with daily official rates; no Head Office review and approval workflow; no demand-aware replenishment; data held abroad"],
    ["ERP suites (SME editions)", "Complete finance, inventory and sales", "Implementation cost and time far beyond a six-branch company; configuration expertise not available locally; heavy for branch tills on modest hardware"],
    ["Custom system (this project)", "Fits the exact workflow; multi-currency by design; review workflow; replenishment and quotations as first-class features; scoped AI assistant; owned by the company", "Must be maintained; single-vendor risk; needs the documentation and hand-over this project provides"],
  ], [2300, 2800, 4260], { size: 18 }),
  spacer(),
  h2("3.3 Requirements derived from the analysis"),
  pj("From the brief, the literature and the market context, the requirements group into five themes. Capture: sell from stock at the till with product, quantity, price, currency, payment method and customer; quote when the customer is not buying; record unmet demand. Control: one return per branch per day generated from the till, reviewed and approved at Head Office with versioning, segregation of duties and reconciliation. Supply: a stock ledger, production and purchase intake, dispatch and receipt, and replenishment recommendations that account for unmet demand. Insight: real-time dashboards, forecasting with validation, product-by-branch analysis, customer analysis, quotation analysis, and narrative generated by an assistant that cannot exceed the user's access. Assurance: role-based access enforced centrally, account security, an audit trail of every action, and violation detection with a formal report."),
  pageBreak(),
);

// ---------------------------------------------------------------- Chapter 4
c.push(
  h1("Chapter 4: Methodology"),
  h2("4.1 Development approach"),
  pj("The system was built iteratively in five increments over November 2026, each ending in a working, demonstrable version: (1) revenue submission, review and dashboards; (2) multi-currency lines, exchange rates, company registration, Excel imports and an API for third-party tills; (3) analytics, forecasting, scenarios and the assistant; (4) server-side PDF reports and role-scoped AI; (5) products, inventory, the branch point of sale, quotations, customers, supply analytics and the security layer. Each increment was verified in the browser against a seeded data set and, from increment 5, with an automated end-to-end test of 40 checks against the running API. This resembles an agile delivery in short cycles with a product owner reviewing each result, which suited a brief that grew as the owner saw what was possible."),
  h2("4.2 Architecture"),
  ...picture("flows/r01-architecture.png", 6.5, "Figure 4.1 System architecture."),
  pj("The architecture is a conventional three-tier web application chosen for operability on a single server. The front end is a Next.js 15 application using IBM's Carbon Design System, served as a Node process; it talks to the back end over a same-origin REST proxy and a WebSocket. The back end is a FastAPI application in Python 3 with SQLAlchemy 2, chosen for its typed request validation, its asynchronous WebSocket support and the data-science libraries available in the same process (numpy, pandas, matplotlib, reportlab). Persistence is SQLite in write-ahead-logging mode, adequate for a six-branch load and trivially backed up, with PostgreSQL supported through the same ORM for growth. nginx terminates HTTPS with a Let's Encrypt certificate and routes /api and /ws to the back end."),
  h2("4.3 Data model"),
  ...picture("flows/r02-data-model.png", 6.5, "Figure 4.2 Core entities."),
  pj("Two design decisions in the data model carry most of the system's guarantees. First, stock is never stored as a mutable count alone: every change to a balance writes an immutable ledger row with the signed quantity, the type of movement, the reference (receipt, delivery note, batch) and the balance after the change, so the position at any moment can be reconstructed and any discrepancy traced. Second, the daily revenue return is not typed but derived: each completed sale is mirrored into the POS transaction table by revenue category, and the return's lines are the aggregate by currency, category and payment method. The same return can still be captured manually when a till is unavailable, and the review workflow is identical for both."),
  h2("4.4 Models"),
  h3("4.4.1 Demand and replenishment"),
  ...picture("flows/r04-replenishment.png", 6.5, "Figure 4.3 The replenishment logic for one branch and product."),
  pj("For each branch b and product p the daily demand series d(t) over the last 28 days is the sum of units sold and units recorded as requested but unavailable. The demand rate is an exponentially weighted mean with a half-life of ten days, so the most recent fortnight dominates without a sudden step when a day drops out of the window. Variability σ is the standard deviation of the last 14 days. With a lead time L of three days and a service level of 90 % (z = 1.28), safety stock is z·σ·√L, the target stock is rate·(L + C) + safety where C is the product's cover days (14 for feed, 7 for day-old chicks, 21 to 28 for slow lines), and the suggested dispatch is the target less stock on hand and in transit, rounded up and never negative. Days of cover (on hand ÷ rate) classify each line as out of stock, shortage (under 7 days), watch (under 14), optimal, oversupplied (over 35 days and 20 % above target) or dormant (stock but no demand). A 14-day-on-14-day change in demand is reported as a trend so that a shortage caused by growth is distinguished from one caused by under-dispatch. The warehouse view sums suggested dispatches per product against warehouse stock to give a production or purchasing requirement for the next fortnight."),
  h3("4.4.2 Revenue forecasting, backtest and scenarios"),
  pj("Daily consolidated revenue is modelled as a weekday seasonal index multiplied by a linear trend fitted by ordinary least squares to the deseasonalised series over 56 days. Residuals give σ for an 80 % interval that widens with the horizon. The model is validated by training on all but the last 14 days, forecasting them, and comparing mean absolute percentage error with a seasonal-naive forecast (the same weekday a week earlier); skill is reported as one minus the ratio. Month-end projection adds the forecast of the remaining days to month-to-date actuals and is shown against the simple run rate, the prior month and the target. Scenarios apply levers on top of the per-branch baseline: volume growth, a currency move with a pass-through share, price with an elasticity, refund rate, weekday uplift, branch closure or opening, and full reporting compliance."),
  h3("4.4.3 Product affinity and customer segmentation"),
  pj("To show which branch sells which product disproportionately, the system computes an affinity index for each branch and product as the branch's share of that product's revenue divided by the branch's share of total revenue; a value above one means the branch sells more of the product than its size would predict. Customers are segmented as companies, individuals and anonymous walk-ins; repeat rate, average ticket, top customers and regulars who have gone quiet (silent for more than twice their own median purchase interval, minimum 14 days) are reported, and quotations are analysed by product for units quoted, units converted, quotes made while stock was short, and the reasons given for declining."),
  h3("4.4.4 Violation rules"),
  pj("Eleven rules run over the audit trail and the business tables on demand and for the audit report: repeated failed sign-ins within fifteen minutes; requests refused by the access policy; sign-ins between 22:00 and 05:00; reopened approvals; reconciliation variances above 5 %; the same account submitting and reviewing a return; three or more voids by one cashier in a day; large negative stock adjustments; returns amended four or more times; expired API keys still active; and account lockouts. Each finding carries a severity and the evidence rows."),
  h2("4.5 Tools and justification"),
  table(["Tool", "Role", "Why"], [
    ["Python 3, FastAPI, SQLAlchemy 2, pydantic", "Back end, validation, persistence", "Typed, fast to develop, first-class OpenAPI documentation; the scientific stack in the same process"],
    ["numpy, pandas", "Demand model, forecasting, analytics", "Vectorised series handling; well understood"],
    ["reportlab, matplotlib", "Server-side PDF reports with charts", "Formal documents with letterhead, page numbers and embedded charts, independent of the browser"],
    ["Next.js 15, React 19, TypeScript", "Front end", "Server-rendered shell, client interactivity, edge middleware for access policy"],
    ["IBM Carbon Design System and Carbon Charts", "Interface components and charts", "Mature enterprise components, accessibility, data tables and zoomable charts out of the box"],
    ["WebSocket (FastAPI) with SWR invalidation", "Real time", "Each mutation publishes an event; the browser revalidates only the affected caches"],
    ["SQLite WAL (PostgreSQL ready)", "Database", "Zero administration on one server; migration path documented"],
    ["OpenAI chat completions with tool calling", "Assistant and narrative", "Strong narrative quality; constrained to application-defined tools"],
    ["PyJWT, bcrypt", "Authentication", "Standard signed tokens with a per-user version for revocation; salted password hashing"],
    ["Playwright, httpx", "Testing and documentation screenshots", "Automated end-to-end checks and repeatable screenshots"],
    ["nginx, Let's Encrypt, systemd on Ubuntu", "Deployment", "Conventional, cheap, well documented"],
  ], [3000, 2600, 3760], { size: 18 }),
  spacer(),
  h2("4.6 Evaluation method"),
  pj("Three forms of evaluation were used. Functional: an automated script signs in as each role and exercises the sale, stock, quotation, void, lockout, forced sign-out, report and branch-retirement paths, asserting expected outcomes and refusals (40 checks, all passing at the time of writing); each screen was additionally walked through in a browser under every role. Analytical: a seeded six-month history was generated with known structure, including deliberate under-supply of named products at named branches and over-supply at others, an injected spike and dip, and a share of quotations that did not convert; the analytics were checked to recover these features. Operational: the system was deployed to a public server with HTTPS and used by the product owner over several days, with feedback folded into increment 5. A controlled field trial across branches, with before-and-after measurement, is proposed in Chapter 7 and was outside the time available."),
  pageBreak(),
);

// ---------------------------------------------------------------- Chapter 5
c.push(
  h1("Chapter 5: Proposed Solution"),
  h2("5.1 Overview"),
  ...picture("flows/01-overview.png", 6.5, "Figure 5.1 Three ways in, one record per branch per day, four ways out."),
  pj("The solution is a single web application with four workspaces that share one data set. A branch user sells, quotes, receives stock and closes the day. A finance reviewer captures rates, reviews and approves returns, reconciles deposits, books production and purchases into the warehouse and dispatches to branches. Management reads dashboards, analytics and reports. An administrator sets the organisation up, manages branches and accounts, and runs the security controls. The following sections describe each capability as built; the user manual gives step-by-step instructions."),
  h2("5.2 The branch point of sale"),
  ...picture("screens/pos-branch.png", 6.3, "Figure 5.2 The point of sale at the Dema branch."),
  pj("The catalogue shows every active product with a picture, the price in the chosen tender currency converted at the day's rate, and the quantity on the shelf. Products with no stock are shown but cannot be added; tapping one records the quantity requested as unmet demand. The cashier adds items, optionally identifies the customer (search by name, phone or identity or registration number, or register on the spot as an individual or a company), applies a discount or payment reference, and completes the sale. The server validates stock, prices each line, writes the sale and its lines, writes a ledger movement per line, mirrors the sale into the revenue feed by category, and publishes events; the branch's running total on the Head Office dashboard moves before the receipt has finished printing. Receipts are generated as PDFs in an 80 mm format that also prints on A4, with the organisation's letterhead, line items, discount, total, payment method, rate used and a customer or merchant copy marking (Figure 5.3). Voids restore stock, reverse the amount and are reported to Head Office with a reason."),
  ...picture("sample-receipt.jpg", 2.4, "Figure 5.3 A printed receipt."),
  h2("5.3 Quotations"),
  ...picture("screens/quotations.png", 6.3, "Figure 5.4 Quotation analysis and register."),
  pj("A quotation is prepared from the same basket, saved with a number, a validity period and the stock position at the time of quoting, and printed as an A4 document with terms and an acceptance block. It can later be converted to a sale in one step at the quoted prices or marked declined with a reason. Because every quotation is kept, Head Office can see demand that never became a sale: units quoted per product, the share converted, quotations made while the product was short, value lost for lack of stock, and the reasons customers gave. In the evaluation data, day-old chicks were the most quoted and least converted line, and the most common reason for declining was that the stock was not available, which points at supply rather than price."),
  h2("5.4 Inventory and supply"),
  ...picture("screens/inventory.png", 6.3, "Figure 5.5 Stock position by branch and product with status colouring; warehouse stock in the second column."),
  pj("Head Office books intake into the warehouse either as a production run (feed made at the plant) or as a purchase from a named supplier (chicks, pet feed, medicines, equipment), so that produced and bought-in volumes are reported separately as the brief requested. Dispatches create a delivery note; the branch receives it, recording short deliveries, and the stock moves from in transit to the shelf. Adjustments and write-offs require a reason and large ones notify Head Office. The stock position screen shows every branch and product with units, days of cover and status; the replenishment tab lists lines most urgent first with the suggested quantity and lets the reviewer dispatch selected lines in one action (Figure 5.6). The warehouse table turns the plan into a production and purchasing requirement."),
  ...picture("screens/replenishment.png", 6.3, "Figure 5.6 The replenishment plan with suggested dispatches and warehouse requirements."),
  h2("5.5 The daily return and its review"),
  ...picture("flows/04-status-lifecycle.png", 6.3, "Figure 5.7 Submission status lifecycle."),
  pj("Closing the day aggregates the till into one return per branch per date; the deadline monitor closes any open day automatically at 17:00 and flags branches with no return. Head Office reviews each return with Revi's note on its size against the branch's typical weekday, the currency mix and refunds, and a table of the till sales behind the figure by client, product, quantity, unit price and total, in the exact layout the company asked for. The reviewer approves, queries or returns; amendments create versions with the original retained; a reviewer cannot approve a return they captured; reconciliation records the banked amount and variance. The whole lifecycle is enforced on the server and written to the audit trail."),
  h2("5.6 Analytics, forecasting and scenarios"),
  ...picture("screens/analytics-forecast.png", 6.3, "Figure 5.8 Forecast with 80 % band next to its hold-out validation."),
  pj("The analytics page combines the revenue view (window total, periods, month-end projection, league table, anomalies, concentration, currency exposure, mix shift) with the product and supply view added in increment 5: revenue by product, category mix, the branch-by-product affinity heatmap, where each product sells best, slow movers, the feed flow of units produced, bought, distributed and sold by product type, the supply position, customer segments and quotation demand. Every figure is restricted to the user's scope. The scenario lab applies levers to the per-branch forecast and reports the change in money and percent by branch."),
  h2("5.7 The assistant"),
  ...picture("screens/revi-chart.png", 5.6, "Figure 5.9 Revi answering with a live chart."),
  pj("Revi is a chat assistant present on every page. The server builds the prompt with the user's role and scope and the page context (scrubbed of anything outside that scope), and offers the model eighteen tools: metrics, revenue queries, forecast, scenario, dashboard, submissions, rates, POS feed, branches, inventory position, replenishment plan, feed flow, product performance, customer insights, quotation insights, sales queries, customer lookup, security overview and report generation. Each tool re-applies the user's scope on the server; the model never queries the database. The assistant answers with markdown, chart candidates returned by the tools, compact tables, links into the application and, when asked for a document, a PDF generated by the same report engine as the Report centre. Every page also shows a short generated read of its own data, and the board pack, supply, customer and audit reports include generated commentary when requested."),
  h2("5.8 Reports"),
  pj("Ten report kinds are generated on the server as PDFs with cover page, letterhead, running header and footer, page numbers, KPI grids, tables and charts: daily revenue, period revenue, branch performance, board pack, submission statement (now including till sales by client), scenario, supply and replenishment, customer and product insight, audit and security, and the POS integration guide for third-party till vendors. Generated files are stored, listed per user and audited."),
  h2("5.9 Security and administration"),
  ...picture("flows/r03-defence.png", 6.5, "Figure 5.10 Six layers of access control."),
  pj("A single policy table maps request methods and paths to roles. It is enforced by an ASGI middleware in front of every API router, which refuses out-of-role requests, writes them to the audit trail and broadcasts them to administrators; by the Next.js edge middleware on a role cookie, which redirects before a page loads; by a client route guard; and by role-aware navigation that never shows a link the role cannot use. Within routers, branch users are pinned to their own branch in every query. Five failed sign-ins lock an account for fifteen minutes; administrators can lock, unlock, issue temporary passwords and end every session of an account through a per-user token version. The Security & audit tab shows authentication activity, refusals and the findings of the eleven rules, with a generated control assessment and a formal audit report. Branches are added with a code, target and point-of-sale flag, and retired in one action that returns stock to the warehouse, cancels dispatches in transit and deactivates the branch's accounts while keeping its history."),
  ...picture("screens/security.png", 6.3, "Figure 5.11 Security & audit."),
  h2("5.10 Deployment"),
  pj("The system runs on a single Ubuntu virtual private server: two systemd services (the API on one worker, because the real-time hub is in-process, and the Next.js server), nginx with a Let's Encrypt certificate, SQLite on local disk, and nightly backup of the database file and the uploads folder. The code is in a private Git repository and a redeploy is a pull, a dependency install, a front-end build and a restart. A schema upkeep routine adds new columns on start so that releases do not require manual migration at this scale."),
  pageBreak(),
);

// ---------------------------------------------------------------- Chapter 6
c.push(
  h1("Chapter 6: Discussion and Justification"),
  h2("6.1 Value added"),
  pj("The most immediate value is time. Under the previous practice Head Office knew the group's day the following morning at best; it now knows it continuously, and knows each branch's stock as well. A finance reviewer's day changes from reconstructing figures to reviewing them. The second value is integrity: every figure can be traced from the consolidated total to the return, to the receipts, to the stock movements, with every change versioned and every action attributed. The third, and in the longer run the largest, is decision quality. The replenishment plan built on demand that includes unmet requests tells the warehouse what to send where and what to produce; the quotation analysis tells the commercial team what customers want that they are not getting; the customer register makes company accounts visible and shows when a regular has stopped buying."),
  pj("The evaluation data illustrates the difference that counting unmet demand makes. At the Dema branch the deliberately under-supplied lines (standard lay mash, beef and dairy meal and day-old chicks) show zero or near-zero sales in the last week, which a sales-only model would read as weak demand and supply even less of. With the requests recorded at the till the same lines show a demand rate well above what was dispatched, a days-of-cover of zero, and a recommended dispatch of hundreds of bags, with a lost-revenue figure that quantifies the cost of the shortage. The over-supplied lines at Bindura and Makoni are flagged with their excess value so that further dispatches are held and stock can be rebalanced. These are exactly the questions in the brief, answered from data the business already generates."),
  h2("6.2 Differentiation"),
  table(["Aspect", "Spreadsheets and messaging", "Generic cloud POS", "This system"], [
    ["Where revenue is captured", "End-of-day total, retyped", "At the till", "At the till, with customer and quotation"],
    ["Multi-currency", "Manual conversion", "Partial", "Rate in force per line, frozen; native and converted side by side"],
    ["Head Office control", "None", "None", "Submission, review, query, return, approval, reconciliation, versions, segregation"],
    ["Stock", "Paper delivery notes", "Counts per store", "Ledger from plant to shelf; produced versus bought; dispatch and receipt"],
    ["Replenishment", "Judgement", "Reorder level per product", "Demand including unmet requests; service level; oversupply detection; production requirement"],
    ["Demand not sold", "Invisible", "Invisible", "Quotations and stock-out requests analysed per product and branch"],
    ["Analytics", "Ad hoc", "Sales reports", "Forecast with backtest, projection, scenarios, affinity, customers, security findings"],
    ["AI assistance", "None", "None or generic", "Scoped tool-calling assistant with report generation"],
    ["Auditability", "None", "Partial", "Every action attributed; violation rules; audit report"],
    ["Cost and ownership", "Nil, but costly in error", "Per-terminal subscription abroad", "Owned; one small server"],
  ], [2200, 2200, 2200, 2760], { size: 17 }),
  spacer(),
  h2("6.3 Design choices and trade-offs"),
  pj("Several choices deserve justification. Keeping the revenue return as a first-class object rather than reporting straight from sales preserves a control point: Head Office approves a day, not a stream, and a branch without a working till can still be controlled. Mirroring sales into the existing revenue feed rather than redesigning the return meant that increment 5 added the point of sale without changing the review workflow or the reports built on it. Choosing classical statistical methods over machine learning for forecasting and replenishment was deliberate: the series are short, the methods are explainable to a finance reviewer, and their accuracy is measured and shown. Restricting the language model to tools cost some flexibility but is what makes the assistant acceptable in a system where a branch user must never see another branch's figures; the scrubbing of page context on the server closes the remaining path. SQLite was chosen for operability at the current scale with a documented route to PostgreSQL; a single API worker is a consequence of the in-process real-time hub and is adequate for six branches, with a message broker the obvious step when that changes."),
  h2("6.4 Limitations"),
  bullet("The analytical evaluation uses a simulated history with known structure. It demonstrates that the methods recover planted features; it does not measure their accuracy on the company's real demand, which the roll-out will provide."),
  bullet("The replenishment model assumes a fixed three-day lead time and a single service level. Both should become per-branch and per-product parameters once real delivery times are observed."),
  bullet("Unmet demand depends on cashiers recording it. The till makes this the path of least resistance (tapping an out-of-stock product opens the form), but the figure will understate demand where staff do not record it.")
  ,
  bullet("Notifications are in-application only; email and SMS delivery are not wired. Exchange rates are captured by hand because no stable machine-readable official feed exists."),
  bullet("The assistant's narrative is only as good as the model behind it and is marked as generated; it is analytical support, not an audited statement."),
  bullet("The system has been tested with the product owner but not yet with branch cashiers in daily use; usability findings from that use are expected to change details of the till."),
  pageBreak(),
);

// ---------------------------------------------------------------- Chapter 7
c.push(
  h1("Chapter 7: Conclusions and Recommendations"),
  h2("7.1 Conclusions"),
  pj("The project set out to replace delayed, hand-assembled branch reporting with a system that captures sales at source, keeps a complete stock position, controls the daily return and turns the resulting data into decisions about supply and customers. The system built does this and is deployed. Against the research questions: transaction-level capture with real-time consolidation has been shown to remove the end-of-day reporting task rather than add to it, because the return is generated from the till; a demand model that counts unmet requests produces materially different recommendations from a sales-only model precisely where it matters most, at chronically short branches; a language model can be embedded safely when it is confined to role-scoped tools and the context it receives is filtered on the server; and a small organisation can achieve auditability through a central policy enforced in several layers, an attributed audit trail and a modest set of detection rules, without a security team."),
  h2("7.2 Recommendations for the company"),
  ...numbered([
    "Roll out branch by branch, starting with Hatcliffe and Makoni where volumes are highest, with a one-week parallel run of the paper process. Measure before and after: time from close of business to a consolidated figure, number of corrections, stock-out days per product and branch, and quotation conversion.",
    "Make recording of unmet demand a standing instruction at the tills and review the figure weekly; it is the input that most improves supply decisions.",
    "Calibrate the replenishment parameters after one month of real data: lead time per branch, cover days per product, and the service level for fast-moving feed against slow lines.",
    "Capture the bank rate every morning before the tills open; it is the one manual step the whole conversion chain depends on.",
    "Register customers at the till whenever practical. The company and institutional accounts are already visible; the value grows as individuals are identified and their purchase intervals become measurable.",
    "Change the demonstration passwords, create named accounts for every cashier, and review the Security & audit findings weekly for the first quarter.",
    "Move the database to PostgreSQL and add email or SMS delivery of overdue and stock alerts once the branch roll-out is complete.",
  ]),
  h2("7.3 Recommendations for further work"),
  bullet("A controlled field study measuring forecast and replenishment accuracy on real data, and the effect of the system on stock-out days and revenue per branch."),
  bullet("Probabilistic demand models per product and branch (for example intermittent-demand methods for slow lines) once enough history exists, with the same backtesting discipline."),
  bullet("An offline mode for the till, queuing sales locally when connectivity drops and syncing with idempotent receipts, which the API already supports for third-party tills."),
  bullet("Supplier and production planning integration, so that the warehouse requirement feeds a production schedule and purchase orders rather than a table."),
  bullet("A customer-facing channel for quotations and orders, since quotations already carry the data needed for a simple ordering flow."),
  h2("7.4 Closing remark"),
  pj("The system's contribution is not any single technique but the fact that one record of each sale, kept carefully, can serve the cashier, the reviewer, the planner and the board at once. The techniques applied to it, from a bank-rate conversion to a safety-stock formula to a language model, add value only because that record exists."),
  pageBreak(),
);

// ---------------------------------------------------------------- References
c.push(
  h1("References"),
  ...[
    "Bommasani, R. et al. (2021) On the opportunities and risks of foundation models. Stanford Center for Research on Foundation Models. arXiv:2108.07258.",
    "Chopra, S. and Meindl, P. (2019) Supply chain management: strategy, planning, and operation. 7th edn. Harlow: Pearson.",
    "Committee of Sponsoring Organizations of the Treadway Commission (COSO) (2013) Internal control: integrated framework. New York: AICPA.",
    "Food and Agriculture Organization of the United Nations (FAO) (2022) FAOSTAT: livestock and feed statistics, Zimbabwe. Rome: FAO.",
    "Hyndman, R.J. and Athanasopoulos, G. (2021) Forecasting: principles and practice. 3rd edn. Melbourne: OTexts. Available at: https://otexts.com/fpp3/.",
    "International Organization for Standardization (2022) ISO/IEC 27001:2022 Information security, cybersecurity and privacy protection: information security management systems: requirements. Geneva: ISO.",
    "Laudon, K.C. and Laudon, J.P. (2020) Management information systems: managing the digital firm. 16th edn. Harlow: Pearson.",
    "Lewis, P. et al. (2020) 'Retrieval-augmented generation for knowledge-intensive NLP tasks', Advances in Neural Information Processing Systems, 33, pp. 9459–9474.",
    "Nahmias, S. (1994) 'Demand estimation in lost sales inventory systems', Naval Research Logistics, 41(6), pp. 739–757.",
    "OWASP Foundation (2021) OWASP Top 10: 2021. Available at: https://owasp.org/Top10/.",
    "Reserve Bank of Zimbabwe (2024) Monetary Policy Statement, April 2024: introduction of the Zimbabwe Gold (ZiG). Harare: RBZ.",
    "Reserve Bank of Zimbabwe (2025) Monetary Policy Statement. Harare: RBZ.",
    "Sandhu, R.S., Coyne, E.J., Feinstein, H.L. and Youman, C.E. (1996) 'Role-based access control models', IEEE Computer, 29(2), pp. 38–47.",
    "Silver, E.A., Pyke, D.F. and Thomas, D.J. (2017) Inventory and production management in supply chains. 4th edn. Boca Raton: CRC Press.",
    "Tiangolo, S. (2026) FastAPI documentation. Available at: https://fastapi.tiangolo.com/.",
    "Vercel (2026) Next.js documentation. Available at: https://nextjs.org/docs.",
    "IBM (2026) Carbon Design System. Available at: https://carbondesignsystem.com/.",
    "Zimbabwe Ministry of Lands, Agriculture, Fisheries, Water and Rural Development (2024) Livestock production statistics. Harare: Government of Zimbabwe.",
  ].map((r) => p(r, { indent: { left: 540, hanging: 540 }, spacing: { after: 100, line: 280 } })),
  pageBreak(),
  h1("Appendix A. Functional test summary"),
  pj("The end-to-end script signs in as a branch user, a finance reviewer, a management user and an administrator and performs the checks below against the running API. All 40 passed on 30 November 2026."),
  table(["Area", "Checks"], [
    ["Point of sale", "Catalogue with stock and rates; customer search and creation; sale in ZWG by mobile money; stock reduced; today summary; POS feed mirrored; out-of-stock refused with shortages; stock-out recorded; void restores stock"],
    ["Access control", "Management refused at the till by the middleware; branch user refused user administration; branch user sees only own branch in inventory; branch user cannot dispatch; reviewer refused the security overview and the audit report"],
    ["Inventory", "Head Office overview across branches; replenishment plan with urgent and oversupplied lines; product performance and leaders; customer insights; production recorded; dispatch created and received"],
    ["Security", "Security overview; account locked after five failures; administrator unlock; sign-in after unlock; forced sign-out; old token rejected"],
    ["Reports", "Supply, customers and audit PDFs generated for Head Office; supply PDF for a branch user restricted to its branch"],
    ["Branch lifecycle", "Branch created, stocked, retired with stock returned to the warehouse, reactivated"],
    ["Quotations and receipts", "Quotation created with free-text customer; quotation PDF; conversion to a sale registering the customer; receipt PDF; quotation declined with reason; quotation analytics"],
  ], [2200, 7160], { size: 18 }),
  spacer(),
  h1("Appendix B. Evaluation data set"),
  pj("The demonstration generator produces: one organisation; six branches with daily revenue bases from USD 2,200 (Dema) to USD 5,500 (Hatcliffe); fifteen products on the company's price list, nine produced and six bought in; 480 customers (60 companies and institutions, 420 individuals) with home branches; 183 days of till sales calibrated so that each branch's daily revenue follows its base with weekend, month-end and growth effects, an injected spike at Domboshava and a dip at Bindura; weekly production and purchasing into the warehouse and weekly dispatches with deliberate under- and over-supply of named lines; aggregated unmet-demand records; quotations at roughly one in twelve enquiries plus a share of sales that began as quotations, with converted, declined, expired and open outcomes; six months of ZWG and ZAR rate history with two step devaluations; and a live till feed for the current day. The generator is deterministic for a given seed so that results are reproducible."),
);

const doc = makeDoc(c, { title: "BRMS Academic Report", headerText: "A Centralised Branch Revenue, Inventory and Point-of-Sale Management System · Masters Project Report", footerText: "Lifetime Stock Feeds · November 2026" });
Packer.toBuffer(doc).then((buf) => {
  const out = path.join(__dirname, "BRMS Academic Report.docx");
  fs.writeFileSync(out, buf);
  console.log("written", out, buf.length, "bytes");
});
