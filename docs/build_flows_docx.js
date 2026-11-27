/* Build "BRMS System Flows.docx": explains and demonstrates every flow with diagrams, worked examples and screenshots. */
const fs = require("fs");
const path = require("path");
const {
  AlignmentType, BorderStyle, Document, Footer, Header, HeadingLevel, ImageRun, LevelFormat, PageBreak, PageNumber, Packer, Paragraph,
  ShadingType, Table, TableCell, TableOfContents, TableRow, TextRun, WidthType, VerticalAlign,
} = require("docx");

const HERE = __dirname;
const img = (name) => fs.readFileSync(path.join(HERE, name));
const PNG_W = 1870; // diagram pixel width (approx; scaled by ratio below)
const FONT = "Arial";
const INK = "161616", GREY = "525252", BLUE = "0F62FE", LINE = "E0E0E0", ZEBRA = "F4F4F4";

// ---------- helpers
const t = (text, opts = {}) => new TextRun({ text, font: FONT, size: 22, color: INK, ...opts });
const p = (text, opts = {}) => new Paragraph({ spacing: { after: 120, line: 300 }, ...opts, children: Array.isArray(text) ? text : [t(text)] });
const h1 = (text) => new Paragraph({ heading: HeadingLevel.HEADING_1, children: [t(text, { size: 32, bold: true })] });
const h2 = (text) => new Paragraph({ heading: HeadingLevel.HEADING_2, children: [t(text, { size: 26, bold: true })] });
const h3 = (text) => new Paragraph({ heading: HeadingLevel.HEADING_3, children: [t(text, { size: 23, bold: true, color: GREY })] });
const bullet = (text, level = 0) => new Paragraph({ numbering: { reference: "bullets", level }, spacing: { after: 60, line: 290 }, children: Array.isArray(text) ? text : [t(text)] });
const num = (text, ref = "steps") => new Paragraph({ numbering: { reference: ref, level: 0 }, spacing: { after: 60, line: 290 }, children: Array.isArray(text) ? text : [t(text)] });
const note = (text) => new Paragraph({ spacing: { after: 160 }, indent: { left: 360 }, border: { left: { style: BorderStyle.SINGLE, size: 18, color: BLUE, space: 8 } }, children: [t(text, { size: 20, color: GREY })] });
const code = (lines) => lines.map((l) => new Paragraph({ spacing: { after: 0, line: 260 }, shading: { type: ShadingType.CLEAR, fill: "F4F4F4", color: "auto" }, indent: { left: 240, right: 240 }, children: [new TextRun({ text: l || " ", font: "Consolas", size: 18, color: INK })] })).concat([new Paragraph({ spacing: { after: 160 }, children: [] })]);
const caption = (text) => new Paragraph({ spacing: { before: 60, after: 240 }, children: [t(text, { size: 18, italics: true, color: GREY })] });

const DIMS = JSON.parse(fs.readFileSync(path.join(HERE, "dims.json"), "utf8"));
function picture(file, widthIn, _ratio, cap) {
  if (file.startsWith("screens/") && file.endsWith(".jpg") && DIMS[file.replace(/\.jpg$/, ".png")]) file = file.replace(/\.jpg$/, ".png");
  const [pw, ph] = DIMS[file] || [1480, 740];
  const ratio = ph / pw;
  const data = img(file);
  const w = Math.round(widthIn * 96), h = Math.round(widthIn * 96 * ratio);
  const type = file.endsWith(".png") ? "png" : "jpg";
  const isShot = file.startsWith("screens/");
  return [new Paragraph({ spacing: { before: 120, after: 0 }, alignment: AlignmentType.CENTER, keepNext: true, border: isShot ? { top: { style: BorderStyle.SINGLE, size: 4, color: LINE, space: 4 }, bottom: { style: BorderStyle.SINGLE, size: 4, color: LINE, space: 4 }, left: { style: BorderStyle.SINGLE, size: 4, color: LINE, space: 4 }, right: { style: BorderStyle.SINGLE, size: 4, color: LINE, space: 4 } } : undefined, children: [new ImageRun({ type, data, transformation: { width: w, height: h } })] }), caption(cap)];
}

function table(headers, rows, widths, opts = {}) {
  const total = widths.reduce((a, b) => a + b, 0);
  const cell = (text, i, head = false, zebra = false) => new TableCell({
    width: { size: widths[i], type: WidthType.DXA },
    verticalAlign: VerticalAlign.CENTER,
    shading: head ? { type: ShadingType.CLEAR, fill: INK, color: "auto" } : zebra ? { type: ShadingType.CLEAR, fill: ZEBRA, color: "auto" } : undefined,
    margins: { top: 70, bottom: 70, left: 100, right: 100 },
    children: [new Paragraph({ spacing: { after: 0, line: 260 }, children: [new TextRun({ text: String(text ?? ""), font: FONT, size: head ? 19 : 19, bold: head || (opts.boldFirst && i === 0), color: head ? "FFFFFF" : INK })] })],
  });
  return new Table({
    width: { size: total, type: WidthType.DXA },
    columnWidths: widths,
    borders: { top: { style: BorderStyle.SINGLE, size: 4, color: LINE }, bottom: { style: BorderStyle.SINGLE, size: 4, color: LINE }, left: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" }, right: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" }, insideHorizontal: { style: BorderStyle.SINGLE, size: 4, color: LINE }, insideVertical: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" } },
    rows: [new TableRow({ tableHeader: true, children: headers.map((hd, i) => cell(hd, i, true)) }), ...rows.map((r, ri) => new TableRow({ children: r.map((c, i) => cell(c, i, false, ri % 2 === 1)) }))],
  });
}
const spacer = () => new Paragraph({ spacing: { after: 200 }, children: [] });
const pageBreak = () => new Paragraph({ children: [new PageBreak()] });

