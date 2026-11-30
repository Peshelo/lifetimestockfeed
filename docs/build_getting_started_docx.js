/* Build "BRMS Getting Started.docx": what the system does and how each role starts using it. */
const fs = require("fs");
const path = require("path");
const {
  AlignmentType, BorderStyle, Document, Footer, Header, HeadingLevel, ImageRun, LevelFormat, PageBreak, PageNumber, Packer, Paragraph,
  ShadingType, Table, TableCell, TableOfContents, TableRow, TextRun, WidthType, VerticalAlign,
} = require("docx");

const HERE = __dirname;
const img = (name) => fs.readFileSync(path.join(HERE, name));
const DIMS = JSON.parse(fs.readFileSync(path.join(HERE, "dims.json"), "utf8"));
const FONT = "Arial";
const INK = "161616", GREY = "525252", BLUE = "0F62FE", LINE = "E0E0E0", ZEBRA = "F4F4F4", TINT = "EDF5FF";
const SITE = "https://lifetimestockfeed.com";

const t = (text, opts = {}) => new TextRun({ text, font: FONT, size: 22, color: INK, ...opts });
const p = (text, opts = {}) => new Paragraph({ spacing: { after: 120, line: 300 }, ...opts, children: Array.isArray(text) ? text : [t(text)] });
const h1 = (text) => new Paragraph({ heading: HeadingLevel.HEADING_1, children: [t(text, { size: 32, bold: true })] });
const h2 = (text) => new Paragraph({ heading: HeadingLevel.HEADING_2, children: [t(text, { size: 26, bold: true })] });
const bullet = (text, level = 0) => new Paragraph({ numbering: { reference: "bullets", level }, spacing: { after: 60, line: 290 }, children: Array.isArray(text) ? text : [t(text)] });
let stepSeq = 0;
const stepsRef = () => `steps${++stepSeq}`;
const numbered = (items) => { const ref = stepsRef(); return items.map((it) => new Paragraph({ numbering: { reference: ref, level: 0 }, spacing: { after: 70, line: 290 }, children: Array.isArray(it) ? it : [t(it)] })); };
const note = (text, fill = TINT) => new Paragraph({ spacing: { before: 60, after: 160 }, indent: { left: 200, right: 200 }, shading: { type: ShadingType.CLEAR, fill, color: "auto" }, border: { left: { style: BorderStyle.SINGLE, size: 18, color: BLUE, space: 8 } }, children: Array.isArray(text) ? text : [t(text, { size: 20 })] });
const code = (lines) => lines.map((l) => new Paragraph({ spacing: { after: 0, line: 260 }, shading: { type: ShadingType.CLEAR, fill: "F4F4F4", color: "auto" }, indent: { left: 240, right: 240 }, children: [new TextRun({ text: l || " ", font: "Consolas", size: 18, color: INK })] })).concat([new Paragraph({ spacing: { after: 160 }, children: [] })]);
const caption = (text) => new Paragraph({ spacing: { before: 60, after: 240 }, children: [t(text, { size: 18, italics: true, color: GREY })] });
const spacer = () => new Paragraph({ spacing: { after: 200 }, children: [] });
const pageBreak = () => new Paragraph({ children: [new PageBreak()] });

function picture(file, widthIn, cap) {
  if (file.endsWith(".jpg") && DIMS[file.replace(/\.jpg$/, ".png")]) file = file.replace(/\.jpg$/, ".png");
  const [pw, ph] = DIMS[file];
  const w = Math.round(widthIn * 96), h = Math.round(widthIn * 96 * ph / pw);
  const type = file.endsWith(".png") ? "png" : "jpg";
  const isShot = file.startsWith("screens/");
  const b = { style: BorderStyle.SINGLE, size: 4, color: LINE, space: 4 };
  return [new Paragraph({ spacing: { before: 120, after: 0 }, alignment: AlignmentType.CENTER, keepNext: true, border: isShot ? { top: b, bottom: b, left: b, right: b } : undefined, children: [new ImageRun({ type, data: img(file), transformation: { width: w, height: h } })] }), caption(cap)];
}

