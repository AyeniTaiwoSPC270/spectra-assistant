import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";
import JSZip from "jszip";
import sharp from "sharp";
import {
  buildSlides,
  convertDocument,
  convertImage,
  createMediaTools,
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
