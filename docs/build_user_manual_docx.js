/* Build "BRMS User Manual.docx": task-based instructions for every role, with screenshots. */
const fs = require("fs");
const path = require("path");
const { Packer } = require("docx");
const { t, p, h1, h2, h3, bullet, numbered, note, code, spacer, pageBreak, picture, table, cover, toc, makeDoc } = require("./docx_helpers");

const SITE = "https://lifetimestockfeed.com";
const c = [];

c.push(...cover({
  eyebrow: "LIFETIME STOCK FEEDS · BRANCH REVENUE MANAGEMENT SYSTEM",
  title: "User Manual",
  subtitle: "How to sell, stock, submit, review, analyse and administer, step by step",
  meta: [["System", "Centralised Branch Revenue Management System, version 2.1"], ["Web address", SITE], ["Audience", "Branch cashiers and managers, Head Office finance, management, administrators"], ["Date", "30 November 2026"], ["Companion documents", "Getting Started Guide · System Flows · Academic Report"]],
  footnote: "Screens show the demonstration data set. Names, branches and figures in your installation will differ.",
}));
c.push(...toc());

// 1 About
c.push(
  h1("1. About this manual"),
  p("This manual explains how to use the Branch Revenue Management System day to day. It is organised by role: find your role in the contents and work through the tasks in the order you meet them. Head Office readers should also read the branch chapter, because every figure they review starts at a branch till."),
  p([t("Conventions. ", { bold: true }), t("Names of screens, buttons and menu items are written in bold, for example "), t("Point of sale", { bold: true }), t(". Steps are numbered. Tips and warnings appear in shaded boxes. Where the system shows a figure, the manual uses the reporting currency, United States dollars, unless it says otherwise.")]),
  h2("1.1 What the system does, in one paragraph"),
  p("Lifetime Stock Feeds produces feed at its Ruwa plant and buys in a few lines for resale, keeps the finished goods in the Head Office warehouse, dispatches them to six branches, and sells them to farmers, companies and walk-in customers at the branch tills. The system records each of those steps: production and purchases into the warehouse, dispatches to branches, sales and quotations at the tills, the daily revenue return each branch submits, Head Office review and approval, exchange rates, and the analytics that tell Head Office which branch needs which product and what customers are asking for. Everything updates in real time, every action is in the audit trail, and an assistant called Revi can answer questions about any of it."),
  h2("1.2 Roles at a glance"),
  table(["Role", "Who", "Main screens"], [
    ["Branch user", "Cashier, tailor at the till, branch manager", "Overview, Point of sale, Quotations, Stock & deliveries, Customers, Submit revenue, My submissions"],
    ["Finance reviewer", "Head Office finance officer", "Dashboard, Submissions, Inventory & supply, Quotations, Customers, Point of sale (as any branch), Analytics, Reports, Audit trail"],
    ["Management", "Directors and executives (read-only)", "Dashboard, Submissions, Inventory & supply, Quotations, Customers, Analytics, Reports, Audit trail"],
    ["Administrator", "System owner", "Everything above plus Administration and Security & audit"],
  ], [1800, 2800, 4760], { boldFirst: true }),
  spacer(),
  note("The menu only shows what your role may open. If a link described here is missing from your menu, your account does not have that role; ask the administrator rather than trying the address directly, because the system refuses and records such attempts."),
  pageBreak(),
);