function table(headers, rows, widths, opts = {}) {
  const total = widths.reduce((a, b) => a + b, 0);
  const cell = (text, i, head = false, zebra = false) => new TableCell({
    width: { size: widths[i], type: WidthType.DXA }, verticalAlign: VerticalAlign.CENTER,
    shading: head ? { type: ShadingType.CLEAR, fill: INK, color: "auto" } : zebra ? { type: ShadingType.CLEAR, fill: ZEBRA, color: "auto" } : undefined,
    margins: { top: 70, bottom: 70, left: 100, right: 100 },
    children: [new Paragraph({ spacing: { after: 0, line: 260 }, children: [new TextRun({ text: String(text ?? ""), font: FONT, size: 19, bold: head || (opts.boldFirst && i === 0), color: head ? "FFFFFF" : INK })] })],
  });
  return new Table({
    width: { size: total, type: WidthType.DXA }, columnWidths: widths,
    borders: { top: { style: BorderStyle.SINGLE, size: 4, color: LINE }, bottom: { style: BorderStyle.SINGLE, size: 4, color: LINE }, left: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" }, right: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" }, insideHorizontal: { style: BorderStyle.SINGLE, size: 4, color: LINE }, insideVertical: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" } },
    rows: [new TableRow({ tableHeader: true, children: headers.map((hd, i) => cell(hd, i, true)) }), ...rows.map((r, ri) => new TableRow({ cantSplit: true, children: r.map((c, i) => cell(c, i, false, ri % 2 === 1)) }))],
  });
}

const children = [];

// ---------- Cover
children.push(
  new Paragraph({ spacing: { before: 1200, after: 400 }, children: [new ImageRun({ type: "png", data: img("screens/logo.png"), transformation: { width: 300, height: 77 } })] }),
  new Paragraph({ spacing: { after: 120 }, children: [t("CENTRALISED BRANCH REVENUE MANAGEMENT SYSTEM", { size: 20, color: GREY, bold: true })] }),
  new Paragraph({ spacing: { after: 200 }, children: [t("Getting Started Guide", { size: 56, bold: true })] }),
  new Paragraph({ spacing: { after: 600 }, children: [t("What the system does, and how each person starts using it", { size: 26, color: GREY })] }),
  table(["Item", "Detail"], [["Web address", SITE], ["Audience", "Branch managers, Head Office finance, management, administrators and IT"], ["System version", "2.0"], ["Date", "27 November 2026"], ["Companion documents", "System Flows (detailed walkthroughs); Overview and User Roles; POS Integration Guide (from the POS page)"]], [2400, 6960], { boldFirst: true }),
  new Paragraph({ spacing: { before: 1800 }, children: [t("Screens in this guide show the demonstration organisation. Your organisation's name, logo, branches and figures replace them once set up.", { size: 18, color: GREY, italics: true })] }),
  pageBreak(),
  h1("Contents"), new TableOfContents("Contents", { hyperlink: true, headingStyleRange: "1-2" }), pageBreak(),
);

// ---------- 1 What it is
children.push(
  h1("1. What the system is"),
  p("The Branch Revenue Management System (BRMS) is a web application where every branch records the revenue it took each day, Head Office checks and approves it, and everyone sees the consolidated position as it builds up. It replaces spreadsheets, WhatsApp figures and end-of-month reconstruction with one controlled record per branch per day."),
  p("It runs in a browser, needs nothing installed, and is used by four kinds of people: branch users who submit, finance reviewers who approve, management who read, and an administrator who configures."),
  ...picture("flows/01-overview.png", 6.5, "Figure 1. Revenue comes in through manual entry, Excel import or a direct POS feed, becomes one record per branch per day, and goes out to dashboards, review, reports and the assistant."),
  h2("1.1 The problems it solves"),
  table(["Before", "With BRMS"], [
    ["Branches send figures by phone, message or spreadsheet, at different times and in different formats", "Each branch submits one structured return per day in the system, before a deadline that the system enforces and reminds about"],
    ["Head Office consolidates by hand at month-end; errors surface weeks later", "The group total updates the moment a branch submits; anomalies are flagged the same day"],
    ["Multi-currency takings are converted inconsistently", "Every line is converted at the bank rate in force on its date, and the rate is stored with the line"],
    ["No record of who changed what", "Every submission is versioned; every action is in the audit trail with person, time and reason"],
    ["Reports are rebuilt for every meeting", "Daily reports, branch reports and the board pack are generated as PDFs in seconds, with AI-written commentary if wanted"],
    ["POS data is retyped", "A branch's point-of-sale system can post sales directly through the API, and the day closes automatically"],
  ], [4480, 4880]),
  spacer(),
);

