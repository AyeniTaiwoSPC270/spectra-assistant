import assert from "node:assert/strict";
import { test } from "node:test";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createImageTools, imageToolDefinitions } from "../lib/spectra/imagery.js";
import { deliverSearchImages } from "../lib/spectra/imageDelivery.js";

const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");

function fakeFetch({
  imageStatus = 200,
  imageBody,
  uploadBody = "https://files.catbox.moe/abc.png",
  uploadStatus = 200,
} = {}) {
  const calls = [];
  const impl = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    if (String(url).includes("/images")) {
      return new Response(
        JSON.stringify(imageBody ?? { data: [{ b64_json: PNG.toString("base64"), media_type: "image/png" }] }),
        {
          status: imageStatus,
          headers: { "content-type": "application/json" },
        },
      );
    }
    if (String(url).includes("catbox")) return new Response(uploadBody, { status: uploadStatus });
    return new Response("nope", { status: 404 });
  };
  impl.calls = calls;
  return impl;
}

test("without an OpenRouter key there is no image tool", () => {
  assert.equal(createImageTools({ env: {} }), null);
  assert.equal(imageToolDefinitions[0].function.name, "generate_image");
});

test("a prompt becomes a hosted picture plus an image result", async () => {
  const fetchImpl = fakeFetch();
  const tools = createImageTools({ env: { OPENROUTER_API_KEY: "sk-or-test" }, fetchImpl, now: () => 1 });
  const result = await tools.execute("generate_image", { prompt: "a neon cat in Lagos rain", aspect: "portrait" });
  assert.equal(result.ok, true);
  assert.equal(result.imageUrl, "https://files.catbox.moe/abc.png");
  assert.equal(result.images[0].imageUrl, "https://files.catbox.moe/abc.png");

  const imageCall = fetchImpl.calls.find((call) => call.url.includes("/images"));
  const body = JSON.parse(imageCall.init.body);
  assert.equal(body.prompt, "a neon cat in Lagos rain");
  assert.equal(body.image_config.aspect_ratio, "3:4");
  assert.match(imageCall.init.headers.Authorization, /^Bearer sk-or-test$/);
  assert.ok(fetchImpl.calls.some((call) => call.url.includes("catbox")));
});

test("a retired model explains itself instead of failing silently", async () => {
  const tools = createImageTools({
    env: { OPENROUTER_API_KEY: "k" },
    fetchImpl: fakeFetch({ imageStatus: 404 }),
    now: () => 1,
  });
  const result = await tools.execute("generate_image", { prompt: "anything" });
  assert.equal(result.ok, false);
  assert.equal(result.code, "IMAGE_MODEL_GONE");
  assert.match(result.message, /configured image model is unavailable/);
});

test("the image model can be overridden and billing is named", async () => {
  const fetchImpl = fakeFetch({ imageStatus: 402 });
  const tools = createImageTools({
    env: { OPENROUTER_API_KEY: "k", IMAGE_MODEL: "vendor/paid-model" },
    fetchImpl,
    now: () => 1,
  });
  const result = await tools.execute("generate_image", { prompt: "a cat" });
  assert.equal(result.code, "IMAGE_BILLING");
  assert.equal(tools.model, "vendor/paid-model");
});

test("the monthly cap stops at the limit and is counted", async () => {
  const db = openSpectraDb(":memory:");
  const fetchImpl = fakeFetch();
  const tools = createImageTools({
    env: { OPENROUTER_API_KEY: "k", IMAGE_MONTHLY_CAP: "1" },
    db,
    fetchImpl,
    now: () => Date.UTC(2026, 10, 14),
  });
  assert.equal((await tools.execute("generate_image", { prompt: "one" })).ok, true);
  const blocked = await tools.execute("generate_image", { prompt: "two" });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.code, "IMAGE_CAP");
  assert.deepEqual(tools.imagesThisMonth(), { used: 1, cap: 1 });
  assert.equal(fetchImpl.calls.filter((call) => call.url.includes("/images")).length, 1);
});

test("a failed upload still tells him what happened", async () => {
  const tools = createImageTools({
    env: { OPENROUTER_API_KEY: "k" },
    fetchImpl: fakeFetch({ uploadStatus: 500, uploadBody: "error" }),
    now: () => 1,
  });
  const result = await tools.execute("generate_image", { prompt: "a cat" });
  assert.equal(result.ok, false);
  assert.equal(result.code, "IMAGE_UPLOAD_FAILED");
});

test("a generated picture is delivered by the same path as a searched one", async () => {
  const sent = [];
  const result = await deliverSearchImages({
    actions: [
      { name: "generate_image", result: { ok: true, images: [{ imageUrl: "https://files.catbox.moe/abc.png" }] } },
    ],
    sendPhoto: async (url) => sent.push(url),
    sendText: async () => {},
  });
  assert.equal(result.sent, true);
  assert.deepEqual(sent, ["https://files.catbox.moe/abc.png"]);
});

test("when catbox goes quiet the picture is hosted elsewhere instead of lost", async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(String(url));
    if (String(url).includes("/images"))
      return new Response(JSON.stringify({ data: [{ b64_json: PNG.toString("base64"), media_type: "image/png" }] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    // Catbox's silent refusal: 200 with nothing in it.
    if (String(url).includes("catbox")) return new Response("", { status: 200 });
    return new Response("https://h.uguu.se/abc.png", { status: 200 });
  };
  const tools = createImageTools({ env: { OPENROUTER_API_KEY: "k" }, fetchImpl, now: () => 1 });
  const result = await tools.execute("generate_image", { prompt: "a cat" });
  assert.equal(result.ok, true);
  assert.equal(result.imageUrl, "https://h.uguu.se/abc.png");
  assert.ok(calls.some((url) => url.includes("uguu")));
});
