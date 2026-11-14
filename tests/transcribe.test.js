import assert from "node:assert/strict";
import { test } from "node:test";
import { createTranscriber } from "../lib/spectra/transcribe.js";

function fakeFetch(response) {
  const calls = [];
  const impl = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    return response;
  };
  impl.calls = calls;
  return impl;
}

const AUDIO = Buffer.from("OggS fake opus bytes");

test("without a Groq key there is no transcriber", () => {
  assert.equal(createTranscriber({ env: {} }), null);
  assert.equal(createTranscriber({ env: { GROQ_API_KEY: "  " } }), null);
});

test("a voice note comes back as text with language and duration", async () => {
  const fetchImpl = fakeFetch(
    new Response(JSON.stringify({ text: " how far, you dey? ", language: "en", duration: 4.2 }), {
      status: 200,
      headers: { "content-type": "application/json" },
    }),
  );
  const transcriber = createTranscriber({ env: { GROQ_API_KEY: "gsk_test" }, fetchImpl });
  const result = await transcriber.transcribe(AUDIO, { filename: "voice.ogg", mimetype: "audio/ogg" });
  assert.equal(result.ok, true);
  assert.equal(result.text, "how far, you dey?");
  assert.equal(result.durationSeconds, 4.2);
  const call = fetchImpl.calls[0];
  assert.match(call.url, /api\.groq\.com\/openai\/v1\/audio\/transcriptions/);
  assert.equal(call.init.headers.Authorization, "Bearer gsk_test");
  assert.ok(call.init.body instanceof FormData);
  assert.equal(call.init.body.get("model"), "whisper-large-v3-turbo");
});

test("the model can be overridden for a cheaper or newer whisper", async () => {
  const fetchImpl = fakeFetch(new Response(JSON.stringify({ text: "hi" }), { status: 200 }));
  const transcriber = createTranscriber({
    env: { GROQ_API_KEY: "k", GROQ_TRANSCRIBE_MODEL: "whisper-large-v3" },
    fetchImpl,
  });
  assert.equal(transcriber.model, "whisper-large-v3");
  await transcriber.transcribe(AUDIO);
  assert.equal(fetchImpl.calls[0].init.body.get("model"), "whisper-large-v3");
});

test("silence, auth failures and quotas each say something usable", async () => {
  const silent = createTranscriber({
    env: { GROQ_API_KEY: "k" },
    fetchImpl: fakeFetch(new Response(JSON.stringify({ text: "   " }), { status: 200 })),
  });
  await assert.rejects(() => silent.transcribe(AUDIO), { code: "TRANSCRIBE_EMPTY" });

  const auth = createTranscriber({
    env: { GROQ_API_KEY: "k" },
    fetchImpl: fakeFetch(new Response("no", { status: 401 })),
  });
  await assert.rejects(() => auth.transcribe(AUDIO), { code: "TRANSCRIBE_AUTH" });

  const quota = createTranscriber({
    env: { GROQ_API_KEY: "k" },
    fetchImpl: fakeFetch(new Response("no", { status: 429 })),
  });
  await assert.rejects(() => quota.transcribe(AUDIO), { code: "TRANSCRIBE_QUOTA" });

  const empty = createTranscriber({
    env: { GROQ_API_KEY: "k" },
    fetchImpl: fakeFetch(new Response("no", { status: 200 })),
  });
  await assert.rejects(() => empty.transcribe(Buffer.alloc(0)), { code: "EMPTY_AUDIO" });
});