// ---------- content
const COL = 9360; // 6.5in
const children = [];

// Cover
children.push(
  new Paragraph({ spacing: { before: 1200, after: 400 }, children: [new ImageRun({ type: "png", data: img("screens/logo.png"), transformation: { width: 300, height: 77 } })] }),
  new Paragraph({ spacing: { after: 120 }, children: [t("CENTRALISED BRANCH REVENUE MANAGEMENT SYSTEM", { size: 20, color: GREY, bold: true })] }),
  new Paragraph({ spacing: { after: 200 }, children: [t("System Flows", { size: 56, bold: true })] }),
  new Paragraph({ spacing: { after: 600 }, children: [t("How revenue moves from the branch till to the board pack: every flow explained and demonstrated", { size: 26, color: GREY })] }),
  table(["Item", "Detail"], [["Document", "System flows, worked examples and screenshots"], ["Audience", "Head Office finance, management, branch managers, IT and integration partners"], ["System version", "2.0 (web application, API and assistant)"], ["Date", "26 November 2026"], ["Status", "For review"], ["Reporting calendar", "Africa/Harare (CAT); deadline 17:00 by default"]], [2400, 6960], { boldFirst: true }),
  new Paragraph({ spacing: { before: 1800 }, children: [t("Confidential. Figures shown are from the demonstration data set and illustrate the flows; they are not the organisation's actual revenue.", { size: 18, color: GREY, italics: true })] }),
  pageBreak(),
);

// TOC
children.push(h1("Contents"), new TableOfContents("Contents", { hyperlink: true, headingStyleRange: "1-2" }), pageBreak());

// 1 Purpose
children.push(
  h1("1. Purpose of this document"),
  p("This document explains how the Branch Revenue Management System (BRMS) works in practice. Each flow is shown as a diagram, walked through step by step, demonstrated with figures from the demonstration data set, and illustrated with screenshots of the running system."),
  p("It complements the overview of roles and capabilities. Where that document says what the system does, this one shows how a figure travels: who acts, what the system checks, what others see and when."),
  p([t("Reading the diagrams. ", { bold: true }), t("Swimlanes show who acts (top band), what the system does (middle) and what others see (bottom). Blue boxes are the step where the record changes. Grey arrows are the normal path; teal arrows return work to the branch; green arrows lead to approval.")]),
);

// 2 One picture
children.push(
  h1("2. The system in one picture"),
  p("Revenue enters the system through one of three doors and leaves through four. In between there is a single record per branch per day, converted once at the bank rate, versioned, audited and scoped to each user's role."),
  ...picture("flows/01-overview.png", 6.5, 650 / 1470, "Figure 1. End-to-end flow: three ways in, one record, four ways out."),
  h2("2.1 The actors"),
  table(["Actor", "In the flows", "Typical person"], [
    ["Branch user", "Submits and amends the branch's daily return, closes POS days, answers queries", "Branch manager or cashier-in-charge"],
    ["Finance reviewer", "Approves, queries, returns and reconciles; captures exchange rates; produces reports", "Head Office finance officer"],
    ["Management", "Reads dashboards, analytics, scenarios and reports; cannot change the record", "Executive or board member"],
    ["Administrator", "Sets up the organisation, branches, users, currencies, deadline, API keys and imports", "System owner in IT or finance"],
    ["POS or accounting system", "Posts sales to the API with an API key; no person involved", "Vendor-integrated till software"],
    ["Revi (assistant)", "Answers questions from live data within the user's scope; drafts summaries and reports", "AI component of the system"],
  ], [1900, 4960, 2500], { boldFirst: true }),
  spacer(),
  h2("2.2 The record: one return per branch per day"),
  p("Every flow converges on the same object, the submission. It has a reference (for example REV-20261126-MSV-0180), a reporting date, a status, a version number, one or more revenue lines, and a consolidated total in the reporting currency."),
  table(["Part", "Contents", "Why it matters"], [
    ["Header", "Branch, date, status, source (manual, import or POS), version, transactions, customers, staff, trading hours, till reference, comments", "Operational context for analytics and review"],
    ["Lines", "Currency, category, payment channel, gross, refunds, net, transaction count, the exchange rate used, the converted amount", "Multi-currency detail with the rate frozen per line"],
    ["Totals", "Net, gross and refunds in the reporting currency; native totals per currency", "What dashboards and reports consolidate"],
    ["Versions", "A snapshot of header and lines for every amendment, with reason, person and time", "The original is never lost"],
    ["Review fields", "Reviewer, time, note, status; reconciliation amount and reference", "Evidence of control"],
  ], [1700, 4660, 3000], { boldFirst: true }),
  pageBreak(),
);

