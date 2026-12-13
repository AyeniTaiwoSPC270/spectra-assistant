import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { formatModelUsage, modelUsageReport } from "../lib/spectra/modelUsage.js";
import { TranscribeError, createFishTranscriber, createTranscriberChain, createVoiceTranscriber } from "../lib/spectra/transcribe.js";
import { createOpenRouterTts } from "../lib/spectra/tts/openrouter.js";
import { createTtsChain } from "../lib/spectra/tts/index.js";

const open = () => openSpectraDb(path.join(mkdtempSync(path.join(os.tmpdir(), "spectra-fish-")), "spectra.db"));
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const audio = Buffer.from("not really audio but not empty");

test("Fish transcription drops the speaker marker, reports the seconds heard and counts them", async () => {
  const db = open();
  let asked;
  const fish = createFishTranscriber({
    env: { OPENROUTER_API_KEY: "sk-test" },
    db,
    fetchImpl: async (url, init) => {
      asked = { url, model: init.body.get("model"), file: init.body.get("file")?.name };
      return json(200, { text: "<|speaker:0|> Hello, Taiwo. This is a test.", usage: { seconds: 3, cost: 0 } });
    },
  });
  const heard = await fish.transcribe(audio, { filename: "voice.ogg", mimetype: "audio/ogg" });
  assert.equal(heard.text, "Hello, Taiwo. This is a test.");
  assert.equal(heard.durationSeconds, 3);
  assert.equal(heard.model, "fish-audio/transcribe-2-pro:free");
  assert.deepEqual(asked, { url: "https://openrouter.ai/api/v1/audio/transcriptions", model: "fish-audio/transcribe-2-pro:free", file: "voice.ogg" });
  const [row] = modelUsageReport(db).items;
  assert.deepEqual([row.provider, row.model, row.calls, row.audioSeconds, row.costUsd], ["openrouter", "fish-audio/transcribe-2-pro:free", 1, 3, 0]);
  assert.equal(row.spendKnown, true);
  assert.match(formatModelUsage(modelUsageReport(db)), /openrouter fish-audio\/transcribe-2-pro:free: 3s of audio heard, \$0\.0000/);
});

test("Fish transcription names its failures the way the Groq one does", async () => {
  const make = (status, body = {}) =>
    createFishTranscriber({ env: { OPENROUTER_API_KEY: "sk-test" }, fetchImpl: async () => json(status, body) });
  await assert.rejects(make(401).transcribe(audio), { code: "TRANSCRIBE_AUTH" });
  await assert.rejects(make(402).transcribe(audio), { code: "TRANSCRIBE_QUOTA" });
  await assert.rejects(make(500).transcribe(audio), { code: "TRANSCRIBE_FAILED" });
  await assert.rejects(make(200, { text: "<|speaker:0|>   " }).transcribe(audio), { code: "TRANSCRIBE_EMPTY" });
  await assert.rejects(make(200).transcribe(Buffer.alloc(0)), { code: "EMPTY_AUDIO" });
  assert.equal(createFishTranscriber({ env: {} }), null);
});

test("Fish listens first and Groq takes over when it fails, so a voice note is not lost", async () => {
  const db = open();
  const calls = [];
  const env = { OPENROUTER_API_KEY: "sk-or", GROQ_API_KEY: "gsk", SPECTRA_STT_PROVIDER: "fish" };
  const transcriber = createVoiceTranscriber({
    env,
    db,
    fetchImpl: async (url) => {
      calls.push(String(url).includes("openrouter") ? "fish" : "groq");
      if (String(url).includes("openrouter")) return json(500, {});
      return json(200, { text: "from groq", language: "en", duration: 4 });
    },
  });
  const heard = await transcriber.transcribe(audio);
  assert.equal(heard.text, "from groq");
  assert.equal(heard.fallbackFrom, "fish-audio/transcribe-2-pro:free");
  assert.equal(heard.primaryFailure, "TRANSCRIBE_FAILED");
  assert.deepEqual(calls, ["fish", "groq"]);
  const rows = Object.fromEntries(modelUsageReport(db).items.map((r) => [r.provider, r]));
  assert.equal(rows.openrouter.failed, 1);
  assert.equal(rows.groq.audioSeconds, 4);
});

test("an empty file is not tried on the second one, and with Fish off only Groq listens", async () => {
  let second = 0;
  const chain = createTranscriberChain({
    primary: { model: "a", transcribe: async () => { throw new TranscribeError("EMPTY_AUDIO", "empty"); } },
    fallback: { model: "b", transcribe: async () => { second += 1; return { ok: true, text: "x" }; } },
  });
  await assert.rejects(chain.transcribe(audio), { code: "EMPTY_AUDIO" });
  assert.equal(second, 0);
  const groqOnly = createVoiceTranscriber({ env: { OPENROUTER_API_KEY: "sk-or", GROQ_API_KEY: "gsk" } });
  assert.equal(groqOnly.model, "whisper-large-v3-turbo");
  assert.equal(createVoiceTranscriber({ env: {} }), null);
  // Asking for Fish without a Fish-capable key falls back to Groq alone.
  assert.equal(createVoiceTranscriber({ env: { GROQ_API_KEY: "gsk", SPECTRA_STT_PROVIDER: "fish" } }).model, "whisper-large-v3-turbo");
});

test("a spoken reply from S3 Pro is counted in characters, and a failed one is a failed call", async () => {
  const db = open();
  const root = mkdtempSync(path.join(os.tmpdir(), "spectra-fish-audio-"));
  const mp3 = Buffer.alloc(4000, 1);
  let body;
  const tts = createOpenRouterTts({
    env: { OPENROUTER_API_KEY: "sk-or", OPENROUTER_TTS_MODEL: "fish-audio/s3-pro:free" },
    audioRoot: root,
    db,
    fetchImpl: async (url, init) => {
      body = JSON.parse(init.body);
      return body.input.startsWith("fail") ? new Response("no", { status: 500 }) : new Response(mp3, { status: 200 });
    },
  });
  try {
    const spoken = await tts.synthesize({ text: "Hello Taiwo, your alarm is set." });
    assert.equal(spoken.model, "fish-audio/s3-pro:free");
    assert.equal(body.model, "fish-audio/s3-pro:free");
    assert.equal(body.voice, "alloy");
    await assert.rejects(tts.synthesize({ text: "fail please" }), { code: "TTS_UPSTREAM_ERROR" });
    await assert.rejects(tts.synthesize({ text: "" }), { code: "INVALID_TTS_TEXT" });
    const [row] = modelUsageReport(db).items;
    assert.deepEqual([row.model, row.calls, row.failed, row.chars], ["fish-audio/s3-pro:free", 1, 1, 31]);
    assert.match(formatModelUsage(modelUsageReport(db)), /31 characters spoken, \$0\.0000 \(1 failed\)/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("S3 Pro speaks first and the current voice covers a failure", async () => {
  const names = [];
  const voice = (name, fails) => ({ name, synthesize: async () => { names.push(name); if (fails) throw Object.assign(new Error("x"), { code: "TTS_QUOTA" }); return { audioPath: `/${name}.mp3` }; } });
  const chain = createTtsChain({ primary: voice("fish", true), fallback: createTtsChain({ primary: voice("groq", false), fallback: voice("stand-in", false) }) });
  const spoken = await chain.synthesize({ text: "hi" });
  assert.deepEqual(names, ["fish", "groq"]);
  assert.equal(spoken.fallbackFrom, "fish");
});
