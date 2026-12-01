#!/usr/bin/env node
/**
 * Render docs/TOOLBOOK.md to docs/TOOLBOOK.pdf.
 *
 * Deliberately small: this handles the exact Markdown subset the toolbook uses
 * (headings, paragraphs, bullets, numbered items, tables, fenced code and
 * horizontal rules) and nothing else, so the PDF mirrors the Markdown without
 * pulling in a full parser.
 *
 *   node scripts/render-toolbook.js [input.md] [output.pdf]
 */
import { createWriteStream, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import PDFDocument from "pdfkit";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const INPUT = path.resolve(ROOT, process.argv[2] || "docs/TOOLBOOK.md");
const OUTPUT = path.resolve(ROOT, process.argv[3] || "docs/TOOLBOOK.pdf");

const MARGIN = 56;
const BOTTOM = 64;
const INK = "#1c1b19";
const MUTED = "#6b6660";
const RULE = "#d8d2c8";
const ACCENT = "#8a4b1f";
const CODE_BG = "#f4f1ea";

// Helvetica's WinAnsi encoding cannot draw these; keep the reader from seeing junk.
const GLYPHS = {
  "\u2264": "<=",
  "\u2265": ">=",
  "\u2248": "~",
  "\u2192": "->",
  "\u2190": "<-",
  "\u2713": "yes",
  "\u2717": "no",
  "\u00d7": "x",
  "\u2260": "!=",
  "\u2022": "-",
};

function clean(text) {
  let out = String(text);
  for (const [from, to] of Object.entries(GLYPHS)) out = out.split(from).join(to);
  out = out
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/(^|[^*])\*([^*]+)\*/g, "$1$2")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
  // Anything else outside Latin-1 would render as a blank box.
  // eslint-disable-next-line no-control-regex -- the kept range starts at NUL on purpose.
  return out.replace(/[^\u0000-\u024F\u2010-\u2015\u2018\u2019\u201C\u201D\u2026\u00b7]/g, "");
}

async function readMarkdown() {
  const { readFile } = await import("node:fs/promises");
  return readFile(INPUT, "utf8");
}

function parseTableRow(line) {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());
}

const isSeparator = (line) => /^\|?[\s:-]*-[\s|:-]*\|?$/.test(line.trim()) && line.includes("-") && line.includes("|");