// 3 Flow 1 manual submission
children.push(
  h1("3. Flow 1: Manual daily submission"),
  p("The default path for a branch without a point-of-sale feed. The branch user keys the day's revenue before the deadline; the system validates, converts and stores it; Head Office sees it immediately."),
  ...picture("flows/02-manual-submission.png", 6.5, 740 / 1480, "Figure 2. Manual daily submission across the branch user, the system and Head Office."),
  h2("3.1 Step by step"),
  table(["Step", "Who", "Action", "System response"], [
    ["1", "Branch user", "Opens Submit revenue from the branch workspace", "Form opens with today's date, the branch locked to the user, and the rates in force shown"],
    ["2", "Branch user", "Enters one line per currency, category and channel: gross, refunds, transactions", "Each line shows net and the indicative converted amount; the footer totals per currency and in the reporting currency"],
    ["3", "Branch user", "Adds customers served, staff on duty, trading hours, opening and closing time, till or deposit reference, comments", "Fields are optional unless the administrator has made the source reference mandatory"],
    ["4", "Branch user", "Submits", "Validates: enabled currency, refunds not above gross, no future date, at least one positive amount"],
    ["5", "System", "Checks for an existing return for the same branch and date", "A duplicate is refused with the existing reference (HTTP 409); the user amends that one instead"],
    ["6", "System", "Looks up the rate in force on the reporting date for each currency and converts", "Missing rate: the submission is blocked with a message naming the currency and date"],
    ["7", "System", "Stores the submission as version 1 with a reference, writes the audit entry, creates notifications", "Head Office is notified; the branch sees a confirmation with the reference"],
    ["8", "Everyone connected", "Receives the live event", "Dashboards, submission lists, reports and notification badges refresh without a reload"],
  ], [600, 1500, 3600, 3660]),
  spacer(),
  h2("3.2 Worked example"),
  p("Masvingo submits Thursday 26 November 2026. Rates in force: ZWG 28.6994 and ZAR 18.2047 per USD."),
  table(["Currency", "Category", "Channel", "Gross", "Refunds", "Net", "Rate", "USD"], [
    ["USD", "Retail sales", "Cash", "900.00", "12.50", "887.50", "1.0000", "887.50"],
    ["ZWG", "Retail sales", "Mobile money", "9,800.00", "0.00", "9,800.00", "28.6994", "341.47"],
    ["ZAR", "Services", "Card", "1,500.00", "0.00", "1,500.00", "18.2047", "82.40"],
    ["Total", "", "", "", "", "", "", "1,311.37"],
  ], [900, 1500, 1500, 1100, 1000, 1100, 1060, 1200]),
  spacer(),
  p("The system records reference REV-20261126-MSV-0180, status Awaiting review, version 1, 110 transactions, native totals USD 887.50, ZWG 9,800.00 and ZAR 1,500.00, and a consolidated net of USD 1,311.37. A second attempt for the same date is refused: \"Masvingo has already submitted revenue for 26 Nov 2026 (REV-20261126-MSV-0180). Amend the existing submission instead.\""),
  ...picture("screens/submission-form.jpg", 5.6, 505 / 800, "Screenshot. The submission form: revenue lines with live conversion, rates in force, and the operational context fields."),
  h2("3.3 What can go wrong, and what the user sees"),
  table(["Situation", "Result", "Resolution"], [
    ["Same branch and date already submitted", "Refused with the existing reference", "Open that submission and amend it with a reason"],
    ["Currency has no rate on or before the date", "Blocked; message names the currency and date", "Finance captures the rate under Administration, Exchange rates"],
    ["Refunds exceed gross on a line", "Blocked on the line", "Correct the figures"],
    ["Reporting date in the future", "Blocked", "Use today or an earlier date"],
    ["Submitted after the deadline", "Accepted, but the audit trail records it as late and the branch was flagged overdue at 17:00", "None; on-time rate appears in analytics"],
  ], [3000, 3200, 3160]),
  pageBreak(),
);

// 4 Flow 2 POS
children.push(
  h1("4. Flow 2: POS-fed branch"),
  p("Where a branch has a point-of-sale system, nothing is keyed. The till posts every sale to the API as it happens, Head Office watches the running total live, and the day closes with one click or automatically at the deadline. The in-app terminal is a demonstration of this flow; production branches integrate their POS directly."),
  ...picture("flows/03-pos-flow.png", 6.5, 740 / 1480, "Figure 3. POS-fed branch: from the till to a closed day."),
  h2("4.1 One sale, end to end"),
  num("The till rings up two fuel purchases and a groceries basket, tendered in ZWG by mobile money."),
  num("The POS posts the sale with its own receipt number as external_id and the branch's API key:"),
  ...code([
    'POST /api/pos/transactions',
    'X-API-Key: brms_xxxxxxxxxxxxxxxxxxxxxxxx',
    '{"external_id": "BYO-WEB-1795682465", "amount": "2310.30", "currency": "ZWG",',
    ' "payment_channel": "Mobile money", "category": "Retail sales", "terminal_id": "WEB-DEMO-01",',
    ' "cashier": "T. Moyo", "items": [{"sku": "GROC-01", "name": "Groceries basket", "qty": 1, "unit_price": 530.94},',
    '                                {"sku": "FUEL-20", "name": "Fuel 20 L", "qty": 2, "unit_price": 889.68}]}',
  ]),
  num("The API checks the key hash, the pos:write scope and the branch binding, confirms ZWG is enabled, confirms the external_id is new for the branch, sets the business date from the time in Africa/Harare, and converts at the rate for that date (ZWG 2,310.30 at 28.6994 is USD 80.50)."),
  num("The response returns the branch's running position for the day:"),
  ...code(['201 Created', '{"accepted": 1, "duplicates": 0, "summary": {"transactions": 87, "refunds": 1,', '  "by_currency": {"USD": "1811.66", "ZWG": "30103.99"}, "total_reporting": "2860.60",', '  "last_transaction_at": "2026-11-26T08:40:57Z", "submission_id": null}}']),
  num("A pos.transaction event is pushed over the WebSocket. On the Head Office dashboard Bulawayo's POS live figure moves from USD 2,780.10 to USD 2,860.60 and its sales count from 86 to 87, with no reload."),
  num("If the till retries the same receipt after a network fault, the API answers accepted 0, duplicates 1 and changes nothing."),
  ...picture("screens/pos-sale.jpg", 5.6, 480 / 640, "Screenshot. The demonstration terminal after a sale: product grid, printed receipt, and the live Today at Bulawayo panel with running totals and the sales log."),
  h2("4.2 Closing the day"),
  table(["Trigger", "What happens", "Result"], [
    ["Branch user clicks Close the day from POS (on the POS panel, the submission form or the workspace task list)", "All of the day's transactions are aggregated into lines by currency, category and payment channel; sales and refunds are counted", "A submission with source POS, status Awaiting review, reference assigned"],
    ["Deadline passes with sales on the feed and no return (auto-close setting on)", "The monitor performs the same aggregation under the branch's user", "Submission created with the comment \"Automatically closed from the POS feed at the submission deadline\"; both sides notified"],
    ["Sale arrives after close", "Falls on the next business day", "No change to the closed day; corrections are versioned amendments"],
  ], [3200, 3300, 2860]),
  spacer(),
  note("Rules the POS vendor builds to: idempotency on external_id, exponential retry on 5xx, an offline queue flushed with /batch in order, refunds as negative amounts, and the business date derived from occurred_at. The full specification is the integration guide on the POS page and in PDF."),
  pageBreak(),
);

