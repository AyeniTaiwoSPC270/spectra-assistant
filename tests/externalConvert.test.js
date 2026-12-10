import test from "node:test";
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import JSZip from "jszip";
import { downloadLink, isPrivateHost, ocr, officeToPdf, pdfToImages } from "../lib/spectra/externalConvert.js";

const calls = [];
/** A stand-in for the installed programs: records the call and writes what the real one would. */
function fake(handlers) {
  return async (command, args, options = {}) => {
    calls.push({ command, args, options });
    const handler = handlers[command];
    if (!handler) throw Object.assign(new Error("not found"), { code: "ENOENT" });
    await handler(args, options);
  };
}

const missing = fake({});

test("PDF pages come back as numbered pictures in one zip, capped, with the loss said", async () => {
  const run = fake({
    pdftoppm: async (args) => {
      const prefix = args.at(-1);
      for (const n of ["1", "2", "3"]) await writeFile(`${prefix}-${n}.png`, Buffer.from(`page${n}`));
    },
  });
  const out = await pdfToImages({ buffer: Buffer.from("%PDF"), name: "Notes.pdf", run });
  const zip = await JSZip.loadAsync(out.buffer);
  assert.deepEqual(Object.keys(zip.files).sort(), ["Notes-page-1.png", "Notes-page-2.png", "Notes-page-3.png"]);
  assert.equal(out.pages, 3);
  assert.match(out.report, /Not carried over: selectable text/);
  assert.ok(calls.at(-1).args.includes("-l") && calls.at(-1).args.includes("20"));
  await assert.rejects(pdfToImages({ buffer: Buffer.from("x"), name: "a.docx", run }), (e) => e.code === "UNSUPPORTED");
  await assert.rejects(pdfToImages({ buffer: Buffer.alloc(0), name: "a.pdf", run }), (e) => e.code === "EMPTY_FILE");
});

test("a missing program is named, never reported as a bad file", async () => {
  await assert.rejects(pdfToImages({ buffer: Buffer.from("x"), name: "a.pdf", run: missing }), (e) => e.code === "PROGRAM_MISSING" && /poppler/.test(e.message));
  await assert.rejects(ocr({ buffer: Buffer.from("x"), name: "a.png", run: missing }), (e) => e.code === "PROGRAM_MISSING" && /tesseract/.test(e.message));
  await assert.rejects(officeToPdf({ buffer: Buffer.from("x"), name: "a.docx", run: missing }), (e) => e.code === "PROGRAM_MISSING" && /LibreOffice/.test(e.message));
  await assert.rejects(downloadLink({ url: "https://example.com/v", run: missing }), (e) => e.code === "PROGRAM_MISSING" && /yt-dlp/.test(e.message));
});

test("OCR reads a picture into text or a searchable PDF, and a scanned PDF page by page", async () => {
  const tess = async (args) => {
    const [, out, , , kind] = args;
    if (kind === "pdf") await writeFile(`${out}.pdf`, Buffer.from("%PDF-searchable"));
    else await writeFile(`${out}.txt`, args[0].includes("page") ? `words of ${path.basename(args[0])}\n` : "Receipt total 4,500\n");
  };
  const run = fake({
    tesseract: tess,
    pdftoppm: async (args) => {
      for (const n of ["1", "2"]) await writeFile(`${args.at(-1)}-${n}.png`, "png");
    },
  });
  const text = await ocr({ buffer: Buffer.from("png"), name: "receipt.png", run });
  assert.equal(text.buffer.toString(), "Receipt total 4,500\n");
  assert.match(text.report, /check names, numbers/);
  const searchable = await ocr({ buffer: Buffer.from("png"), name: "receipt.jpg", to: "pdf", run });
  assert.equal(searchable.format, "pdf");
  assert.equal(searchable.fileName, "receipt-searchable.pdf");
  const scanned = await ocr({ buffer: Buffer.from("%PDF"), name: "scan.pdf", run });
  assert.match(scanned.buffer.toString(), /words of page-1\.png\n\nwords of page-2\.png/);
  await assert.rejects(ocr({ buffer: Buffer.from("x"), name: "scan.pdf", to: "pdf", run }), (e) => e.code === "UNSUPPORTED");
  await assert.rejects(ocr({ buffer: Buffer.from("x"), name: "a.png", language: "eng; rm -rf", run }), (e) => e.code === "BAD_LANGUAGE");
  await assert.rejects(ocr({ buffer: Buffer.from("x"), name: "a.zip", run }), (e) => e.code === "UNSUPPORTED");
});

test("an office file becomes a PDF through LibreOffice, in a private home folder", async () => {
  const run = fake({ soffice: async (args) => writeFile(path.join(args[args.indexOf("--outdir") + 1], "in.pdf"), Buffer.from("%PDF-laid-out")) });
  const out = await officeToPdf({ buffer: Buffer.from("pptx"), name: "Deck.pptx", run });
  assert.equal(out.fileName, "Deck.pdf");
  assert.match(out.report, /keeps|Kept: the pages/);
  const call = calls.at(-1);
  assert.equal(call.args[call.args.indexOf("--convert-to") + 1], "pdf");
  assert.ok(call.options.env.HOME);
  await assert.rejects(officeToPdf({ buffer: Buffer.from("x"), name: "a.exe", run }), (e) => e.code === "UNSUPPORTED");
});

test("links: public ones are fetched with a size cap, private addresses and odd schemes are refused", async () => {
  const run = fake({ "yt-dlp": async (args) => writeFile(args[args.indexOf("-o") + 1].replace("%(ext)s", "mp4"), Buffer.from("video")) });
  const out = await downloadLink({ url: "https://example.com/watch?v=1", run });
  assert.equal(out.fileName, "download.mp4");
  const call = calls.at(-1);
  assert.ok(call.args.includes("--no-playlist") && call.args.includes("--max-filesize"));
  const audio = await downloadLink({ url: "https://example.com/watch?v=1", audioOnly: true, run });
  assert.ok(calls.at(-1).args.includes("-x"));
  assert.match(audio.report, /sound only/);
  for (const bad of ["http://localhost:3000/x", "http://127.0.0.1/x", "http://10.0.0.5/x", "http://192.168.1.2/x", "http://100.98.84.88/x", "http://169.254.169.254/latest", "http://[::1]/x", "http://box.ts.net/x"])
    await assert.rejects(downloadLink({ url: bad, run }), (e) => e.code === "BAD_LINK", bad);
  await assert.rejects(downloadLink({ url: "file:///etc/passwd", run }), (e) => e.code === "BAD_LINK");
  await assert.rejects(downloadLink({ url: "not a link", run }), (e) => e.code === "BAD_LINK");
  assert.equal(isPrivateHost("example.com"), false);
  assert.equal(isPrivateHost("172.32.0.1"), false);
  assert.equal(isPrivateHost("172.16.0.1"), true);
});
