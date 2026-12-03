import test from "node:test";
import assert from "node:assert/strict";
import { cleanName, createShareHandler } from "../lib/spectra/appShare.js";
import { withAppApi } from "./helpers/appApi.js";

/** Fakes for everything the handler leans on, recording what it was asked. */
function harness(overrides = {}) {
  const sent = [];
  const saved = [];
  const remembered = [];
  const handler = createShareHandler({
    send: async (channel, text) => {
      sent.push({ channel, text });
      return { ok: true, status: 202, messageId: 41 };
    },
    saveIncoming: async (bytes, name) => {
      saved.push({ bytes: bytes.length, name });
      return `/data/incoming/abc-${saved.length}${(name.match(/\.[a-z0-9]+$/i) || [""])[0]}`;
    },
    readDocumentText: async () => ({ kind: "pdf", text: "Quarterly numbers: revenue up 12 percent." }),
    describeImage: async () => ({ text: "A red bicycle against a wall.", model: "m" }),
    remember: (entry) => remembered.push(entry),
    ...overrides,
  });
  return { handler, sent, saved, remembered };
}

test("shared text reaches her as his own note plus the text, wrapped as data", async () => {
  const { handler, sent } = harness();
  const result = await handler.handle({ kind: "text", text: "Meet at 9 outside the station", note: "Can you put this in my calendar?" });
  assert.deepEqual(result, { ok: true, status: 202, channel: "general", messageId: 41 });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].channel, "general");
  assert.match(sent[0].text, /^Can you put this in my calendar\?\n\nShared from my phone\./);
  assert.match(sent[0].text, /<untrusted>\n[\s\S]*Meet at 9 outside the station[\s\S]*\n<\/untrusted>/);
  assert.equal(/<untrusted>[\s\S]*calendar\?[\s\S]*<\/untrusted>/.test(sent[0].text), false, "his own note is not inside the data block");
});

test("a shared link keeps its title and address, and an empty share is refused", async () => {
  const { handler, sent } = harness();
  await handler.handle({ kind: "link", url: "https://example.com/a", title: "An article", channel: "3" });
  assert.equal(sent[0].channel, "3");
  assert.match(sent[0].text, /Shared from my phone: An article\./);
  assert.match(sent[0].text, /https:\/\/example\.com\/a/);
  const empty = await handler.handle({ kind: "text", text: "   " });
  assert.deepEqual([empty.ok, empty.status, empty.code], [false, 400, "EMPTY_SHARE"]);
  assert.equal(sent.length, 1);
});

test("a picture is looked at and described, and its bytes never go into the message", async () => {
  const { handler, sent, saved, remembered } = harness();
  const bytes = Buffer.from("png bytes here");
  await handler.handle({ kind: "image", name: "bike.png", mimetype: "image/png", bytes });
  assert.deepEqual(saved, [{ bytes: bytes.length, name: "bike.png" }]);
  assert.match(sent[0].text, /Shared a picture from my phone/);
  assert.match(sent[0].text, /A red bicycle against a wall\./);
  assert.match(sent[0].text, /Saved at: \/data\/incoming\/abc-1\.png/);
  assert.equal(sent[0].text.includes("png bytes here"), false);
  assert.deepEqual(remembered, [{ path: "/data/incoming/abc-1.png", kind: "picture", mimetype: "image/png", name: "bike.png", bytes: bytes.length }]);
});

test("without eyes, or when looking fails, she says so and still has the file", async () => {
  for (const describeImage of [null, async () => { throw new Error("vision is down"); }]) {
    const { handler, sent } = harness({ describeImage });
    await handler.handle({ kind: "image", name: "bike.png", mimetype: "image/png", bytes: Buffer.from("x") });
    assert.match(sent[0].text, /cannot see the picture yet/);
    assert.match(sent[0].text, /bike\.png/);
    assert.match(sent[0].text, /Saved at:/);
  }
});

test("a file is saved under a safe name, read, and handed over as data with its size", async () => {
  const { handler, sent, saved, remembered } = harness();
  const bytes = Buffer.alloc(2048, "a");
  await handler.handle({ kind: "file", name: "../../etc/Quarterly report?.pdf", mimetype: "application/pdf", bytes, note: "Summarise this" });
  assert.equal(saved[0].name, "Quarterly report_.pdf", "only the base name survives, with odd characters replaced");
  assert.match(sent[0].text, /^Summarise this\n\nShared a file from my phone/);
  assert.match(sent[0].text, /Quarterly report_\.pdf/);
  assert.match(sent[0].text, /2 KB/);
  assert.match(sent[0].text, /Quarterly numbers: revenue up 12 percent\./);
  assert.equal(remembered[0].kind, "document");
  assert.equal(remembered[0].name, "Quarterly report_.pdf");
});