// 5 Flow 3 review
children.push(
  h1("5. Flow 3: Review, query, amendment and approval"),
  p("Every submitted figure passes through a finance reviewer. The reviewer can approve it, ask the branch a question, or send it back for correction. Each decision changes the status, notifies the branch, pushes a live event and writes to the audit trail."),
  ...picture("flows/04-status-lifecycle.png", 6.5, 620 / 1480, "Figure 4. Submission status lifecycle. Teal arrows return work to the branch; green arrows lead to approval; the dashed line is the administrator's exceptional reopen."),
  table(["Status", "Meaning", "Who can act", "Next"], [
    ["POS draft", "Feed arriving, day not yet closed", "Branch user, or the deadline monitor", "Awaiting review"],
    ["Awaiting review", "Submitted or amended, not yet decided", "Finance reviewer", "Approved, Queried or Returned"],
    ["Queried", "Reviewer asked for clarification; figures stand", "Branch user responds or amends", "Awaiting review, or Approved directly"],
    ["Returned", "Reviewer requires a correction", "Branch user amends with a reason", "Awaiting review"],
    ["Approved", "Verified; locked against change", "Reviewer reconciles; administrator may reopen with a reason", "Reconciled; counts in approved totals"],
  ], [1500, 3000, 2800, 2060], { boldFirst: true }),
  spacer(),
  ...picture("flows/05-review-flow.png", 6.5, 700 / 1480, "Figure 5. Review, query, amendment and approval across reviewer, system and branch."),
  h2("5.1 Worked example: a queried return"),
  p("Reference REV-20261125-MSV-0179, Masvingo, Tuesday 25 November 2026, net USD 1,684.92 (USD 858.29, ZWG 20,901.29, ZAR 1,725.88), 93 transactions, 78 customers, 3 staff, 9.0 trading hours."),
  num("Tendai Moyo (finance) opens the submission at 20:18, sees the figure is well above the branch's trailing average for a Tuesday, and raises a query: \"Figure is well above the trailing average; confirm against the till report.\"", "steps2"),
  num("The status becomes Queried. Blessing Zhou (Masvingo) receives a notification and sees the query banner on the submission and a red task in the branch workspace: \"Answer the query on REV-20261125-MSV-0179\".", "steps2"),
  num("Blessing either responds (\"Confirmed against till report; month-end stock clearance\") with the figures unchanged, or amends the lines with a reason. Either way the status returns to Awaiting review and the reviewer is notified.", "steps2"),
  num("Tendai approves. The figure locks, counts in approved totals, and can now be reconciled.", "steps2"),
  ...picture("screens/submission-detail.jpg", 5.6, 505 / 800, "Screenshot. The queried submission as the branch user sees it: query banner, Respond and Amend actions, lines with rates, versions and audit trail."),
  h2("5.2 Controls inside the flow"),
  bullet([t("Segregation of duties. ", { bold: true }), t("A reviewer cannot approve a return they captured on a branch's behalf; the Approve button is absent and the API refuses it.")]),
  bullet([t("Notes are mandatory ", { bold: true }), t("for a query, a return or a reopen, so the branch always knows what to do.")]),
  bullet([t("Amendments are versions. ", { bold: true }), t("The version counter increments, a snapshot of the previous header and lines is kept, and the reason, person and time are recorded.")]),
  bullet([t("Approved is locked. ", { bold: true }), t("Only an administrator can reopen, with a reason, and reconciliation is cleared when they do.")]),
  pageBreak(),
);

// 6 Flow 4 reconciliation
children.push(
  h1("6. Flow 4: Reconciliation"),
  p("Approval confirms the return is complete and plausible; reconciliation confirms the money. The reviewer matches the approved figure to the deposit slip, bank statement or till Z-report and records the reference and any variance."),
  table(["Step", "Who", "Action", "Recorded"], [
    ["1", "Finance reviewer", "Opens an approved submission and clicks Reconcile", "Dialog pre-filled with the submitted net amount"],
    ["2", "Finance reviewer", "Enters the amount per the deposit or till records and the reference (for example DEP-261126-MSV)", "Variance is calculated as the dialog is filled"],
    ["3", "System", "Stores reconciled amount, reference and time on the submission", "Audit entry with the variance; live event submission.reconciled"],
    ["4", "Analytics", "Reconciled status appears on the submission and in the integrity indicators", "Unreconciled approved returns are visible to Finance"],
  ], [600, 1700, 4000, 3060]),
  spacer(),
  p("Example: REV-20261126-GWE-0028 approved at USD 2,700.00; deposit slip DEP-1 shows USD 2,700.00; variance 0.00. Had the deposit been USD 2,650.00, the variance of −50.00 would be recorded and visible on the submission and in the audit trail for follow-up."),
);