// 2 Signing in
c.push(
  h1("2. Signing in and finding your way"),
  ...numbered([
    `Open ${SITE} in Chrome, Edge, Firefox or Safari.`,
    "Type your username and password and press Sign in. Five wrong passwords in a row lock the account for 15 minutes.",
    "On your first sign-in you must choose a new password of at least eight characters.",
    "You land on the screen for your role. The left menu lists your screens; the top-right icons open Revi, your notifications and your account menu (with Sign out).",
  ]),
  ...picture("screens/live-login.png", 5.4, "Figure 2.1 The sign-in page."),
  h2("2.1 The screen layout"),
  bullet([t("Left menu. ", { bold: true }), t("Grouped by purpose. The highlighted item is where you are.")]),
  bullet([t("Live indicator. ", { bold: true }), t("Green means the screen receives updates as they happen; if it turns grey, reload the page.")]),
  bullet([t("Notifications bell. ", { bold: true }), t("Queries, approvals, deliveries, stock alerts and security notices. Click one to open the item it refers to.")]),
  bullet([t("Revi. ", { bold: true }), t("The robot in the bottom-right corner. Every page also shows a short read from Revi near the top.")]),
  bullet([t("Page header buttons. ", { bold: true }), t("Printable PDFs and the most common actions for the page are always at the top right.")]),
  h2("2.2 If you are locked out or forget your password"),
  p("Ask your administrator. They can unlock the account, issue a temporary password that you change at the next sign-in, or sign you out of every device. You cannot reset a password yourself from the sign-in page."),
  pageBreak(),
);

