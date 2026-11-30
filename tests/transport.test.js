import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createLoopGuard } from "../lib/spectra/loopGuard.js";
import { createSendQueue } from "../lib/spectra/sendQueue.js";
import { createWhatsAppTransport, isOwnerSelfChat } from "../lib/spectra/transports/whatsapp.js";
import { openSpectraDb } from "../lib/spectra/db.js";
import { initSpectra, onWhatsAppMessage, sendWhatsAppText, shouldIgnoreLoopMessage } from "../lib/spectra/index.js";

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

test("send queue retries transient WhatsApp send errors with bounded exponential backoff", async () => {
  let attempts = 0;
  const waits = [];
  const guard = createLoopGuard();
  const queue = createSendQueue({
    sendMessage: async () => {
      attempts += 1;
      if (attempts < 3) throw new Error("temporary failure");
      return { key: { id: "eventually-sent" } };
    },
    loopGuard: guard,
    globalIntervalMs: 0,
    perChatIntervalMs: 0,
    minRandomDelayMs: 0,
    maxRandomDelayMs: 0,
    maxRetries: 2,
    retryBaseMs: 25,
    now: () => 10,
    wait: async (ms) => waits.push(ms),
  });
  const result = await queue.sendText("self", "hello");
  assert.equal(attempts, 3);
  assert.deepEqual(waits, [25, 50]);
  assert.equal(result.key.id, "eventually-sent");
  assert.equal(guard.consume("eventually-sent"), true);
});