// 7 Flow 5 FX
children.push(
  h1("7. Flow 5: Exchange rates and multi-currency"),
  p("Branches trade in USD, ZWG and ZAR. The organisation reports in USD. Finance captures the bank rate for each currency each day; the system converts every line at the rate in force on its reporting date and freezes that rate on the line."),
  ...picture("flows/08-fx-conversion.png", 6.5, 420 / 1480, "Figure 8. Conversion on a submission line: the rate for the date is applied to the net and stored with it."),
  h2("7.1 Capturing a rate"),
  num("Finance opens Administration, Exchange rates, chooses the currency, effective date, rate (units per 1 USD) and source (RBZ interbank, auction, bank quote, treasury rate or market).", "steps3"),
  num("The system stores the rate, writes an audit entry and pushes rates.updated so open forms and dashboards show the new rate.", "steps3"),
  num("Historic rates can be bulk-loaded from the exchange-rate Excel template; the import refuses a submission import that needs a rate that does not yet exist.", "steps3"),
  h2("7.2 How a rate is chosen"),
  bullet("The rate used for a line is the latest captured rate with an effective date on or before the reporting date."),
  bullet("A rate captured later for the same date updates that date, but never restates lines already converted: the rate is stored on each line."),
  bullet("The reporting currency always converts at 1. Reports show native totals per currency beside the consolidated figure, and analytics separate growth in local currency from growth in USD when a currency has moved."),
  p("Example: ZWG moved from 20.0587 to 27.1234 per USD across the 90-day analysis window (35.2% local depreciation). Native ZWG revenue grew 43.2% between the two halves of the window, but only 18.9% in USD terms. The analytics page and the board pack state both."),
  pageBreak(),
);

// 8 Flow 6 deadline
children.push(
  h1("8. Flow 6: Deadline monitoring and notifications"),
  p("A background monitor runs every 60 seconds. After the configured deadline it closes POS-fed days that are still open, flags any branch without a return as overdue, and notifies both the branch and Head Office, once per branch per day."),
  ...picture("flows/09-overdue-monitor.png", 6.5, 400 / 1480, "Figure 9. The deadline monitor."),
  table(["Event", "Who is notified", "Where it shows"], [
    ["Submission received", "Head Office (new item to review); branch (confirmation with reference)", "Notification panel, toast, live feed, dashboard"],
    ["Query, return, approval", "Branch; Head Office on the branch's response", "Notification panel, toast, workspace task list, submission banner"],
    ["Overdue at the deadline", "Branch and Head Office", "Red Overdue status on the dashboard, notification, audit entry"],
    ["POS day auto-closed", "Branch and Head Office", "Submission appears Awaiting review with the auto-close comment"],
    ["Rate captured, settings changed, import committed", "Head Office", "Live feed, toast"],
  ], [3000, 3200, 3160]),
  spacer(),
  note("Notifications are in-app. Email or SMS delivery is not wired in this version; the notification function is the single place to add it."),
);

// 9 Flow 7 live dashboard
children.push(
  h1("9. Flow 7: The live dashboard"),
  p("Every change in the system is published as an event over a WebSocket. Connected browsers invalidate the affected views and re-fetch, so the dashboard, submission lists, reports and badges update within a second. Branch users receive only their branch's events; Head Office receives everything."),
  ...picture("screens/hq-dashboard.jpg", 5.6, 364 / 640, "Screenshot. The Head Office control dashboard: rate chips, POS live tile, branches reporting, target attainment, and Revi's read of the day."),
  table(["Tile or column", "Source", "Updates when"], [
    ["Total received", "Sum of submitted returns for the date in USD", "A branch submits or amends"],
    ["Approved", "Sum of approved returns", "A reviewer approves or an administrator reopens"],
    ["POS live, not yet closed", "Running totals from the POS feed for branches that have not closed", "Every POS sale or refund"],
    ["Branches reporting, overdue, awaiting review", "Counts by status for the date", "Any status change or the deadline monitor"],
    ["Rate chips", "Latest rate in force per currency", "Finance captures a rate"],
    ["Branch table and target bars", "Per-branch status, amount, native currencies, attainment against the daily target", "Any of the above"],
    ["Live activity", "The last 80 events received by this browser", "Continuously"],
  ], [3000, 3600, 2760], { boldFirst: true }),
  spacer(),
  p("Each role sees a different dashboard built from the same data: finance reviewers the control dashboard above, management an executive overview with leading and attention lists and no review actions, and branch users a task-first workspace."),
  ...picture("screens/branch-workspace.jpg", 5.6, 505 / 800, "Screenshot. The branch workspace: today's amount against target, the task list with an open query, and Revi's branch-scoped read."),
  pageBreak(),
);

