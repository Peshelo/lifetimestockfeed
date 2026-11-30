/* Shared docx-js helpers for the BRMS documents (user manual, academic report, system flows). */
const fs = require("fs");
const path = require("path");
const {
  AlignmentType, BorderStyle, Document, Footer, Header, HeadingLevel, ImageRun, LevelFormat, PageBreak, PageNumber, Paragraph,
  ShadingType, Table, TableCell, TableOfContents, TableRow, TextRun, WidthType, VerticalAlign,
} = require("docx");

const HERE = __dirname;
const FONT = "Arial";
const INK = "161616", GREY = "525252", BLUE = "0F62FE", LINE = "E0E0E0", ZEBRA = "F4F4F4", TINT = "EDF5FF";
const COL = 9360; // 6.5in text width in DXA

let stepSeq = 0;
const stepRefs = [];

/** Read PNG or JPEG pixel dimensions without a dependency. */
function imageSize(buf) {
  if (buf[0] === 0x89 && buf[1] === 0x50) return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
  let i = 2;
  while (i < buf.length) {
    if (buf[i] !== 0xff) { i++; continue; }
    const marker = buf[i + 1];
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
    i += 2 + buf.readUInt16BE(i + 2);
  }
  return { w: 1600, h: 900 };
}

const t = (text, opts = {}) => new TextRun({ text, font: FONT, size: 22, color: INK, ...opts });
const p = (text, opts = {}) => new Paragraph({ spacing: { after: 120, line: 300 }, ...opts, children: Array.isArray(text) ? text : [t(text)] });
const pj = (text, opts = {}) => p(text, { alignment: AlignmentType.JUSTIFIED, ...opts });
const h1 = (text) => new Paragraph({ heading: HeadingLevel.HEADING_1, children: [t(text, { size: 32, bold: true })] });
const h2 = (text) => new Paragraph({ heading: HeadingLevel.HEADING_2, children: [t(text, { size: 26, bold: true })] });
const h3 = (text) => new Paragraph({ heading: HeadingLevel.HEADING_3, children: [t(text, { size: 23, bold: true, color: GREY })] });
const bullet = (text, level = 0) => new Paragraph({ numbering: { reference: "bullets", level }, spacing: { after: 60, line: 290 }, children: Array.isArray(text) ? text : [t(text)] });
function numbered(items) {
  const ref = `steps${++stepSeq}`;
  stepRefs.push(ref);
  return items.map((it) => new Paragraph({ numbering: { reference: ref, level: 0 }, spacing: { after: 70, line: 290 }, children: Array.isArray(it) ? it : [t(it)] }));
}
const note = (text, fill = TINT) => new Paragraph({ spacing: { before: 60, after: 160 }, indent: { left: 200, right: 200 }, shading: { type: ShadingType.CLEAR, fill, color: "auto" }, border: { left: { style: BorderStyle.SINGLE, size: 18, color: BLUE, space: 8 } }, children: Array.isArray(text) ? text : [t(text, { size: 20 })] });
const code = (lines) => lines.map((l) => new Paragraph({ spacing: { after: 0, line: 260 }, shading: { type: ShadingType.CLEAR, fill: "F4F4F4", color: "auto" }, indent: { left: 240, right: 240 }, children: [new TextRun({ text: l || " ", font: "Consolas", size: 18, color: INK })] })).concat([new Paragraph({ spacing: { after: 160 }, children: [] })]);
const caption = (text) => new Paragraph({ spacing: { before: 60, after: 240 }, children: [t(text, { size: 18, italics: true, color: GREY })] });
const spacer = () => new Paragraph({ spacing: { after: 200 }, children: [] });
const pageBreak = () => new Paragraph({ children: [new PageBreak()] });
const quote = (text) => new Paragraph({ spacing: { before: 60, after: 160 }, indent: { left: 540, right: 540 }, children: [t(text, { italics: true, size: 21 })] });

function picture(file, widthIn, cap, opts = {}) {
  const full = path.join(HERE, file);
  if (!fs.existsSync(full)) return [p(`[missing figure: ${file}]`, { alignment: AlignmentType.CENTER })];
  const data = fs.readFileSync(full);
  const { w: pw, h: ph } = imageSize(data);
  const w = Math.round(widthIn * 96), h = Math.round(widthIn * 96 * ph / pw);
  const type = file.toLowerCase().endsWith(".png") ? "png" : "jpg";
  const b = { style: BorderStyle.SINGLE, size: 4, color: LINE, space: 4 };
  const framed = opts.frame ?? (file.includes("screens/") || file.startsWith("sample-"));
  return [new Paragraph({ spacing: { before: 120, after: 0 }, alignment: AlignmentType.CENTER, keepNext: true, border: framed ? { top: b, bottom: b, left: b, right: b } : undefined, children: [new ImageRun({ type, data, transformation: { width: w, height: h } })] }), caption(cap)];
}

