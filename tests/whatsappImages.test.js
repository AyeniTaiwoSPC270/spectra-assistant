import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import { fetchImageBytes, toWhatsAppImage } from "../lib/spectra/imageBytes.js";
import { createSendQueue } from "../lib/spectra/sendQueue.js";
import { createWhatsAppTransport } from "../lib/spectra/transports/whatsapp.js";

// example.test does not resolve offline; the link checker is handed a public address.
const lookup = async () => [{ address: "93.184.216.34" }];

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8AAAwAB/wD/9wAAAABJRU5ErkJggg==",
  "base64",
);

test("an image link becomes bytes with the type it actually is", async () => {
  const fetchImpl = async (url) => {
    assert.equal(url, "https://example.test/pic.png");
    return new Response(PNG, { status: 200, headers: { "content-type": "image/png" } });
  };
  const { buffer, mimetype } = await fetchImageBytes("https://example.test/pic.png", { fetchImpl, lookup });
  assert.deepEqual(buffer, PNG);
  assert.equal(mimetype, "image/png");
});

test("a jpeg or png goes to whatsapp untouched", async () => {
  const same = await toWhatsAppImage(PNG, "image/png");
  assert.equal(same.buffer, PNG);
  assert.equal(same.mimetype, "image/png");
});

test("a webp is re-encoded for whatsapp, which cannot draw one", async () => {
  const webp = await sharp({ create: { width: 4, height: 4, channels: 3, background: "#3366ff" } })
    .webp()
    .toBuffer();
  const picture = await toWhatsAppImage(webp, "image/webp");
  assert.equal(picture.mimetype, "image/jpeg");
  assert.notEqual(picture.buffer, webp);
  const meta = await sharp(picture.buffer).metadata();
  assert.equal(meta.format, "jpeg");
});

test("a link that is not a picture is refused instead of attached", async () => {
  const fetchImpl = async () => new Response("<html>404</html>", { status: 200 });
  await assert.rejects(fetchImageBytes("https://example.test/nope", { fetchImpl, lookup }), (error) => {
    assert.equal(error.code, "IMAGE_NOT_AN_IMAGE");
    return true;
  });
});

test("a broken or huge picture gets a named failure, not a silent one", async () => {
  await assert.rejects(
    fetchImageBytes("https://example.test/gone", { lookup, fetchImpl: async () => new Response("", { status: 404 }) }),
    (error) => error.code === "IMAGE_FETCH_FAILED",
  );
  await assert.rejects(
    fetchImageBytes("https://example.test/big", {
      lookup,
      fetchImpl: async () =>
        new Response(PNG, { status: 200, headers: { "content-length": String(PNG.length + 1) } }),
      maxBytes: PNG.length,
    }),
    (error) => error.code === "IMAGE_TOO_LARGE",
  );
  await assert.rejects(fetchImageBytes("not-a-url", {}), (error) => error.code === "IMAGE_URL_INVALID");
});

test("the send queue carries pictures the same way it carries audio", async () => {
  const sent = [];
  const queue = createSendQueue({
    sendMessage: async (to, content) => {
      sent.push({ to, content });
      return { key: { id: "m1" } };
    },
    globalIntervalMs: 0,
    perChatIntervalMs: 0,
    minRandomDelayMs: 0,
    maxRandomDelayMs: 0,
    wait: async () => {},
  });
  await queue.sendImage("123@s.whatsapp.net", PNG, { mimetype: "image/png", caption: "a picture" });
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].content.image, PNG);
  assert.equal(sent[0].content.mimetype, "image/png");
  assert.equal(sent[0].content.caption, "a picture");
});

test("the WhatsApp transport refuses pictures while disconnected and sends them when open", async () => {
  const sent = [];
  const sendQueue = {
    sendImage: async (to, file, options) => {
      sent.push({ to, file, options });
      return { key: { id: "m2" } };
    },
  };
  const sock = { user: { id: "2348000000000:1@s.whatsapp.net" } };
  const transport = createWhatsAppTransport({ sock, sendQueue });
  await assert.rejects(transport.sendImage("2348000000000@s.whatsapp.net", PNG, {}), /not connected/);

  transport.setConnected(true);
  await transport.sendImage("2348000000000@s.whatsapp.net", PNG, { mimetype: "image/png" });
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].file, PNG);
});