// 3 Branch user
c.push(
  h1("3. Branch users: selling, stock and the daily return"),
  p("A branch user's day has four parts: sell at the till (and quote when a customer is not buying yet), keep the shelf stocked (receive deliveries, record what you could not sell), close the day so Head Office receives the revenue return, and answer any query Head Office raises."),
  ...picture("screens/branch-workspace.png", 5.6, "Figure 3.1 The branch overview: today's takings against target, the task list, and Revi's read of the day."),
  h2("3.1 Your overview"),
  p("Open Overview to see today's amount against target, the deadline, and a task list. Tasks appear automatically: close the day, answer a query, receive a delivery, products out of stock. Work the list from the top; red items are urgent."),

  h2("3.2 Selling at the point of sale"),
  ...picture("screens/pos-branch.png", 6.3, "Figure 3.2 The point of sale: catalogue with stock badges on the left, the current sale on the right."),
  ...numbered([
    [t("Open "), t("Point of sale", { bold: true }), t(". The catalogue shows every product with a picture, the price in the tender currency and how many are on the shelf. Use the search box or the category chips to find a product quickly.")],
    [t("Choose the "), t("Tender currency", { bold: true }), t(" (USD, ZWG or ZAR) and the "), t("Payment method", { bold: true }), t(". Prices convert automatically at today's bank rate.")],
    "Tap each product the customer is buying. Tap again to add another unit, or type the quantity in the cart. You cannot sell more than is on the shelf.",
    [t("To record who is buying, switch "), t("Customer", { bold: true }), t(" to Record customer, search by name, phone or ID, and select. If the customer is new, type their name, phone and whether they are an individual or a company; the sale registers them.")],
    "Enter a discount or payment reference if there is one, and a note if the sale is unusual.",
    [t("Press "), t("Complete sale", { bold: true }), t(". The receipt appears on the right. Press "), t("Print receipt (PDF)", { bold: true }), t(" to open a printable receipt; it is sized for an 80 mm till printer and also prints on A4.")],
  ]),
  note("Every completed sale reaches Head Office within a second: the dashboard, the day's revenue total and the stock position all move. There is nothing to send at the end of the day except the day close described below."),
  ...picture("sample-receipt.jpg", 2.4, "Figure 3.3 A printed receipt."),
  h3("When a product is out of stock"),
  p("Out-of-stock products are shown greyed with an Out of stock badge. Tapping one does not add it to the sale; instead it opens a short form to record how many the customer wanted. Record it every time. Head Office sees these requests as unmet demand and uses them to decide what to send you, and the lost sale counts in your branch's case for more stock."),
  h3("Voiding a sale"),
  p("If a sale was rung up wrongly, press Void last sale (or the undo icon next to the sale in today's list), give a reason, and confirm. The stock returns to the shelf and the amount is removed from today's revenue. Only today's sales can be voided at the branch; for older receipts ask Head Office. Voids are reviewed, so always give the real reason."),

  h2("3.3 Quotations: when the customer is not buying yet"),
  p("Many farmers ask for a price before they buy. A quotation records what they asked for, gives them a professional document to take away, and lets you complete the sale later in one step. Quotations are also how Head Office learns what customers want that they are not buying."),
  ...numbered([
    "Build the basket at the point of sale exactly as for a sale.",
    "If the customer is registered, select them; otherwise type their name and phone in the Quote for fields under the buttons.",
    [t("Press "), t("Quotation PDF", { bold: true }), t(". The quotation is saved with a number such as Q-DEM-261130-002, valid for seven days, and the PDF opens for printing or sending by WhatsApp.")],
    [t("When the customer returns, open "), t("Quotations", { bold: true }), t(", find the quote and press "), t("Convert to sale", { bold: true }), t(". Choose the payment method; the quoted prices are honoured and stock is deducted.")],
    [t("If the customer decides not to buy, press "), t("Declined", { bold: true }), t(" and choose the reason: price too high, found cheaper elsewhere, needed stock we did not have, will buy next month, wanted credit terms, transport.")],
  ]),
  ...picture("sample-quotation.jpg", 4.6, "Figure 3.4 A quotation document."),
  ...picture("screens/quotations.png", 6.3, "Figure 3.5 The Quotations screen: what customers asked for, conversion, and the register of quotes with convert and decline actions."),
  note("A quotation never reserves stock. If a quoted product has sold out by the time the customer returns, the conversion is refused; ring up what you can at the till and record the rest as an out-of-stock request."),

  h2("3.4 Stock and deliveries"),
  ...picture("screens/branch-stock.png", 6.3, "Figure 3.6 Stock & deliveries: what is on the shelf, days of cover, and the status of every line."),
  h3("Receiving a delivery from Head Office"),
  ...numbered([
    [t("When a truck is dispatched you receive a notification and a task. Open "), t("Stock & deliveries", { bold: true }), t(" and the "), t("Deliveries", { bold: true }), t(" tab.")],
    "Find the delivery note (DN-…) marked In transit and press Receive.",
    "Check each line against what arrived. Leave the quantity blank if it matches; type the actual number if the delivery is short.",
    [t("Press "), t("Receive into stock", { bold: true }), t(". The products appear on the shelf immediately and Head Office is told; any shortfall stays on the warehouse balance for Head Office to follow up.")],
  ]),
  h3("Stock counts and write-offs"),
  p("After a stock count, or when bags are torn or feed is spoilt, open My stock, press Adjust on the product, enter the change (plus for found, minus for missing) or tick Write-off, and give a reason. Large changes are reported to Head Office automatically."),
  h3("Reading the status column"),
  table(["Status", "Meaning", "What to do"], [
    ["Out of stock", "Nothing on the shelf and customers are asking", "Record every request at the till; Head Office sees it immediately"],
    ["Shortage", "Less than 7 days of cover at your recent demand", "Expect a dispatch; ask Revi or Head Office if none is in transit"],
    ["Watch", "Less than 14 days of cover", "No action; it is on Head Office's list"],
    ["Optimal", "Between 14 and 35 days of cover", "None"],
    ["Oversupplied", "More than 35 days of cover", "Sell down; Head Office holds further dispatches"],
    ["Dormant", "Stock on the shelf but nothing sold in 28 days", "Tell Head Office; it may be moved to another branch"],
  ], [1700, 3800, 3860], { boldFirst: true }),
  spacer(),

  h2("3.5 Closing the day and submitting revenue"),
  p("Because every sale is already in the system, the daily revenue return is one click."),
  ...numbered([
    [t("At close of business open "), t("Point of sale", { bold: true }), t(" and press "), t("Close the day and submit revenue", { bold: true }), t(" (also available from the Overview task list).")],
    "The system adds up the day's sales by currency, product category and payment method, converts them at the day's bank rates, and creates the return with a reference such as REV-20261130-DEM-0180.",
    "Head Office is notified and the return shows as Awaiting review under My submissions.",
  ]),
  note("If you forget, the system closes the day for you at the 17:00 deadline from the sales already recorded. Sales rung up after that fall on the next day."),
  h3("Submitting manually"),
  p("If the till was down and sales were written by hand, use Submit revenue. Enter one line per currency, category and payment method (gross, refunds, number of transactions), the customers served, staff on duty, trading hours and the till or deposit reference, then press Submit. The system refuses a second return for the same day; amend the existing one instead."),
  ...picture("screens/submission-form.png", 5.6, "Figure 3.7 The manual revenue form, used only when the till could not be used."),

  h2("3.6 Queries from Head Office"),
  ...picture("screens/submission-detail.png", 5.6, "Figure 3.8 A queried return: the question from Head Office, the Respond and Amend buttons, and the till sales behind the figure."),
  ...numbered([
    "A query appears as a red task on your Overview and as a notification. Open the return.",
    [t("Read the question in the yellow banner. If the figures are right, press "), t("Respond", { bold: true }), t(" and explain. If a figure is wrong, press "), t("Amend", { bold: true }), t(", correct the lines and give the reason.")],
    "Either way the return goes back to Head Office. The original version is kept; you can see every version at the bottom of the page.",
  ]),
  p("The Till sales by client table on the return lists every receipt behind the day's figure: currency, client, type of feed, number, unit price and total. Head Office uses it to verify the return, and you can reprint any receipt from it."),

  h2("3.7 Your customers, analytics and reports"),
  bullet([t("Customers ", { bold: true }), t("lists everyone registered at any branch with their purchase history. Use it to look up a regular, update a phone number, or see what a company usually buys before they arrive.")]),
  bullet([t("Analytics ", { bold: true }), t("shows your branch's trend, forecast, weekday pattern, product mix, supply position and customers. Everything is restricted to your branch.")]),
  bullet([t("Reports ", { bold: true }), t("produces your branch report, the daily report, a submission statement, the supply report and the customer report as PDFs.")]),
  bullet([t("Revi ", { bold: true }), t("answers questions such as \"What am I about to run out of?\", \"What should I ask Head Office for?\" and \"Who are my regular company customers?\".")]),
  pageBreak(),
);

