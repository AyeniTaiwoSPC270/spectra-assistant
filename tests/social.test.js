import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import { createSocialTools } from "../lib/spectra/social.js";

async function picture() {
  return sharp({ create: { width: 64, height: 64, channels: 3, background: "#ff0055" } }).png().toBuffer();
}

function transportFor(pictureBytes) {
  const calls = [];
  return {
    calls,
    isConnected: () => true,
    react: async (message, emoji) => calls.push({ what: "react", emoji, id: message?.key?.id }),
    sendSticker: async (to, buffer) => calls.push({ what: "sticker", to, buffer }),
    sendImage: async (to, buffer) => calls.push({ what: "image", to, buffer }),
    postStatus: async (content, options) => calls.push({ what: "status", content, options }),
    setProfilePicture: async (buffer) => calls.push({ what: "dp", buffer }),
    downloadImage: async () => pictureBytes,
    downloadSticker: async () => pictureBytes,
  };
}

function tools(overrides = {}) {
  const whatsapp = overrides.whatsapp || transportFor(overrides.picture || Buffer.alloc(0));
  return {
    whatsapp,
    social: createSocialTools({
      whatsapp,
      currentTurn: () => overrides.turn || null,
      now: () => 1_700_000_000_000,
    }),
  };
}

test("a reaction lands on the message he just sent", async () => {
  const turn = { message: { key: { remoteJid: "2348000000000@s.whatsapp.net", id: "msg-1", fromMe: false } } };
  const { social, whatsapp } = tools({ turn });
  const result = await social.execute("react_to_message", { emoji: "😂" });
  assert.equal(result.ok, true);
  assert.deepEqual(whatsapp.calls[0], { what: "react", emoji: "😂", id: "msg-1" });
});

test("the picture he just sent becomes a real WebP sticker", async () => {
  const bytes = await picture();
  const turn = { message: { key: { remoteJid: "2348000000000@s.whatsapp.net", id: "msg-2" }, message: { imageMessage: {} } } };
  const { social, whatsapp } = tools({ turn, picture: bytes });
  const result = await social.execute("send_sticker", {});
  assert.equal(result.ok, true);
  const sticker = whatsapp.calls.find((call) => call.what === "sticker");
  assert.ok(sticker);
  // RIFF....WEBP is what WhatsApp accepts as a sticker, not a PNG renamed.
  assert.equal(sticker.buffer.subarray(0, 4).toString(), "RIFF");
  assert.equal(sticker.buffer.subarray(8, 12).toString(), "WEBP");
  const meta = await sharp(sticker.buffer).metadata();
  assert.equal(meta.width, 512);
  assert.equal(meta.height, 512);
});

test("words become a status of his own", async () => {
  const { social, whatsapp } = tools();
  const result = await social.execute("post_status", { text: "Building again today." });
  assert.equal(result.ok, true);
  assert.deepEqual(whatsapp.calls[0].content, { text: "Building again today." });
});

test("a status with nothing in it is refused instead of posting an empty one", async () => {
  const { social, whatsapp } = tools();
  const result = await social.execute("post_status", {});
  assert.equal(result.ok, false);
  assert.equal(result.code, "EMPTY_STATUS");
  assert.equal(whatsapp.calls.length, 0);
});

test("a sticker that was never sent is refused, not invented", async () => {
  const turn = { message: { key: { remoteJid: "2348000000000@s.whatsapp.net", id: "msg-3" }, message: { conversation: "hi" } } };
  const { social } = tools({ turn });
  const result = await social.execute("save_sticker", {});
  assert.equal(result.ok, false);
  assert.equal(result.code, "NO_STICKER");
});
