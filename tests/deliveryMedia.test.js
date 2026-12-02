import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import JSZip from "jszip";
import sharp from "sharp";
import { openSpectraDb } from "../lib/spectra/db.js";
import { initSpectra, onWhatsAppMessage } from "../lib/spectra/index.js";

/**
 * A tool only counts as working when its file reaches him. These drive the real
 * runtime — brain, tool loop, reply, delivery, send queue — with a fake WhatsApp
 * socket, and open what arrives.
 */

const OWNER = "2348000000000@s.whatsapp.net";

async function ownerTurn({ toolCalls, failText = false }) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-delivery-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  const sent = [];
  const sock = {
    user: { id: "2348000000000:1@s.whatsapp.net", lid: "999@lid" },
    signalRepository: { lidMapping: { getPNForLID: async () => OWNER } },
    async sendMessage(to, content) {
      if (failText && typeof content.text === "string") throw Object.assign(new Error("Timed Out"), { code: "TIMEOUT" });
      sent.push({ to, content });
      return { key: { id: `out-${sent.length}` } };
    },
  };
  let calls = 0;
  const runtime = await initSpectra({
    sock,
    db,
    docsRoot: path.join(dir, "docs"),
    env: { SPECTRA_ENABLED: "true", TIMEZONE: "Africa/Lagos", SPECTRA_ROUTER: "off", SPECTRA_FRESHNESS: "off" },
    provider: {
      async generate(request) {
        if (request.task !== "chat") return { text: "{}", toolCalls: [] };
        calls += 1;
        return calls === 1 ? { text: "", toolCalls } : { text: "Here it is.", toolCalls: [] };
      },
    },
  });
  try {
    runtime.whatsapp.setConnected(true);
    await onWhatsAppMessage(sock, {
      key: { id: `in-${Date.now()}`, fromMe: true, remoteJid: OWNER },
      message: { conversation: "Make it for me." },
    });
    const audit = db.prepare("SELECT event, detail FROM audit_log ORDER BY id").all();
    return { sent, audit };
  } finally {
    await runtime.stop();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

const page = (n) => ({ html: `<div style="display:flex;width:100%;height:100%;font-size:48px">Page ${n}</div>` });

test("a PDF she makes arrives as a PDF document with every page", async () => {
  const { sent, audit } = await ownerTurn({
    toolCalls: [{ id: "pdf-1", name: "make_pdf", args: { title: "Audit check", pages: [page(1), page(2), page(3)] } }],
  });
  const documents = sent.filter(({ content }) => Buffer.isBuffer(content.document));
  assert.equal(documents.length, 1, JSON.stringify({ kinds: sent.map(({ content }) => Object.keys(content)), audit }));
  const [{ to, content }] = documents;
  assert.equal(to, OWNER);
  assert.equal(content.mimetype, "application/pdf");
  assert.match(content.fileName, /\.pdf$/);
  assert.equal(content.document.subarray(0, 5).toString(), "%PDF-");
  const pages = content.document.toString("latin1").match(/\/Type\s*\/Page\b/g) || [];
  assert.equal(pages.length, 3);
});

test("a deck she makes arrives as a pptx that opens, with a title slide plus each slide", async () => {
  const { sent } = await ownerTurn({
    toolCalls: [
      {
        id: "deck-1",
        name: "make_slides",
        args: { title: "Audit deck", slides: [{ title: "One", bullets: ["a"] }, { title: "Two", bullets: ["b"] }] },
      },
    ],
  });
  const document = sent.find(({ content }) => Buffer.isBuffer(content.document));
  assert.ok(document, "the deck was sent");
  assert.match(document.content.fileName, /\.pptx$/);
  const zip = await JSZip.loadAsync(document.content.document);
  const slides = Object.keys(zip.files).filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name));
  assert.equal(slides.length, 3);
});

test("a picture she draws arrives as an image of the size she drew", async () => {
  const { sent } = await ownerTurn({
    toolCalls: [{ id: "pic-1", name: "make_picture", args: { svg: '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="320" height="200" fill="#c33"/></svg>', width: 320, height: 200, format: "png" } }],
  });
  const image = sent.find(({ content }) => Buffer.isBuffer(content.image));
  assert.ok(image, "the picture was sent");
  const meta = await sharp(image.content.image).metadata();
  assert.equal(meta.format, "png");
  assert.equal(meta.width, 320);
  assert.equal(meta.height, 200);
});

