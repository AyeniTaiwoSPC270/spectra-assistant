import test from "node:test";
import assert from "node:assert/strict";
import JSZip from "jszip";
import { convertSpreadsheet } from "../lib/spectra/spreadsheet.js";
import { parseCsv } from "../lib/spectra/dataConvert.js";

// A workbook laid out the way Excel writes one: shared strings, a gap between columns, numbers, booleans, a rich-text string.
async function excelStyleWorkbook() {
  const zip = new JSZip();
  zip.file("[Content_Types].xml", '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>');
  zip.file(
    "xl/sharedStrings.xml",
    '<?xml version="1.0"?><sst><si><t>Name</t></si><si><t>Score</t></si><si><r><t>Ada </t></r><r><t>&amp; Co</t></r></si><si><t xml:space="preserve">Bob</t></si><si><t>Pass</t></si></sst>',
  );
  zip.file(
    "xl/worksheets/sheet1.xml",
    '<?xml version="1.0"?><worksheet><sheetData>' +
      '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c><c r="D1" t="s"><v>4</v></c></row>' +
      '<row r="2"><c r="A2" t="s"><v>2</v></c><c r="C2"><v>91.5</v></c><c r="D2" t="b"><v>1</v></c></row>' +
      '<row r="4"><c r="A4" t="s"><v>3</v></c><c r="C4"><v>40</v></c><c r="D4" t="inlineStr"><is><t>no, \"quoted\"</t></is></c></row>' +
      "</sheetData></worksheet>",
  );
  return zip.generateAsync({ type: "nodebuffer" });
}

test("an Excel-style workbook becomes csv: shared strings, rich text, gaps, numbers, booleans and blank rows", async () => {
  const out = await convertSpreadsheet({ buffer: await excelStyleWorkbook(), from: "xlsx", to: "csv" });
  assert.deepEqual(parseCsv(out.text), [
    ["Name", "", "Score", "Pass"],
    ["Ada & Co", "", "91.5", "TRUE"],
    [""],
    ["Bob", "", "40", 'no, "quoted"'],
  ]);
  assert.match(out.report, /first sheet/i);
  assert.match(out.report, /formulas|dates/i);
});

test("csv to xlsx and back keeps every cell, keeps real numbers as numbers and text that looks like numbers as text", async () => {
  const rows = [["id", "name", "note"], ["007", "Ada, L.", 'said "hi"'], ["12", "Bob", "line\nbreak"], ["3.5", "", "x"]];
  const csv = rows.map((row) => row.map((cell) => (/[",\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell)).join(",")).join("\n");
  const book = await convertSpreadsheet({ text: csv, from: "csv", to: "xlsx" });
  assert.ok(Buffer.isBuffer(book.buffer));
  const zip = await JSZip.loadAsync(book.buffer);
  const sheet = await zip.file("xl/worksheets/sheet1.xml").async("string");
  assert.match(sheet, /<c r="A3"[^>]*><v>12<\/v><\/c>/, "12 is a number");
  assert.match(sheet, /<c r="A2"[^>]*t="inlineStr"/, "007 keeps its zeros, so it is text");
  const back = await convertSpreadsheet({ buffer: book.buffer, from: "xlsx", to: "csv" });
  assert.deepEqual(parseCsv(back.text), rows);
});

test("a file that is not a workbook, an empty workbook and unsupported pairs are refused with a reason", async () => {
  await assert.rejects(convertSpreadsheet({ buffer: Buffer.from("not a zip"), from: "xlsx", to: "csv" }), (e) => e.code === "INVALID_INPUT");
  const empty = new JSZip();
  empty.file("[Content_Types].xml", "<Types/>");
  await assert.rejects(
    convertSpreadsheet({ buffer: await empty.generateAsync({ type: "nodebuffer" }), from: "xlsx", to: "csv" }),
    (e) => e.code === "INVALID_INPUT" && /no sheet/i.test(e.message),
  );
  await assert.rejects(convertSpreadsheet({ text: "a", from: "csv", to: "pptx" }), (e) => e.code === "UNSUPPORTED");
  await assert.rejects(convertSpreadsheet({ text: " ", from: "csv", to: "xlsx" }), (e) => e.code === "EMPTY_FILE");
});