// ---------- 2 What it does
children.push(
  h1("2. What the system does"),
  table(["Area", "What you get"], [
    ["Daily revenue capture", "One return per branch per day with lines by currency, revenue category and payment channel; gross, refunds, transactions; customers, staff, trading hours and a till or deposit reference. Duplicates for the same day are refused."],
    ["Review and control", "Head Office approves, queries or returns each submission. Reviewers cannot approve their own captures. Approved returns are locked and can be reconciled to the deposit."],
    ["Multi-currency", "USD, ZWG and ZAR out of the box; any currency can be enabled. Finance captures the bank rate each day; reporting is consolidated in USD with native totals shown beside it."],
    ["Live dashboards", "Totals, branches reporting, overdue branches, POS running totals and target attainment update in real time without refreshing. Each role gets a dashboard shaped for its job."],
    ["Deadline monitor", "At the deadline (17:00 by default) branches without a return are flagged overdue and notified; open POS days are closed automatically."],
    ["Analytics", "30-day forecast with confidence band, validated against a hold-out period; month-end projection; branch league table; anomaly detection; concentration and currency exposure; what-if scenarios."],
    ["Revi, the assistant", "A chat assistant on every page that answers from live data, draws charts and tables, runs scenarios and generates PDF reports, always within the user's own access."],
    ["Reports", "Daily report, period report, branch performance report, board pack, submission statement, scenario report and POS integration guide, all as formal PDFs with the organisation's letterhead."],
    ["Integration", "A documented REST API with scoped API keys for POS and accounting systems; an Excel import centre for branches, users, rates and historic revenue."],
    ["Administration", "Organisation registration details and logo, branches and targets, users and roles, currencies, categories, channels, deadline, rates and API keys."],
  ], [2300, 7060], { boldFirst: true }),
  spacer(),
  h2("2.1 Who does what"),
  table(["Role", "Main job in the system", "First screen after sign-in"], [
    ["Branch user", "Submit the branch's daily revenue, answer queries, close POS days", "Branch workspace: today's figure against target and a task list"],
    ["Finance reviewer", "Review and approve returns, reconcile, capture exchange rates, produce reports", "Revenue control dashboard with the review queue"],
    ["Management", "Follow performance, analytics, scenarios and the board pack (read-only)", "Executive overview: leading branches, attention list, projection"],
    ["Administrator", "Set up and maintain the organisation, branches, users, settings, API keys and imports", "Revenue control dashboard plus the Administration section"],
  ], [1700, 4300, 3360], { boldFirst: true }),
  pageBreak(),
);

// ---------- 3 Before you begin
children.push(
  h1("3. Before you begin"),
  h2("3.1 What you need"),
  bullet([t("A web browser. ", { bold: true }), t("Current Chrome, Edge, Firefox or Safari on a computer, tablet or phone. Nothing is installed.")]),
  bullet([t("The address. ", { bold: true }), t(`${SITE}. Bookmark it.`)]),
  bullet([t("An account. ", { bold: true }), t("Your administrator creates it and gives you a username and a first password. You are asked to change the password the first time you sign in.")]),
  bullet([t("For branch users: ", { bold: true }), t("the day's till report or cash-up sheet, so that gross, refunds and the deposit reference are to hand.")]),
  h2("3.2 Signing in"),
  ...numbered([
    `Open ${SITE} in your browser.`,
    "Enter your username and password and press Sign in.",
    "If this is your first sign-in, set a new password when asked. Choose at least eight characters.",
    "You land on the screen for your role. The menu on the left lists what you can do; the icons at the top right open Revi, notifications and your account.",
  ]),
  ...picture("screens/live-login.png", 5.6, "Screenshot. The sign-in page at lifetimestockfeed.com."),
  h2("3.3 Demonstration accounts"),
  p("The system currently holds the demonstration organisation, with five branches and six months of history, so that people can learn with realistic data. These accounts work until the administrator replaces the demonstration data with the real organisation."),
  table(["Username", "Role", "Password"], [
    ["admin", "System administrator", "Admin@2026"],
    ["finance (also reviewer2)", "Head Office finance reviewer", "Finance@2026"],
    ["management", "Head Office management, read-only", "Manage@2026"],
    ["harare, bulawayo, mutare, gweru, masvingo", "Branch user for that branch", "Branch@2026"],
  ], [3400, 3400, 2560], { boldFirst: true }),
  spacer(),
  note([t("Before real use: ", { bold: true, size: 20 }), t("change or disable these accounts under Administration, Users. Demonstration passwords are published in this guide and in the project README.", { size: 20 })], "FFF1F1"),
  h2("3.4 Finding your way around"),
  table(["Menu section", "Head Office roles", "Branch users"], [
    ["Monitor / My branch", "Dashboard, Submissions", "Overview, Submit revenue, My submissions"],
    ["Insight", "Analytics & scenarios, Reports, Audit trail", "Analytics (own branch), Reports (own branch), Activity"],
    ["Integration", "POS integration; Administration (administrators only)", "POS terminal (POS-enabled branches only)"],
    ["Top right", "Ask Revi, Notifications, Account (role, API documentation, sign out)", "Same"],
  ], [2200, 3900, 3260], { boldFirst: true }),
  pageBreak(),
);

