import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import test from "node:test";
import JSZip from "jszip";
import sharp from "sharp";
import {
  buildPdf,
  buildSlides,
  convertDocument,
  convertImage,
  createMediaTools,
  readDocumentText,
  removeFlatColour,
  renderPicture,
} from "../lib/spectra/media.js";
import { renderPdf } from "../lib/spectra/docs.js";

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
const JPEG = Buffer.from([0xff, 0xd8]);

function serve(files) {
  return new Promise((resolve) => {
    const server = createServer((request, response) => {
      const hit = files[request.url];
      if (!hit) {
        response.writeHead(404).end("no");
        return;
      }
      response.writeHead(200, { "Content-Type": hit.type }).end(hit.body);
    });
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({ base: `http://127.0.0.1:${port}`, close: () => new Promise((done) => server.close(done)) });
    });
  });
}

test("a code file he sends is read as words, not turned away as binary", async () => {
  const source = Buffer.from("<!doctype html>\n<html><body><h1>Hi</h1></body></html>\n", "utf8");
  const read = await readDocumentText(source, { name: "page.html", mimetype: "text/html" });
  assert.equal(read.kind, "text");
  assert.match(read.text, /<h1>Hi<\/h1>/);
});

test("a document she already has on disk can be converted by its path", async () => {
  const folder = path.join(process.cwd(), "tmp");
  await mkdir(folder, { recursive: true });
  const file = path.join(folder, `spectra-note-${Date.now()}.md`);
  await writeFile(file, "# Title\n\nHello from a file.\n", "utf8");
  try {
    const converted = await convertDocument({ source: file, format: "txt", title: "Note" });
    assert.equal(converted.format, "txt");
    assert.match(converted.buffer.toString("utf8"), /Hello from a file/);
  } finally {
    await rm(file, { force: true });
  }
});

test("HTML is laid out and comes back as a real PNG at the size I asked for", async () => {
  const picture = await renderPicture({
    html: '<div style="padding:40px;background:#0055ff"><h1 style="font-size:56px;color:#fff">Spectra</h1><div style="color:#fff">drawn from code</div></div>',
    width: 600,
    height: 420,
  });
  assert.equal(picture.format, "png");
  assert.equal(picture.mimetype, "image/png");
  assert.equal(picture.width, 600);
  assert.equal(picture.height, 420);
  assert.deepEqual(picture.buffer.subarray(0, 4), PNG);
});