test("a send that timed out is not tried again, because it may already be in the chat", async () => {
  let attempts = 0;
  const queue = createSendQueue({
    sendMessage: async () => {
      attempts += 1;
      throw new Error("Timed Out");
    },
    loopGuard: createLoopGuard(),
    globalIntervalMs: 0,
    perChatIntervalMs: 0,
    minRandomDelayMs: 0,
    maxRandomDelayMs: 0,
    maxRetries: 2,
    retryBaseMs: 25,
    now: () => 10,
    wait: async () => {},
  });
  await assert.rejects(() => queue.sendText("self", "hello"), /Timed Out/);
  assert.equal(attempts, 1, "one attempt, so one message at most");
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

test("another of his numbers reaches her, and groups need an invite plus a name", async () => {
  const sent = [];
  const queue = { sendText: async (to, text) => sent.push({ to, text }) };
  const sock = {
    user: { id: "2349135302482:3@s.whatsapp.net", lid: "29584456204522:3@lid" },
    signalRepository: {
      lidMapping: {
        async getPNForLID(jid) {
          return jid === "13490760749203@lid" ? "2348011112222@s.whatsapp.net" : null;
        },
      },
    },
  };
  const env = { OWNER_WHATSAPP_NUMBERS: "2348011112222" };
  const allowed = new Set(["120363@g.us"]);
  const transport = createWhatsAppTransport({
    sock,
    sendQueue: queue,
    env,
    isGroupAllowed: async (jid) => allowed.has(jid),
  });
  const heard = [];
  const guests = [];
  transport.onOwnerMessage(async (_message, text) => heard.push(text));
  transport.onGuestMessage(async (_message, text, meta) => guests.push({ text, meta }));
  transport.setConnected(true);

  // His other number, private chat: answered.
  assert.equal(
    await transport.handleIncoming({
      key: { id: "dm-1", fromMe: false, remoteJid: "2348011112222@s.whatsapp.net" },
      message: { conversation: "from the other phone" },
    }),
    true,
  );
  // The live LID shape: the chat is the sender's privacy id, the number is in the alt.
  assert.equal(
    await transport.handleIncoming({
      key: {
        id: "dm-lid",
        fromMe: false,
        remoteJid: "13490760749203@lid",
        remoteJidAlt: "2348011112222@s.whatsapp.net",
      },
      message: { conversation: "from the other phone, addressed by lid" },
    }),
    true,
  );
  // A private stranger is not the owner's lane: she does not answer them, but the turn
  // is handed to policy, which reports them to him instead of replying.
  assert.equal(
    await transport.handleIncoming({
      key: { id: "dm-2", fromMe: false, remoteJid: "2349999999999@s.whatsapp.net" },
      message: { conversation: "who are you" },
    }),
    true,
  );
  assert.equal(guests.length, 1);
  assert.equal(guests[0].meta.direct, true);
  // Group chatter that is not meant for her stays quiet, even from the owner.
  assert.equal(
    await transport.handleIncoming({
      key: { id: "g-1", fromMe: false, remoteJid: "120363@g.us", participant: "2348011112222@s.whatsapp.net" },
      message: { conversation: "just talking amongst ourselves" },
    }),
    false,
  );
  // Addressed in an enabled group, by the owner: answered.
  assert.equal(
    await transport.handleIncoming({
      key: { id: "g-2", fromMe: false, remoteJid: "120363@g.us", participant: "2348011112222@s.whatsapp.net" },
      message: { extendedTextMessage: { text: "Spectra, say hi", contextInfo: {} } },
    }),
    true,
  );
  // Named by somebody who is not the owner: answered, but in her guest lane.
  assert.equal(
    await transport.handleIncoming({
      key: { id: "g-3", fromMe: false, remoteJid: "120363@g.us", participant: "2349999999999@s.whatsapp.net" },
      pushName: "Stranger",
      message: { extendedTextMessage: { text: "Spectra, say hi", contextInfo: {} } },
    }),
    true,
  );
  assert.equal(guests.length, 2);
  assert.equal(guests[1].meta.lane, "guest");
  assert.equal(guests[1].meta.direct, false);
  assert.equal(guests[1].meta.senderJid, "2349999999999@s.whatsapp.net");
  // Addressed by the owner, but in a group nobody enabled.
  assert.equal(
    await transport.handleIncoming({
      key: { id: "g-4", fromMe: false, remoteJid: "999@g.us", participant: "2348011112222@s.whatsapp.net" },
      message: { extendedTextMessage: { text: "Spectra, say hi", contextInfo: {} } },
    }),
    false,
  );
  // He tags somebody else's message and asks about it: that is for her, even with no
  // name in it. Without this the message never reached her and she denied seeing it.
  assert.equal(
    await transport.handleIncoming({
      key: { id: "g-5", fromMe: false, remoteJid: "120363@g.us", participant: "2348011112222@s.whatsapp.net" },
      message: {
        extendedTextMessage: {
          text: "What did it say",
          contextInfo: {
            stanzaId: "quoted-1",
            participant: "2349999999999@s.whatsapp.net",
            quotedMessage: { conversation: "lol" },
          },
        },
      },
    }),
    true,
  );
  // A plain reply of his to somebody else stays out of her lane.
  assert.equal(
    await transport.handleIncoming({
      key: { id: "g-6", fromMe: false, remoteJid: "120363@g.us", participant: "2348011112222@s.whatsapp.net" },
      message: {
        extendedTextMessage: {
          text: "No.",
          contextInfo: {
            stanzaId: "quoted-2",
            participant: "2349999999999@s.whatsapp.net",
            quotedMessage: { conversation: "lol" },
          },
        },
      },
    }),
    false,
  );
  // A group that names him only by LID: the number is resolved before the lane is
  // chosen, so his own message is not read as a guest's.
  assert.equal(
    await transport.handleIncoming({
      key: { id: "g-7", fromMe: false, remoteJid: "120363@g.us", participant: "13490760749203@lid" },
      message: { extendedTextMessage: { text: "Spectra, say hi from lid", contextInfo: {} } },
    }),
    true,
  );
  assert.deepEqual(heard, [
    "from the other phone",
    "from the other phone, addressed by lid",
    "Spectra, say hi",
    "What did it say",
    "Spectra, say hi from lid",
  ]);
});

test("she shows typing while she works, and clears it before the reply", async () => {
  const presence = [];
  const sock = {
    user: { id: "2349135302482:3@s.whatsapp.net", lid: "29584456204522:3@lid" },
    sendPresenceUpdate: async (state, jid) => presence.push({ state, jid }),
    sendMessage: async () => ({ key: { id: "x" } }),
  };
  const queue = { sendText: async () => ({ key: { id: "out-1" } }) };
  const transport = createWhatsAppTransport({ sock, sendQueue: queue });
  transport.setConnected(true);

  const order = [];
  const result = await transport.withTyping("120363@g.us", async () => {
    order.push("worked");
    assert.deepEqual(presence, [{ state: "composing", jid: "120363@g.us" }]);
    return "done";
  });
  assert.equal(result, "done");
  assert.deepEqual(order, ["worked"]);
  assert.deepEqual(presence.at(-1), { state: "paused", jid: "120363@g.us" });
  // A turn that throws still clears the state: no chat is left looking at "typing…".
  await assert.rejects(() =>
    transport.withTyping("120363@g.us", async () => {
      throw new Error("model down");
    }),
  );
  assert.deepEqual(presence.at(-1), { state: "paused", jid: "120363@g.us" });
});

test("she goes online while a message is handled and away again after a quiet spell", async () => {
  const presence = [];
  const sock = {
    user: { id: "2349135302482:3@s.whatsapp.net", lid: "29584456204522:3@lid" },
    sendPresenceUpdate: async (state) => presence.push(state),
  };
  const transport = createWhatsAppTransport({
    sock,
    sendQueue: { sendText: async () => ({}) },
    env: { OWNER_WHATSAPP_NUMBERS: "2348011112222", ACTIVE_PRESENCE: "true" },
    presenceIdleMs: 20,
  });
  transport.onOwnerMessage(async () => {});
  transport.setConnected(true);
  assert.equal(
    await transport.handleIncoming({
      key: { id: "p-1", fromMe: false, remoteJid: "2348011112222@s.whatsapp.net" },
      message: { conversation: "you there?" },
    }),
    true,
  );
  assert.deepEqual(presence, ["available"]);
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.deepEqual(presence, ["available", "unavailable"]);

  // A message that is not for her does not make the number look active.
  assert.equal(
    await transport.handleIncoming({
      key: { id: "p-2", fromMe: false, remoteJid: "120363@g.us", participant: "2348011112222@s.whatsapp.net" },
      message: { conversation: "just chatting" },
    }),
    false,
  );
  assert.deepEqual(presence, ["available", "unavailable"]);
});

test("active presence is off by default and steps aside for always-online", async () => {
  const presence = [];
  const sock = {
    user: { id: "2349135302482:3@s.whatsapp.net", lid: "29584456204522:3@lid" },
    sendPresenceUpdate: async (state) => presence.push(state),
  };
  for (const env of [
    { OWNER_WHATSAPP_NUMBERS: "2348011112222" },
    { OWNER_WHATSAPP_NUMBERS: "2348011112222", ACTIVE_PRESENCE: "true", ALWAYS_ONLINE: "true" },
  ]) {
    const transport = createWhatsAppTransport({
      sock,
      sendQueue: { sendText: async () => ({}) },
      env,
      presenceIdleMs: 5,
    });
    transport.onOwnerMessage(async () => {});
    transport.setConnected(true);
    await transport.handleIncoming({
      key: { id: "p-3", fromMe: false, remoteJid: "2348011112222@s.whatsapp.net" },
      message: { conversation: "hello" },
    });
  }
  assert.deepEqual(presence, []);
});

test("read receipts mark messages she sees, but never her own outgoing ones", async () => {
  const reads = [];
  const sock = {
    user: { id: "2349135302482:3@s.whatsapp.net", lid: "29584456204522:3@lid" },
    readMessages: async (keys) => reads.push(...keys),
  };
  const transport = createWhatsAppTransport({
    sock,
    sendQueue: { sendText: async () => ({}) },
    env: { OWNER_WHATSAPP_NUMBERS: "2348011112222", READ_RECEIPTS: "true" },
  });
  transport.onOwnerMessage(async () => {});
  transport.setConnected(true);

  const fromOtherPhone = { id: "r-1", fromMe: false, remoteJid: "2348011112222@s.whatsapp.net" };
  assert.equal(
    await transport.handleIncoming({ key: fromOtherPhone, message: { conversation: "seen this?" } }),
    true,
  );
  assert.deepEqual(reads, [fromOtherPhone]);

  const herOwn = { id: "r-2", fromMe: true, remoteJid: "2349135302482@s.whatsapp.net" };
  assert.equal(await transport.handleIncoming({ key: herOwn, message: { conversation: "note to self" } }), true);
  assert.deepEqual(reads, [fromOtherPhone]);

  // A private stranger she does not answer yet gets no receipt.
  await transport.handleIncoming({
    key: { id: "r-4", fromMe: false, remoteJid: "2349999999999@s.whatsapp.net" },
    message: { conversation: "who are you" },
  });
  assert.deepEqual(reads, [fromOtherPhone]);

  // With the setting off nothing is marked read, even for a message she answers.
  const off = createWhatsAppTransport({
    sock,
    sendQueue: { sendText: async () => ({}) },
    env: { OWNER_WHATSAPP_NUMBERS: "2348011112222" },
  });
  off.onOwnerMessage(async () => {});
  off.setConnected(true);
  await off.handleIncoming({
    key: { id: "r-3", fromMe: false, remoteJid: "2348011112222@s.whatsapp.net" },
    message: { conversation: "hello" },
  });
  assert.deepEqual(reads, [fromOtherPhone]);
});

test("deleting a message is one revoke, and a refusal is reported as a refusal", async () => {
  const revoked = [];
  let refuse = false;
  const sock = {
    user: { id: "2349135302482:3@s.whatsapp.net", lid: "29584456204522:3@lid" },
    sendMessage: async (jid, content) => {
      if (refuse) throw new Error("not allowed");
      revoked.push({ jid, content });
      return { key: { id: "revoke-1" } };
    },
  };
  const transport = createWhatsAppTransport({ sock, sendQueue: { sendText: async () => ({}) } });
  transport.setConnected(true);
  const key = { remoteJid: "120363@g.us", id: "MSG1", fromMe: true };
  assert.deepEqual(await transport.deleteMessage("120363@g.us", key), { ok: true, id: "MSG1" });
  assert.deepEqual(revoked[0], { jid: "120363@g.us", content: { delete: key } });
  refuse = true;
  const failed = await transport.deleteMessage("120363@g.us", key);
  assert.equal(failed.ok, false);
  assert.equal(typeof failed.code, "string");
});

test("owner self-chat is recognized when the chat is addressed by LID", async () => {
  const sock = {
    user: { id: "2349135302482:3@s.whatsapp.net", lid: "29584456204522:3@lid" },
    signalRepository: { lidMapping: {} },
  };
  // The live form: remoteJid is the LID, the phone number is only in remoteJidAlt.
  assert.equal(
    await isOwnerSelfChat(sock, {
      key: {
        fromMe: true,
        remoteJid: "29584456204522@lid",
        remoteJidAlt: "2349135302482@s.whatsapp.net",
        addressingMode: "lid",
      },
    }),
    true,
  );
  assert.equal(await isOwnerSelfChat(sock, { key: { fromMe: true, remoteJid: "29584456204522@lid" } }), true);
  // Someone else's LID is still someone else, whatever the mapping says.
  assert.equal(
    await isOwnerSelfChat(sock, { key: { fromMe: true, remoteJid: "111222333444555@lid" } }),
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
  const runtime = await initSpectra({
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
    await sendWhatsAppText(sock, "2348000000000@s.whatsapp.net", "Queued command reply");
    assert.equal(sent.length, 2);
    assert.equal(shouldIgnoreLoopMessage(sock, "out-2"), true);
  } finally {
    await runtime.stop();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("documents created by owner chat are attached to the requesting WhatsApp self-chat", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-document-delivery-test-"));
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
      return { key: { id: `doc-out-${sent.length}` } };
    },
  };
  let chatCalls = 0;
  const runtime = await initSpectra({
    sock,
    db,
    docsRoot: path.join(dir, "docs"),
    env: { SPECTRA_ENABLED: "true", TIMEZONE: "Africa/Lagos" },
    provider: {
      async generate(request) {
        if (request.task === "docs") return { text: "# Owner document\n\nPrepared source text.", toolCalls: [] };
        chatCalls += 1;
        if (chatCalls === 1)
          return {
            text: "",
            toolCalls: [
              {
                id: "write-1",
                name: "write_document",
                args: { title: "Owner document", brief: "Prepare a short document." },
              },
            ],
          };
        return { text: "The document is ready.", toolCalls: [] };
      },
    },
  });
  try {
    runtime.whatsapp.setConnected(true);
    await onWhatsAppMessage(sock, {
      key: { id: "owner-doc-request", fromMe: true, remoteJid: "2348000000000@s.whatsapp.net" },
      message: { conversation: "Write a short document." },
    });
    assert.equal(
      sent.length,
      2,
      JSON.stringify({
        sent: sent.map(({ content }) => Object.keys(content)),
        docs: db.prepare("SELECT id FROM documents").all(),
        audit: db.prepare("SELECT event, detail FROM audit_log").all(),
      }),
    );
    assert.match(sent[0].content.text, /The document is ready/);
    assert.equal(sent[0].to, "2348000000000@s.whatsapp.net");
    assert.ok(Buffer.isBuffer(sent[1].content.document));
    assert.equal(sent[1].content.document.subarray(0, 2).toString(), "PK");
    assert.match(sent[1].content.fileName, /Owner-document-v1\.docx/);
    assert.equal(sent[1].to, "2348000000000@s.whatsapp.net");
    assert.equal(
      db.prepare("SELECT event FROM audit_log WHERE event = 'document_attachment_sent'").get().event,
      "document_attachment_sent",
    );
  } finally {
    await runtime.stop();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ElevenLabs TTS result emits one emotion event and reaches WhatsApp as a voice note", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-voice-delivery-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  const sent = [];
  const events = [];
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
      return { key: { id: `voice-out-${sent.length}` } };
    },
  };
  const runtime = await initSpectra({
    sock,
    db,
    // A missing converter is the honest degraded case this assertion covers; the
    // successful ogg/opus conversion is unit-tested in voiceNoteFormat.test.js.
    env: { SPECTRA_ENABLED: "true", TIMEZONE: "Africa/Lagos", FFMPEG_PATH: path.join(dir, "no-such-ffmpeg") },
    provider: {
      async generate() {
        if (!this.emotionSent) {
          this.emotionSent = true;
          return {
            text: "",
            toolCalls: [{ id: "emotion-1", name: "set_emotion", args: { label: "happy", intensity: 0.8 } }],
          };
        }
        // Speaking is opt-in: she voices a reply only when she calls speak_reply.
        if (!this.speakSent) {
          this.speakSent = true;
          return {
            text: "",
            toolCalls: [{ id: "speak-1", name: "speak_reply", args: { text: "Hello in voice." } }],
          };
        }
        return { text: "Hello in voice.", toolCalls: [] };
      },
    },
    tts: {
      async synthesize({ text, emotion }) {
        assert.equal(text, "Hello in voice.");
        assert.equal(emotion.label, "happy");
        assert.equal(emotion.intensity, 0.8);
        const audioPath = path.join(dir, "voice.mp3");
        writeFileSync(audioPath, "fake mp3 bytes");
        return {
          audioPath,
          fileName: "123e4567-e89b-42d3-a456-426614174000.mp3",
          durationMs: 1400,
          mimetype: "audio/mpeg",
          visemes: null,
        };
      },
    },
  });
  const captureEmotion = (event) => {
    if (event.type === "emotion") events.push(event);
  };
  runtime.events.on("event", captureEmotion);
  try {
    runtime.whatsapp.setConnected(true);
    await onWhatsAppMessage(sock, {
      key: { id: "voice-request", fromMe: true, remoteJid: "2348000000000@s.whatsapp.net" },
      message: { conversation: "Say hello." },
    });
    assert.equal(events.length, 1);
    assert.equal(events[0].text, "Hello in voice.");
    assert.equal(events[0].emotion.label, "happy");
    assert.equal(events[0].emotion.intensity, 0.8);
    assert.equal(events[0].audio_url, "/api/audio/123e4567-e89b-42d3-a456-426614174000.mp3");
    assert.equal(sent.length, 2);
    assert.equal(sent[0].content.text, "Hello in voice.");
    // WhatsApp is handed the file's bytes: a path is read as a URL by the socket
    // and the voice note silently never arrives.
    assert.ok(Buffer.isBuffer(sent[1].content.audio), "the audio is sent as bytes, not a path");
    assert.equal(sent[1].content.audio.length, readFileSync(path.join(dir, "voice.mp3")).length);
    assert.equal(sent[1].content.ptt, false, "without a converter it is a plain audio file, not a broken bubble");
    const degraded = db.prepare("SELECT detail FROM audit_log WHERE event = 'voice_note_degraded'").all();
    assert.equal(degraded.length, 1);
    assert.match(degraded[0].detail, /VOICE_CONVERT_UNAVAILABLE/);
  } finally {
    runtime.events.off("event", captureEmotion);
    await runtime.stop();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Spectra runs Telegram-only when no WhatsApp socket is present", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-telegram-only-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  const sent = [];
  const handlers = new Set();
  const telegram = {
    name: "telegram",
    start: async () => {},
    stop: async () => {},
    isConnected: () => true,
    onOwnerMessage(handler) {
      handlers.add(handler);
      return () => handlers.delete(handler);
    },
    sendText: async (to, text) => {
      sent.push({ to, text });
      return { message_id: `tg-${sent.length}` };
    },
    sendDocument: async () => {},
    sendVoice: async () => {},
    withTyping: async (_target, task) => task(),
  };
  const runtime = await initSpectra({
    db,
    telegramTransport: telegram,
    env: {
      SPECTRA_ENABLED: "true",
      SPECTRA_PRIMARY: "telegram",
      TELEGRAM_OWNER_ID: "4242",
      TIMEZONE: "Africa/Lagos",
    },
    provider: {
      async generate() {
        return { text: "Hello from Telegram only.", toolCalls: [], model: "mock", usage: null };
      },
    },
  });
  try {
    assert.equal(runtime.whatsapp.isConnected(), false);
    await assert.rejects(runtime.whatsapp.sendText("2348000000000@s.whatsapp.net", "nope"), /not configured/);
    for (const handler of handlers)
      await handler({ chat: { id: 4242, type: "private" }, from: { id: 4242 } }, "Hi Spectra");
    assert.equal(sent.length, 1);
    assert.deepEqual(sent[0], { to: "4242", text: "Hello from Telegram only." });
    await runtime.sendProactive("Daily check-in.");
    assert.equal(sent[1].text, "Daily check-in.");
  } finally {
    await runtime.stop();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a file sent with a caption reaches her, wrapper and all", async () => {
  const sock = {
    user: { id: "2348000000000:1@s.whatsapp.net", lid: "999@lid" },
    signalRepository: { lidMapping: { async getPNForLID() { return "2348000000000@s.whatsapp.net"; } } },
  };
  const queue = { async sendText() {}, async sendDocument() {}, async sendAudio() {} };
  const transport = createWhatsAppTransport({ sock, sendQueue: queue });
  transport.setConnected(true);
  const seen = [];
  transport.onOwnerDocument(async (_message, meta) => seen.push(meta.fileName));

  // What a phone actually sends when a PDF is shared with a caption: the document is
  // nested one level down, and the old reader looked only at the outer shell.
  const handled = await transport.handleIncoming({
    key: { id: "doc-1", fromMe: true, remoteJid: "2348000000000@s.whatsapp.net" },
    message: {
      documentWithCaptionMessage: {
        message: { documentMessage: { fileName: "invoice.pdf", mimetype: "application/pdf", caption: "look", fileLength: 2048 } },
      },
    },
  });
  assert.equal(handled, true);
  assert.deepEqual(seen, ["invoice.pdf"]);
});

test("a status she posts is addressed to the people who may see it", async () => {
  const sent = [];
  const sock = {
    user: { id: "2348000000000:1@s.whatsapp.net" },
    async sendMessage(to, content, options) {
      sent.push({ to, content, options });
      return { key: { id: "status-1" } };
    },
  };
  const transport = createWhatsAppTransport({
    sock,
    sendQueue: { async sendText() {} },
    statusRecipients: async () => ["2348011112222@s.whatsapp.net", "120363@g.us", ""],
  });
  transport.setConnected(true);
  await transport.postStatus({ text: "today" });
  assert.equal(sent[0].to, "status@broadcast");
  // Only people, plus her own number: a group cannot be in a status audience.
  assert.deepEqual(sent[0].options.statusJidList, ["2348011112222@s.whatsapp.net", "2348000000000@s.whatsapp.net"]);
  // Words have to travel with a colour: the phone paints a status, it does not pick
  // one, and a status with nothing to paint is a status nobody sees.
  assert.equal(typeof sent[0].options.backgroundColor, "string");
  assert.equal(typeof sent[0].options.font, "number");
});

test("a status audience keeps the people WhatsApp knows by lid", async () => {
  const sent = [];
  const sock = {
    user: { id: "2348000000000:1@s.whatsapp.net", lid: "12345678901234:1@lid" },
    async sendMessage(to, content, options) {
      sent.push({ to, content, options });
      return { key: { id: "status-4" } };
    },
  };
  const transport = createWhatsAppTransport({
    sock,
    sendQueue: { async sendText() {} },
    statusRecipients: async () => ["2348011112222@s.whatsapp.net", "99887766554433@lid"],
  });
  transport.setConnected(true);
  const result = await transport.postStatus({ text: "today" });
  const audience = sent[0].options.statusJidList;
  assert.ok(audience.includes("99887766554433@lid"), "the lid contact is addressed");
  // Her own number in both forms, so her own phone can read its own status.
  assert.ok(audience.includes("2348000000000@s.whatsapp.net"));
  assert.ok(audience.includes("12345678901234@lid"));
  assert.equal(result.audience, audience.length);
  assert.equal(result.audienceLid, 2);
});

test("a picture status is not given a background it would cover", async () => {
  const sent = [];
  const sock = {
    user: { id: "2348000000000:1@s.whatsapp.net" },
    async sendMessage(to, content, options) {
      sent.push({ to, content, options });
      return { key: { id: "status-3" } };
    },
  };
  const transport = createWhatsAppTransport({
    sock,
    sendQueue: { async sendText() {} },
    statusRecipients: async () => ["2348011112222@s.whatsapp.net"],
  });
  transport.setConnected(true);
  await transport.postStatus({ image: Buffer.from("x"), mimetype: "image/jpeg", caption: "today" });
  assert.equal(sent[0].options.backgroundColor, undefined);
});

test("a status with no address book still goes out, not into nothing", async () => {
  const sent = [];
  const sock = {
    user: { id: "2348000000000:1@s.whatsapp.net" },
    store: { contacts: { "2348033334444@s.whatsapp.net": { id: "2348033334444@s.whatsapp.net" } } },
    async sendMessage(to, content, options) {
      sent.push({ to, content, options });
      return { key: { id: "status-2" } };
    },
  };
  const transport = createWhatsAppTransport({ sock, sendQueue: { async sendText() {} } });
  transport.setConnected(true);
  await transport.postStatus({ text: "today" });
  assert.deepEqual(sent[0].options.statusJidList.sort(), [
    "2348000000000@s.whatsapp.net",
    "2348033334444@s.whatsapp.net",
  ]);
});