// ---------- 4 Administrator
children.push(
  h1("4. Getting started as the administrator"),
  p("The administrator turns an empty system into your organisation. Most of this is done once; afterwards the job is adding users and branches as they change."),
  h2("4.1 First-run setup"),
  p("A brand-new installation opens the setup wizard instead of the sign-in page. It has five steps, and nothing is created until the last one."),
  table(["Step", "You enter", "Tips"], [
    ["1. Organisation", "Registered name, trading name, company registration number, tax and VAT numbers, address, phone, email, website, fiscal year start, reporting currency", "These details print on every report cover and letterhead; the reporting currency cannot be changed later without restating history"],
    ["2. Administrator", "Username, full name, email, password", "This is the first and only account at this point; keep the password safe"],
    ["3. Branches", "Code, name, region, daily target, POS flag, for each branch", "Short codes (HRE, BYO) appear in every submission reference. Branches can also be imported later"],
    ["4. Preferences", "Accepted currencies and the daily submission deadline", "Pick the local deadline that gives branches time to cash up; the monitor runs on Africa/Harare time"],
    ["5. Review", "Confirm and finish", "You are taken to the sign-in page"],
  ], [1700, 4200, 3460], { boldFirst: true }),
  spacer(),
  note("Evaluating first? The wizard also offers Load demo data instead, which creates the demonstration organisation shown in this guide. To start again from the wizard, the server's database file is removed; ask IT (see section 12)."),
  h2("4.2 After the wizard: the setup checklist"),
  p("Sign in as the administrator and open Administration in the left menu. Work through its tabs in this order."),
  table(["Order", "Tab", "What to do", "Why"], [
    ["1", "Organisation", "Upload the logo: a dark-on-transparent version for reports and the light theme, and a white version for the dark header. Check the registration details", "Branding on screen and on every PDF"],
    ["2", "Configuration", "Confirm currencies, revenue categories (for example Retail sales, Services, Fees), payment channels (Cash, Card, Mobile money, Bank transfer), deadline, whether a source reference is mandatory, POS auto-close, and the AI toggle", "These lists drive every submission form"],
    ["3", "Exchange rates", "Capture today's rate for each non-reporting currency (units per 1 USD), with its source. Load history from the exchange-rate template if importing past revenue", "No submission can be converted without a rate for its date"],
    ["4", "Branches", "Add or adjust branches, daily targets, managers and POS flags", "Targets feed attainment on dashboards and in analytics"],
    ["5", "Users", "Create one account per person with the right role and, for branch users, their branch. Give each person their first password; they change it on first sign-in", "Access and segregation of duties depend on correct roles"],
    ["6", "Import centre", "Optional. Download the templates, fill them, upload, review the preview, commit. Order: branches, users, exchange rates, revenue submissions", "Brings in history so analytics work from day one"],
    ["7", "API keys", "Only for branches with a POS feed: create a key bound to the branch with scope pos:write, hand the secret to the POS vendor once", "Enables direct POS integration (section 9)"],
  ], [700, 1500, 4660, 2500]),
  spacer(),
  h2("4.3 Ongoing administration"),
  bullet([t("New starter or leaver: ", { bold: true }), t("add or deactivate the user under Users. Roles can be changed at any time.")]),
  bullet([t("Forgotten password: ", { bold: true }), t("open the user and set a temporary password; the person is asked to change it on sign-in.")]),
  bullet([t("Correcting an approved figure: ", { bold: true }), t("only an administrator can reopen an approved submission, and must give a reason, which is recorded.")]),
  bullet([t("Monthly: ", { bold: true }), t("check the Audit trail for reopen events, late submissions and failed API calls, and review API key usage and expiry.")]),
  pageBreak(),
);