// 10 Flow 8 analytics
children.push(
  h1("10. Flow 8: Analytics, forecasting and scenarios"),
  p("Analytics are computed on the server from submitted and approved figures and refreshed as data arrives. The methods are classical and explainable; the AI layer only narrates them."),
  table(["Analysis", "Method", "What it answers"], [
    ["Forecast", "Weekday seasonal index multiplied by a linear trend fitted to the deseasonalised daily series (56 days); 80% interval from residuals, widening with horizon", "Where revenue is heading over the next 30 days, and how sure we are"],
    ["Backtest", "Train on all but the last 14 days, forecast them, compare with actuals and with a seasonal-naive baseline (same weekday last week)", "Whether the model deserves trust: MAPE, skill versus naive, interval coverage"],
    ["Month-end projection", "Month to date plus the forecast of the remaining days; compared with the simple run-rate, the prior month and the target", "Will we make the month"],
    ["Anomalies", "Robust z-score of each branch-day against the branch's own same-weekday history (median and MAD); flagged at |z| ≥ 3", "Which days need verification"],
    ["League table", "Share, average per day, 28-day growth, volatility (CV), target attainment, ticket size, refund rate, coverage, on-time rate, approval lag", "Who is leading, slipping or unreliable"],
    ["Concentration", "Herfindahl index of branch shares", "How exposed the group is to one branch"],
    ["Currency exposure", "Shares by currency, rate movement, native versus USD growth", "How much growth is price versus exchange rate"],
    ["Scenarios", "Levers applied on top of the per-branch forecast: growth, closure, new branch, currency move with pass-through, price with elasticity, refund rate, weekday uplift, full compliance", "What if"],
  ], [1800, 4400, 3160], { boldFirst: true }),
  spacer(),
  ...picture("screens/analytics-forecast.jpg", 5.6, 360 / 640, "Screenshot. Forecast with 80% band and zoom controls, beside the 14-day hold-out validation (MAPE 4.7% versus 8.1% seasonal-naive on the demonstration data)."),
  h2("10.1 Worked example: a scenario"),
  p("Question: what happens over the next 30 days if ZWG devalues 15% and only half of prices are repriced?"),
  num("The lever is set in the scenario lab (or asked of Revi): fx ZWG rate_change_pct 15, pass_through_pct 50.", "steps4"),
  num("For each branch, the USD value of its ZWG share (about 35% of revenue) is multiplied by (1 + 0.5 × 0.15) / 1.15 = 0.935.", "steps4"),
  num("Result on the demonstration data: baseline USD 554,600 falls to USD 541,219 over 30 days, a 2.4% reduction, with Harare the largest mover in money terms. Month-end projection moves from USD 489,160 to USD 487,619.", "steps4"),
  num("Revi explains the result and names the assumption most likely to be wrong (the pass-through share). The scenario can be exported as a PDF.", "steps4"),
  ...picture("screens/scenario-lab.jpg", 5.6, 360 / 640, "Screenshot. Scenario lab result: baseline versus scenario, delta by branch, and the AI commentary."),
  pageBreak(),
);

// 11 Flow 9 Revi
children.push(
  h1("11. Flow 9: Asking Revi"),
  p("Revi is the assistant that sits on every page. It knows which page is open, calls the system's own tools to read live data, and answers with text, charts, tables, links and generated PDFs. Its access is the user's access."),
  ...picture("flows/06-revi-flow.png", 6.5, 430 / 1480, "Figure 6. From a question to a scoped, tool-backed answer."),
  h2("11.1 Worked example"),
  num("A finance reviewer on the dashboard clicks the suggestion \"Which branch should I call first today?\"", "steps5"),
  num("The server builds the prompt with the user's role and scope (Head Office, all branches) and the page context (date, totals, per-branch rows).", "steps5"),
  num("The model calls get_dashboard. The tool returns today's rows with attainment and gaps to target, plus a chart candidate.", "steps5"),
  num("The answer names Harare first (USD 3,340 below target with POS trading still open), gives a priority table, and offers follow-ups. The exchange is stored in the user's chat history and audited.", "steps5"),
  ...picture("screens/revi-chart.jpg", 5.6, 360 / 640, "Screenshot. Revi answering \"Show the 14-day trend by branch\" with a live multi-series chart and a link into Analytics."),
  h2("11.2 Scope by role"),
  table(["Role", "What Revi can read", "What it refuses"], [
    ["Branch user", "Own branch's position, returns, analytics and forecast; branch-level reports", "Other branches, organisation totals, administration; it says these are outside the user's access"],
    ["Finance reviewer", "All branches, rates, POS feeds, reports including the board pack", "Nothing within the data; it cannot approve or change records"],
    ["Management", "All branches, read-only", "Any action that changes the record"],
    ["Administrator", "Everything", "Nothing within the data"],
  ], [1800, 4000, 3560], { boldFirst: true }),
  spacer(),
  p("Page context sent from a branch user's browser is scrubbed of other branches before it reaches the model, and every tool re-applies the scope on the server. The model never queries the database directly."),
  ...picture("screens/revi-boardpack.jpg", 5.6, 360 / 640, "Screenshot. Revi generating the November board pack on request and returning it as a download in the chat."),
  pageBreak(),
);