function table(headers, rows, widths, opts = {}) {
  const total = widths.reduce((a, b) => a + b, 0);
  const cell = (text, i, head = false, zebra = false) => new TableCell({
    width: { size: widths[i], type: WidthType.DXA }, verticalAlign: VerticalAlign.CENTER,
    shading: head ? { type: ShadingType.CLEAR, fill: INK, color: "auto" } : zebra ? { type: ShadingType.CLEAR, fill: ZEBRA, color: "auto" } : undefined,
    margins: { top: 70, bottom: 70, left: 100, right: 100 },
    children: [new Paragraph({ spacing: { after: 0, line: 260 }, children: [new TextRun({ text: String(text ?? ""), font: FONT, size: opts.size ?? 19, bold: head || (opts.boldFirst && i === 0), color: head ? "FFFFFF" : INK })] })],
  });
  return new Table({
    width: { size: total, type: WidthType.DXA }, columnWidths: widths,
    borders: { top: { style: BorderStyle.SINGLE, size: 4, color: LINE }, bottom: { style: BorderStyle.SINGLE, size: 4, color: LINE }, left: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" }, right: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" }, insideHorizontal: { style: BorderStyle.SINGLE, size: 4, color: LINE }, insideVertical: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" } },
    rows: [new TableRow({ tableHeader: true, children: headers.map((hd, i) => cell(hd, i, true)) }), ...rows.map((r, ri) => new TableRow({ cantSplit: true, children: r.map((c, i) => cell(c, i, false, ri % 2 === 1)) }))],
  });
}

function cover({ eyebrow, title, subtitle, meta, footnote, logo = "screens/logo.png" }) {
  const out = [];
  if (fs.existsSync(path.join(HERE, logo))) out.push(new Paragraph({ spacing: { before: 1200, after: 400 }, children: [new ImageRun({ type: "png", data: fs.readFileSync(path.join(HERE, logo)), transformation: { width: 300, height: 77 } })] }));
  out.push(new Paragraph({ spacing: { before: fs.existsSync(path.join(HERE, logo)) ? 0 : 1600, after: 120 }, children: [t(eyebrow, { size: 20, color: GREY, bold: true })] }));
  out.push(new Paragraph({ spacing: { after: 200 }, children: [t(title, { size: 52, bold: true })] }));
  if (subtitle) out.push(new Paragraph({ spacing: { after: 600 }, children: [t(subtitle, { size: 26, color: GREY })] }));
  if (meta) out.push(table(["Item", "Detail"], meta, [2400, 6960], { boldFirst: true }));
  if (footnote) out.push(new Paragraph({ spacing: { before: 1800 }, children: [t(footnote, { size: 18, color: GREY, italics: true })] }));
  out.push(pageBreak());
  return out;
}

const toc = () => [h1("Contents"), new TableOfContents("Contents", { hyperlink: true, headingStyleRange: "1-2" }), pageBreak()];

function makeDoc(children, { title, headerText, footerText }) {
  return new Document({
    creator: "Branch Revenue Management System", title,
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
        ...stepRefs.map((ref) => ({ reference: ref, levels: [{ level: 0, format: LevelFormat.DECIMAL, text: "%1.", alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 540, hanging: 360 } } } }] })),
      ],
    },
    sections: [{
      properties: { page: { size: { width: 12240, height: 15840 }, margin: { top: 1300, bottom: 1200, left: 1440, right: 1440 } } },
      headers: { default: new Header({ children: [new Paragraph({ border: { bottom: { style: BorderStyle.SINGLE, size: 4, color: LINE, space: 4 } }, children: [t(headerText, { size: 16, color: GREY })] })] }) },
      footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.RIGHT, children: [t(`${footerText} · Page `, { size: 16, color: GREY }), new TextRun({ children: [PageNumber.CURRENT], font: FONT, size: 16, color: GREY }), t(" of ", { size: 16, color: GREY }), new TextRun({ children: [PageNumber.TOTAL_PAGES], font: FONT, size: 16, color: GREY })] })] }) },
      children,
    }],
  });
}

module.exports = { t, p, pj, h1, h2, h3, bullet, numbered, note, code, caption, spacer, pageBreak, quote, picture, table, cover, toc, makeDoc, COL, GREY, INK, BLUE };
