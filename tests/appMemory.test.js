import test from "node:test";
import assert from "node:assert/strict";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createChannelStore } from "../lib/spectra/channels.js";
import { rememberLesson } from "../lib/spectra/lessons.js";
import { remember, updateProfile } from "../lib/spectra/memory.js";
import { createMemoryExtractor } from "../lib/spectra/memoryExtract.js";
import { buildMemory } from "../lib/spectra/api/appMemory.js";
import { withAppApi } from "./helpers/appApi.js";

const NOW = 1_800_000_000_000;
const DAY = 24 * 60 * 60 * 1000;

function providerReturning(payload) {
  const requests = [];
  return {
    requests,
    async generate(request) {
      requests.push(request);
      return { text: JSON.stringify(payload) };
    },
  };
}

const addChatTurn = (db, text, ts) =>
  db.prepare("INSERT INTO conversations(role, text, transport, ts) VALUES ('user', ?, 'telegram', ?)").run(text, ts);

test("the extractor reads what he says in a topic channel, and never what she says", async () => {
  const db = openSpectraDb(":memory:");
  addChatTurn(db, "I am moving to Abuja in January.", NOW - 60_000);
  const channels = createChannelStore(db);
  const jobs = channels.create({ name: "jobs" });
  channels.addMessage(jobs.id, { role: "user", text: "The supplier meeting is every Tuesday." }, NOW - 30_000);
  channels.addMessage(jobs.id, { role: "assistant", text: "Noted, I will keep Tuesdays in mind." }, NOW - 20_000);

  const provider = providerReturning({ memories: [{ content: "He moves to Abuja in January." }, { content: "He meets suppliers every Tuesday." }] });
  const extractor = createMemoryExtractor({ db, provider, env: { SPECTRA_MEMORY_EXTRACT_EVERY: "1" }, now: () => NOW });
  const result = await extractor.maybeRun();

  assert.equal(result.saved, 2);
  const sent = provider.requests[0].messages.at(-1).content;
  assert.match(sent, /moving to Abuja/);
  assert.match(sent, /supplier meeting is every Tuesday/);
  assert.doesNotMatch(sent, /Noted, I will keep/);
  assert.equal(extractor.pending().length, 0, "both cursors moved");
  assert.equal(extractor.status().lastChannelId > 0, true);
});

test("a batch cut off by the cap is read next time: no row is skipped or read twice", async () => {
  const db = openSpectraDb(":memory:");
  const channels = createChannelStore(db);
  const jobs = channels.create({ name: "jobs" });
  for (let i = 0; i < 120; i += 1) addChatTurn(db, `chat fact ${i}`, NOW - 500_000 + i * 1000);
  for (let i = 0; i < 3; i += 1) channels.addMessage(jobs.id, { role: "user", text: `channel fact ${i}` }, NOW - 500_000 + i * 40_000 + 500);

  const extractor = createMemoryExtractor({ db, provider: providerReturning({ memories: [] }), env: {}, now: () => NOW });
  const first = extractor.pending();
  assert.equal(first.length, 100, "the cap holds across both sources");
  await extractor.run(first);
  const second = extractor.pending();
  const seen = new Set(first.map((row) => `${row.source}:${row.id}`));
  assert.equal(second.some((row) => seen.has(`${row.source}:${row.id}`)), false, "nothing is read twice");
  assert.equal(first.length + second.length, 123, "nothing is skipped");
});

test("buildMemory shows where each fact came from, the profile, the lessons and the counts", async () => {
  const db = openSpectraDb(":memory:");
  remember(db, "He prefers tea in the afternoon.", [], NOW - 2 * DAY, { source: "owner_told" });
  remember(db, "He is building a personal agent.", ["project"], NOW, { source: "auto" });
  const expired = remember(db, "He is at the airport today.", ["volatile"], NOW - DAY, { source: "auto" });
  db.prepare("UPDATE memories SET expires_at = ? WHERE id = ?").run(NOW - 1, expired.id);
  updateProfile(db, "He is a student building Spectra.", NOW);
  rememberLesson(db, { kind: "correction", text: "Say thanks less often" }, NOW);

  const memory = buildMemory(db, { now: NOW });
  assert.deepEqual(memory.items.map((item) => [item.content, item.source, item.kind]), [
    ["He is building a personal agent.", "auto", "fact"],
    ["He prefers tea in the afternoon.", "owner_told", "fact"],
  ]);
  assert.deepEqual(memory.items[0].tags, ["project"]);
  assert.equal(memory.items[0].age, "today");
  assert.equal(memory.items[1].age, "2 days ago");
  assert.equal(typeof memory.items[0].volatile, "boolean");
  assert.deepEqual(memory.profile.map((line) => line.content), ["He is a student building Spectra."]);
  assert.equal(typeof memory.profile[0].id, "number");
  assert.deepEqual(memory.lessons.map((lesson) => [lesson.kind, lesson.text]), [["correction", "Say thanks less often"]]);
  assert.deepEqual(memory.counts, { told: 1, auto: 1 });
});

test("the memory routes show it, undo everything she picked up on her own, and drop a lesson", async () => {
  await withAppApi(async ({ db, get, del }) => {
    remember(db, "He prefers tea.", [], NOW, { source: "owner_told" });
    remember(db, "He lives near Wuse Market.", [], NOW, { source: "auto" });
    remember(db, "He likes football on Sundays.", [], NOW, { source: "auto" });
    const lesson = rememberLesson(db, { kind: "correction", text: "Be briefer" }, NOW);

    const shown = await (await get("/api/app/memory")).json();
    assert.equal(shown.items.length, 3);
    assert.deepEqual(shown.counts, { told: 1, auto: 2 });
    assert.equal(shown.lessons.length, 1);

    assert.equal((await del("/api/app/memory")).status, 400);
    assert.equal((await del("/api/app/memory?source=owner_told")).status, 400, "only what she picked up can be cleared in one call");
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM memories").get().n, 3);
    const cleared = await del("/api/app/memory?source=auto");
    assert.equal(cleared.status, 200);
    assert.deepEqual(await cleared.json(), { deleted: 2 });
    assert.deepEqual(db.prepare("SELECT content FROM memories").all().map((row) => row.content), ["He prefers tea."]);

    assert.equal((await del(`/api/app/memory/lessons/${lesson.id}`)).status, 200);
    assert.equal((await del(`/api/app/memory/lessons/${lesson.id}`)).status, 404);
    assert.equal((await del("/api/app/memory/lessons/abc")).status, 400);

    const rows = db.prepare("SELECT event, detail FROM audit_log WHERE event IN ('memories_forgotten_auto', 'app_lesson_dropped') ORDER BY id").all();
    assert.deepEqual(rows.map((row) => [row.event, JSON.parse(row.detail)]), [
      ["memories_forgotten_auto", { deleted: 2, source: "app" }],
      ["app_lesson_dropped", { id: lesson.id, source: "app" }],
    ]);
    assert.equal(JSON.stringify(rows).includes("Be briefer"), false, "the words are never logged");
  });
});
