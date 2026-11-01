import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createLoopGuard } from "../lib/spectra/loopGuard.js";
import { createSendQueue } from "../lib/spectra/sendQueue.js";
import { createWhatsAppTransport, isOwnerSelfChat } from "../lib/spectra/transports/whatsapp.js";
import { openSpectraDb } from "../lib/spectra/db.js";
import { initSpectra, onWhatsAppMessage, shouldIgnoreLoopMessage } from "../lib/spectra/index.js";

test("loop guard consumes Spectra message IDs once and expires them", () => {
  let clock = 10;
  const guard = createLoopGuard({ ttlMs: 100, maxEntries: 2, now: () => clock });
  assert.equal(guard.track("msg-1"), true);
  assert.equal(guard.consume("msg-1"), true);
  assert.equal(guard.consume("msg-1"), false);
  guard.track("msg-2");
  clock += 100;
  assert.equal(guard.consume("msg-2"), false);
});

test("send queue serializes sends and records each returned message ID", async () => {
  let clock = 1000;
  const sent = [];
  const loopGuard = createLoopGuard({ now: () => clock });
  const queue = createSendQueue({
    sendMessage: async (to, content) => {
      sent.push({ to, content });
      return { key: { id: `out-${sent.length}` } };
    },
    loopGuard,
    globalIntervalMs: 10,
    perChatIntervalMs: 20,
    minRandomDelayMs: 0,
    maxRandomDelayMs: 0,
    now: () => clock,
    wait: async (ms) => {
      clock += ms;
    },
  });
  await Promise.all([queue.sendText("self", "one"), queue.sendText("self", "two")]);
  assert.deepEqual(
    sent.map(({ content }) => content.text),
    ["one", "two"],
  );
  assert.equal(loopGuard.consume("out-1"), true);
  assert.equal(loopGuard.consume("out-2"), true);
  assert.equal(queue.pending, 0);
});

test("WhatsApp transport handles only owner self-chat free text and requires a connected socket to send", async () => {
  const sent = [];
  const guard = createLoopGuard();
  const queue = {
    async sendText(to, text) {
      sent.push({ to, text });
      guard.track("spectra-message");
      return { key: { id: "spectra-message" } };
    },
    async sendDocument() {},
    async sendAudio() {},
  };
  const sock = {
    user: { id: "2348000000000:1@s.whatsapp.net", lid: "999@lid" },
    signalRepository: {
      lidMapping: {
        async getPNForLID() {
          return "2348000000000@s.whatsapp.net";
        },
      },
    },
  };
  const transport = createWhatsAppTransport({ sock, sendQueue: queue, loopGuard: guard });
  const received = [];
  transport.onOwnerMessage(async (_message, text) => received.push(text));

  await assert.rejects(transport.sendText("self", "not connected"), /not connected/);
  transport.setConnected(true);
  assert.equal(
    await transport.handleIncoming({
      key: { id: "in-1", fromMe: true, remoteJid: "2348000000000@s.whatsapp.net" },
      message: { conversation: "hello" },
    }),
    true,
  );
  assert.equal(
    await transport.handleIncoming({
      key: { id: "group", fromMe: true, remoteJid: "123@g.us" },
      message: { conversation: "group text" },
    }),
    false,
  );
  assert.equal(
    await transport.handleIncoming({
      key: { id: "other", fromMe: false, remoteJid: "2348000000000@s.whatsapp.net" },
      message: { conversation: "not owner" },
    }),
    false,
  );
  assert.equal(
    await transport.handleIncoming({
      key: { id: "status", fromMe: true, remoteJid: "status@broadcast" },
      message: { conversation: "status" },
    }),
    false,
  );
  assert.deepEqual(received, ["hello"]);
  await transport.sendText("self", "reply");
  assert.equal(guard.consume("spectra-message"), true);
});

test("owner self-chat recognizes phone and LID forms but never groups", async () => {
  const sock = {
    user: { id: "2348000000000:1@s.whatsapp.net", lid: "999@lid" },
    signalRepository: {
      lidMapping: {
        async getPNForLID() {
          return "2348000000000@s.whatsapp.net";
        },
      },
    },
  };
  assert.equal(await isOwnerSelfChat(sock, { key: { fromMe: true, remoteJid: "2348000000000@s.whatsapp.net" } }), true);
  assert.equal(await isOwnerSelfChat(sock, { key: { fromMe: true, remoteJid: "999@lid" } }), true);
  assert.equal(await isOwnerSelfChat(sock, { key: { fromMe: true, remoteJid: "123@g.us" } }), false);
  assert.equal(
    await isOwnerSelfChat(sock, { key: { fromMe: false, remoteJid: "2348000000000@s.whatsapp.net" } }),
    false,
  );
});

test("Spectra runtime replies to owner self-chat and loop-guards its own reply", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-runtime-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  const sent = [];
  const sock = {
    user: { id: "2348000000000:1@s.whatsapp.net", lid: "999@lid" },
    signalRepository: {
      lidMapping: {
        async getPNForLID() {
          return "2348000000000@s.whatsapp.net";
        },
      },
    },
    async sendMessage(to, content) {
      sent.push({ to, content });
      return { key: { id: `out-${sent.length}` } };
    },
  };
  const runtime = initSpectra({
    sock,
    db,
    env: { SPECTRA_ENABLED: "true", TIMEZONE: "Africa/Lagos" },
    provider: {
      async generate() {
        return { text: "Hello, owner.", toolCalls: [], model: "mock", usage: null };
      },
    },
  });
  try {
    runtime.whatsapp.setConnected(true);
    assert.equal(
      await onWhatsAppMessage(sock, {
        key: { id: "incoming", fromMe: true, remoteJid: "2348000000000@s.whatsapp.net" },
        message: { conversation: "Hi Spectra" },
      }),
      true,
    );
    assert.equal(sent.length, 1);
    assert.equal(sent[0].content.text, "Hello, owner.");
    assert.equal(shouldIgnoreLoopMessage(sock, "out-1"), true);
    assert.equal(shouldIgnoreLoopMessage(sock, "out-1"), false);
    assert.equal(
      await onWhatsAppMessage(sock, {
        key: { id: "group-msg", fromMe: true, remoteJid: "123@g.us" },
        message: { conversation: "Do not reply" },
      }),
      false,
    );
    assert.equal(sent.length, 1);
  } finally {
    runtime.stop();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