// 4 Finance
c.push(
  h1("4. Head Office finance: control, supply and reports"),
  p("The finance reviewer owns three things: the integrity of the revenue figures, the exchange rates the whole system converts with, and the flow of stock from the warehouse to the branches."),
  ...picture("screens/hq-dashboard.png", 6.3, "Figure 4.1 The revenue control dashboard, with the feed flow tiles: produced, bought in, distributed, sold."),
  h2("4.1 Start of day"),
  ...numbered([
    [t("Capture today's bank rates: "), t("Administration", { bold: true }), t(" is for administrators, but reviewers reach "), t("Exchange rates", { bold: true }), t(" directly from the dashboard rate chips or from Revi. Enter the rate per US dollar for ZWG and ZAR with its source.")],
    "Read the dashboard: total received, approved, branches reporting, overdue, POS live, and the feed tiles showing units produced, bought in, distributed and sold this month.",
    "Check the notifications: unmet demand, deliveries received, voided sales, account lockouts.",
  ]),
  h2("4.2 Reviewing returns"),
  ...numbered([
    [t("Open "), t("Submissions", { bold: true }), t(" and filter on Awaiting review, or click a branch on the dashboard.")],
    "Read the return: the lines, Revi's review note (size against the branch's typical weekday, currency mix, refunds), and the Till sales by client table that shows the receipts behind the figure.",
    [t("Decide: "), t("Approve", { bold: true }), t(" locks the figure; "), t("Query", { bold: true }), t(" asks the branch a question with the figures standing; "), t("Return", { bold: true }), t(" sends it back for correction. A note is required for a query or return.")],
    [t("When the deposit slip or bank statement arrives, open the approved return and press "), t("Reconcile", { bold: true }), t(": enter the banked amount and reference. The variance is recorded.")],
  ]),
  note("You cannot approve a return you captured yourself on a branch's behalf; another reviewer must. Only an administrator can reopen an approved return, with a reason."),
  h2("4.3 Inventory and supply"),
  ...picture("screens/inventory.png", 6.3, "Figure 4.2 Stock position by branch and product. Colours show the replenishment status; the warehouse column is Head Office stock."),
  h3("Recording production and purchases"),
  ...numbered([
    [t("Open "), t("Inventory & supply", { bold: true }), t(" and the "), t("Production", { bold: true }), t(" tab, then "), t("Record intake", { bold: true }), t(".")],
    "Choose Produced in-house for feed made at the plant, or Bought from a supplier for lines such as day-old chicks, pet feed, medicines and equipment. Bought-in lines default to their usual supplier; enter the supplier invoice number.",
    "Enter the quantity and, if it differs from the standard, the unit cost. The stock appears in the warehouse at once.",
  ]),
  h3("Dispatching to branches"),
  ...picture("screens/replenishment.png", 6.3, "Figure 4.3 The replenishment plan: every branch and product with its status, demand, days of cover and suggested dispatch."),
  ...numbered([
    [t("Open the "), t("Replenishment", { bold: true }), t(" tab. Lines are sorted most urgent first: out of stock, shortage, watch, then optimal, oversupplied and dormant.")],
    "The Dispatch column is the suggested quantity: demand per day (sales plus requests the branch could not supply) times lead time plus cover days, plus safety stock, less what is on hand and in transit.",
    [t("Tick the lines to send, adjust quantities if needed, and press "), t("Dispatch selected", { bold: true }), t(". One delivery note is created per branch and the branch is notified. "), t("Select all urgent", { bold: true }), t(" ticks every out-of-stock and shortage line.")],
    [t("For an ad-hoc dispatch use "), t("New dispatch", { bold: true }), t(" on the Dispatches tab, where you can also cancel a dispatch still in transit or receive on a branch's behalf.")],
    "Watch the Warehouse and production needs table at the bottom: it shows, per product, what the branches are asking for against what the warehouse holds, and what to produce or order in the next fortnight.",
  ]),
  h3("Products and prices"),
  p("The Products tab holds the price list. Prices are in US dollars and convert at the till. Each product has a revenue category (how it appears on the daily return), a sourcing (produced or bought, with the usual supplier), target cover days and a minimum stock per branch. Changing a price takes effect at every till immediately."),
  h2("4.4 Quotations: what customers want"),
  p("Open Quotations to see, across all branches or one: how many quotations were prepared, how many became sales, the value quoted versus won, the value lost because stock was short, the products most requested but not bought, the reasons customers gave for declining, and the split between companies, individuals and walk-ins. Use it with the replenishment plan: a product that is quoted often, short at the time of quoting and rarely converted is demand you are losing to stock."),
  h2("4.5 Customers"),
  ...picture("screens/customers.png", 6.3, "Figure 4.4 Customers: segments, repeat rate, top customers and regulars who have gone quiet, with the register and purchase history."),
  p("The Customers screen shows revenue by segment (companies and farms, individuals, anonymous walk-ins), the repeat rate, the top customers and the regulars who have gone quiet. Click a customer for their history: what they buy, how often, and every receipt. Register a customer here or at the till."),
  h2("4.6 Reports"),
  ...picture("screens/report-centre.png", 6.3, "Figure 4.5 The Report centre."),
  table(["Report", "Use it for", "Typical timing"], [
    ["Daily revenue report", "Circulating the day's position", "End of each day"],
    ["Revenue report (period)", "Weekly or monthly figures by branch, category, channel, currency", "Weekly, month-end"],
    ["Branch performance report", "A branch review meeting", "Monthly per branch"],
    ["Board pack", "The board or executive committee", "Monthly"],
    ["Submission statement", "The full record of one return with till sales, versions and sign-off", "On request, audits"],
    ["Supply and replenishment report", "Dispatch planning and production meetings", "Weekly"],
    ["Customer and product insight report", "Commercial review", "Monthly"],
    ["Scenario report", "Documenting a what-if decision", "When a scenario is run"],
    ["POS integration guide", "A third-party till vendor", "Before an integration"],
  ], [2600, 4200, 2560], { boldFirst: true }),
  spacer(),
  p("Choose the report, set its parameters, decide whether to include AI commentary, and press Generate PDF. Recent reports are listed for download. Revi can also prepare any of them when asked."),
  pageBreak(),
);

