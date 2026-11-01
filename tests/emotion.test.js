import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { emitEmotion, EMOTION_LABELS, normalizeEmotion } from "../lib/spectra/emotion.js";
import { validateAction, ActionValidationError } from "../lib/spectra/actions.js";

test("emotion event synchronizes reply text, audio URL, visemes, and the mood log", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-emotion-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  const events = new EventEmitter();
  const received = [];
  events.on("event", (event) => received.push(event));
  try {
    const event = emitEmotion({
      db,
      events,
      text: "Hello.",
      audioUrl: "/api/audio/123e4567-e89b-42d3-a456-426614174000.mp3",
      emotion: { label: "happy", intensity: 1.2 },
      visemes: [{ atMs: 0, value: "aa" }],
      now: 1234,
    });
    assert.deepEqual(event.emotion, { label: "happy", intensity: 1 });
    assert.equal(event.audio_url, "/api/audio/123e4567-e89b-42d3-a456-426614174000.mp3");
    assert.deepEqual(received, [event]);
    assert.deepEqual(db.prepare("SELECT label, intensity, source, ts FROM mood_log").get(), {
      label: "happy",
      intensity: 1,
      source: "reply",
      ts: 1234,
    });
    assert.equal(EMOTION_LABELS.length, 6);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("emotion normalization and action validation use the owner-confirmed fixed label set", () => {
  assert.deepEqual(normalizeEmotion({ label: "unknown", intensity: -1 }), { label: "neutral", intensity: 0 });
  assert.equal(validateAction("set_emotion", { label: "thinking", intensity: 0.4 }).label, "thinking");
  assert.throws(() => validateAction("set_emotion", { label: "ecstatic", intensity: 0.4 }), ActionValidationError);
});
