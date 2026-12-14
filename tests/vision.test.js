import assert from "node:assert/strict";
import test from "node:test";
import { createVision, VisionError } from "../lib/spectra/vision.js";

const ENV = { OPENROUTER_API_KEY: "test-key", OPENROUTER_BASE_URL: "https://openrouter.test/api/v1" };

function answering(seen, text = "A red bicycle against a wall.") {
  return async (url, init) => {
    seen.push({ url, body: JSON.parse(init.body) });
    return {
      ok: true,
      status: 200,
      async json() {
        return { model: JSON.parse(init.body).model, choices: [{ message: { content: text } }] };
      },
    };
  };
}

test("without a key she has no eyes, rather than pretending", () => {
  assert.equal(createVision({ env: {} }), null);
});

test("a picture goes to the free vision model as a data url, and comes back as words", async () => {
  const seen = [];
  const vision = createVision({ env: ENV, fetchImpl: answering(seen) });
  const result = await vision.describe(Buffer.from("jpeg-bytes"), { mimetype: "image/jpeg" });

  assert.equal(result.text, "A red bicycle against a wall.");
  assert.equal(result.kind, "image");
  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, "https://openrouter.test/api/v1/chat/completions");
  assert.equal(seen[0].body.model, "nvidia/nemotron-3.5-super-vl:free");
  const parts = seen[0].body.messages.at(-1).content;
  assert.equal(parts[0].type, "text");
  assert.equal(parts[1].type, "image_url");
  assert.match(parts[1].image_url.url, /^data:image\/jpeg;base64,/);
  assert.equal(Buffer.from(parts[1].image_url.url.split(",")[1], "base64").toString(), "jpeg-bytes");
});

test("a clip is sent as video, and the note about a still frame reaches the model", async () => {
  const seen = [];
  const vision = createVision({ env: ENV, fetchImpl: answering(seen) });
  await vision.describe(Buffer.from("mp4-bytes"), {
    kind: "video",
    mimetype: "video/mp4",
    note: "This is one still frame from a video he sent.",
  });

  const parts = seen[0].body.messages.at(-1).content;
  assert.equal(parts[1].type, "video_url");
  assert.match(parts[1].video_url.url, /^data:video\/mp4;base64,/);
  assert.match(parts[0].text, /still frame from a video/);
});

test("a model that is down is skipped for the next one in the chain", async () => {
  const seen = [];
  const vision = createVision({
    env: { ...ENV, SPECTRA_VISION_MODELS: "first/model:free, second/model:free" },
    fetchImpl: async (url, init) => {
      seen.push(JSON.parse(init.body).model);
      if (seen.length === 1) return { ok: false, status: 503, async json() {} };
      return {
        ok: true,
        status: 200,
        async json() {
          return { model: "second/model:free", choices: [{ message: { content: "A cat on a keyboard." } }] };
        },
      };
    },
  });

  const result = await vision.describe(Buffer.from("bytes"));
  assert.deepEqual(seen, ["first/model:free", "second/model:free"]);
  assert.equal(result.text, "A cat on a keyboard.");
  assert.equal(result.model, "second/model:free");
});

test("too big, empty and unreadable each fail with their own name", async () => {
  const vision = createVision({ env: ENV, fetchImpl: answering([]) });
  await assert.rejects(vision.describe(Buffer.alloc(0)), (error) => error.code === "MEDIA_EMPTY");
  await assert.rejects(vision.describe(Buffer.alloc(9 * 1024 * 1024)), (error) => error.code === "MEDIA_TOO_LARGE");
  await assert.rejects(
    vision.describe(Buffer.alloc(7 * 1024 * 1024), { kind: "video" }),
    (error) => error.code === "MEDIA_TOO_LARGE",
  );

  const silent = createVision({ env: ENV, fetchImpl: answering([], "   ") });
  await assert.rejects(silent.describe(Buffer.from("x")), (error) => error.code === "MEDIA_EMPTY_DESCRIPTION");

  const broken = createVision({
    env: ENV,
    fetchImpl: async () => ({ ok: false, status: 429, async json() {} }),
  });
  await assert.rejects(broken.describe(Buffer.from("x")), (error) => {
    assert.ok(error instanceof VisionError);
    assert.equal(error.code, "RATE_LIMITED");
    return true;
  });
});

test("when every vision model is rate limited she waits a moment and tries the chain again", async () => {
  let calls = 0;
  const fetchImpl = async (url, init) => {
    calls += 1;
    // The first pass (two models) is refused; the second pass gets through.
    if (calls <= 2) return { ok: false, status: 429, async json() { return {}; }, async text() { return ""; } };
    return {
      ok: true,
      status: 200,
      async json() {
        return { model: JSON.parse(init.body).model, choices: [{ message: { content: "A printed table of names." } }] };
      },
    };
  };
  const vision = createVision({ env: ENV, fetchImpl, retryWaitMs: 1 });
  const result = await vision.describe(Buffer.from("jpeg-bytes"), { mimetype: "image/jpeg" });
  assert.equal(result.text, "A printed table of names.");
  assert.equal(calls, 3);
});
