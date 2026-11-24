import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import dayjs from "dayjs";
import utc from "dayjs/plugin/utc.js";
import timezonePlugin from "dayjs/plugin/timezone.js";
import { openSpectraDb } from "../lib/spectra/db.js";
import {
  createProactiveNotifier,
  createProactivity,
  createProactivityTools,
  inQuietHours,
  localMinutes,
} from "../lib/spectra/proactivity.js";

dayjs.extend(utc);
dayjs.extend(timezonePlugin);

const TZ = "Africa/Lagos";
const at = (value) => dayjs.tz(value, TZ).valueOf();

async function withDb(run) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-proactive-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  try {
    await run(db);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

test("quiet hours wrap midnight in local time; off disables them", () => {
  assert.equal(inQuietHours(at("2026-11-24 23:00"), TZ, {}), true);
  assert.equal(inQuietHours(at("2026-11-24 03:00"), TZ, {}), true);
  assert.equal(inQuietHours(at("2026-11-24 12:00"), TZ, {}), false);
  assert.equal(inQuietHours(at("2026-11-24 23:00"), TZ, { SPECTRA_QUIET: "off" }), false);
  assert.equal(localMinutes(at("2026-11-24 08:15"), TZ), 8 * 60 + 15);
});

test("the notifier holds messages for quiet hours and enforces the daily cap", async () => {
  await withDb(async (db) => {
    const clock = { value: at("2026-11-24 23:00") };
    const sent = [];
    const notifier = createProactiveNotifier({
      db,
      env: { SPECTRA_PROACTIVE_MAX_PER_DAY: "1" },
      timezone: TZ,
      now: () => clock.value,
      sendText: async (text, meta) => sent.push({ text, meta }),
    });
    const held = await notifier.send("progress", { kind: "run" });
    assert.equal(held.queued, true);
    assert.equal(held.reason, "quiet_hours");
    assert.equal(sent.length, 0);

    clock.value = at("2026-11-25 12:00");
    const one = await notifier.send("first", { kind: "checkin" });
    assert.equal(one.sent, true);
    const two = await notifier.send("second", { kind: "checkin" });
    assert.equal(two.queued, true);
    assert.equal(two.reason, "daily_cap");
    assert.equal(sent.length, 1);

    // An approval request is not chatter: it is delivered even at night.
    clock.value = at("2026-11-25 23:30");
    const urgent = await notifier.send("approve this", { kind: "run", urgent: true });
    assert.equal(urgent.sent, true);
  });
});

test("morning brief is off by default, sends once, and uses only stored facts", async () => {
  await withDb(async (db) => {
    const clock = { value: at("2026-11-24 07:35") };
    const sent = [];
    db.prepare("INSERT INTO reminders(text, due_at, created_at) VALUES (?, ?, ?)").run(
      "call the bank",
      at("2026-11-24 09:00"),
      clock.value,
    );
    db.prepare("INSERT INTO events(title, starts_at, created_at) VALUES (?, ?, ?)").run(
      "standup",
      at("2026-11-24 10:00"),
      clock.value,
    );
    const common = {
      db,
      timezone: TZ,
      now: () => clock.value,
      notify: async (text, meta) => {
        sent.push({ text, meta });
        return { sent: true };
      },
    };
    const off = createProactivity(common);
    assert.equal((await off.morning()).sent, false);

    process.env.SPECTRA_MORNING_BRIEF = "07:30";
    try {
      const on = createProactivity(common);
      assert.equal((await on.morning()).sent, true);
      assert.match(sent[0].text, /standup/);
      assert.match(sent[0].text, /call the bank/);
      assert.equal((await on.morning()).sent, false, "one brief per day");
    } finally {
      delete process.env.SPECTRA_MORNING_BRIEF;
    }
  });
});

test("a watcher stores a baseline, speaks only on change, and honours a condition", async () => {
  await withDb(async (db) => {
    const clock = { value: at("2026-11-24 12:00") };
    const sent = [];
    let body = "no results yet";
    const proactivity = createProactivity({
      db,
      timezone: TZ,
      env: { SPECTRA_QUIET: "off" },
      now: () => clock.value,
      checkUrl: async () => ({ ok: true, text: body }),
      notify: async (text, meta) => {
        sent.push({ text, meta });
        return { sent: true };
      },
    });
    db.prepare(
      "INSERT INTO watchers(kind, target, label, condition, interval_minutes, created_at, updated_at) VALUES ('web', 'https://example.test/results', 'results', 'published', 5, ?, ?)",
    ).run(clock.value, clock.value);

    const first = await proactivity.checkWatchers();
    assert.equal(first.checked, 1);
    assert.equal(first.notified, 0, "the first check is a baseline, not news");

    clock.value += 5 * 60_000;
    body = "nothing here";
    assert.equal((await proactivity.checkWatchers()).notified, 0, "no matching change");

    clock.value += 5 * 60_000;
    body = "results published today";
    const changed = await proactivity.checkWatchers();
    assert.equal(changed.notified, 1);
    assert.match(sent[0].text, /is now true/);

    clock.value += 5 * 60_000;
    assert.equal((await proactivity.checkWatchers()).notified, 0, "same state is not a new message");
  });
});

test("follow-through nudges a stopped run once, and watcher tools validate input", async () => {
  await withDb(async (db) => {
    const clock = { value: at("2026-11-24 12:00") };
    const sent = [];
    db.prepare(
      "INSERT INTO runs(goal, origin, autonomy, state, budget_json, created_at, updated_at) VALUES ('Check prices', 'goal', 'observe', 'paused', '{}', ?, ?)",
    ).run(clock.value, clock.value);
    const proactivity = createProactivity({
      db,
      timezone: TZ,
      env: { SPECTRA_QUIET: "off" },
      now: () => clock.value,
      notify: async (text, meta) => {
        sent.push({ text, meta });
        return { sent: true };
      },
    });
    assert.equal((await proactivity.followThrough()).nudged, 1);
    assert.equal((await proactivity.followThrough()).nudged, 0);
    assert.match(sent[0].text, /Check prices/);

    const tools = createProactivityTools({ db, now: () => clock.value });
    assert.equal(tools.execute("add_watcher", { kind: "web", target: "not a url" }).ok, false);
    const added = tools.execute("add_watcher", { kind: "web", target: "https://example.test", interval_minutes: 15 });
    assert.equal(added.ok, true);
    assert.equal(tools.execute("list_watchers", {}).watchers.length, 1);
    assert.equal(tools.execute("remove_watcher", { id: added.id }).ok, true);
  });
});
