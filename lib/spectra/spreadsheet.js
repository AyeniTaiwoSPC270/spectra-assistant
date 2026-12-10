import JSZip from "jszip";
import { findPair, lossReport } from "./convertMatrix.js";
import { parseCsv, toCsv } from "./dataConvert.js";
import { ConvertError } from "./mediaConvert.js";

/** xlsx is a zip of XML, so reading and writing it needs nothing beyond the zip library the documents already use. */

const decodeXml = (text) =>
  String(text)
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&amp;/g, "&");
const encodeXml = (text) => String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** "AB" -> 27 (zero-based 27 means AB is the 28th column; A is 0). */
function columnIndex(letters) {
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

function columnLetters(index) {
  let n = index + 1;
  let out = "";
  while (n > 0) {
    out = String.fromCharCode(65 + ((n - 1) % 26)) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function textOf(xml) {
  return [...String(xml).matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((m) => decodeXml(m[1])).join("");
}

async function xlsxToCsv(buffer) {
  let zip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch {
    throw new ConvertError("INVALID_INPUT", "That file is not a spreadsheet I can open (it is not a valid .xlsx).");
  }
  const sheetName = zip.file("xl/worksheets/sheet1.xml") ? "xl/worksheets/sheet1.xml" : Object.keys(zip.files).find((name) => /^xl\/worksheets\/[^/]+\.xml$/.test(name));
  if (!sheetName) throw new ConvertError("INVALID_INPUT", "I found no sheet in that workbook.");
  const shared = zip.file("xl/sharedStrings.xml")
    ? [...(await zip.file("xl/sharedStrings.xml").async("string")).matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map((m) => textOf(m[1]))
    : [];
  const sheet = await zip.file(sheetName).async("string");
  const rows = [];
  for (const rowMatch of sheet.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>/g)) {
    const rowNumber = Number(/\br="(\d+)"/.exec(rowMatch[1])?.[1] ?? rows.length + 1);
    const cells = [];
    for (const cell of rowMatch[2].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cell[1];
      const ref = /\br="([A-Z]+)\d+"/.exec(attrs)?.[1];
      const type = /\bt="([^"]*)"/.exec(attrs)?.[1] ?? "n";
      const body = cell[2] ?? "";
      const raw = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
      let value = "";
      if (type === "s") value = shared[Number(raw)] ?? "";
      else if (type === "inlineStr") value = textOf(body);
      else if (type === "b") value = raw === "1" ? "TRUE" : "FALSE";
      else if (raw !== undefined) value = decodeXml(raw);
      const at = ref ? columnIndex(ref) : cells.length;
      while (cells.length < at) cells.push("");
      cells[at] = value;
    }
    while (rows.length < rowNumber - 1) rows.push([""]);
    rows[rowNumber - 1] = cells.length ? cells : [""];
  }
  if (!rows.length) throw new ConvertError("EMPTY_FILE", "That sheet has no cells.");
  return {
    text: toCsv(rows),
    report:
      "Kept: the cell values of the first sheet. Not carried over: other sheets, formulas (you get the last calculated value), formatting, colours, charts, and dates, which come out as the number Excel stores them as.",
  };
}

const NUMBER = /^-?(0|[1-9]\d{0,14})(\.\d+)?$/;

async function csvToXlsx(text) {
  const rows = parseCsv(text);
  if (!rows.length) throw new ConvertError("EMPTY_FILE", "That file has no rows.");
  const sheetRows = rows
    .map((row, r) => {
      const cells = row
        .map((value, c) => {
          if (value === "") return "";
          const ref = `${columnLetters(c)}${r + 1}`;
          return NUMBER.test(value)
            ? `<c r="${ref}"><v>${value}</v></c>`
            : `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${encodeXml(value)}</t></is></c>`;
        })
        .join("");
      return `<row r="${r + 1}">${cells}</row>`;
    })
    .join("");
  const zip = new JSZip();
  zip.file(
    "[Content_Types].xml",
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
  );
  zip.file(
    "_rels/.rels",
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
  );
  zip.file(
    "xl/workbook.xml",
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>',
  );
  zip.file(
    "xl/_rels/workbook.xml.rels",
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
  );
  zip.file(
    "xl/worksheets/sheet1.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${sheetRows}</sheetData></worksheet>`,
  );
  return {
    buffer: await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" }),
    report:
      "Kept: every cell. Plain numbers become numbers; anything with a leading zero or other characters stays text, so ids like 007 are safe. No formatting, formulas or column widths are added.",
  };
}

/** csv to xlsx and xlsx to csv. Text in for csv, a Buffer in for xlsx. */
export async function convertSpreadsheet({ text, buffer, from, to }) {
  const pair = findPair(from, to);
  if (!pair || pair.engine !== "convert_data" || !((from === "xlsx" && to === "csv") || (from === "csv" && to === "xlsx")))
    throw new ConvertError("UNSUPPORTED", lossReport(from, to));
  if (from === "xlsx") {
    if (!buffer?.length) throw new ConvertError("EMPTY_FILE", "That file is empty.");
    const out = await xlsxToCsv(buffer);
    return { text: out.text, format: "csv", report: out.report };
  }
  if (!String(text ?? "").trim()) throw new ConvertError("EMPTY_FILE", "That file is empty.");
  const out = await csvToXlsx(String(text));
  return { buffer: out.buffer, format: "xlsx", report: out.report };
}
