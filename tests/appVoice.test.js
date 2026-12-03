import test from "node:test";
import assert from "node:assert/strict";
import { TranscribeError } from "../lib/spectra/transcribe.js";
import { withAppApi } from "./helpers/appApi.js";

const audio = Buffer.from("not really audio but non-empty");

function fake(result) {
  const calls = [];
  return {
    calls,
    async transcribe(buffer, options) {
      calls.push({ bytes: buffer.length, options });
      if (result instanceof Error) throw result;
      return result;
    },
  };
}

test("a recording becomes words, and the transcriber is told its real type", async () => {
  const transcriber = fake({ ok: true, text: "remind me to call Ada", language: "en", durationSeconds: 2.4 });
  await withAppApi(
    async ({ db, post }) => {
      const response = await post("/api/app/voice/transcribe", audio, { "content-type": "audio/mp4" });
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { text: "remind me to call Ada", language: "en", durationSeconds: 2.4 });
      assert.deepEqual(transcriber.calls, [{ bytes: audio.length, options: { filename: "voice.m4a", mimetype: "audio/mp4" } }]);
      const row = db.prepare("SELECT detail FROM audit_log WHERE event = 'voice_transcribed'").get();
      assert.deepEqual(JSON.parse(row.detail), { bytes: audio.length, seconds: 2.4 });
      assert.equal(JSON.stringify(row).includes("Ada"), false, "the words are never logged");
    },
    { runtime: { transcriber } },
  );
});

test("silence is not an error", async () => {
  const transcriber = fake(new TranscribeError("TRANSCRIBE_EMPTY", "nothing"));
  await withAppApi(
    async ({ post }) => {
      const response = await post("/api/app/voice/transcribe", audio, { "content-type": "audio/wav" });
      assert.equal(response.status, 200);
      assert.equal((await response.json()).text, "");
    },
    { runtime: { transcriber } },
  );
});

test("empty and wrong-type recordings are refused plainly", async () => {
  await withAppApi(
    async ({ post }) => {
      assert.equal((await post("/api/app/voice/transcribe", Buffer.alloc(0), { "content-type": "audio/mp4" })).status, 400);
      assert.equal((await post("/api/app/voice/transcribe", audio, { "content-type": "text/plain" })).status, 415);
    },
    { runtime: { transcriber: fake({ ok: true, text: "x" }) } },
  );
});

test("without a transcription key she says so, and a failing service is a clear error", async () => {
  await withAppApi(async ({ post }) => {
    const response = await post("/api/app/voice/transcribe", audio, { "content-type": "audio/mp4" });
    assert.equal(response.status, 503);
    assert.equal((await response.json()).error.code, "STT_NOT_CONFIGURED");
  });
  await withAppApi(
    async ({ post }) => {
      assert.equal((await post("/api/app/voice/transcribe", audio, { "content-type": "audio/mp4" })).status, 413);
    },
    { runtime: { transcriber: fake(new TranscribeError("AUDIO_TOO_LARGE", "big")) } },
  );
  await withAppApi(
    async ({ post }) => {
      const response = await post("/api/app/voice/transcribe", audio, { "content-type": "audio/mp4" });
      assert.equal(response.status, 502);
      assert.equal((await response.json()).error.code, "TRANSCRIBE_UNREACHABLE");
    },
    { runtime: { transcriber: fake(new TranscribeError("TRANSCRIBE_UNREACHABLE", "down")) } },
  );
});