// ---------- 5 Branch user
children.push(
  h1("5. Getting started as a branch user"),
  p("Your job in the system takes a few minutes a day: submit the branch's revenue before the deadline, and respond if Head Office asks a question."),
  ...picture("screens/branch-workspace.jpg", 5.6, "Screenshot. The branch workspace: today's amount against target, what needs doing, and Revi's read of your day."),
  h2("5.1 Your first day"),
  ...numbered([
    "Sign in. Your workspace shows today's position, the deadline and a task list. A red task means something is overdue or a query is waiting.",
    "Click Submit revenue when the day's cash-up is done.",
    "The form opens on today's date with your branch already selected. Add one line for each combination of currency, revenue category and payment method you took: enter gross, any refunds and the number of transactions. The net and the USD value appear as you type, using the rates shown above the lines.",
    "Fill in customers served, staff on duty, opening and closing time, and the till report or deposit slip reference. Add a comment if the day was unusual (public holiday, power cut, promotion).",
    "Press Submit. You see the reference number (for example REV-20261127-MSV-0181). Head Office is notified immediately and the task disappears from your list.",
  ]),
  ...picture("screens/submission-form.jpg", 5.6, "Screenshot. The submission form: one line per currency, category and payment method, with live conversion."),
  h2("5.2 Things that commonly come up"),
  table(["Situation", "What to do"], [
    ["I already submitted today and need to change a figure", "Open My submissions, open today's return, click Amend, change the lines and give a reason. The original is kept as a version; Head Office reviews the new one."],
    ["The system says a return already exists for the date", "Someone has already submitted for your branch that day. Amend that return instead of creating another."],
    ["A currency is missing from the list", "It has not been enabled, or no exchange rate exists for the date. Ask Finance to capture the rate or the administrator to enable the currency."],
    ["Head Office queried my submission", "A yellow banner shows the question. Click Respond to answer with the figures unchanged, or Amend if a figure was wrong. Either way it goes back to Head Office."],
    ["Head Office returned my submission", "The note says what to correct. Amend with a reason."],
    ["I missed the deadline", "Submit as soon as you can. The return is accepted and marked late; your workspace shows the branch as overdue until then."],
    ["My branch has a POS feed", "Nothing to key. Sales arrive on their own during the day; at close of business click Close the day from POS (on your workspace or the POS terminal page). If you forget, the system closes the day at the deadline."],
  ], [3300, 6060], { boldFirst: true }),
  spacer(),
  ...picture("screens/submission-detail.jpg", 5.6, "Screenshot. A queried submission: the question from Head Office, Respond and Amend, the lines with rates, versions and audit trail."),
  pageBreak(),
);

