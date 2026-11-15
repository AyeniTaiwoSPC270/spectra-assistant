import assert from "node:assert/strict";
import test from "node:test";
import { createWhatsAppTransport } from "../lib/spectra/transports/whatsapp.js";

const OWNER = "2348000000000@s.whatsapp.net";

function makeTransport({ downloadMedia, handlers = {} } = {}) {
  const sock = { user: { id: "2348000000000:7@s.whatsapp.net" } };
  const sendQueue = {
    sendText: async () => ({}),
    sendDocument: async () => ({}),
    sendAudio: async () => ({}),
    sendImage: async () => ({}),
  };
  return createWhatsAppTransport({ sock, sendQueue, downloadMedia, ...handlers });
}

function voiceMessage(extra = {}) {
  return {
    key: { id: `voice-${Math.random()}`, remoteJid: OWNER, fromMe: true },
    message: { audioMessage: { mimetype: "audio/ogg; codecs=opus", seconds: 4, ptt: true, fileLength: 1200, ...extra } },
  };
}

test("a voice note reaches the handler with its details instead of disappearing", async () => {
  const transport = makeTransport();
  const seen = [];
  transport.onOwnerVoice(async (message, meta) => {
    seen.push({ message, meta });
  });

  const handled = await transport.handleIncoming(voiceMessage());
  assert.equal(handled, true);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].meta.mimetype, "audio/ogg; codecs=opus");
  assert.equal(seen[0].meta.seconds, 4);
  assert.equal(seen[0].meta.ptt, true);
});

test("with nothing listening a voice note is not claimed as handled", async () => {
  const transport = makeTransport();
  assert.equal(await transport.handleIncoming(voiceMessage()), false);
});

test("the audio bytes come from the socket, with an honest refusal when oversized", async () => {
  const downloaded = [];
  const transport = makeTransport({
    downloadMedia: async (message) => {
      downloaded.push(message.key.id);
      return Buffer.from("opus-bytes");
    },
  });
  const buffer = await transport.downloadAudio(voiceMessage());
  assert.equal(buffer.toString(), "opus-bytes");
  assert.equal(downloaded.length, 1);

  const huge = makeTransport({ downloadMedia: async () => Buffer.alloc(0) });
  await assert.rejects(huge.downloadAudio(voiceMessage({ fileLength: 30 * 1024 * 1024 })), (error) => {
    assert.equal(error.code, "VOICE_NOTE_TOO_LARGE");
    return true;
  });

  await assert.rejects(huge.downloadAudio({ message: { conversation: "text only" } }), (error) => {
    assert.equal(error.code, "VOICE_NOTE_EMPTY");
    return true;
  });
});

test("text messages still take the text path and never the voice one", async () => {
  const transport = makeTransport();
  const texts = [];
  let voices = 0;
  transport.onOwnerMessage(async (message, text) => texts.push(text));
  transport.onOwnerVoice(async () => {
    voices += 1;
  });

  const handled = await transport.handleIncoming({
    key: { id: "text-1", remoteJid: OWNER, fromMe: true },
    message: { conversation: "  hello there  " },
  });
  assert.equal(handled, true);
  assert.deepEqual(texts, ["hello there"]);
  assert.equal(voices, 0);
});
