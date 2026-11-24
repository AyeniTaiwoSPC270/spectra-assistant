import test from "node:test";
import assert from "node:assert/strict";
import dayjs from "dayjs";
import utc from "dayjs/plugin/utc.js";
import timezonePlugin from "dayjs/plugin/timezone.js";
import { openSpectraDb } from "../lib/spectra/db.js";
import { remember } from "../lib/spectra/memory.js";
import { consolidateMemories, createMemoryConsolidator, mergeNearDuplicates } from "../lib/spectra/memoryConsolidate.js";
import { createScheduler } from "../lib/spectra/scheduler.js";

dayjs.extend(utc);
dayjs.extend(timezonePlugin);
const ZONE = "Africa/Lagos";
const NOW = dayjs.tz("2027-04-10 05:00", "YYYY-MM-DD HH:mm", ZONE).valueOf();

function silence() {}

// Inserted directly: the write path already dedupes at 0.92, so consolidation's job is
// the rows that predate that check or arrived by another route.
function insert(db, content, tags = null, ts = NOW) {
  return Number(
    db
      .prepare("INSERT INTO memories(content, tags, created_at, updated_at, source, kind) VALUES (?, ?, ?, ?, 'owner_told', 'fact')")
      .run(content, tags, ts, ts).lastInsertRowid,
  );
}

test("restatements are merged, keeping all tags and the earliest row", () => {
  const db = openSpectraDb(":memory:");
  const first = insert(db, "He is moving to Abuja in January!", "home", NOW - 5000);
  insert(db, "He is moving to Abuja in January", "work", NOW - 4000);
  const other = insert(db, "His sister lives in Kano.", null, NOW - 3000);

  const result = mergeNearDuplicates(db, NOW);
  assert.equal(result.merged, 1);
  const rows = db.prepare("SELECT id, content, tags FROM memories ORDER BY id").all();
  assert.equal(rows.length, 2);
  assert.equal(rows[0].id, first);
  assert.equal(rows[0].tags, "home,work");
  assert.ok(rows.some((row) => row.id === other));
});

test("a contradiction is flagged with ids, and neither side is overwritten", async () => {
  const db = openSpectraDb(":memory:");
  const a = remember(db, "He drives a Toyota Camry to the office daily.", [], NOW - 5000);
  const b = remember(db, "He sold his Toyota Camry and takes the bus daily.", [], NOW - 4000);
  const provider = {
    async generate() {
      return { text: JSON.stringify({ contradictions: [{ a: a.id, b: b.id, reason: "car ownership" }] }) };
    },
  };
  const result = await consolidateMemories({ db, provider, now: NOW, env: {} });

  assert.equal(result.contradictions, 1);
  assert.deepEqual(result.flagged, [[a.id, b.id]]);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM memories").get().n, 2);
  const audit = db.prepare("SELECT detail FROM audit_log WHERE event = 'memory_contradiction'").get();
  assert.match(audit.detail, /car ownership/);
  assert.doesNotMatch(audit.detail, /Camry/);
});

test("memories past their own date are deleted; undated ones stay", async () => {
  const db = openSpectraDb(":memory:");
  const stale = remember(db, "He has a dentist visit next week.", [], NOW - 10_000);
  const kept = remember(db, "He lives in Lagos.", [], NOW - 10_000);
  db.prepare("UPDATE memories SET expires_at = ? WHERE id = ?").run(NOW - 1, stale.id);

  const result = await consolidateMemories({ db, provider: null, now: NOW, env: {} });
  assert.equal(result.expired, 1);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM memories").get().n, 1);
  assert.equal(db.prepare("SELECT id FROM memories").get().id, kept.id);
});

test("a failed contradiction check still merges and still writes the digest", async () => {
  const db = openSpectraDb(":memory:");
  insert(db, "He runs a shop in Wuse market every day!", null, NOW - 5000);
  insert(db, "He runs a shop in Wuse market every day", null, NOW - 4000);
  insert(db, "He closed the shop in Wuse market last year.", null, NOW - 3000);
  const provider = {
    async generate() {
      throw new Error("summarize model down");
    },
  };
  const result = await consolidateMemories({ db, provider, now: NOW, env: {} });

  assert.equal(result.merged, 1);
  assert.equal(result.check, "failed");
  assert.equal(db.prepare("SELECT COUNT(*) n FROM audit_log WHERE event = 'memory_contradiction_check_failed'").get().n, 1);
  const digest = db.prepare("SELECT detail FROM audit_log WHERE event = 'memory_digest'").get();
  assert.equal(JSON.parse(digest.detail).merged, 1);
  assert.doesNotMatch(digest.detail, /Wuse|shop/);
});

test("the nightly consolidator runs once per local day, after its hour", async () => {
  const db = openSpectraDb(":memory:");
  insert(db, "He is moving to Abuja in January!", null, NOW - 5000);
  insert(db, "He is moving to Abuja in January", null, NOW - 4000);
  const consolidator = createMemoryConsolidator({ db, provider: null, env: {}, timezone: ZONE, now: () => NOW });

  const early = await consolidator.maybeRun(dayjs.tz("2027-04-10 02:00", "YYYY-MM-DD HH:mm", ZONE).valueOf());
  assert.equal(early.skipped, "too_early");
  const first = await consolidator.maybeRun(NOW);
  assert.equal(first.ran, true);
  const second = await consolidator.maybeRun(NOW + 60_000);
  assert.equal(second.skipped, "already_done");
});

test("the scheduler carries the nightly digest and does not repeat it", async () => {
  const db = openSpectraDb(":memory:");
  insert(db, "He is moving to Abuja in January!", null, NOW - 5000);
  insert(db, "He is moving to Abuja in January", null, NOW - 4000);
  const scheduler = createScheduler({
    db,
    sendText: silence,
    provider: { async generate() { return { text: "{}" }; } },
    timezone: ZONE,
    env: {},
    morning: "07:30",
    evening: "21:00",
    checkinCatchupWindowMin: 1,
    now: () => NOW,
  });

  const first = await scheduler.tick();
  const second = await scheduler.tick();
  assert.equal(first.memoryDigest.ran, true);
  assert.equal(second.memoryDigest.skipped, "already_done");
  assert.equal(db.prepare("SELECT COUNT(*) n FROM audit_log WHERE event = 'memory_digest'").get().n, 1);
});

test("consolidation can be switched off entirely", async () => {
  const db = openSpectraDb(":memory:");
  const consolidator = createMemoryConsolidator({
    db,
    provider: null,
    env: { SPECTRA_MEMORY_CONSOLIDATE: "off" },
    timezone: ZONE,
    now: () => NOW,
  });
  assert.deepEqual(await consolidator.maybeRun(NOW), { skipped: "disabled" });
});