// 5 Management
c.push(
  h1("5. Management: reading the business"),
  ...picture("screens/executive-overview.png", 6.3, "Figure 5.1 The executive overview."),
  p("Management accounts see every screen except the point of sale, administration and the integration tools, and cannot change anything. The dashboard opens as an executive overview: leading branches, branches needing attention, and the group position. The feed flow tiles show how many units were produced, bought in, distributed and sold this month."),
  table(["Question", "Where to look"], [
    ["How are we doing today and this month?", "Dashboard"],
    ["Which branches lead and which lag?", "Dashboard branch table; Analytics league table"],
    ["Will we make the month?", "Analytics, month-end projection with its confidence interval"],
    ["Which products sell where?", "Analytics, Products supply and customers: affinity heatmap and leaders"],
    ["Are branches supplied in line with demand?", "Inventory & supply; the Supply report"],
    ["What are customers asking for that we do not sell them?", "Quotations"],
    ["Who are our important customers?", "Customers"],
    ["What if ZWG moves or a branch closes?", "Analytics, scenario lab"],
    ["What goes to the board?", "Reports, Board pack"],
  ], [4680, 4680], { boldFirst: true }),
  spacer(),
  ...picture("screens/analytics-forecast.png", 6.3, "Figure 5.2 Forecast with confidence band and model validation."),
  ...picture("screens/scenario-lab.png", 6.3, "Figure 5.3 The scenario lab."),
  pageBreak(),
);

