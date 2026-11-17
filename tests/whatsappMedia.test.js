import assert from "node:assert/strict";
import test from "node:test";
import { createWhatsAppTransport } from "../lib/spectra/transports/whatsapp.js";

const OWNER = "2348000000000@s.whatsapp.net";
const STRANGER = "2349999999999@s.whatsapp.net";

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

function photoMessage(extra = {}) {
  return {
    key: { id: `photo-${Math.random()}`, remoteJid: OWNER, fromMe: true },
    message: { imageMessage: { mimetype: "image/jpeg", fileLength: 40_000, caption: "", ...extra } },
  };
}

function videoMessage(extra = {}) {
  return {
    key: { id: `video-${Math.random()}`, remoteJid: OWNER, fromMe: true },
    message: {
      videoMessage: { mimetype: "video/mp4", seconds: 9, fileLength: 400_000, caption: "", ...extra },
    },
  };
}

test("a picture reaches the handler instead of arriving as an empty message", async () => {
  const transport = makeTransport();
  const seen = [];
  transport.onOwnerMedia(async (message, meta) => seen.push(meta));

  assert.equal(await transport.handleIncoming(photoMessage({ caption: "what is this" })), true);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].kind, "image");
  assert.equal(seen[0].mimetype, "image/jpeg");
  assert.equal(seen[0].caption, "what is this");
  assert.equal(seen[0].fileLength, 40_000);
});

test("a clip arrives with its still frame, which is what a big one falls back to", async () => {
  const transport = makeTransport();
  const seen = [];
  transport.onOwnerMedia(async (message, meta) => seen.push(meta));

  await transport.handleIncoming(videoMessage({ jpegThumbnail: Buffer.from("frame-bytes") }));
  assert.equal(seen[0].kind, "video");
  assert.equal(seen[0].seconds, 9);
  assert.equal(seen[0].thumbnail.toString(), "frame-bytes");

  // Some decoders hand it over base64 rather than raw, and that still has to work.
  await transport.handleIncoming(videoMessage({ jpegThumbnail: Buffer.from("frame-bytes").toString("base64") }));
  assert.equal(seen[1].thumbnail.toString(), "frame-bytes");
});

test("a stranger's picture is not looked at", async () => {
  const transport = makeTransport();
  let looked = 0;
  transport.onOwnerMedia(async () => {
    looked += 1;
  });
  const handled = await transport.handleIncoming({
    key: { id: "stranger-photo", remoteJid: STRANGER, fromMe: false },
    message: { imageMessage: { mimetype: "image/jpeg", fileLength: 1000, caption: "look at this" } },
  });
  assert.equal(handled, false);
  assert.equal(looked, 0);
});

test("with nothing looking, a captioned picture still travels as text", async () => {
  const transport = makeTransport();
  const texts = [];
  transport.onOwnerMessage(async (message, text) => texts.push(text));
  await transport.handleIncoming(photoMessage({ caption: "save this for later" }));
  assert.deepEqual(texts, ["save this for later"]);
});

test("the bytes come from the socket, with an honest refusal when too big", async () => {
  const transport = makeTransport({ downloadMedia: async () => Buffer.from("image-bytes") });
  assert.equal((await transport.downloadImage(photoMessage())).toString(), "image-bytes");

  const huge = makeTransport({ downloadMedia: async () => Buffer.from("x") });
  await assert.rejects(huge.downloadImage(photoMessage({ fileLength: 20 * 1024 * 1024 })), (error) => {
    assert.equal(error.code, "MEDIA_TOO_LARGE");
    return true;
  });
  await assert.rejects(huge.downloadVideo({ message: { conversation: "text only" } }), (error) => {
    assert.equal(error.code, "MEDIA_EMPTY");
    return true;
  });
});
