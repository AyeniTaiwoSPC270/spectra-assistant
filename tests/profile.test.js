import test from "node:test";
import assert from "node:assert/strict";
import { openSpectraDb } from "../lib/spectra/db.js";
import { chat } from "../lib/spectra/brain.js";
import { executeAction } from "../lib/spectra/actions.js";
import { PROFILE_LIMIT, getProfile, listProfile, updateProfile } from "../lib/spectra/memory.js";
import { createMemoryExtractor } from "../lib/spectra/memoryExtract.js";
import { handleDirectCommand } from "../lib/spectra/commands.js";

const NOW = 1_800_000_000_000;

test("profile facts are added once, deduplicated and capped as a whole", () => {
  const db = openSpectraDb(":memory:");
  const first = updateProfile(db, "He is a software developer in Lagos.", NOW);
  assert.equal(first.ok, true);
  assert.match(getProfile(db), /Lagos/);

  const again = updateProfile(db, "He is a software developer in Lagos", NOW + 1);
  assert.equal(again.duplicate, true);
  assert.equal(listProfile(db).length, 1);

  assert.equal(updateProfile(db, "x".repeat(201), NOW + 2).code, "PROFILE_TOO_LONG");
  assert.equal(updateProfile(db, `He likes ${"y".repeat(180)}`, NOW + 3).ok, true);
  assert.equal(updateProfile(db, `He prefers ${"z".repeat(180)}`, NOW + 4).ok, true);
  const full = updateProfile(db, `He always ${"w".repeat(180)}`, NOW + 5);
  assert.equal(full.ok, false);
  assert.equal(full.code, "PROFILE_FULL");
  assert.ok(getProfile(db).length <= PROFILE_LIMIT);

  assert.equal(updateProfile(db, "   ", NOW + 3).code, "PROFILE_EMPTY");
});

test("the model can add one profile fact through the update_profile tool", () => {
  const db = openSpectraDb(":memory:");
  const result = executeAction({
    db,
    name: "update_profile",
    args: { fact: "He is building Spectra, his own assistant." },
    now: NOW,
  });
  assert.equal(result.ok, true);
  assert.match(result.confirmation, /always know/);
  assert.match(getProfile(db), /Spectra/);

  const duplicate = executeAction({
    db,
    name: "update_profile",
    args: { fact: "He is building Spectra — his own assistant." },
    now: NOW + 1,
  });
  assert.equal(duplicate.duplicate, true);
  assert.equal(listProfile(db).length, 1);
});

test("extraction can propose profile facts and still refuses secrets", async () => {
  const db = openSpectraDb(":memory:");
  db.prepare("INSERT INTO conversations(role, text, transport, ts) VALUES ('user', ?, 'telegram', ?)").run(
    "I am a backend developer building Spectra. My BVN is 12345678901.",
    NOW - 1000,
  );
  const provider = {
    async generate() {
      return {
        text: JSON.stringify({
          memories: [{ content: "He is a backend developer." }],
          profile: ["He is a backend developer building Spectra.", "His BVN is 12345678901."],
        }),
      };
    },
  };
  const extractor = createMemoryExtractor({
    db,
    provider,
    env: { SPECTRA_MEMORY_EXTRACT_EVERY: "1" },
    now: () => NOW,
  });
  const result = await extractor.maybeRun();

  assert.equal(result.profile, 1);
  assert.match(getProfile(db), /building Spectra/);
  assert.doesNotMatch(getProfile(db), /12345678901/);
});

test("the profile is in every prompt, before the summary and the memories", async () => {
  const db = openSpectraDb(":memory:");
  updateProfile(db, "He runs a shop in Wuse and codes at night.", NOW);
  db.prepare(
    "INSERT INTO conversation_summary(id, summary, covers_through_id, updated_at) VALUES (1, 'They agreed on the Abuja plan.', 0, ?)",
  ).run(NOW);
  db.prepare("INSERT INTO memories(content, tags, created_at, updated_at) VALUES ('His hello ritual is a voice note.', NULL, ?, ?)").run(
    NOW,
    NOW,
  );

  let system = "";
  const provider = {
    async generate(request) {
      system = request.messages[0].content;
      return { text: "Hi.", toolCalls: [], model: "mock", usage: null };
    },
  };
  await chat({ text: "hello", transport: "web", db, provider, now: () => NOW + 1000, timezone: "Africa/Lagos" });

  const profileAt = system.indexOf("What I know about him");
  const summaryAt = system.indexOf("They agreed on the Abuja plan.");
  const memoryAt = system.indexOf("His hello ritual is a voice note.");
  const contextAt = system.indexOf("--- Context");
  assert.ok(profileAt > -1, "profile reaches the prompt");
  assert.ok(summaryAt > profileAt, "summary comes after the profile");
  assert.ok(memoryAt > summaryAt, "memories come after the summary");
  assert.ok(memoryAt > contextAt, "the memory sits inside the context block after both");
  assert.match(system, /always know|What I know about him/);
});

test("/profile shows, edits and clears it", async () => {
  const db = openSpectraDb(":memory:");
  const base = { db, now: NOW, timezone: "Africa/Lagos", transport: "telegram" };

  assert.match(await handleDirectCommand({ ...base, command: "profile", args: [] }), /empty/);
  assert.match(await handleDirectCommand({ ...base, command: "profile", args: ["set", "He", "is", "in", "Abuja."] }), /Added/);
  assert.match(await handleDirectCommand({ ...base, command: "profile", args: [] }), /Abuja/);
  assert.match(await handleDirectCommand({ ...base, command: "profile", args: ["set", "He is in Abuja"] }), /already/);
  assert.match(await handleDirectCommand({ ...base, command: "profile", args: ["clear"] }), /Cleared/);
  assert.equal(getProfile(db), "");
});
