import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { createAttachments } from "../lib/spectra/attachments.js";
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
    telegram: overrides.telegram || null,
    social: createSocialTools({
      whatsapp,
      telegram: overrides.telegram || null,
      turnOrigin: () => overrides.origin || null,
      currentTurn: () => overrides.turn || null,
      now: () => 1_700_000_000_000,
    }),
  };
}

test("a reaction he gets while writing on Telegram lands there, not in WhatsApp", async () => {
  const reacted = [];
  const telegram = {
    isConnected: () => true,
    react: async (message, emoji) => reacted.push({ id: message.message_id, emoji }),
  };
  const { social, whatsapp } = tools({
    telegram,
    origin: { origin: "telegram", message: { message_id: 44, chat: { id: 6836789658 } } },
  });
  const result = await social.execute("react_to_message", { emoji: "😂" });
  assert.equal(result.ok, true);
  assert.deepEqual(reacted, [{ id: 44, emoji: "😂" }]);
  // The WhatsApp transport is not touched for a Telegram turn.
  assert.equal(whatsapp.calls.length, 0);
});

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

test("a picture he tagged becomes her display picture", async () => {
  const bytes = await picture();
  const turn = {
    message: {
      key: { remoteJid: "2348000000000@s.whatsapp.net", id: "msg-4" },
      message: { extendedTextMessage: { text: "change your dp to this", contextInfo: { quotedMessage: { imageMessage: {} } } } },
    },
  };
  const whatsapp = transportFor(bytes);
  whatsapp.downloadQuotedImage = async () => bytes;
  const { social } = tools({ turn, whatsapp });
  const result = await social.execute("set_profile_picture", {});
  assert.equal(result.ok, true);
  const dp = whatsapp.calls.find((call) => call.what === "dp");
  assert.ok(dp);
  const meta = await sharp(dp.buffer).metadata();
  assert.equal(meta.format, "jpeg");
});

test("a tagged picture can be posted to his status without a link", async () => {
  const bytes = await picture();
  const turn = {
    message: {
      key: { remoteJid: "2348000000000@s.whatsapp.net", id: "msg-5" },
      message: { extendedTextMessage: { text: "post this", contextInfo: { quotedMessage: { imageMessage: {} } } } },
    },
  };
  const whatsapp = transportFor(bytes);
  whatsapp.downloadQuotedImage = async () => bytes;
  const { social } = tools({ turn, whatsapp });
  const result = await social.execute("post_status", { use_picture: true, text: "Today" });
  assert.equal(result.ok, true);
  const status = whatsapp.calls.find((call) => call.what === "status");
  assert.ok(status.content.image);
  assert.equal(status.content.caption, "Today");
});

test("her display picture falls back to the last picture he sent", async () => {
  const bytes = await picture();
  const folder = await mkdtemp(path.join(os.tmpdir(), "spectra-dp-"));
  const file = path.join(folder, "last.png");
  await writeFile(file, bytes);
  const whatsapp = transportFor(bytes);
  const attachments = createAttachments({ now: () => Date.now() });
  attachments.remember({ path: file, kind: "picture", mimetype: "image/png" });
  const social = createSocialTools({
    whatsapp,
    currentTurn: () => ({ message: { key: { remoteJid: "2348000000000@s.whatsapp.net", id: "msg-6" } } }),
    attachments,
  });
  const result = await social.execute("set_profile_picture", {});
  assert.equal(result.ok, true);
  assert.ok(whatsapp.calls.some((call) => call.what === "dp"));
});

test("a link goes under the words of a status", async () => {
  const { social, whatsapp } = tools();
  const result = await social.execute("post_status", { text: "New post", link: "https://example.com/a" });
  assert.equal(result.ok, true);
  assert.deepEqual(whatsapp.calls[0].content, { text: "New post\n\nhttps://example.com/a" });
});

function channelTransport(role) {
  const whatsapp = transportFor(Buffer.alloc(0));
  whatsapp.createChannel = async (name) => ({ id: "1203@newsletter", name });
  whatsapp.channelInfo = async () => ({ id: "9988@newsletter", name: "Dev notes", viewer_metadata: { role } });
  whatsapp.postChannel = async (jid, content) => {
    whatsapp.calls.push({ what: "channel", jid, content });
    return { key: { id: "post-1" } };
  };
  return whatsapp;
}

test("she makes a channel, remembers it, and posts to it by name", async () => {
  const whatsapp = channelTransport("OWNER");
  const { social } = tools({ whatsapp });
  const made = await social.execute("create_channel", { name: "Spectra news" });
  assert.equal(made.ok, true);
  const listed = await social.execute("list_channels", {});
  assert.deepEqual(listed.channels.map((c) => c.name), ["Spectra news"]);
  const posted = await social.execute("post_channel", { channel: "spectra news", text: "Hello", link: "https://example.com" });
  assert.equal(posted.ok, true);
  const call = whatsapp.calls.find((c) => c.what === "channel");
  assert.equal(call.jid, "1203@newsletter");
  assert.equal(call.content.text, "Hello\n\nhttps://example.com");
});

test("a channel he already has is kept from its link, and posting needs admin rights", async () => {
  const whatsapp = channelTransport("SUBSCRIBER");
  const { social } = tools({ whatsapp });
  const added = await social.execute("add_channel", { channel: "https://whatsapp.com/channel/0029VaAbCdEfGh12" });
  assert.equal(added.ok, true);
  assert.match(added.text, /not an admin/);
  const posted = await social.execute("post_channel", { channel: "Dev notes", text: "Hi" });
  assert.equal(posted.ok, false);
  assert.equal(posted.code, "NOT_ADMIN");
  assert.equal(whatsapp.calls.some((c) => c.what === "channel"), false);
});

test("a channel post can carry a picture and an unknown channel is refused", async () => {
  const bytes = await picture();
  const whatsapp = channelTransport("ADMIN");
  whatsapp.downloadQuotedImage = async () => bytes;
  const turn = {
    message: {
      key: { remoteJid: "2348000000000@s.whatsapp.net", id: "msg-9" },
      message: { extendedTextMessage: { text: "post this", contextInfo: { quotedMessage: { imageMessage: {} } } } },
    },
  };
  const { social } = tools({ whatsapp, turn });
  await social.execute("add_channel", { channel: "https://whatsapp.com/channel/0029VaAbCdEfGh12" });
  const result = await social.execute("post_channel", { channel: "dev notes", text: "Look", link: "https://example.com", use_picture: true });
  assert.equal(result.ok, true);
  const call = whatsapp.calls.find((c) => c.what === "channel");
  assert.ok(call.content.image);
  assert.equal(call.content.caption, "Look\n\nhttps://example.com");
  const missing = await social.execute("post_channel", { channel: "nothing here", text: "x" });
  assert.equal(missing.code, "NO_CHANNEL");
});

test("she follows a channel from its link and keeps it as one she only follows", async () => {
  const whatsapp = channelTransport("GUEST");
  whatsapp.followChannel = async (jid) => whatsapp.calls.push({ what: "follow", jid });
  const { social } = tools({ whatsapp });
  const result = await social.execute("follow_channel", { channel: "https://whatsapp.com/channel/0029VaAbCdEfGh12" });
  assert.equal(result.ok, true);
  assert.equal(whatsapp.calls.find((c) => c.what === "follow").jid, "9988@newsletter");
  const listed = await social.execute("list_channels", {});
  assert.equal(listed.channels[0].role, "subscriber");
  const bad = await social.execute("follow_channel", { channel: "not a link" });
  assert.equal(bad.code, "NO_CHANNEL");
});