test("raw SVG becomes a JPEG, and a see-through background stays see-through", async () => {
  const jpeg = await renderPicture({
    svg: '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200"><rect width="400" height="200" fill="#ff0055"/><text x="20" y="110" font-size="40" fill="white">SVG</text></svg>',
    format: "jpeg",
  });
  assert.equal(jpeg.format, "jpeg");
  assert.deepEqual(jpeg.buffer.subarray(0, 2), JPEG);

  const transparent = await renderPicture({
    svg: '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120"><circle cx="60" cy="60" r="40" fill="#111"/></svg>',
    background: "transparent",
  });
  const meta = await sharp(transparent.buffer).metadata();
  assert.equal(meta.hasAlpha, true);
  const { data, info } = await sharp(transparent.buffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  assert.equal(data[3], 0, "the corner is empty, so the background really is transparent");
  assert.equal(data[((60 * info.width) + 60) * 4 + 3], 255, "the circle itself is still solid");
});

test("one flat colour can be erased, which is what a logo cutout is", async () => {
  const flat = await sharp({ create: { width: 100, height: 100, channels: 3, background: "#ffffff" } })
    .composite([
      {
        input: Buffer.from('<svg width="100" height="100"><circle cx="50" cy="50" r="25" fill="#000"/></svg>'),
        top: 0,
        left: 0,
      },
    ])
    .png()
    .toBuffer();
  const cut = await removeFlatColour(flat, "#ffffff");
  const { data } = await sharp(cut).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  assert.equal(data[3], 0);
  assert.equal(data[(50 * 100 + 50) * 4 + 3], 255);
});

test("an EPUB is read chapter by chapter in its own reading order, without markup or styles", async () => {
  const zip = new JSZip();
  zip.file("META-INF/container.xml", '<container><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>');
  zip.file(
    "OEBPS/content.opf",
    '<package><manifest><item id="a" href="ch1.xhtml"/><item id="b" href="text/ch2.xhtml"/><item id="css" href="s.css"/></manifest><spine><itemref idref="b"/><itemref idref="a"/></spine></package>',
  );
  zip.file("OEBPS/ch1.xhtml", "<html><head><style>p{color:red}</style></head><body><h1>Second in file, last to read</h1><p>It ends &amp; stops &#233;.</p></body></html>");
  zip.file("OEBPS/text/ch2.xhtml", "<html><body><h1>Opening</h1><p>First words.</p></body></html>");
  const buffer = await zip.generateAsync({ type: "nodebuffer" });
  const read = await readDocumentText(buffer, { name: "book.epub" });
  assert.equal(read.kind, "epub");
  assert.ok(read.text.indexOf("First words.") < read.text.indexOf("It ends & stops é."));
  assert.doesNotMatch(read.text, /color:red|<|style/);
  await assert.rejects(readDocumentText(await new JSZip().file("x.txt", "y").generateAsync({ type: "nodebuffer" }), { name: "bad.epub" }), (e) => e.code === "NOT_AN_EBOOK");
  const site = await serve({ "/book.epub": { type: "application/epub+zip", body: buffer } });
  try {
    const file = await convertDocument({ source: `${site.base}/book.epub`, format: "txt" });
    assert.match(file.buffer.toString("utf8"), /Opening[\s\S]*First words/);
  } finally {
    await site.close();
  }
});

test("a linked PDF becomes a DOCX whose words are the PDF's words", async () => {
  const pdf = await renderPdf("# Shared title\n\nThe words that must survive the trip.");
  const site = await serve({ "/paper.pdf": { type: "application/pdf", body: pdf } });
  try {
    const file = await convertDocument({ source: `${site.base}/paper.pdf`, format: "docx", title: "Paper" });
    assert.equal(file.format, "docx");
    assert.equal(file.fileName, "Paper.docx");
    const zip = await JSZip.loadAsync(file.buffer);
    const xml = await zip.file("word/document.xml").async("string");
    assert.match(xml, /words that must survive the trip/);
  } finally {
    await site.close();
  }
});

test("a deck is a real pptx, and its slides can be read back as text", async () => {
  const deck = await buildSlides({
    title: "Quarterly plan",
    subtitle: "What we do next",
    slides: [
      { title: "Ship the bot", bullets: ["fix statuses", "keep it free"], notes: "remember the demo" },
    ],
  });
  assert.equal(deck.format, "pptx");
  const zip = await JSZip.loadAsync(deck.buffer);
  assert.ok(zip.file("ppt/slides/slide2.xml"), "the cover plus one slide");

  const site = await serve({
    "/deck.pptx": {
      type: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      body: deck.buffer,
    },
  });
  try {
    const text = await convertDocument({ source: `${site.base}/deck.pptx`, format: "txt" });
    const words = text.buffer.toString("utf8");
    assert.match(words, /Ship the bot/);
    assert.match(words, /keep it free/);
  } finally {
    await site.close();
  }
});

test("a linked picture changes format and size without changing its shape", async () => {
  const original = await sharp({ create: { width: 400, height: 200, channels: 3, background: "#22aa88" } })
    .png()
    .toBuffer();
  const site = await serve({ "/wide.png": { type: "image/png", body: original } });
  try {
    const converted = await convertImage({ source: `${site.base}/wide.png`, format: "webp", width: 200 });
    assert.equal(converted.format, "webp");
    assert.equal(converted.width, 200);
    assert.equal(converted.height, 100);
  } finally {
    await site.close();
  }
});

test("the tool refuses nothing-to-draw and bad arguments instead of inventing a file", async () => {
  const tools = createMediaTools();
  assert.equal(tools.handles("make_picture"), true);
  assert.equal(tools.handles("make_slides"), true);
  assert.equal(tools.handles("read_statuses"), false);

  const empty = await tools.execute("make_picture", {});
  assert.equal(empty.ok, false);
  assert.equal(empty.code, "NOTHING_TO_DRAW");

  const bad = await tools.execute("convert_document", { source: "https://example.com/a.pdf", format: "exe" });
  assert.equal(bad.ok, false);
  assert.equal(bad.code, "INVALID_TOOL_ARGS");

  const made = await tools.execute("make_picture", { html: "<div>hi</div>", width: 200, height: 200 });
  assert.equal(made.ok, true);
  assert.equal(made.kind, "image");
  // The bytes wait for the sender, and are handed over exactly once.
  assert.ok(tools.take(made.id)?.buffer?.length);
  assert.equal(tools.take(made.id), null);
});

test("designed pages come back as a real multi-page PDF", async () => {
  const pdf = await buildPdf({
    title: "Invoice",
    pages: [
      { html: '<div style="padding:60px;background:#ffffff"><h1 style="font-size:64px;color:#111">Invoice</h1></div>' },
      { svg: '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400"><rect width="600" height="400" fill="#0055ff"/></svg>' },
    ],
  });
  assert.equal(pdf.format, "pdf");
  assert.equal(pdf.mimetype, "application/pdf");
  assert.deepEqual(pdf.buffer.subarray(0, 5).toString(), "%PDF-");
  // Two page objects means two sheets, not one page with the second drawing lost.
  assert.equal(pdf.buffer.toString("latin1").match(/\/Type\s*\/Page[^s]/g).length, 2);
});

test("a themed deck is a real pptx", async () => {
  const deck = await buildSlides({
    title: "Launch",
    theme: { background: "#101828", accent: "#f79009", text: "#ffffff" },
    slides: [{ title: "What we ship", bullets: ["One", "Two"] }],
  });
  assert.equal(deck.format, "pptx");
  assert.ok(deck.buffer.length > 10_000);
});

test("a whole web page is refused with a reason she can act on", async () => {
  await assert.rejects(
    renderPicture({ html: '<style>.a{color:red}</style><div class="a">x</div>' }),
    (error) => error.code === "NEEDS_INLINE_STYLES" && /inline styles/.test(error.message),
  );
});

test("the file he just sent converts without him naming a path", async () => {
  const { createAttachments } = await import("../lib/spectra/attachments.js");
  // Inside the project on purpose: only paths under the working directory are read.
  const folder = await mkdtemp(path.join(process.cwd(), "tmp", "spectra-convert-"));
  const file = path.join(folder, "notes.md");
  await writeFile(file, "# Notes\n\nA paragraph of real words to convert.");
  const attachments = createAttachments();
  attachments.remember({ path: file, kind: "document", mimetype: "text/markdown", name: "notes.md" });
  const tools = createMediaTools({ attachments });
  try {
    const result = await tools.execute("convert_document", { format: "pdf" });
    assert.equal(result.ok, true, result.message);
    assert.equal(result.format, "pdf");
    const file2 = tools.take(result.id);
    assert.equal(file2.mimetype, "application/pdf");
    assert.equal(file2.buffer.subarray(0, 4).toString(), "%PDF");
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

test("convert_special reads the file he sent through the helper, and says which helper is missing", async () => {
  const { createAttachments } = await import("../lib/spectra/attachments.js");
  const folder = await mkdtemp(path.join(process.cwd(), "tmp", "spectra-special-"));
  const file = path.join(folder, "receipt.png");
  await writeFile(file, Buffer.from("not really a png"));
  const attachments = createAttachments();
  attachments.remember({ path: file, kind: "picture", mimetype: "image/png", name: "receipt.png" });
  const fakeTesseract = async (command, args) => {
    assert.equal(command, "tesseract");
    await writeFile(`${args[1]}.txt`, "Total 4,500\n");
  };
  try {
    const tools = createMediaTools({ attachments, runExternal: fakeTesseract });
    const read = await tools.execute("convert_special", { kind: "read_text" });
    assert.equal(read.ok, true, read.message);
    assert.equal(tools.take(read.id).buffer.toString(), "Total 4,500\n");
    assert.match(read.text, /check names, numbers/);
    const bare = createMediaTools({ attachments, runExternal: async () => { throw Object.assign(new Error("x"), { code: "ENOENT" }); } });
    const refused = await bare.execute("convert_special", { kind: "read_text" });
    assert.equal(refused.ok, false);
    assert.match(refused.message, /tesseract-ocr is not installed/);
    const noLink = await tools.execute("convert_special", { kind: "download_link" });
    assert.equal(noLink.ok, false);
    assert.match(noLink.message, /public link/);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

test("with no file sent, converting says so instead of guessing a source", async () => {
    const { createAttachments } = await import("../lib/spectra/attachments.js");
  const tools = createMediaTools({ attachments: createAttachments() });
  const result = await tools.execute("convert_document", { format: "pdf" });
  assert.equal(result.ok, false);
  assert.equal(result.code, "NO_SOURCE");
});

test("a document that unpacks to far more than its size is refused before it is inflated", async () => {
  const { default: JSZip } = await import("jszip");
  const { readDocumentText } = await import("../lib/spectra/media.js");
  const zip = new JSZip();
  zip.file("word/document.xml", Buffer.alloc(60 * 1024 * 1024, 0x20));
  const bomb = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE", compressionOptions: { level: 9 } });
  assert.ok(bomb.length < 1024 * 1024, `the bomb is small (${bomb.length} bytes)`);
  await assert.rejects(readDocumentText(bomb, { name: "report.docx" }), (error) => error.code === "DOCUMENT_TOO_LARGE");
});
