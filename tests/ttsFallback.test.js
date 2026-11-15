import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createOpenRouterTts } from "../lib/spectra/tts/openrouter.js";
import { createTtsChain } from "../lib/spectra/tts/index.js";

const mp3 = Buffer.concat([Buffer.from("ID3", "ascii"), Buffer.alloc(2048, 1)]);

function provider(name, behaviour) {
  return {
    name,
    async synthesize(args) {
      return behaviour(args);
    },
  };
}

test("the chosen voice speaks while it can", async () => {
  const chain = createTtsChain({
    primary: provider("groq", () => ({ fileName: "a.wav", mimetype: "audio/wav" })),
    fallback: provider("openrouter", () => ({ fileName: "b.mp3", mimetype: "audio/mpeg" })),
  });
  const audio = await chain.synthesize({ text: "hello" });
  assert.equal(audio.fileName, "a.wav");
  assert.equal(audio.fallbackFrom, undefined);
});

test("a quota failure hands the sentence to the stand-in voice", async () => {
  const chain = createTtsChain({
    primary: provider("groq", () => {
      const error = new Error("quota");
      error.code = "TTS_QUOTA";
      throw error;
    }),
    fallback: provider("openrouter", ({ text }) => ({ fileName: "b.mp3", mimetype: "audio/mpeg", spoken: text })),
  });
  const audio = await chain.synthesize({ text: "the sentence" });
  assert.equal(audio.mimetype, "audio/mpeg");
  assert.equal(audio.spoken, "the sentence");
  assert.equal(audio.fallbackFrom, "groq");
  assert.equal(audio.primaryFailure, "TTS_QUOTA");
});

test("when both voices fail the owner hears about the one that was meant to speak", async () => {
  const chain = createTtsChain({
    primary: provider("groq", () => {
      const error = new Error("quota");
      error.code = "TTS_QUOTA";
      throw error;
    }),
    fallback: provider("openrouter", () => {
      const error = new Error("down");
      error.code = "TTS_UPSTREAM_ERROR";
      throw error;
    }),
  });
  await assert.rejects(chain.synthesize({ text: "hello" }), (error) => error.code === "TTS_QUOTA");
});

test("a malformed sentence is not sent to the stand-in as well", async () => {
  let fallbackCalls = 0;
  const chain = createTtsChain({
    primary: provider("groq", () => {
      const error = new Error("bad");
      error.code = "INVALID_TTS_TEXT";
      throw error;
    }),
    fallback: provider("openrouter", () => {
      fallbackCalls += 1;
      return { fileName: "b.mp3" };
    }),
  });
  await assert.rejects(chain.synthesize({ text: "" }), (error) => error.code === "INVALID_TTS_TEXT");
  assert.equal(fallbackCalls, 0);
});

test("the OpenRouter voice asks for mp3 from the free model and saves it", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "spectra-tts-or-"));
  try {
    const fetchImpl = async (url, init) => {
      assert.equal(url, "https://openrouter.ai/api/v1/audio/speech");
      assert.equal(init.headers.Authorization, "Bearer or_test");
      const body = JSON.parse(init.body);
      assert.equal(body.model, "fish-audio/s2.1-pro-free:free");
      assert.equal(body.response_format, "mp3");
      assert.equal(body.input, "spoken words");
      return new Response(mp3, { status: 200, headers: { "content-type": "audio/mpeg" } });
    };
    const tts = createOpenRouterTts({ env: { OPENROUTER_API_KEY: "or_test" }, fetchImpl, audioRoot: dir });
    const audio = await tts.synthesize({ text: "spoken words" });
    assert.equal(audio.mimetype, "audio/mpeg");
    assert.match(audio.fileName, /\.mp3$/);
    assert.deepEqual(await readFile(audio.audioPath), mp3);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("the OpenRouter voice reports quota and auth honestly", async () => {
  const quota = createOpenRouterTts({
    env: { OPENROUTER_API_KEY: "or_test" },
    fetchImpl: async () => new Response("busy", { status: 429 }),
    audioRoot: tmpdir(),
  });
  await assert.rejects(quota.synthesize({ text: "hello" }), (error) => error.code === "TTS_QUOTA");

  const denied = createOpenRouterTts({
    env: { OPENROUTER_API_KEY: "or_test" },
    fetchImpl: async () => new Response("no", { status: 401 }),
    audioRoot: tmpdir(),
  });
  await assert.rejects(denied.synthesize({ text: "hello" }), (error) => error.code === "TTS_UNAUTHORIZED");
});

test("without a key there is no OpenRouter voice at all", () => {
  assert.equal(createOpenRouterTts({ env: {}, audioRoot: tmpdir() }), null);
});
