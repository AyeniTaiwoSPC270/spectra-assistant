import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createAppFiles } from "../lib/spectra/appFiles.js";
import { createLibrary } from "../lib/spectra/library.js";
import { createShareHandler } from "../lib/spectra/appShare.js";
import { withAppApi } from "./helpers/appApi.js";

const T = Date.UTC(2026, 11, 3, 9, 0);
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const PPTX = "application/vnd.openxmlformats-officedocument.presentationml.presentation";

async function withHandler(overrides, run) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-upload-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  let library;
  const appFiles = createAppFiles({ root: path.join(dir, "files"), now: () => T, keep: (id) => library?.holds(id) ?? false });
  library = createLibrary({ db, appFiles, now: () => T });
  const sent = [];
  const saved = [];
  const transcribed = [];
  const handler = createShareHandler({
    send: async (channel, text) => {
      sent.push({ channel, text });
      return { ok: true, status: 202, messageId: 1 };
    },
    saveIncoming: async (bytes, name) => {
      saved.push(name);
      return `/data/incoming/${saved.length}-${name}`;
    },
    readDocumentText: async (_bytes, { name }) => ({ kind: name.endsWith(".docx") ? "docx" : "pdf", text: "Chapter one. The plan is to ship in March, then review." }),
    describeImage: async () => ({ text: "A receipt from a bakery, total 4,200 naira." }),
    remember: () => {},
    library,
    transcribe: async (bytes, options) => {
      transcribed.push({ bytes: bytes.length, ...options });
      return { text: "Remind me to call the bank tomorrow." };
    },
    ...overrides,
  });
  try {
    await run({ handler, library, sent, saved, transcribed, db });
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

test("a picture is described, kept in the Library with that description, and shows as a card", async () => {
  await withHandler({}, async ({ handler, library, sent }) => {
    const result = await handler.handle({ kind: "image", channel: "general", name: "receipt.jpg", mimetype: "image/jpeg", bytes: Buffer.from("jpeg"), note: "What did I spend?" });
    assert.equal(result.ok, true);
    const items = library.list({}).items;
    assert.equal(items.length, 1);
    assert.equal(items[0].source, "upload");
    assert.equal(items[0].kind, "image");
    assert.match(items[0].summary, /bakery/);
    const text = sent[0].text;
    assert.match(text, /\[\[file:[0-9a-f]{32}\|receipt\.jpg\|image\/jpeg\|4\]\]/, "a card line the app draws");
    assert.match(text, /<untrusted>[\s\S]*bakery[\s\S]*<\/untrusted>/);
    assert.equal(/<untrusted>[\s\S]*What did I spend\?[\s\S]*<\/untrusted>/.test(text), false, "his caption stays outside the data");
    assert.equal(/<untrusted>[\s\S]*\[\[file:[\s\S]*<\/untrusted>/.test(text), false, "the card line is outside the data too");
  });
});

test("a Word document and a deck are read and kept, with the opening words as the summary", async () => {
  await withHandler({}, async ({ handler, library, sent }) => {
    for (const [name, mimetype] of [["plan.docx", DOCX], ["deck.pptx", PPTX]]) {
      const result = await handler.handle({ kind: "file", channel: "general", name, mimetype, bytes: Buffer.from("zip") });
      assert.equal(result.ok, true, name);
    }
    const kinds = library.list({}).items.map((item) => item.kind).sort();
    assert.deepEqual(kinds, ["deck", "document"]);
    assert.match(library.list({}).items[0].summary, /ship in March/);
    assert.match(sent[0].text, /plan\.docx/);
  });
});

test("a voice message becomes words, is stored nowhere and is not in the Library", async () => {
  await withHandler({}, async ({ handler, library, sent, saved, transcribed }) => {
    const result = await handler.handle({ kind: "audio", channel: "3", name: "voice.m4a", mimetype: "audio/mp4", bytes: Buffer.from("m4a-bytes"), note: "Please do this" });
    assert.deepEqual(result, { ok: true, status: 202, channel: "3", messageId: 1 });
    assert.deepEqual(transcribed, [{ bytes: 9, filename: "voice.m4a", mimetype: "audio/mp4" }]);
    assert.match(sent[0].text, /^Please do this\n\nVoice message from my phone\./);
    assert.match(sent[0].text, /<untrusted>\nRemind me to call the bank tomorrow\.\n<\/untrusted>/);
    assert.equal(sent[0].text.includes("[[file:"), false, "no card for audio");
    assert.deepEqual(saved, [], "the audio was not written to disk");
    assert.equal(library.list({}).items.length, 0);
  });
});

test("audio problems are explained and nothing is delivered", async () => {
  await withHandler({ transcribe: null }, async ({ handler, sent }) => {
    const none = await handler.handle({ kind: "audio", mimetype: "audio/mp4", bytes: Buffer.from("x") });
    assert.deepEqual([none.ok, none.status, none.code], [false, 503, "STT_NOT_CONFIGURED"]);
    assert.equal(sent.length, 0);
  });
  await withHandler({ transcribe: async () => ({ text: "   " }) }, async ({ handler, sent }) => {
    const quiet = await handler.handle({ kind: "audio", mimetype: "audio/mp4", bytes: Buffer.from("x") });
    assert.deepEqual([quiet.ok, quiet.status, quiet.code], [false, 422, "NOTHING_HEARD"]);
    assert.equal(sent.length, 0);
  });
  await withHandler({ transcribe: async () => { throw Object.assign(new Error("empty"), { code: "TRANSCRIBE_EMPTY" }); } }, async ({ handler }) => {
    assert.equal((await handler.handle({ kind: "audio", mimetype: "audio/mp4", bytes: Buffer.from("x") })).code, "NOTHING_HEARD");
  });
  await withHandler({ transcribe: async () => { throw new Error("provider down"); } }, async ({ handler }) => {
    assert.equal((await handler.handle({ kind: "audio", mimetype: "audio/mp4", bytes: Buffer.from("x") })).code, "TRANSCRIBE_FAILED");
  });
  await withHandler({}, async ({ handler, transcribed }) => {
    assert.equal((await handler.handle({ kind: "audio", mimetype: "audio/flac", bytes: Buffer.from("x") })).code, "UNSUPPORTED_SHARE");
    assert.equal((await handler.handle({ kind: "audio", mimetype: "audio/mp4", bytes: Buffer.alloc(0) })).code, "EMPTY_SHARE");
    assert.equal((await handler.handle({ kind: "audio", mimetype: "audio/mp4", bytes: Buffer.alloc(15 * 1024 * 1024 + 1) })).code, "SHARE_TOO_LARGE");
    assert.deepEqual(transcribed, []);
  });
});

test("without a library an upload behaves exactly as before, with no card line", async () => {
  await withHandler({ library: null }, async ({ handler, sent }) => {
    await handler.handle({ kind: "image", name: "a.png", mimetype: "image/png", bytes: Buffer.from("x") });
    assert.equal(sent[0].text.includes("[[file:"), false);
    assert.match(sent[0].text, /bakery/);
  });
});

test("the share route treats an audio body as a voice message and logs only kind and size", async () => {
  const handled = [];
  const share = {
    handle: async (entry) => {
      handled.push({ kind: entry.kind, channel: entry.channel, mimetype: entry.mimetype, bytes: entry.bytes.length });
      return { ok: true, status: 202, channel: entry.channel, messageId: 5 };
    },
  };
  await withAppApi(
    async ({ post, db }) => {
      const response = await post("/api/app/share", Buffer.from("m4a"), { "content-type": "audio/mp4", "x-share-channel": "general" });
      assert.equal(response.status, 202);
      assert.deepEqual(handled, [{ kind: "audio", channel: "general", mimetype: "audio/mp4", bytes: 3 }]);
      const row = db.prepare("SELECT detail FROM audit_log WHERE event = 'share_received'").get();
      assert.deepEqual(JSON.parse(row.detail), { kind: "audio", bytes: 3 });
    },
    { runtime: { share } },
  );
});