test("a file with no words in it, and a very long one, are handled honestly and fit a message", async () => {
  const none = harness({ readDocumentText: async () => ({ kind: "binary", text: "" }) });
  await none.handler.handle({ kind: "file", name: "data.json", mimetype: "application/json", bytes: Buffer.from("{}") });
  assert.match(none.sent[0].text, /no words in it/);

  const long = harness({ readDocumentText: async () => ({ kind: "text", text: "word ".repeat(10_000) }) });
  await long.handler.handle({ kind: "file", name: "long.txt", mimetype: "text/plain", bytes: Buffer.from("x") });
  const message = long.sent[0].text;
  assert.ok(message.length <= 7800, `message was ${message.length} characters`);
  assert.match(message, /<\/untrusted>$/, "the data block is still closed after clipping");
  assert.match(message, /rest is in the file itself/);
});

test("too big, wrong type and empty uploads are refused before anything is read", async () => {
  const { handler, sent, saved } = harness();
  const big = await handler.handle({ kind: "file", name: "a.pdf", mimetype: "application/pdf", bytes: Buffer.alloc(15 * 1024 * 1024 + 1) });
  assert.deepEqual([big.ok, big.status, big.code], [false, 413, "SHARE_TOO_LARGE"]);
  const exe = await handler.handle({ kind: "file", name: "a.exe", mimetype: "application/x-msdownload", bytes: Buffer.from("x") });
  assert.deepEqual([exe.ok, exe.status, exe.code], [false, 415, "UNSUPPORTED_SHARE"]);
  const empty = await handler.handle({ kind: "file", name: "a.pdf", mimetype: "application/pdf", bytes: Buffer.alloc(0) });
  assert.deepEqual([empty.ok, empty.status, empty.code], [false, 400, "EMPTY_SHARE"]);
  assert.deepEqual([sent.length, saved.length], [0, 0]);
});

test("whatever the chat says about a missing channel is passed through unchanged", async () => {
  const { handler } = harness({ send: async () => ({ ok: false, status: 404, code: "NO_CHANNEL", message: "That channel does not exist." }) });
  const result = await handler.handle({ kind: "text", text: "hello", channel: "99" });
  assert.deepEqual(result, { ok: false, status: 404, code: "NO_CHANNEL", message: "That channel does not exist." });
});

test("cleanName keeps the base name and replaces what a file system dislikes", () => {
  assert.equal(cleanName("../../etc/passwd"), "passwd");
  assert.equal(cleanName("C:\\Users\\me\\a b?*.pdf"), "a b__.pdf");
  assert.equal(cleanName("   "), "file");
  assert.equal(cleanName("x".repeat(300)).length, 120);
});

test("the share route takes JSON text and raw uploads, logs only kind and size, and needs the handler", async () => {
  const handled = [];
  const share = {
    async handle(entry) {
      handled.push(entry);
      return { ok: true, status: 202, channel: entry.channel ?? "general", messageId: 7 };
    },
  };
  await withAppApi(
    async ({ db, post }) => {
      const text = await post("/api/app/share", { text: "Meet at 9", note: "Calendar?" });
      assert.equal(text.status, 202);
      assert.deepEqual(handled[0], { kind: "text", channel: "general", text: "Meet at 9", note: "Calendar?" });

      const link = await post("/api/app/share", { url: "https://example.com/a", title: "An article", channel: "2" });
      assert.equal(link.status, 202);
      assert.deepEqual(handled[1], { kind: "link", channel: "2", url: "https://example.com/a", title: "An article" });

      const pdf = Buffer.from("%PDF-1.4 fake");
      const upload = await post("/api/app/share", pdf, {
        "content-type": "application/pdf",
        "x-share-name": encodeURIComponent("Quarterly report.pdf"),
        "x-share-channel": "3",
        "x-share-note": encodeURIComponent("Summarise this"),
      });
      assert.equal(upload.status, 202);
      assert.equal(handled[2].kind, "file");
      assert.equal(handled[2].name, "Quarterly report.pdf");
      assert.equal(handled[2].channel, "3");
      assert.equal(handled[2].note, "Summarise this");
      assert.equal(handled[2].mimetype, "application/pdf");
      assert.equal(handled[2].bytes.equals(pdf), true);

      const picture = await post("/api/app/share", Buffer.from("img"), { "content-type": "image/jpeg" });
      assert.equal(picture.status, 202);
      assert.equal(handled[3].kind, "image");

      assert.equal((await post("/api/app/share", {})).status, 400, "JSON with neither text nor url");
      const rows = db.prepare("SELECT detail FROM audit_log WHERE event = 'share_received' ORDER BY id").all();
      assert.deepEqual(rows.map((row) => JSON.parse(row.detail)), [
        { kind: "text", bytes: 9 },
        { kind: "link", bytes: 21 },
        { kind: "file", bytes: pdf.length },
        { kind: "image", bytes: 3 },
      ]);
      assert.equal(JSON.stringify(rows).includes("Quarterly"), false, "no names or words in the log");
    },
    { runtime: { share } },
  );
  await withAppApi(async ({ post }) => {
    const response = await post("/api/app/share", { text: "hello" });
    assert.equal(response.status, 503);
    assert.equal((await response.json()).error.code, "SHARE_UNAVAILABLE");
  });
});
