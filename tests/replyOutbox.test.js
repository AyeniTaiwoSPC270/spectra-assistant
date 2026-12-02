import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { initSpectra, onWhatsAppMessage, onWhatsAppReceipts } from "../lib/spectra/index.js";

/**
 * A reply that times out is not a reply lost. Driven through the real runtime with a
 * fake socket whose first text send times out.
 */

const OWNER = "2348000000000@s.whatsapp.net";

async function withRuntime(run, { failFirstText = true } = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-reply-outbox-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  const sent = [];
  const attempts = [];
  let textSends = 0;
  const sock = {
    user: { id: "2348000000000:1@s.whatsapp.net", lid: "999@lid" },
    signalRepository: { lidMapping: { getPNForLID: async () => OWNER } },
    async sendMessage(to, content, options) {
      if (typeof content.text === "string") {
        textSends += 1;
        attempts.push({ text: content.text, messageId: options?.messageId || null });
        if (failFirstText && textSends === 1) throw new Error("Timed Out");
      }
      sent.push({ to, content, options });
      return { key: { id: options?.messageId || `out-${sent.length}`, fromMe: true, remoteJid: to } };
    },
  };
  const runtime = await initSpectra({
    sock,
    db,
    docsRoot: path.join(dir, "docs"),
    env: { SPECTRA_ENABLED: "true", TIMEZONE: "Africa/Lagos", SPECTRA_ROUTER: "off", SPECTRA_FRESHNESS: "off" },
    provider: { async generate(request) { return request.task === "chat" ? { text: "The long answer.", toolCalls: [] } : { text: "{}", toolCalls: [] }; } },
  });
  try {
    runtime.whatsapp.setConnected(true);
    await run({ runtime, sock, db, sent, attempts });
  } finally {
    await runtime.stop();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

const ask = (sock, text, id = `in-${Math.random()}`) =>
  onWhatsAppMessage(sock, { key: { id, fromMe: true, remoteJid: OWNER }, message: { conversation: text } });

test("a reply whose send timed out is retried as the same WhatsApp message and arrives once", async () => {
  await withRuntime(async ({ runtime, sock, db, sent, attempts }) => {
    await ask(sock, "Explain it properly.");
    assert.equal(sent.filter(({ content }) => content.text === "The long answer.").length, 0, "first send timed out");
    const row = db.prepare("SELECT state, msg_id, attempts FROM owner_outbox WHERE kind = 'reply'").get();
    assert.equal(row.state, "queued");
    db.prepare("UPDATE owner_outbox SET next_attempt_at = 0").run();
    await runtime.ownerOutbox.sweep();
    const answers = sent.filter(({ content }) => content.text === "The long answer.");
    assert.equal(answers.length, 1);
    const tries = attempts.filter(({ text }) => text === "The long answer.");
    assert.equal(tries.length, 2);
    assert.equal(tries[0].messageId, row.msg_id);
    assert.equal(tries[1].messageId, row.msg_id, "the retry reused the id, so WhatsApp sees one message");
    // His phone's receipt is now on the record.
    assert.equal(onWhatsAppReceipts(sock, [{ key: { id: row.msg_id, fromMe: true, remoteJid: OWNER }, update: { status: 3 } }]), 1);
    assert.ok(db.prepare("SELECT delivered_at FROM owner_outbox WHERE msg_id = ?").get(row.msg_id).delivered_at > 0);
  });
});

test("after a stop, a reply still waiting to be retried never arrives", async () => {
  await withRuntime(async ({ runtime, sock, db, sent }) => {
    await ask(sock, "Explain it properly.");
    assert.equal(db.prepare("SELECT state FROM owner_outbox WHERE kind = 'reply'").get().state, "queued");
    await ask(sock, "just stop abeg");
    db.prepare("UPDATE owner_outbox SET next_attempt_at = 0").run();
    await runtime.ownerOutbox.sweep();
    assert.equal(sent.filter(({ content }) => content.text === "The long answer.").length, 0);
    assert.equal(db.prepare("SELECT last_error FROM owner_outbox WHERE kind = 'reply'").get().last_error, "stopped");
  });
});

test("a picture that could not be sent is kept, retried, arrives once, and its file is removed", async () => {
  const { existsSync } = await import("node:fs");
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-media-outbox-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  const sent = [];
  let imageSends = 0;
  const sock = {
    user: { id: "2348000000000:1@s.whatsapp.net", lid: "999@lid" },
    signalRepository: { lidMapping: { getPNForLID: async () => OWNER } },
    async sendMessage(to, content, options) {
      if (Buffer.isBuffer(content.image)) {
        imageSends += 1;
        if (imageSends === 1) throw new Error("Timed Out");
      }
      sent.push({ to, content });
      return { key: { id: options?.messageId || `out-${sent.length}` } };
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
        return calls === 1
          ? { text: "", toolCalls: [{ id: "p", name: "make_picture", args: { svg: '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"/>', format: "png" } }] }
          : { text: "Here.", toolCalls: [] };
      },
    },
  });
  try {
    runtime.whatsapp.setConnected(true);
    await ask(sock, "draw it");
    assert.equal(sent.filter(({ content }) => Buffer.isBuffer(content.image)).length, 0, "first send failed");
    const row = db.prepare("SELECT id, state, media_path FROM owner_outbox WHERE kind = 'file-image'").get();
    assert.ok(row && row.state === "queued" && existsSync(row.media_path), JSON.stringify(row));
    db.prepare("UPDATE owner_outbox SET next_attempt_at = 0").run();
    await runtime.ownerOutbox.sweep();
    assert.equal(sent.filter(({ content }) => Buffer.isBuffer(content.image)).length, 1);
    const after = db.prepare("SELECT state, media_path FROM owner_outbox WHERE id = ?").get(row.id);
    assert.equal(after.state, "sent");
    assert.equal(after.media_path, null);
    assert.equal(existsSync(row.media_path), false, "the kept file was removed");
  } finally {
    await runtime.stop();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
