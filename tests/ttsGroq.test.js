import assert from "node:assert/strict";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createGroqTts, wavDurationMs } from "../lib/spectra/tts/groq.js";
import { openSpectraDb } from "../lib/spectra/db.js";
import { executeAction, actionTools } from "../lib/spectra/actions.js";

/** A 44.1kHz mono WAV header plus one second of silence. */
function sampleWav(seconds = 1) {
  const byteRate = 44100 * 2;
  const data = Buffer.alloc(byteRate * seconds);
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + data.length, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(44100, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

test("wav duration is read from the header", () => {
  assert.equal(wavDurationMs(sampleWav(2)), 2000);
  assert.equal(wavDurationMs(Buffer.from("not a wav")), null);
});

test("speech is written to disk with the right filename and duration", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "spectra-tts-"));
  const wav = sampleWav(1);
  const fetchImpl = async (url, init) => {
    assert.match(url, /api\.groq\.com\/openai\/v1\/audio\/speech/);
    assert.equal(init.headers.Authorization, "Bearer gsk_test");
    const body = JSON.parse(init.body);
    assert.equal(body.model, "canopylabs/orpheus-v1-english");
    assert.equal(body.voice, "autumn");
    assert.equal(body.response_format, "wav");
    return new Response(wav, { status: 200, headers: { "content-type": "audio/wav" } });
  };
  const tts = createGroqTts({ env: { GROQ_API_KEY: "gsk_test" }, fetchImpl, audioRoot: dir });
  const result = await tts.synthesize({ text: "Hey. It is me." });
  assert.equal(result.mimetype, "audio/wav");
  assert.match(result.fileName, /\.wav$/);
  assert.equal(result.durationMs, 1000);
  const written = await readFile(result.audioPath);
  assert.equal(written.length, wav.length);
  await rm(dir, { recursive: true, force: true });
});

test("voice and model are configurable, and failures carry codes", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "spectra-tts-"));
  const used = {};
  const ok = createGroqTts({
    env: { GROQ_API_KEY: "k", GROQ_TTS_VOICE: "hannah", GROQ_TTS_MODEL: "canopylabs/orpheus-arabic-saudi" },
    fetchImpl: async (_url, init) => {
      Object.assign(used, JSON.parse(init.body));
      return new Response(sampleWav(1), { status: 200 });
    },
    audioRoot: dir,
  });
  await ok.synthesize({ text: "hello" });
  assert.equal(used.voice, "hannah");
  assert.equal(used.model, "canopylabs/orpheus-arabic-saudi");

  const bad = (status) =>
    createGroqTts({
      env: { GROQ_API_KEY: "k" },
      fetchImpl: async () => new Response("no", { status }),
      audioRoot: dir,
    });
  await assert.rejects(() => bad(401).synthesize({ text: "x" }), { code: "TTS_UNAUTHORIZED" });
  const limited = createGroqTts({
    env: { GROQ_API_KEY: "k" },
    fetchImpl: async () => new Response("no", { status: 429 }),
    audioRoot: dir,
    wait: async () => {},
  });
  await assert.rejects(() => limited.synthesize({ text: "x" }), { code: "TTS_QUOTA" });
  await assert.rejects(() => bad(500).synthesize({ text: "x" }), { code: "TTS_UPSTREAM_ERROR" });
  await assert.rejects(() => createGroqTts({ env: {}, audioRoot: dir }).synthesize({ text: "x" }), {
    code: "TTS_NOT_CONFIGURED",
  });
  await assert.rejects(() => ok.synthesize({ text: "" }), { code: "INVALID_TTS_TEXT" });
  await rm(dir, { recursive: true, force: true });
});

test("a rate limit is retried before the voice note is written off", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "spectra-tts-"));
  const waits = [];
  let calls = 0;
  const tts = createGroqTts({
    env: { GROQ_API_KEY: "k" },
    fetchImpl: async () => {
      calls += 1;
      if (calls === 1) return new Response("slow down", { status: 429, headers: { "retry-after": "3" } });
      return new Response(sampleWav(1), { status: 200 });
    },
    audioRoot: dir,
    wait: async (ms) => waits.push(ms),
  });
  const result = await tts.synthesize({ text: "Hello again." });
  assert.equal(calls, 2);
  assert.deepEqual(waits, [3000], "the provider's retry-after is honoured");
  assert.equal(result.durationMs, 1000);
  await rm(dir, { recursive: true, force: true });
});

test("persistent rate limiting gives up after two retries with TTS_QUOTA", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "spectra-tts-"));
  const waits = [];
  let calls = 0;
  const tts = createGroqTts({
    env: { GROQ_API_KEY: "k" },
    fetchImpl: async () => {
      calls += 1;
      return new Response("no", { status: 429 });
    },
    audioRoot: dir,
    wait: async (ms) => waits.push(ms),
  });
  await assert.rejects(() => tts.synthesize({ text: "x" }), { code: "TTS_QUOTA" });
  assert.equal(calls, 3, "one attempt plus two retries");
  assert.deepEqual(waits, [2000, 4000]);
  await rm(dir, { recursive: true, force: true });
});

test("speak_reply refuses to guess: the exact words are required", () => {
  const db = openSpectraDb(":memory:");
  assert.throws(() => executeAction({ db, name: "speak_reply", args: {}, now: 1 }), /Invalid arguments/);
  const result = executeAction({ db, name: "speak_reply", args: { text: "A story." }, now: 1_700_000_000_000 });
  assert.equal(result.ok, true);
  assert.equal(result.spoken, true);
  assert.equal(result.text, "A story.");
  const row = db.prepare("SELECT event FROM audit_log WHERE event = 'reply_marked_spoken'").get();
  assert.ok(row);
});

test("every action carries a real description instead of a placeholder", () => {
  const generic = actionTools.filter((tool) => /^Spectra action: /.test(tool.function.description));
  assert.deepEqual(
    generic.map((tool) => tool.function.name),
    [],
  );
  const speak = actionTools.find((tool) => tool.function.name === "speak_reply");
  assert.match(speak.function.description, /exact words spoken, verbatim/);
  assert.deepEqual(speak.function.parameters.required, ["text"]);
});

test("speak_reply can carry the exact sentence he asked her to say", () => {
  const db = openSpectraDb(":memory:");
  const result = executeAction({
    db,
    name: "speak_reply",
    args: { text: "I'm the best daddy ever." },
    now: 1_700_000_000_000,
  });
  assert.equal(result.ok, true);
  assert.equal(result.text, "I'm the best daddy ever.");
  const detail = JSON.parse(
    db.prepare("SELECT detail FROM audit_log WHERE event = 'reply_marked_spoken'").get().detail,
  );
  assert.equal(detail.words, 5);
});