// ---------- 6 Finance reviewer
children.push(
  h1("6. Getting started as a finance reviewer"),
  p("You keep the record true: every figure a branch submits passes through you before it counts as approved, and you hold the exchange rates the whole system converts with."),
  ...picture("screens/hq-dashboard.jpg", 5.6, "Screenshot. The revenue control dashboard: today's totals, branches reporting, POS live, rates in force, and the branch table."),
  h2("6.1 A reviewer's day"),
  table(["When", "What", "Where"], [
    ["Start of day", "Capture today's bank rate for each currency (ZWG, ZAR) with its source", "Administration, Exchange rates, or ask Revi to open it"],
    ["During the day", "Watch submissions arrive; the dashboard and the Submissions list update live. Open each new return", "Dashboard, Submissions (filter: Awaiting review)"],
    ["Per submission", "Compare the figure with the branch's trailing average and weekday pattern (Revi's review note does this for you). Approve, or Query with a question, or Return with what to fix", "Submission page, action buttons top right"],
    ["After approval", "When the deposit or bank statement arrives, Reconcile: enter the amount and reference; the variance is recorded", "Submission page, Reconcile"],
    ["After the deadline", "Check the overdue list and call the branches", "Dashboard, Overdue branches tile; Revi: \"Which branch should I call first?\""],
    ["End of day", "Generate the Daily revenue report PDF for circulation", "Dashboard, Daily report PDF, or Reports"],
    ["Month-end", "Produce the period report and the Board pack with AI commentary", "Reports, Report centre"],
  ], [1600, 5200, 2560], { boldFirst: true }),
  spacer(),
  h2("6.2 The review decisions"),
  ...picture("flows/04-status-lifecycle.png", 6.3, "Figure 2. Submission statuses. Query and Return send work back to the branch; Approve locks the figure."),
  table(["Decision", "Use it when", "Effect"], [
    ["Approve", "The figures are complete and plausible", "Locked; counts in approved totals; can be reconciled"],
    ["Query", "You need an explanation but the figures may be right", "Status Queried; the branch responds or amends; comes back to you"],
    ["Return", "Something must be corrected", "Status Returned; the branch amends with a reason; comes back to you"],
  ], [1500, 4000, 3860], { boldFirst: true }),
  spacer(),
  note("You cannot approve a return you captured yourself on a branch's behalf. Another reviewer must do it. Every decision needs a note except Approve."),
  h2("6.3 Reports"),
  ...picture("screens/report-centre.jpg", 5.6, "Screenshot. The Report centre: choose a report, its parameters and whether to include AI commentary; recent reports are listed for download."),
  pageBreak(),
);

// ---------- 7 Management
children.push(
  h1("7. Getting started as management"),
  p("Management accounts are read-only. You see everything, change nothing, and can ask Revi anything about the numbers."),
  ...picture("screens/executive-overview.jpg", 5.6, "Screenshot. The executive overview: leading branches, branches needing attention, and the group position."),
  h2("7.1 Where to look"),
  table(["Question", "Where", "What you see"], [
    ["How is today going?", "Dashboard", "Group total, approved total, branches reporting and overdue, POS trading still open, Revi's read of the day"],
    ["Which branches are ahead or behind?", "Dashboard branch table; Analytics league table", "Attainment against target, growth, volatility, refund rate, on-time rate"],
    ["Will we make the month?", "Analytics, Month-end projection", "Month to date plus forecast, compared with run-rate, prior month and target"],
    ["Where is revenue heading?", "Analytics, Forecast", "30-day forecast with an 80% band, with the model's validation beside it"],
    ["What if ZWG moves, or we close a branch?", "Analytics, What-if scenario lab", "Baseline versus scenario over 30 days, by branch, with Revi's commentary"],
    ["What goes to the board?", "Reports, Board pack", "A PDF with executive summary, league, exposure, projection, risks and recommendations"],
  ], [2600, 2800, 3960], { boldFirst: true }),
  spacer(),
  ...picture("screens/analytics-forecast.jpg", 5.6, "Screenshot. Forecast with confidence band and zoom, next to the hold-out validation that shows how accurate the model has been."),
  ...picture("screens/scenario-lab.jpg", 5.6, "Screenshot. The scenario lab after loading the ZWG devaluation preset."),
  pageBreak(),
);