function render(markdown) {
  const doc = new PDFDocument({
    size: "A4",
    margins: { top: MARGIN, left: MARGIN, right: MARGIN, bottom: BOTTOM },
    bufferPages: true,
    info: {
      Title: "The Spectra Toolbook",
      Author: "Spectra",
      Subject: "Every Spectra tool, direct command and WhatsApp command",
    },
  });
  doc.pipe(createWriteStream(OUTPUT));

  const width = doc.page.width - MARGIN * 2;
  const bottom = doc.page.height - BOTTOM;

  const space = (needed) => {
    if (doc.y + needed > bottom) doc.addPage();
  };

  function paragraph(text, { size = 10, color = INK, gap = 4, indent = 0, lineGap = 1.6 } = {}) {
    doc.font("Helvetica").fontSize(size).fillColor(color);
    doc.text(clean(text), MARGIN + indent, doc.y, { width: width - indent, lineGap, align: "left" });
    doc.y += gap;
  }

  function heading(text, level) {
    const specs = {
      1: { size: 26, gapBefore: 0, gapAfter: 14, color: ACCENT },
      2: { size: 16, gapBefore: 22, gapAfter: 8, color: ACCENT },
      3: { size: 12.5, gapBefore: 16, gapAfter: 5, color: INK },
      4: { size: 11, gapBefore: 11, gapAfter: 3, color: INK },
    }[level];
    space(specs.size + specs.gapBefore + 28);
    doc.y += specs.gapBefore;
    doc.font("Helvetica-Bold").fontSize(specs.size).fillColor(specs.color);
    doc.text(clean(text), MARGIN, doc.y, { width });
    doc.y += specs.gapAfter;
    if (level <= 2) {
      doc
        .moveTo(MARGIN, doc.y - 2)
        .lineTo(MARGIN + width, doc.y - 2)
        .lineWidth(0.7)
        .strokeColor(RULE)
        .stroke();
      doc.y += 6;
    }
  }

  function table(rows) {
    const columns = Math.max(...rows.map((r) => r.length));
    const cells = rows.map((r) => Array.from({ length: columns }, (_, i) => clean(r[i] ?? "")));
    const weights = Array.from({ length: columns }, (_, i) => {
      const longest = Math.max(...cells.map((r) => r[i].length), 6);
      return Math.min(longest, 70);
    });
    const totalWeight = weights.reduce((a, b) => a + b, 0);
    const widths = weights.map((w) => (w / totalWeight) * width);

    const size = 8.5;
    const padding = 4;

    for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
      const isHeader = rowIndex === 0;
      const rowY = doc.y;
      const heights = cells[rowIndex].map((cell, i) => {
        doc.font(isHeader ? "Helvetica-Bold" : "Helvetica").fontSize(size);
        return doc.heightOfString(cell || " ", { width: widths[i] - padding * 2, lineGap: 0.8 });
      });
      const rowHeight = Math.max(...heights) + padding * 2;

      if (rowY + rowHeight > bottom) {
        doc.addPage();
        table(rows.slice(rowIndex));
        return;
      }

      if (isHeader) {
        doc.save().rect(MARGIN, rowY, width, rowHeight).fill("#f0ebe1").restore();
      }
      doc
        .moveTo(MARGIN, rowY + rowHeight)
        .lineTo(MARGIN + width, rowY + rowHeight)
        .lineWidth(0.4)
        .strokeColor(RULE)
        .stroke();

      let x = MARGIN;
      cells[rowIndex].forEach((cell, i) => {
        doc
          .font(isHeader ? "Helvetica-Bold" : "Helvetica")
          .fontSize(size)
          .fillColor(isHeader ? INK : "#2b2925")
          .text(cell, x + padding, rowY + padding, { width: widths[i] - padding * 2, lineGap: 0.8 });
        x += widths[i];
      });
      doc.y = rowY + rowHeight;
    }
    doc.y += 8;
  }

  function codeBlock(body) {
    const inner = body.map(clean).join("\n");
    doc.font("Courier").fontSize(8.5);
    const height = doc.heightOfString(inner || " ", { width: width - 16, lineGap: 1 });
    space(height + 20);
    const top = doc.y;
    doc.save().rect(MARGIN, top, width, height + 14).fill(CODE_BG).restore();
    doc.fillColor(INK).text(inner, MARGIN + 8, top + 7, { width: width - 16, lineGap: 1 });
    doc.y = top + height + 20;
  }

  const source = markdown.replace(/\r\n/g, "\n").split("\n");
  let index = 0;
  let titleDone = false;

  while (index < source.length) {
    const line = source[index];
    const trimmed = line.trim();

    if (!trimmed) {
      index += 1;
      continue;
    }

    // Fenced code
    if (trimmed.startsWith("```")) {
      const body = [];
      index += 1;
      while (index < source.length && !source[index].trim().startsWith("```")) {
        body.push(source[index]);
        index += 1;
      }
      index += 1;
      codeBlock(body);
      continue;
    }

    // Table
    if (trimmed.startsWith("|") && source[index + 1] && isSeparator(source[index + 1])) {
      const rows = [parseTableRow(trimmed)];
      index += 2;
      while (index < source.length && source[index].trim().startsWith("|")) {
        rows.push(parseTableRow(source[index]));
        index += 1;
      }
      table(rows);
      continue;
    }

    // Headings
    const headingMatch = /^(#{1,4})\s+(.*)$/.exec(trimmed);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const text = headingMatch[2];
      if (level === 1 && !titleDone) {
        titleDone = true;
        doc.y = 150;
        doc.font("Helvetica-Bold").fontSize(32).fillColor(ACCENT).text(clean(text), MARGIN, doc.y, { width });
        doc.y += 10;
        doc
          .moveTo(MARGIN, doc.y)
          .lineTo(MARGIN + 120, doc.y)
          .lineWidth(2)
          .strokeColor(ACCENT)
          .stroke();
        doc.y += 16;
        doc
          .font("Helvetica")
          .fontSize(11)
          .fillColor(MUTED)
          .text("Every tool, every direct command, every WhatsApp command — with what each one does, how to ask for it, and how it fails.", MARGIN, doc.y, {
            width: width * 0.8,
            lineGap: 2,
          });
        doc.addPage();
        doc.y = MARGIN;
        index += 1;
        continue;
      }
      heading(text, level);
      index += 1;
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      space(14);
      doc.y += 6;
      doc
        .moveTo(MARGIN, doc.y)
        .lineTo(MARGIN + width, doc.y)
        .lineWidth(0.5)
        .strokeColor(RULE)
        .stroke();
      doc.y += 8;
      index += 1;
      continue;
    }

    // Blockquote
    if (trimmed.startsWith("> ")) {
      doc.font("Helvetica-Oblique").fontSize(10).fillColor(MUTED);
      doc.text(clean(trimmed.slice(2)), MARGIN + 14, doc.y, { width: width - 14, lineGap: 1.6 });
      doc.y += 5;
      index += 1;
      continue;
    }

    // Bullet / numbered list
    const bullet = /^[-*]\s+(.*)$/.exec(trimmed);
    const numbered = /^(\d+)\.\s+(.*)$/.exec(trimmed);
    if (bullet || numbered) {
      const marker = bullet ? "\u2022" : `${numbered[1]}.`;
      const text = bullet ? bullet[1] : numbered[2];
      const indent = 14;
      doc.font("Helvetica").fontSize(10).fillColor(INK);
      const markerWidth = bullet ? 10 : doc.widthOfString(`${numbered[1]}.`) + 5;
      space(14);
      const startY = doc.y;
      doc.fillColor(MUTED).text(marker, MARGIN + 2, startY, { width: markerWidth });
      doc.fillColor(INK).text(clean(text), MARGIN + indent, startY, { width: width - indent, lineGap: 1.6 });
      doc.y += 3;
      index += 1;
      continue;
    }

    paragraph(trimmed);
    index += 1;
  }

  // Footer page numbers
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i += 1) {
    doc.switchToPage(i);
    doc
      .font("Helvetica")
      .fontSize(8)
      .fillColor(MUTED)
      .text(`The Spectra Toolbook — ${i + 1} / ${range.count}`, MARGIN, doc.page.height - 38, {
        width,
        align: "center",
        lineBreak: false,
      });
  }

  doc.end();
  return new Promise((resolve, reject) => {
    doc.on("end", resolve);
    doc.on("error", reject);
  });
}

if (!existsSync(INPUT)) {
  console.error(`No Markdown at ${INPUT}`);
  process.exit(1);
}

const markdown = await readMarkdown();
await render(markdown);
console.log(`Wrote ${OUTPUT}`);