// 6 Admin
c.push(
  h1("6. Administrators: setup, accounts and security"),
  h2("6.1 First-time setup"),
  p("A new installation opens a five-step wizard: organisation registration details, the first administrator, branches, accepted currencies and the daily deadline. After the wizard, sign in and work through Administration in this order: Organisation (logo), Configuration (currencies, revenue categories, product categories, payment methods, deadline), Exchange rates, Branches, Users, Import centre, API keys. Then load the product list under Inventory & supply, Products, and book opening stock under Production."),
  h2("6.2 Adding and retiring branches"),
  ...numbered([
    [t("Open "), t("Administration", { bold: true }), t(", "), t("Branches", { bold: true }), t(", "), t("Add branch", { bold: true }), t(". Give it a short code (used in receipt and return numbers), a name, region, address, manager, daily target and tick POS integration.")],
    "Create the branch's user accounts under Users with the role Branch user and the branch selected.",
    "Dispatch opening stock from Inventory & supply.",
  ]),
  p([t("To retire a branch, press "), t("Retire", { bold: true }), t(" on its row and give the reason. The system returns every unit of its stock to the warehouse, cancels dispatches in transit, deactivates and signs out its users, and removes it from dashboards, the deadline monitor and the point of sale. Its history stays. "), t("Reactivate", { bold: true }), t(" reverses the status; re-enable the users and dispatch stock again.")]),
  h2("6.3 Users and accounts"),
  p("Under Users you create accounts, set roles and branches, deactivate leavers and reset passwords. Under Security & audit you handle the security side of accounts:"),
  table(["Action", "Effect"], [
    ["Lock", "The person cannot sign in and every open session ends. Use it for a suspected compromise or a leaver before the account is tidied up."],
    ["Unlock", "Clears a lock, including the automatic 15-minute lock after five failed sign-ins."],
    ["Reset password", "Issues a temporary password that must be changed at the next sign-in, and ends open sessions."],
    ["Sign out", "Ends every session for the account without changing the password."],
  ], [2200, 7160], { boldFirst: true }),
  spacer(),
  h2("6.4 Security and the audit trail"),
  ...picture("screens/security.png", 6.3, "Figure 6.1 Security & audit: sign-in activity, policy refusals, violation findings, Revi's control assessment and account controls."),
  p("The Security & audit tab shows sign-ins, failed attempts, lockouts, requests refused by the access policy, and the findings of eleven violation rules:"),
  table(["Rule", "Finding", "Severity"], [
    ["R1", "Five or more failed sign-ins for one username within 15 minutes", "High"],
    ["R2", "A user attempted actions outside their role", "Medium, high if repeated"],
    ["R3", "Sign-in between 22:00 and 05:00", "Low"],
    ["R4", "An approved return was reopened", "Medium"],
    ["R5", "Reconciliation variance above 5%", "Medium"],
    ["R6", "The same account submitted and reviewed a return", "High"],
    ["R7", "Three or more voids by one cashier in a day", "Medium"],
    ["R8", "A large stock adjustment or write-off", "Medium"],
    ["R9", "A return amended four or more times", "Low"],
    ["R10", "An API key past its expiry still active", "Low"],
    ["R11", "An account locked by the lockout rule", "Medium"],
  ], [900, 6560, 1900], { boldFirst: true }),
  spacer(),
  p([t("Press "), t("Audit & security report PDF", { bold: true }), t(" for a formal report over a date range, with findings, authentication activity, activity by action and person, accounts and recent security events. The full event log is under "), t("Audit trail", { bold: true }), t(", filterable by action, branch and text.")]),
  h2("6.5 Configuration reference"),
  table(["Setting", "Where", "Notes"], [
    ["Currencies", "Configuration", "The reporting currency is always included; each other currency needs a daily rate"],
    ["Revenue categories", "Configuration", "Lines on the daily return; products map to one each (Feed sales, Chick sales, …)"],
    ["Product categories", "Configuration", "Groupings on the till and in analytics"],
    ["Payment methods", "Configuration", "Cash, Mobile money, Card, Bank transfer, Cheque"],
    ["Deadline", "Configuration", "Local time by which each branch must close its day; the monitor runs every minute"],
    ["POS auto-close", "Configuration", "Closes open days from the till records at the deadline"],
    ["Require source reference", "Configuration", "Makes the till or deposit reference mandatory on manual returns"],
    ["API keys", "API keys", "For third-party tills posting to the API; scoped to a branch"],
  ], [2300, 1800, 5260], { boldFirst: true }),
  pageBreak(),
);