// ---------- 8 Revi
children.push(
  h1("8. Asking Revi"),
  p("Revi is the assistant in the bottom-right corner of every page. Click it, or the Ask Revi icon in the header, and type a question in plain language. It reads the live data for the page you are on, or the whole system if you ask, and answers with text, charts, tables and links. It only sees what you are allowed to see."),
  ...picture("screens/revi-chart.jpg", 5.6, "Screenshot. Revi answering with a live chart and a link into Analytics."),
  h2("8.1 Questions to try"),
  table(["Role", "Try asking"], [
    ["Branch user", "\"How am I doing against target this week?\"  \"What did I submit last Tuesday?\"  \"Why was yesterday flagged?\""],
    ["Finance reviewer", "\"Which branch should I call first today?\"  \"Is REV-20261125-MSV-0179 normal for a Tuesday?\"  \"Show unreconciled approved returns.\""],
    ["Management", "\"Compare Harare and Bulawayo this month.\"  \"Show the 14-day trend by branch.\"  \"What happens if ZWG devalues 15%?\"  \"Generate the November board pack.\""],
    ["Administrator", "\"Which API keys were used this week?\"  \"List users who have not signed in.\""],
  ], [2000, 7360], { boldFirst: true }),
  spacer(),
  bullet("Click a suggestion chip under an answer to follow up."),
  bullet("Charts Revi draws can be opened in Analytics; PDFs it generates appear as download buttons in the chat."),
  bullet("Revi explains numbers; it never approves, changes or deletes anything."),
  bullet("Your conversation is kept per user so you can pick up where you left off."),
);

// ---------- 9 POS
children.push(
  h1("9. Connecting a point-of-sale system"),
  p("A branch with a POS does not key figures at all. Its till posts each sale to the system through the API, Head Office sees the running total live, and the day closes with one click or automatically at the deadline."),
  ...numbered([
    "Administrator: on the branch, turn on the POS flag and set its daily target.",
    "Administrator: under API keys, create a key for the branch with scope pos:write and an expiry. Copy the secret once and pass it to the POS vendor securely; the system keeps only a hash.",
    "Vendor: open the POS integration page and the API documentation side sheet, or download the POS Integration Guide PDF. Map tender types to payment channels and departments to revenue categories, and implement the call with retry and an offline queue.",
    "Test against the demonstration branch, then run in parallel with manual returns for a week.",
    "Switch the branch to the POS feed; manual capture remains as a fallback.",
  ]),
  ...picture("screens/api-sheet.jpg", 5.6, "Screenshot. The POS integration page with the API documentation side sheet, including copyable sample code in several languages."),
  pageBreak(),
);

// ---------- 10 Routine
children.push(
  h1("10. The routine at a glance"),
  table(["Who", "Daily", "Weekly", "Monthly"], [
    ["Branch user", "Submit revenue before the deadline; answer any query", "Check My submissions for anything still awaiting review", "Review your branch report and trend in Analytics"],
    ["Finance reviewer", "Capture rates; review and approve submissions; chase overdue branches; daily report", "Reconcile approved returns to deposits; look at anomalies", "Period report; board pack; check integrity indicators"],
    ["Management", "Glance at the dashboard or ask Revi", "League table and projection", "Board pack; scenarios for the coming month"],
    ["Administrator", "None", "New users and leavers", "Audit trail review; API keys; backups with IT"],
  ], [1700, 2900, 2400, 2360], { boldFirst: true }),
  spacer(),
  h1("11. Good to know"),
  table(["Topic", "Detail"], [
    ["Deadline and time zone", "The reporting day and the deadline follow Africa/Harare time regardless of where you sign in from."],
    ["Notifications", "Shown in the bell icon and as toasts while you are signed in. Email and SMS delivery are not switched on in this version."],
    ["Real time", "Figures update without refreshing. If the Live indicator in the header goes grey, your connection dropped; reload the page."],
    ["Versions", "Nothing is overwritten. Every amendment keeps the previous version with who, when and why."],
    ["Printing", "Use the PDF buttons rather than the browser's print command; they produce formatted reports with letterhead and page numbers."],
    ["Mobile", "The site works on phones and tablets; the submission form and Revi are the most used on the move."],
    ["Data", "Each user's reports are listed under Reports; Head Office sees all reports. Generated PDFs are kept on the server."],
    ["Support", "Contact your administrator for accounts and settings; IT for hosting (section 12)."],
  ], [2400, 6960], { boldFirst: true }),
  pageBreak(),
);