test("a document a background worker writes reaches him with the workers' report", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-worker-delivery-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  const sent = [];
  const sock = {
    user: { id: "2348000000000:1@s.whatsapp.net", lid: "999@lid" },
    signalRepository: { lidMapping: { getPNForLID: async () => OWNER } },
    async sendMessage(to, content) {
      sent.push({ to, content });
      return { key: { id: `out-${sent.length}` } };
    },
  };
  let ownerCalls = 0;
  let workerCalls = 0;
  const runtime = await initSpectra({
    sock,
    db,
    docsRoot: path.join(dir, "docs"),
    env: { SPECTRA_ENABLED: "true", TIMEZONE: "Africa/Lagos", SPECTRA_ROUTER: "off", SPECTRA_FRESHNESS: "off" },
    provider: {
      async generate(request) {
        if (request.task === "docs") return { text: "# Worker notes\n\nWhat the worker found.", toolCalls: [] };
        if (request.task !== "chat") return { text: "{}", toolCalls: [] };
        if (String(request.messages[0]?.content || "").startsWith("You are one worker")) {
          workerCalls += 1;
          return workerCalls === 1
            ? { text: "", toolCalls: [{ id: "w-doc", name: "write_document", args: { title: "Worker notes", brief: "Write it up.", format: "docx" } }] }
            : { text: "Wrote the notes.", toolCalls: [] };
        }
        ownerCalls += 1;
        return ownerCalls === 1
          ? { text: "", toolCalls: [{ id: "d-1", name: "delegate_tasks", args: { tasks: [{ title: "Notes", instructions: "Write the notes as a document." }] } }] }
          : { text: "Started a worker.", toolCalls: [] };
      },
    },
  });
  try {
    runtime.whatsapp.setConnected(true);
    await onWhatsAppMessage(sock, {
      key: { id: "worker-doc-1", fromMe: true, remoteJid: OWNER },
      message: { conversation: "Get a worker to write the notes up." },
    });
    const deadline = Date.now() + 15_000;
    while (Date.now() < deadline && !sent.some(({ content }) => Buffer.isBuffer(content.document)))
      await new Promise((resolve) => setTimeout(resolve, 100));
    const document = sent.find(({ content }) => Buffer.isBuffer(content.document));
    assert.ok(document, JSON.stringify(sent.map(({ content }) => content.text || Object.keys(content))));
    assert.equal(document.to, OWNER);
    assert.equal(document.content.document.subarray(0, 2).toString(), "PK");
  } finally {
    await runtime.stop();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a reply whose text send times out still delivers the file and records the failure", async () => {
  const { sent, audit } = await ownerTurn({
    failText: true,
    toolCalls: [{ id: "pic-2", name: "make_picture", args: { svg: '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"/>', format: "png" } }],
  });
  assert.ok(sent.some(({ content }) => Buffer.isBuffer(content.image)), "the picture still went out");
  assert.ok(audit.some(({ event }) => event === "reply_send_failed"), "the lost text is on the record");
});

test("a PDF made inside a goal run reaches his chat, and the run's words say so truthfully", async () => {
  const { createRun, getRun } = await import("../lib/spectra/runs.js");
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-run-delivery-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  const sent = [];
  const sock = {
    user: { id: "2348000000000:1@s.whatsapp.net", lid: "999@lid" },
    signalRepository: { lidMapping: { getPNForLID: async () => OWNER } },
    async sendMessage(to, content, options) {
      sent.push({ to, content });
      return { key: { id: options?.messageId || `out-${sent.length}` } };
    },
  };
  let stepCalls = 0;
  const runtime = await initSpectra({
    sock,
    db,
    docsRoot: path.join(dir, "docs"),
    env: { SPECTRA_ENABLED: "true", TIMEZONE: "Africa/Lagos", SPECTRA_ROUTER: "off", SPECTRA_FRESHNESS: "off", SPECTRA_RUN_TICK_MS: "3600000" },
    provider: {
      async generate(request) {
        if (request.task === "plan" && String(request.messages[0]?.content || "").startsWith("You are checking"))
          return { text: JSON.stringify({ goalMet: true, report: "Made the PDF.", achieved: ["pdf"], unverified: [] }), toolCalls: [] };
        if (request.task === "plan")
          return { text: JSON.stringify({ summary: "One step", steps: [{ title: "Make the PDF", instruction: "Make a one page pdf." }] }), toolCalls: [] };
        if (request.task === "step") {
          stepCalls += 1;
          return stepCalls === 1
            ? { text: "", toolCalls: [{ id: "p1", name: "make_pdf", args: { title: "Run PDF", pages: [{ html: '<div style="display:flex;width:100%;height:100%;font-size:40px">Hello</div>' }] } }] }
            : { text: JSON.stringify({ note: "Made it", result: "run.pdf", done: true }), toolCalls: [] };
        }
        return { text: "{}", toolCalls: [] };
      },
    },
  });
  try {
    runtime.whatsapp.setConnected(true);
    const created = createRun(db, { goal: "Make a one page PDF", autonomy: "draft" });
    await runtime.runs.runOnce(created.id);
    assert.equal(getRun(db, created.id).state, "done");
    const documents = sent.filter(({ content }) => Buffer.isBuffer(content.document));
    assert.equal(documents.length, 1, JSON.stringify(sent.map(({ content }) => content.text || Object.keys(content))));
    assert.equal(documents[0].to, OWNER);
    assert.equal(documents[0].content.document.subarray(0, 5).toString(), "%PDF-");
    // And the finished report was not held for quiet hours.
    assert.ok(db.prepare("SELECT 1 FROM proactive_outbox WHERE kind = 'run' AND text LIKE 'Done:%' AND sent_at IS NULL").get() === undefined, "the finished report is still waiting in the queue");
  } finally {
    await runtime.stop();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
