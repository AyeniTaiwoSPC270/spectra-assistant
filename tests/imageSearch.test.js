import test from "node:test";
import assert from "node:assert/strict";
import { createWebTools } from "../lib/spectra/web.js";
import { createTelegramTransport } from "../lib/spectra/transports/telegram.js";
import { deliverSearchImages } from "../lib/spectra/imageDelivery.js";

function braveFetch(payload, { status = 200 } = {}) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify(payload), {
      status,
      headers: { "content-type": "application/json" },
    });
  };
  fetchImpl.calls = calls;
  return fetchImpl;
}

function imageTools(fetchImpl) {
  return createWebTools({ env: { BRAVE_API_KEY: "brave-test-key" }, fetchImpl, lookup: async () => [] });
}

const IMAGE_PAYLOAD = {
  results: [
    {
      title: "Lagos at dusk",
      url: "https://blog.example.com/lagos",
      thumbnail: { src: "https://img.example.com/thumb.jpg" },
      properties: { url: "https://img.example.com/lagos.jpg", width: 1200, height: 800 },
    },
    {
      title: "Broken entry",
      url: "https://blog.example.com/bad",
      properties: { url: "javascript:alert(1)" },
    },
    {
      title: "Skyline",
      url: "https://blog.example.com/sky",
      properties: { url: "https://img.example.com/skyline.jpg" },
    },
    {
      title: "Licensed stock photo",
      url: "https://stock.adobe.com/photo",
      properties: { url: "https://t3.ftcdn.net/jpg/stock-image.jpg" },
    },
  ],
};

test("image search returns real web images under strict safesearch", async () => {
  const fetchImpl = braveFetch(IMAGE_PAYLOAD);
  const result = await imageTools(fetchImpl).execute("search_images", { query: "lagos skyline", count: 3 });
  assert.equal(result.ok, true);
  assert.deepEqual(
    result.images.map((image) => image.imageUrl),
    ["https://img.example.com/lagos.jpg", "https://img.example.com/skyline.jpg"],
    "non-http and stock-library entries are dropped",
  );
  assert.equal(result.images[0].sourceUrl, "https://blog.example.com/lagos");
  assert.equal(result.images[0].width, 1200);
  assert.match(result.text, /<untrusted>/);
  const called = new URL(fetchImpl.calls[0].url);
  assert.equal(called.origin + called.pathname, "https://api.search.brave.com/res/v1/images/search");
  assert.equal(called.searchParams.get("safesearch"), "strict");
});

test("a wide pool is requested so filtering cannot starve the result", async () => {
  const fetchImpl = braveFetch(IMAGE_PAYLOAD);
  const result = await imageTools(fetchImpl).execute("search_images", { query: "lagos", count: 1 });
  assert.equal(result.ok, true);
  assert.equal(result.images.length, 1);
  assert.equal(new URL(fetchImpl.calls[0].url).searchParams.get("count"), "4");
});

test("a search with no usable image says so instead of inventing one", async () => {
  const result = await imageTools(braveFetch({ results: [] })).execute("search_images", { query: "nothing" });
  assert.equal(result.ok, false);
  assert.equal(result.code, "NO_IMAGES");
});

test("telegram sendPhoto posts the image URL to the owner chat", async () => {
  const calls = [];
  const transport = createTelegramTransport({
    token: "123:abc",
    ownerId: "42",
    fetchImpl: async (url, init = {}) => {
      calls.push({ url: String(url), body: JSON.parse(init.body) });
      return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), {
        headers: { "content-type": "application/json" },
      });
    },
  });
  await transport.sendPhoto("42", "https://img.example.com/lagos.jpg");
  assert.match(calls[0].url, /sendPhoto$/);
  assert.equal(calls[0].body.chat_id, "42");
  assert.equal(calls[0].body.photo, "https://img.example.com/lagos.jpg");
  await assert.rejects(() => transport.sendPhoto("42", "file:///etc/passwd"), /http or https/);
});

test("a found image is sent as a photo", async () => {
  const sent = [];
  const result = await deliverSearchImages({
    actions: [{ name: "search_images", result: { ok: true, images: [{ imageUrl: "https://img.example.com/a.jpg" }] } }],
    sendPhoto: async (url) => {
      sent.push(url);
    },
    sendText: async () => assert.fail("no text fallback expected"),
  });
  assert.deepEqual(sent, ["https://img.example.com/a.jpg"]);
  assert.equal(result.sent, true);
});

test("every picture he asked for is sent, not just the first", async () => {
  const sent = [];
  const images = Array.from({ length: 5 }, (_, index) => ({ imageUrl: `https://img.example.com/${index}.jpg` }));
  const result = await deliverSearchImages({
    actions: [{ name: "search_images", result: { ok: true, images } }],
    sendPhoto: async (url) => {
      sent.push(url);
    },
    sendText: async () => assert.fail("no text fallback expected"),
  });
  assert.equal(sent.length, 5);
  assert.equal(result.sent, true);
  assert.equal(result.count, 5);
  // Ten is the ceiling, however many came back.
  const many = [];
  const capped = await deliverSearchImages({
    actions: [
      {
        name: "search_images",
        result: { ok: true, images: Array.from({ length: 14 }, (_, index) => ({ imageUrl: `https://x.test/${index}.jpg` })) },
      },
    ],
    sendPhoto: async (url) => many.push(url),
    sendText: async () => {},
  });
  assert.equal(many.length, 10);
  assert.equal(capped.count, 10);
});

test("when telegram refuses the image the owner still gets links and a reason", async () => {
  const texts = [];
  const result = await deliverSearchImages({
    actions: [
      {
        name: "search_images",
        result: {
          ok: true,
          images: [{ imageUrl: "https://img.example.com/a.jpg" }, { imageUrl: "https://img.example.com/b.jpg" }],
        },
      },
    ],
    sendPhoto: async () => {
      throw new Error("Telegram API request failed (400)");
    },
    sendText: async (text) => {
      texts.push(text);
    },
  });
  assert.equal(result.sent, false);
  assert.equal(texts.length, 1);
  assert.match(texts[0], /Telegram wouldn't take the image itself/);
  assert.match(texts[0], /https:\/\/img\.example\.com\/a\.jpg/);
  assert.match(texts[0], /https:\/\/img\.example\.com\/b\.jpg/);
});

test("no image action means nothing is sent", async () => {
  const result = await deliverSearchImages({
    actions: [{ name: "web_search", result: { ok: true } }],
    sendPhoto: async () => assert.fail("should not send"),
    sendText: async () => assert.fail("should not send"),
  });
  assert.deepEqual(result, { attempted: false, sent: false });
});
