import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createNoticeFeed, recordNotice } from "../lib/spectra/appNotices.js";
import { createProactiveNotifier } from "../lib/spectra/proactivity.js";
import { withAppApi } from "./helpers/appApi.js";

async function withDb(run) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-notices-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  try {
    await run(db);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

test("the feed keeps notices in order, trims text and refuses empty ones", async () => {
  await withDb(async (db) => {
    let clock = 1000;
    const feed = createNoticeFeed(db, { now: () => clock++ });
    assert.equal(feed.add({ text: "   " }), null);
    const a = feed.add({ kind: "run", event: "finished", runId: 7, urgent: true, text: "Done: sort the invoices" });
    const b = feed.add({ kind: "morning_brief", text: "x".repeat(5000) });
    assert.deepEqual({ ...a, ts: 0 }, { id: a.id, ts: 0, kind: "run", event: "finished", runId: 7, urgent: true, text: "Done: sort the invoices" });
    assert.equal(b.text.length, 2000);
    assert.equal(b.runId, null);
    assert.equal(b.urgent, false);
    assert.deepEqual(feed.since(0).map((n) => n.id), [a.id, b.id]);
    assert.deepEqual(feed.since(a.id).map((n) => n.id), [b.id]);
    assert.equal(feed.latestId(), b.id);
    assert.equal(feed.since(0, 1).length, 1);
  });
});

test("the feed keeps only the newest 500 and nothing older than two weeks", async () => {
  await withDb(async (db) => {
    let clock = Date.UTC(2026, 11, 3);
    const feed = createNoticeFeed(db, { now: () => clock });
    feed.add({ text: "old" });
    clock += 15 * 24 * 60 * 60 * 1000;
    for (let i = 0; i < 502; i += 1) feed.add({ text: `n${i}` });
    // since() pages at 200, so count and inspect the table itself.
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM app_notices").get().n, 500);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM app_notices WHERE text = 'old'").get().n, 0);
    assert.equal(db.prepare("SELECT text FROM app_notices ORDER BY id DESC LIMIT 1").get().text, "n501");
    assert.equal(feed.since(0, 1000).length, 200, "a page is never more than 200");
  });
});

test("recordNotice saves a notice and tells the phones listening", async () => {
  await withDb(async (db) => {
    const feed = createNoticeFeed(db, { now: () => 5 });
    const events = new EventEmitter();
    const heard = [];
    events.on("event", (event) => heard.push(event));
    const saved = recordNotice(feed, events, { kind: "run", event: "approval_required", runId: 3, urgent: true, text: "Plan ready" });
    assert.deepEqual(heard, [{ type: "notice", ...saved }]);
    assert.equal(recordNotice(feed, events, { text: "" }), null);
    assert.equal(heard.length, 1);
  });
});

test("the notifier records each notice once, with its run, and still holds chatter in quiet hours", async () => {
  await withDb(async (db) => {
    const feed = createNoticeFeed(db, { now: () => 1 });
    const sent = [];
    const base = {
      db,
      timezone: "Africa/Lagos",
      now: () => Date.UTC(2026, 11, 3, 12, 0),
      sendText: async (text, meta) => sent.push({ text, meta }),
      onNotice: (notice) => feed.add(notice),
    };
    const quiet = createProactiveNotifier({ ...base, env: { SPECTRA_QUIET_START: "00:00", SPECTRA_QUIET_END: "23:59" } });
    const urgent = await quiet.send("Plan ready", { kind: "run", urgent: true, event: "approval_required", runId: 12 });
    const chatter = await quiet.send("Working on it", { kind: "run", event: "progress", runId: 12 });
    assert.equal(urgent.sent, true);
    assert.equal(chatter.queued, true);
    assert.deepEqual(
      feed.since(0).map((n) => [n.text, n.urgent, n.runId, n.event]),
      [
        ["Plan ready", true, 12, "approval_required"],
        ["Working on it", false, 12, "progress"],
      ],
    );
    const awake = createProactiveNotifier({ ...base, env: { SPECTRA_QUIET: "off" } });
    await awake.flush();
    assert.equal(feed.since(0).length, 2, "a replayed notice is not recorded twice");
    assert.deepEqual(sent.map((s) => s.text), ["Plan ready", "Working on it"]);
  });
});

test("GET /api/app/notices serves the feed after a cursor and rejects a bad one", async () => {
  await withAppApi(async ({ db, get }) => {
    const feed = createNoticeFeed(db);
    const first = feed.add({ kind: "run", event: "finished", runId: 4, text: "Done: one" });
    const second = feed.add({ kind: "morning_brief", text: "Good morning" });
    const all = await (await get("/api/app/notices")).json();
    assert.deepEqual(all.items.map((n) => n.id), [first.id, second.id]);
    assert.equal(all.latestId, second.id);
    const rest = await (await get(`/api/app/notices?after=${first.id}`)).json();
    assert.deepEqual(rest.items.map((n) => n.id), [second.id]);
    assert.equal((await get("/api/app/notices?after=-1")).status, 400);
    assert.equal((await get("/api/app/notices?limit=0")).status, 400);
  });
});
