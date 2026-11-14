import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createElevenLabsTts, estimateMp3DurationMs, TtsProviderError } from "../lib/spectra/tts/elevenlabs.js";

function makeMp3Frames(count = 5) {
  const frameLength = 417;
  const buffer = Buffer.alloc(frameLength * count);
  for (let index = 0; index < count; index += 1) buffer.writeUInt32BE(0xfffb9064, index * frameLength);
  return buffer;
}

test("ElevenLabs adapter uses server credentials and persists a private MP3 with duration metadata", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-tts-test-"));
  const audioRoot = path.join(dir, "audio");
  const mp3 = makeMp3Frames();
  let request;
  const tts = createElevenLabsTts({
    env: { ELEVENLABS_API_KEY: "secret-server-key", ELEVENLABS_VOICE_ID: "voice-test", SPECTRA_TTS_TIMEOUT_MS: "1000" },
    audioRoot,
    fetchImpl: async (url, options) => {
      request = { url, options };
      return { ok: true, arrayBuffer: async () => mp3.buffer.slice(mp3.byteOffset, mp3.byteOffset + mp3.byteLength) };
    },
  });
  try {
    const result = await tts.synthesize({ text: "Hello, owner.", emotion: { label: "happy", intensity: 0.6 } });
    assert.ok(request.url.includes("/text-to-speech/voice-test?output_format=mp3_44100_128"));
    assert.equal(request.options.headers["xi-api-key"], "secret-server-key");
    const body = JSON.parse(request.options.body);
    assert.equal(body.text, "Hello, owner.");
    assert.equal(body.voice_settings.style, 0.6);
    assert.equal(result.durationMs, 131);
    assert.equal(result.mimetype, "audio/mpeg");
    assert.deepEqual(readFileSync(result.audioPath), mp3);
    // Windows cannot set POSIX file modes (chmod only toggles read-only).
    if (process.platform !== "win32") assert.equal(statSync(result.audioPath).mode & 0o777, 0o600);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("MP3 duration parser skips ID3 metadata and rejects malformed upstream responses", async () => {
  const frames = makeMp3Frames(2);
  const id3 = Buffer.from([0x49, 0x44, 0x33, 0x04, 0x00, 0x00, 0x00, 0x00, 0x00, 0x04, 1, 2, 3, 4]);
  assert.equal(estimateMp3DurationMs(Buffer.concat([id3, frames])), 52);
  const tts = createElevenLabsTts({
    env: { ELEVENLABS_API_KEY: "key", ELEVENLABS_VOICE_ID: "voice" },
    fetchImpl: async () => ({ ok: false, status: 401, text: async () => "secret response body" }),
  });
  await assert.rejects(tts.synthesize({ text: "Hello" }), (error) => {
    assert.ok(error instanceof TtsProviderError);
    assert.equal(error.code, "TTS_UPSTREAM_ERROR");
    assert.equal(error.status, 401);
    assert.doesNotMatch(error.message, /secret/);
    return true;
  });
});

test("TTS configuration and timeout failures are explicit and sanitized", async () => {
  await assert.rejects(createElevenLabsTts({ env: {} }).synthesize({ text: "Hello" }), { code: "TTS_NOT_CONFIGURED" });
  const timed = createElevenLabsTts({
    env: { ELEVENLABS_API_KEY: "key", ELEVENLABS_VOICE_ID: "voice" },
    fetchImpl: async () => {
      const error = new Error("timeout");
      error.name = "TimeoutError";
      throw error;
    },
  });
  await assert.rejects(timed.synthesize({ text: "Hello" }), { code: "TTS_TIMEOUT" });
});