// 12 Flow 10 reports
children.push(
  h1("12. Flow 10: Reports and the board pack"),
  p("Reports are generated on the server as formal PDF documents: cover page with the organisation's registration details and logo, running header and footer, page numbers, KPI grids, tables, embedded charts and, when enabled, AI-written commentary. They are produced from the Report centre, from buttons on the relevant pages, from the API, or by asking Revi."),
  table(["Report", "Contents", "Who"], [
    ["Daily revenue report", "Position for one date: totals, branch table with POS live, rates, 14-day trend, management narrative", "All roles (branch users: own branch)"],
    ["Revenue report (period)", "Daily, weekly, monthly or annual figures with breakdowns by branch, category, channel and currency", "All roles"],
    ["Branch performance report", "One branch: trend, forecast with band, weekday profile, anomalies, compliance", "All roles"],
    ["Board pack", "Executive summary, headline performance, trend, branch league, currency exposure, projection, risks and controls, scenarios, recommendations, methodology appendix", "Head Office roles"],
    ["Submission statement", "One return: lines, conversions, versions, audit trail, sign-off block", "All roles (own branch for branch users)"],
    ["Scenario report", "Levers in plain language, baseline versus scenario, per-branch impact, assumptions, commentary", "All roles"],
    ["POS integration guide", "Vendor specification: architecture, authentication, endpoints, payload, errors, go-live checklist, sample code", "Head Office roles"],
  ], [2200, 5000, 2160], { boldFirst: true }),
  spacer(),
  h2("12.1 Generation flow"),
  num("The user picks a kind and parameters (or asks Revi), and chooses whether to include AI commentary.", "steps6"),
  num("The server assembles the data under the user's scope (a branch user cannot produce an organisation-wide report), draws the charts, and asks the model for the narrative sections where requested.", "steps6"),
  num("The PDF is rendered, stored, recorded against the user and audited; the browser downloads it. The file list shows each user their own reports, and Head Office all reports.", "steps6"),
  ...picture("screens/report-centre.jpg", 5.6, 364 / 640, "Screenshot. The Report centre: kind, parameters, AI toggle, and recent reports with their source (Report centre, Revi or export)."),
  pageBreak(),
);

// 13 Flow 11 import
children.push(
  h1("13. Flow 11: Excel import"),
  p("A fresh installation has no history. The Import centre loads it from Excel templates in a two-step flow: validate and preview, then commit. Nothing is written until a file passes validation."),
  ...picture("flows/07-import-flow.png", 6.5, 410 / 1480, "Figure 7. Excel import."),
  table(["Template", "One row is", "Checks on upload"], [
    ["Branches", "A branch: code, name, region, address, manager, phone, daily target, POS flag, opened on", "Unique code; existing codes are updated"],
    ["Users", "An account: username, full name, email, role, branch code, initial password", "Unique username; branch code must exist for branch users; password length; forced change on first sign-in"],
    ["Exchange rates", "A currency, date and rate with source", "Enabled currency; not the reporting currency; no future date; no duplicate currency and date"],
    ["Revenue submissions", "One line: branch, date, currency, category, channel, gross, refunds, transactions, customers, staff, hours, reference, comments, status", "Known branch and codes; rate exists for the date; no existing return for that branch and date; approved status only for administrators"],
  ], [1800, 4000, 3560], { boldFirst: true }),
  spacer(),
  p("Rows for the same branch and date are combined into one submission with several lines. Example: a historic file with two Gweru rows (USD retail cash 2,100.00 and ZWG services mobile money 15,000.00 less 100.00 refunds) and one Mutare row produces two submissions totalling USD 6,046.15 at the rates for that date. On the first attempt the ZWG row was refused because no rate existed for 10 May 2026; after the rate was imported the file committed."),
);

// 14 Flow 12 setup
children.push(
  h1("14. Flow 12: First-run setup"),
  p("A new installation opens the setup wizard rather than a login screen. No demonstration data is loaded unless chosen."),
  num("Organisation: registered name, trading name, company registration number, tax and VAT numbers, address, phone, email, website, fiscal year start, reporting currency.", "steps7"),
  num("Administrator: username, full name, email, password.", "steps7"),
  num("Branches: code, name, region, daily target and POS flag for each (can be added later or imported).", "steps7"),
  num("Preferences: accepted currencies and the daily deadline.", "steps7"),
  num("Review and finish. The administrator signs in, uploads the logo variants, captures today's rates, creates or imports users, and imports historic revenue.", "steps7"),
  note("An evaluator can instead load the demonstration organisation (five branches, six months of multi-currency history, exchange rates and a live POS feed) from the same screen."),
);

// 15 Flow 13 API keys
children.push(
  h1("15. Flow 13: Connecting a POS vendor"),
  num("The administrator enables the POS flag on the branch and sets its daily target.", "steps8"),
  num("The administrator creates an API key named for the branch or terminal group, bound to the branch, scope pos:write, with an expiry. The secret is shown once and handed to the vendor through a secure channel; only its hash is stored.", "steps8"),
  num("The vendor maps POS tender types to payment channels and departments to revenue categories, and implements the call with retry and an offline queue, following the integration guide (on the POS page and as a PDF).", "steps8"),
  num("Sandbox test against the demonstration server: 20 sales, 2 refunds, one duplicate retry, one offline batch flush; the dashboard total and /api/pos/summary match the POS Z-report.", "steps8"),
  num("Parallel run for five trading days against manual returns; variances explained. Then the branch switches to the POS source with manual capture as fallback only.", "steps8"),
  ...picture("screens/api-sheet.jpg", 5.6, 360 / 640, "Screenshot. The API documentation side sheet on the POS page, with the production data flow and copyable sample code."),
  pageBreak(),
);

