import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { MOODS, currentMood, describeMood, recentMoods, setMood } from "../lib/spectra/mood.js";
import { executeAction, validateAction } from "../lib/spectra/actions.js";
import { chat } from "../lib/spectra/brain.js";

async function withDb(run) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-mood-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  try {
    await run(db);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

test("a new database starts calm with no stored mood", async () => {
  await withDb((db) => {
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM moods").get().n, 0);
    assert.equal(currentMood(db).mood, "calm");
    assert.equal(currentMood(db).intensity, 3);
  });
});

test("setting a mood persists it as the current mood", async () => {
  await withDb((db) => {
    setMood(db, { mood: "low", intensity: 2, reason: "long week" }, 1_000);
    const mood = currentMood(db);
    assert.equal(mood.mood, "low");
    assert.equal(mood.intensity, 2);
    assert.equal(mood.reason, "long week");
    assert.equal(describeMood(mood), "low (2/5) — long week");
  });
});

test("unknown moods and out-of-range intensity are rejected by code", async () => {
  await withDb((db) => {
    assert.throws(() => setMood(db, { mood: "quantum", intensity: 3 }), /Unknown mood/);
    assert.throws(() => setMood(db, { mood: "calm", intensity: 0 }), /1-5/);
    assert.throws(() => setMood(db, { mood: "calm", intensity: 2.5 }), /1-5/);
    assert.throws(() => setMood(db, { mood: "calm", intensity: 3, reason: "x".repeat(201) }), /at most 200/);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM moods").get().n, 0);
    assert.deepEqual(validateAction("set_mood", { mood: "calm", intensity: 3 }).mood, "calm");
    assert.equal(MOODS.includes("quantum"), false);
  });
});

test("the set_mood action records the mood through the audited action path", async () => {
  await withDb((db) => {
    const result = executeAction({
      db,
      name: "set_mood",
      args: { mood: "playful", intensity: 4, reason: "good news" },
      now: 2_000,
      timezone: "Africa/Lagos",
    });
    assert.equal(result.ok, true);
    assert.equal(result.mood, "playful");
    assert.equal(currentMood(db).mood, "playful");
    const audit = db.prepare("SELECT event, detail FROM audit_log ORDER BY id DESC LIMIT 1").get();
    assert.equal(audit.event, "action_executed");
    assert.match(audit.detail, /set_mood/);
  });
});

test("recent moods exclude the current one and are capped", async () => {
  await withDb((db) => {
    setMood(db, { mood: "calm", intensity: 3 }, 1_000);
    setMood(db, { mood: "tired", intensity: 2 }, 2_000);
    setMood(db, { mood: "happy", intensity: 4 }, 3_000);
    const previous = recentMoods(db, 3);
    assert.equal(previous.length, 2);
    assert.deepEqual(
      previous.map((row) => row.mood),
      ["tired", "calm"],
    );
    assert.equal(currentMood(db).mood, "happy");
  });
});

test("her current mood is injected into the system prompt", async () => {
  await withDb(async (db) => {
    const provider = {
      requests: [],
      async generate(request) {
        this.requests.push(request);
        return { text: "ok", toolCalls: [], model: "mock/model", usage: null };
      },
    };
    await chat({
      text: "how are you",
      transport: "web",
      db,
      provider,
      now: () => 1_800_000_000_000,
      timezone: "Africa/Lagos",
    });
    const system = provider.requests[0].messages[0].content;
    assert.match(system, /Right now I feel: calm \(3\/5\)/, "default mood is visible before she sets one");

    db.prepare("INSERT INTO moods(mood, intensity, reason, set_at) VALUES ('calm', 3, null, ?)").run(1_800_000_000_000);
    db.prepare("INSERT INTO moods(mood, intensity, reason, set_at) VALUES ('low', 2, 'long week', ?)").run(
      1_800_000_000_001,
    );
    provider.requests.length = 0;
    await chat({
      text: "still here?",
      transport: "web",
      db,
      provider,
      now: () => 1_800_000_000_002,
      timezone: "Africa/Lagos",
    });
    const later = provider.requests[0].messages[0].content;
    assert.match(later, /Right now I feel: low \(2\/5\) — long week/);
    assert.match(later, /Before this I felt: calm \(3\/5\)/);
  });
});