// 7 Revi
c.push(
  h1("7. Asking Revi"),
  ...picture("screens/revi-chart.png", 5.6, "Figure 7.1 Revi answering with a chart."),
  p("Click the robot or the Ask Revi icon and type a question in plain language. Revi reads the live data for the page you are on, or the whole system if you ask, and answers with text, charts, tables, links into the app and, when you ask for a report, a PDF. It sees only what your role sees."),
  table(["Try", "Revi uses"], [
    ["What am I about to run out of?", "Your stock position and demand"],
    ["Who needs Broiler Starter most urgently and how many bags should we send?", "The replenishment plan"],
    ["How many feeds did we buy in versus produce this month?", "Feed flow"],
    ["What are customers asking for that we do not convert?", "Quotations"],
    ["Which branch sells the most Layers Mash, and is that unusual for its size?", "Product performance and affinity"],
    ["Tell me about customer Domboshava Agricultural College", "Customer lookup and history"],
    ["Generate the supply report for Dema", "Report generation"],
    ["Which security findings need action this week?", "Security overview (administrators)"],
  ], [5200, 4160]),
  spacer(),
  bullet("Click the suggestion chips under an answer to follow up."),
  bullet("Revi explains and recommends; it never approves, sells, dispatches or deletes."),
  pageBreak(),
);