// Appendices
children.push(
  h1("Appendix A. Permission matrix"),
  table(["Action", "Branch user", "Finance reviewer", "Management", "Administrator"], [
    ["Submit or amend own branch's return", "Yes", "Yes (any branch)", "No", "Yes (any branch)"],
    ["Close a POS day", "Yes", "Yes", "No", "Yes"],
    ["Respond to a query", "Yes", "Yes", "No", "Yes"],
    ["Approve, query, return", "No", "Yes (not own capture)", "No", "Yes (not own capture)"],
    ["Reconcile", "No", "Yes", "No", "Yes"],
    ["Reopen an approved return", "No", "No", "No", "Yes, with reason"],
    ["Capture exchange rates", "No", "Yes", "No", "Yes"],
    ["View other branches or group totals", "No", "Yes", "Yes", "Yes"],
    ["Analytics and scenarios", "Own branch", "All", "All", "All"],
    ["Generate the board pack", "No", "Yes", "Yes", "Yes"],
    ["Other PDF reports", "Own branch", "Yes", "Yes", "Yes"],
    ["Ask Revi", "Own branch", "All", "All", "All"],
    ["Branches, users, configuration, logo", "No", "No", "No", "Yes"],
    ["API keys and imports", "No", "Rates and revenue imports", "No", "Yes"],
    ["Audit trail", "Own branch", "All", "All", "All"],
  ], [3360, 1500, 1700, 1300, 1500], { boldFirst: true }),
  spacer(),
  h1("Appendix B. References, statuses and events"),
  p([t("Submission reference. ", { bold: true }), t("REV-YYYYMMDD-CODE-nnnn: reporting date, branch code, running number per branch. Example: REV-20261126-MSV-0180.")]),
  p([t("Statuses. ", { bold: true }), t("POS draft, Awaiting review (submitted), Queried, Returned, Approved. Dashboard rows additionally show Not yet submitted and Overdue for branches without a return.")]),
  p([t("Live events. ", { bold: true }), t("submission.created, submission.updated, submission.approved, submission.queried, submission.returned, submission.reconciled, pos.transaction, pos.batch, branch.overdue, rates.updated, import.committed, settings.updated, presence.")]),
  p([t("Sources. ", { bold: true }), t("Manual entry, Excel import, POS feed. The source is shown on every submission and used in the integrity indicators.")]),
  h1("Appendix C. Glossary"),
  table(["Term", "Meaning"], [
    ["Reporting currency", "The currency all consolidated figures are expressed in (USD in the demonstration)."],
    ["Native amount", "The amount as tendered in its own currency, before conversion."],
    ["Rate in force", "The latest captured exchange rate with an effective date on or before the reporting date."],
    ["Business date", "The reporting day a POS transaction belongs to, derived from its time in Africa/Harare."],
    ["Idempotent", "A repeated API call with the same external_id changes nothing; retries are safe."],
    ["Attainment", "Revenue as a percentage of the branch's daily target."],
    ["MAPE", "Mean absolute percentage error of a forecast against actuals."],
    ["Skill", "How much better the model is than the seasonal-naive baseline: 1 − MAPE/naive MAPE."],
    ["HHI", "Herfindahl index: the sum of squared percentage shares; above 2,500 is high concentration."],
    ["Robust z-score", "Deviation from the same-weekday median, scaled by the median absolute deviation."],
  ], [2400, 6960], { boldFirst: true }),
);

const doc = new Document({
  creator: "Branch Revenue Management System",
  title: "BRMS System Flows",
  styles: {
    default: { document: { run: { font: FONT, size: 22, color: INK } } },
    paragraphStyles: [
      { id: "Heading1", name: "Heading 1", basedOn: "Normal", next: "Normal", quickFormat: true, run: { font: FONT, size: 32, bold: true, color: INK }, paragraph: { spacing: { before: 360, after: 160 }, keepNext: true, outlineLevel: 0 } },
      { id: "Heading2", name: "Heading 2", basedOn: "Normal", next: "Normal", quickFormat: true, run: { font: FONT, size: 26, bold: true, color: INK }, paragraph: { spacing: { before: 240, after: 120 }, keepNext: true, outlineLevel: 1 } },
      { id: "Heading3", name: "Heading 3", basedOn: "Normal", next: "Normal", quickFormat: true, run: { font: FONT, size: 23, bold: true, color: GREY }, paragraph: { spacing: { before: 200, after: 80 }, keepNext: true, outlineLevel: 2 } },
    ],
  },
  numbering: {
    config: [
      { reference: "bullets", levels: [{ level: 0, format: LevelFormat.BULLET, text: "•", alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 540, hanging: 300 } } } }, { level: 1, format: LevelFormat.BULLET, text: "–", alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 1000, hanging: 300 } } } }] },
      ...["steps", "steps2", "steps3", "steps4", "steps5", "steps6", "steps7", "steps8"].map((ref) => ({ reference: ref, levels: [{ level: 0, format: LevelFormat.DECIMAL, text: "%1.", alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 540, hanging: 360 } } } }] })),
    ],
  },
  sections: [{
    properties: { page: { size: { width: 12240, height: 15840 }, margin: { top: 1300, bottom: 1200, left: 1440, right: 1440 } } },
    headers: { default: new Header({ children: [new Paragraph({ border: { bottom: { style: BorderStyle.SINGLE, size: 4, color: LINE, space: 4 } }, children: [t("ZMB Holdings · Branch Revenue Management System · System Flows", { size: 16, color: GREY })] })] }) },
    footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.RIGHT, children: [t("Confidential · Page ", { size: 16, color: GREY }), new TextRun({ children: [PageNumber.CURRENT], font: FONT, size: 16, color: GREY }), t(" of ", { size: 16, color: GREY }), new TextRun({ children: [PageNumber.TOTAL_PAGES], font: FONT, size: 16, color: GREY })] })] }) },
    children,
  }],
});

Packer.toBuffer(doc).then((buf) => {
  const out = path.join(HERE, "BRMS System Flows.docx");
  fs.writeFileSync(out, buf);
  console.log("written", out, buf.length, "bytes");
});