// ---------- 12 IT
children.push(
  h1("12. For IT: how it is hosted"),
  table(["Item", "Detail"], [
    ["Address", `${SITE} (also www), HTTPS with an automatically renewing Let's Encrypt certificate`],
    ["Source code", "github.com/Peshelo/lifetimestockfeed, branch main"],
    ["Server", "Hostinger VPS, Ubuntu; application under /var/www/lifetimestockfeed, run by the system user brms"],
    ["Services", "brms-backend (FastAPI on 127.0.0.1:8000, one worker, do not increase: real-time broadcast is in-process) and brms-frontend (Next.js on 127.0.0.1:3000); nginx in front routes /api and /ws to the backend"],
    ["Database", "SQLite file backend/brms.db on the server. Back it up daily together with backend/uploads (logos and generated reports). PostgreSQL is supported through BRMS_DATABASE_URL when volume grows"],
    ["Configuration", "backend/.env: secret key, database URL, allowed origins, OpenAI key and model, time zone. Never commit it; backend/.env.example lists every variable"],
    ["AI", "Revi, summaries and report commentary call OpenAI from the server with the key in .env. Remove the key to run without AI; everything else keeps working"],
    ["Redeploy", "Pull main on the server, install dependencies, rebuild the frontend, restart both services. The hand-over note lifetimestockfeed-deploy.md has the exact commands"],
    ["Starting over", "Stop the backend, delete backend/brms.db, start it; the setup wizard appears at /setup"],
    ["API documentation", "Interactive OpenAPI reference at /api/docs, linked from the account menu"],
  ], [2000, 7360], { boldFirst: true }),
  spacer(),
  h1("Appendix. Glossary"),
  table(["Term", "Meaning"], [
    ["Submission (return)", "One branch's revenue record for one day, with lines, totals, status and versions."],
    ["Reference", "REV-YYYYMMDD-CODE-nnnn, printed on every submission; date, branch code, running number."],
    ["Reporting currency", "The currency consolidated figures are shown in (USD)."],
    ["Rate in force", "The latest captured exchange rate on or before the reporting date; stored on each line."],
    ["Attainment", "Revenue as a percentage of the branch's daily target."],
    ["Reconciled", "An approved return matched to the deposit or till record, with any variance noted."],
    ["Board pack", "The monthly PDF for the board: performance, league, exposure, projection, risks, recommendations."],
  ], [2400, 6960], { boldFirst: true }),
);

const doc = new Document({
  creator: "Branch Revenue Management System", title: "BRMS Getting Started Guide",
  styles: {
    default: { document: { run: { font: FONT, size: 22, color: INK } } },
    paragraphStyles: [
      { id: "Heading1", name: "Heading 1", basedOn: "Normal", next: "Normal", quickFormat: true, run: { font: FONT, size: 32, bold: true, color: INK }, paragraph: { spacing: { before: 360, after: 160 }, keepNext: true, outlineLevel: 0 } },
      { id: "Heading2", name: "Heading 2", basedOn: "Normal", next: "Normal", quickFormat: true, run: { font: FONT, size: 26, bold: true, color: INK }, paragraph: { spacing: { before: 240, after: 120 }, keepNext: true, outlineLevel: 1 } },
    ],
  },
  numbering: {
    config: [
      { reference: "bullets", levels: [{ level: 0, format: LevelFormat.BULLET, text: "•", alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 540, hanging: 300 } } } }] },
      ...Array.from({ length: stepSeq }, (_, i) => ({ reference: `steps${i + 1}`, levels: [{ level: 0, format: LevelFormat.DECIMAL, text: "%1.", alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 540, hanging: 360 } } } }] })),
    ],
  },
  sections: [{
    properties: { page: { size: { width: 12240, height: 15840 }, margin: { top: 1300, bottom: 1200, left: 1440, right: 1440 } } },
    headers: { default: new Header({ children: [new Paragraph({ border: { bottom: { style: BorderStyle.SINGLE, size: 4, color: LINE, space: 4 } }, children: [t("Branch Revenue Management System · Getting Started Guide", { size: 16, color: GREY })] })] }) },
    footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.RIGHT, children: [t("lifetimestockfeed.com · Page ", { size: 16, color: GREY }), new TextRun({ children: [PageNumber.CURRENT], font: FONT, size: 16, color: GREY }), t(" of ", { size: 16, color: GREY }), new TextRun({ children: [PageNumber.TOTAL_PAGES], font: FONT, size: 16, color: GREY })] })] }) },
    children,
  }],
});

Packer.toBuffer(doc).then((buf) => {
  const out = path.join(HERE, "BRMS Getting Started.docx");
  fs.writeFileSync(out, buf);
  console.log("written", out, buf.length, "bytes");
});