// 8 Troubleshooting
c.push(
  h1("8. Troubleshooting"),
  table(["Symptom", "Cause", "What to do"], [
    ["\"No ZWG rate captured for today\" at the till", "Finance has not entered today's rate", "Tender in USD, or ask Finance to capture the rate; it applies immediately"],
    ["A product shows Out of stock but there are bags on the shelf", "A delivery was not received in the system, or a count is wrong", "Receive the delivery under Deliveries; otherwise record a stock adjustment with the reason"],
    ["\"Insufficient stock\" when converting a quotation", "The product sold out since the quote", "Ring up what is available at the till and record the balance as an out-of-stock request"],
    ["\"A return already exists for this date\"", "The day was already closed, possibly automatically at the deadline", "Open My submissions and amend that return"],
    ["\"Your role is not permitted…\" or you are sent back to your dashboard", "The page or action belongs to another role", "Nothing is wrong with your account; ask the administrator if you need the access. The attempt is recorded"],
    ["\"Your session was ended by an administrator\"", "An administrator signed the account out everywhere", "Sign in again; contact the administrator if it repeats"],
    ["\"This account is locked\"", "Five failed sign-ins, or an administrator lock", "Wait 15 minutes or ask the administrator to unlock"],
    ["The Live indicator is grey", "The real-time connection dropped", "Reload the page; figures still save, only the live updates pause"],
    ["A PDF does not download", "The browser blocked the pop-up", "Allow downloads for the site and press the button again"],
  ], [2900, 2900, 3560], { boldFirst: true }),
  spacer(),
  h1("Appendix A. Demonstration accounts"),
  p("The demonstration installation uses these accounts. Passwords must be changed before real use."),
  table(["Username", "Role", "Branch", "Password"], [
    ["admin", "Administrator", "Head Office", "Admin@2026"],
    ["finance, reviewer2", "Finance reviewer", "Head Office", "Finance@2026"],
    ["management", "Management (read-only)", "Head Office", "Manage@2026"],
    ["hatcliffe, makoni, domboshava, bindura, glendale, dema", "Branch user", "The branch of the same name", "Branch@2026"],
  ], [3300, 2300, 2000, 1760], { boldFirst: true }),
  spacer(),
  h1("Appendix B. Glossary"),
  table(["Term", "Meaning"], [
    ["Receipt number", "BRANCHCODE-YYMMDD-nnnn, printed on every sale, for example DEM-261130-0009"],
    ["Quotation number", "Q-BRANCHCODE-YYMMDD-nnn"],
    ["Delivery note", "DN-YYYYMMDD-BRANCHCODE-nnn, one per dispatch"],
    ["Intake reference", "PB-… for a production run, PO-… for a purchase from a supplier"],
    ["Return reference", "REV-YYYYMMDD-BRANCHCODE-nnnn, the daily revenue submission"],
    ["Days of cover", "Units on hand divided by the recent daily demand"],
    ["Unmet demand", "Units customers asked for that the branch could not supply, recorded at the till"],
    ["Rate in force", "The latest bank rate captured on or before the date, per US dollar"],
    ["Reporting currency", "United States dollars; all consolidated figures are shown in it"],
  ], [2400, 6960], { boldFirst: true }),
);

const doc = makeDoc(c, { title: "BRMS User Manual", headerText: "Lifetime Stock Feeds · Branch Revenue Management System · User Manual", footerText: "lifetimestockfeed.com" });
Packer.toBuffer(doc).then((buf) => {
  const out = path.join(__dirname, "BRMS User Manual.docx");
  fs.writeFileSync(out, buf);
  console.log("written", out, buf.length, "bytes");
});
