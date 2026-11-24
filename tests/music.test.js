import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { collectStreamedAudio, createMusicTools } from "../lib/spectra/music.js";
import { openSpectraDb } from "../lib/spectra/db.js";

const mp3 = Buffer.concat([Buffer.from("ID3", "ascii"), Buffer.alloc(4096, 7)]);

function sse(chunks) {
  return chunks
    .map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`)
    .join("")
    .concat("data: [DONE]\n\n");
}

function streamBody(base64Parts, text = "") {
  return sse([
    ...base64Parts.map((data) => ({ choices: [{ delta: { audio: { data } } }] })),
    ...(text ? [{ choices: [{ delta: { content: text } }] }] : []),
  ]);
}

test("audio is collected from the stream, in order", () => {
  const half = Math.floor(mp3.length / 2);
  const body = streamBody([mp3.subarray(0, half).toString("base64"), mp3.subarray(half).toString("base64")]);
  const { base64, words } = collectStreamedAudio(body);
  assert.deepEqual(Buffer.from(base64, "base64"), mp3);
  assert.equal(words, "");
});

test("music is saved, handed over once, and recorded in the audit log", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "spectra-music-"));
  const db = openSpectraDb(":memory:");
  try {
    const fetchImpl = async (url, init) => {
      assert.equal(url, "https://openrouter.ai/api/v1/chat/completions");
      assert.equal(init.headers.Authorization, "Bearer or_test");
      const body = JSON.parse(init.body);
      assert.equal(body.model, "google/lyria-3-clip-preview");
      assert.deepEqual(body.modalities, ["text", "audio"]);
      assert.deepEqual(body.audio, { format: "mp3" });
      assert.equal(body.stream, true);
      assert.equal(body.messages[0].content, "warm lofi beat");
      return new Response(streamBody([mp3.toString("base64")]), { status: 200 });
    };
    const music = createMusicTools({
      env: { OPENROUTER_API_KEY: "or_test" },
      db,
      fetchImpl,
      audioRoot: dir,
      now: () => 1_800_000_000_000,
    });

    const result = await music.execute("compose_music", { prompt: "warm lofi beat" });
    assert.equal(result.ok, true);
    assert.equal(result.model, "google/lyria-3-clip-preview");
    assert.equal(result.bytes, mp3.length);

    const track = music.take(result.id);
    assert.deepEqual(track.buffer, mp3);
    assert.equal(track.mimetype, "audio/mpeg");
    assert.equal(track.title, "warm lofi beat");
    assert.equal(music.take(result.id), null, "a track is handed over once, not repeatedly");

    const saved = await readFile(path.join(dir, track.fileName));
    assert.deepEqual(saved, mp3);
    assert.equal((await stat(path.join(dir, track.fileName))).size, mp3.length);
    assert.equal(
      db.prepare("SELECT COUNT(*) AS c FROM audit_log WHERE event = 'music_generated'").get().c,
      1,
    );
  } finally {
    db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("a long request uses the full model", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "spectra-music-"));
  try {
    const music = createMusicTools({
      env: { OPENROUTER_API_KEY: "or_test" },
      fetchImpl: async (url, init) => {
        assert.equal(JSON.parse(init.body).model, "google/lyria-3-pro-preview");
        return new Response(streamBody([mp3.toString("base64")]), { status: 200 });
      },
      audioRoot: dir,
    });
    const result = await music.execute("compose_music", { prompt: "a full piano piece", length: "full" });
    assert.equal(result.ok, true);
    assert.equal(result.model, "google/lyria-3-pro-preview");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("failures are honest and never pretend a track was made", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "spectra-music-"));
  try {
    const build = (status, body = "") =>
      createMusicTools({
        env: { OPENROUTER_API_KEY: "or_test" },
        fetchImpl: async () => new Response(body, { status }),
        audioRoot: dir,
      });

    const busy = await build(429).execute("compose_music", { prompt: "a beat" });
    assert.equal(busy.ok, false);
    assert.equal(busy.code, "MUSIC_BUSY");
    assert.match(busy.message, /busy/i);

    const gone = await build(404).execute("compose_music", { prompt: "a beat" });
    assert.equal(gone.ok, false);
    assert.equal(gone.code, "MUSIC_MODEL_GONE");
    assert.match(gone.message, /MUSIC_MODEL_SHORT/);

    const empty = await build(200, sse([{ choices: [{ delta: { content: "sorry" } }] }])).execute("compose_music", {
      prompt: "a beat",
    });
    assert.equal(empty.ok, false);
    assert.equal(empty.code, "MUSIC_EMPTY");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("an empty prompt is refused before any request is made", async () => {
  let called = false;
  const music = createMusicTools({
    env: { OPENROUTER_API_KEY: "or_test" },
    fetchImpl: async () => {
      called = true;
      return new Response("", { status: 200 });
    },
    audioRoot: tmpdir(),
  });
  const result = await music.execute("compose_music", { prompt: "  " });
  assert.equal(result.ok, false);
  assert.equal(result.code, "INVALID_TOOL_ARGS");
  assert.equal(called, false);
});

test("without a key music is not offered at all", () => {
  assert.equal(createMusicTools({ env: {} }), null);
});

test("she is offered compose_music and the call reaches the music module", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "spectra-music-"));
  const db = openSpectraDb(":memory:");
  try {
    const music = createMusicTools({
      env: { OPENROUTER_API_KEY: "or_test" },
      fetchImpl: async () => new Response(streamBody([mp3.toString("base64")]), { status: 200 }),
      audioRoot: dir,
    });
    const requests = [];
    const provider = {
      async generate(request) {
        requests.push(request);
        if (requests.length === 1)
          return {
            text: "",
            toolCalls: [{ id: "m1", name: "compose_music", args: { prompt: "calm piano, no vocals" } }],
            model: "mock/model",
            usage: null,
          };
        return { text: "Made you a short piece.", toolCalls: [], model: "mock/model", usage: null };
      },
    };
    const { chat } = await import("../lib/spectra/brain.js");
    const result = await chat({
      text: "make me a calm piano piece",
      db,
      provider,
      music,
      now: () => 1_800_000_000_000,
      timezone: "Africa/Lagos",
    });
    assert.ok(requests[0].tools.some((tool) => tool.function.name === "compose_music"), "the tool is offered");
    const call = result.actions.find((action) => action.name === "compose_music");
    assert.equal(call.result.ok, true);
    assert.match(result.text, /Made you a short piece/);
    assert.equal(music.take(call.result.id)?.mimetype, "audio/mpeg");
  } finally {
    db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("an empty answer is retried once, and only then called a failure", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "spectra-music-"));
  const db = openSpectraDb(":memory:");
  try {
    let calls = 0;
    const flaky = createMusicTools({
      env: { OPENROUTER_API_KEY: "or_test" },
      db,
      audioRoot: dir,
      fetchImpl: async () => {
        calls += 1;
        return new Response(
          calls === 1 ? sse([{ choices: [{ delta: { content: "sorry" } }] }]) : streamBody([mp3.toString("base64")]),
          { status: 200 },
        );
      },
    });
    const saved = await flaky.execute("compose_music", { prompt: "a beat" });
    assert.equal(calls, 2);
    assert.equal(saved.ok, true);
    assert.equal(saved.bytes, mp3.length);
    const failed = db.prepare("SELECT detail FROM audit_log WHERE event = 'music_failed'").all();
    assert.equal(failed.length, 1);
    assert.match(String(failed[0].detail), /MUSIC_EMPTY/);
    assert.match(String(failed[0].detail), /sorry/);

    // Twice empty is a real failure, and the log says so twice.
    const dead = createMusicTools({
      env: { OPENROUTER_API_KEY: "or_test" },
      db,
      audioRoot: dir,
      fetchImpl: async () => new Response(sse([{ choices: [{ delta: { content: "no audio" } }] }]), { status: 200 }),
    });
    const empty = await dead.execute("compose_music", { prompt: "a beat" });
    assert.equal(empty.ok, false);
    assert.equal(empty.code, "MUSIC_EMPTY");
    // Two empty answers on the chosen model, then one on the other model.
    assert.equal(db.prepare("SELECT COUNT(*) AS c FROM audit_log WHERE event = 'music_failed'").get().c, 4);
  } finally {
    db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("a blocked prompt falls through to the other model instead of being repeated", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "spectra-music-"));
  const db = openSpectraDb(":memory:");
  try {
    const models = [];
    const blockedThenWorks = createMusicTools({
      env: { OPENROUTER_API_KEY: "or_test" },
      db,
      audioRoot: dir,
      fetchImpl: async (url, init) => {
        const model = JSON.parse(init.body).model;
        models.push(model);
        if (model === "google/lyria-3-pro-preview")
          return new Response(
            sse([{ error: { message: "Gemini blocked the request: PROHIBITED_CONTENT" } }]),
            { status: 200 },
          );
        return new Response(streamBody([mp3.toString("base64")]), { status: 200 });
      },
    });
    const saved = await blockedThenWorks.execute("compose_music", { prompt: "a warm christmas house track", length: "full" });
    assert.equal(saved.ok, true);
    assert.equal(saved.model, "google/lyria-3-clip-preview");
    assert.equal(models.length, 2, "the blocked prompt is not sent to the same model twice");
    const blocked = db.prepare("SELECT detail FROM audit_log WHERE event = 'music_failed'").get();
    assert.match(String(blocked.detail), /PROHIBITED_CONTENT/);
    assert.match(String(blocked.detail), /"blocked":true/);

    // Both models refusing ends the attempt honestly, without a third identical call.
    const calls = [];
    const bothBlocked = createMusicTools({
      env: { OPENROUTER_API_KEY: "or_test" },
      db,
      audioRoot: dir,
      fetchImpl: async (url, init) => {
        calls.push(JSON.parse(init.body).model);
        return new Response(
          sse([{ error: { message: "Gemini blocked the request: PROHIBITED_CONTENT" } }]),
          { status: 200 },
        );
      },
    });
    const refused = await bothBlocked.execute("compose_music", { prompt: "a beat", length: "full" });
    assert.equal(refused.ok, false);
    assert.equal(refused.code, "MUSIC_PROVIDER_ERROR");
    assert.equal(calls.length, 2);
  } finally {
    db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("a failure inside the stream is named and retried, not reported as empty audio", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "spectra-music-"));
  const db = openSpectraDb(":memory:");
  try {
    let calls = 0;
    const flaky = createMusicTools({
      env: { OPENROUTER_API_KEY: "or_test" },
      db,
      audioRoot: dir,
      fetchImpl: async () => {
        calls += 1;
        return new Response(
          calls === 1
            ? sse([{ error: { message: "Provider returned error", code: 503 } }])
            : streamBody([mp3.toString("base64")]),
          { status: 200 },
        );
      },
    });
    const saved = await flaky.execute("compose_music", { prompt: "a beat" });
    assert.equal(saved.ok, true);
    assert.equal(calls, 2);

    const dead = createMusicTools({
      env: { OPENROUTER_API_KEY: "or_test" },
      db,
      audioRoot: dir,
      fetchImpl: async () => new Response(sse([{ error: { message: "Provider returned error" } }]), { status: 200 }),
    });
    const failed = await dead.execute("compose_music", { prompt: "a beat" });
    assert.equal(failed.ok, false);
    assert.equal(failed.code, "MUSIC_PROVIDER_ERROR");
    const last = db.prepare("SELECT detail FROM audit_log WHERE event = 'music_failed' ORDER BY id DESC").get();
    assert.match(String(last.detail), /MUSIC_PROVIDER_ERROR/);
    assert.match(String(last.detail), /Provider returned error/);
  } finally {
    db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
