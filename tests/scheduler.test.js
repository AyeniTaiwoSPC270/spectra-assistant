import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import dayjs from "dayjs";
import utc from "dayjs/plugin/utc.js";
import timezonePlugin from "dayjs/plugin/timezone.js";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createScheduler } from "../lib/spectra/scheduler.js";

dayjs.extend(utc);
dayjs.extend(timezonePlugin);
const ZONE = "Africa/Lagos";

async function withDb(run) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-scheduler-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  try {
    await run(db);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

function ms(localTime) {
  return dayjs.tz(localTime, "YYYY-MM-DD HH:mm", ZONE).valueOf();
}

function silentProvider(text, inspect = () => {}) {
  return {
    async generate(request) {
      inspect(request);
      return { text, toolCalls: [], model: "mock/checkin", usage: null };
    },
  };
}

test("due reminder fires once at the exact Lagos-local instant", async () => {
  await withDb(async (db) => {
    const dueAt = ms("2027-03-14 09:15");
    const id = Number(
      db
        .prepare("INSERT INTO reminders(text, due_at, created_at) VALUES (?, ?, ?)")
        .run("Call clinic", dueAt, dueAt - 1000).lastInsertRowid,
    );
    let clock = dueAt - 1;
    const sent = [];
    const scheduler = createScheduler({
      db,
      sendText: async (text, metadata) => sent.push({ text, metadata }),
      provider: silentProvider(""),
      timezone: ZONE,
      morning: "23:59",
      evening: "23:58",
      checkinCatchupWindowMin: 1,
      now: () => clock,
    });

    await scheduler.tick();
    assert.equal(sent.length, 0);
    clock = dueAt;
    const first = await scheduler.tick();
    const second = await scheduler.tick();
    assert.deepEqual(first.sentReminders, [id]);
    assert.deepEqual(second.sentReminders, []);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].text, "Reminder: Call clinic");
    const row = db.prepare("SELECT sent_at, was_late FROM reminders WHERE id = ?").get(id);
    assert.equal(row.sent_at, dueAt);
    assert.equal(row.was_late, 0);
  });
});

test("reminder missed by more than two minutes fires once and is marked late", async () => {
  await withDb(async (db) => {
    const clock = ms("2027-03-14 10:00");
    const id = Number(
      db
        .prepare("INSERT INTO reminders(text, due_at, created_at) VALUES (?, ?, ?)")
        .run("Take medication", clock - 180_001, clock - 200_000).lastInsertRowid,
    );
    const sent = [];
    const scheduler = createScheduler({
      db,
      sendText: async (text) => sent.push(text),
      provider: silentProvider(""),
      timezone: ZONE,
      morning: "23:59",
      evening: "23:58",
      now: () => clock,
    });

    const result = await scheduler.tick();
    assert.deepEqual(result.sentReminders, [id]);
    assert.equal(sent[0], "This reminder is late: Take medication");
    assert.equal(db.prepare("SELECT was_late FROM reminders WHERE id = ?").get(id).was_late, 1);
    await scheduler.tick();
    assert.equal(sent.length, 1);
  });
});

test("morning check-in uses owner context and fires once per local day", async () => {
  await withDb(async (db) => {
    const clock = ms("2027-06-01 07:31");
    db.prepare("INSERT INTO goals(title, created_at) VALUES (?, ?)").run("Study", clock - 1000);
    db.prepare("INSERT INTO wins(text, created_at) VALUES (?, ?)").run("Finished a chapter", clock - 1000);
    db.prepare("INSERT INTO reminders(text, due_at, created_at) VALUES (?, ?, ?)").run(
      "Submit form",
      ms("2027-06-01 08:00"),
      clock - 1000,
    );
    db.prepare("INSERT INTO events(title, starts_at, created_at) VALUES (?, ?, ?)").run(
      "Class",
      ms("2027-06-01 09:00"),
      clock - 1000,
    );
    const sent = [];
    let observedContext;
    const scheduler = createScheduler({
      db,
      sendText: async (text, metadata) => sent.push({ text, metadata }),
      provider: silentProvider("Good morning!", (request) => {
        observedContext = JSON.parse(request.messages[1].content);
      }),
      env: { SPECTRA_ROUTE_CHECKIN: "mock/checkin" },
      timezone: ZONE,
      morning: "07:30",
      evening: "21:00",
      checkinCatchupWindowMin: 90,
      now: () => clock,
    });

    const first = await scheduler.tick();
    const second = await scheduler.tick();
    assert.deepEqual(first.sentCheckins, ["morning"]);
    assert.deepEqual(second.sentCheckins, []);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].metadata.kind, "checkin");
    assert.equal(observedContext.goals[0].title, "Study");
    assert.equal(observedContext.wins[0].text, "Finished a chapter");
    assert.equal(observedContext.reminders[0].text, "Submit form");
    assert.equal(observedContext.events[0].title, "Class");
    assert.ok(db.prepare("SELECT value FROM state WHERE key = 'checkin:morning:2027-06-01'").get());
  });
});

test("check-ins are held safely until a model route is configured", async () => {
  await withDb(async (db) => {
    const clock = ms("2027-06-01 07:31");
    let providerCalls = 0;
    const scheduler = createScheduler({
      db,
      sendText: async () => {},
      provider: {
        async generate() {
          providerCalls += 1;
          throw new Error("Provider must not be called without a configured route");
        },
      },
      env: {},
      timezone: ZONE,
      morning: "07:30",
      evening: "21:00",
      now: () => clock,
    });
    const result = await scheduler.tick();
    assert.equal(providerCalls, 0);
    assert.deepEqual(result.failedCheckins, []);
    assert.deepEqual(result.sentCheckins, []);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM state WHERE key LIKE 'checkin:%'").get().count, 0);
  });
});

test("old missed check-ins are not replayed after the catch-up window", async () => {
  await withDb(async (db) => {
    const clock = ms("2027-06-01 12:00");
    const sent = [];
    const scheduler = createScheduler({
      db,
      sendText: async (text) => sent.push(text),
      provider: silentProvider("Should not be generated"),
      timezone: ZONE,
      morning: "07:30",
      evening: "21:00",
      checkinCatchupWindowMin: 60,
      now: () => clock,
    });
    const result = await scheduler.tick();
    assert.deepEqual(result.sentCheckins, []);
    assert.equal(sent.length, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM state WHERE key LIKE 'checkin:%'").get().count, 0);
  });
});

test("daily retention trims conversations and per-chat logs but keeps audit history", async () => {
  await withDb(async (db) => {
    const clock = ms("2027-06-01 12:00");
    db.prepare("INSERT INTO conversations(role, text, transport, ts) VALUES ('user', 'old', 'web', ?)").run(
      clock - 91 * 86_400_000,
    );
    db.prepare("INSERT INTO conversations(role, text, transport, ts) VALUES ('user', 'recent', 'web', ?)").run(
      clock - 2 * 86_400_000,
    );
    db.prepare("INSERT INTO chat_access(jid, can_read, retention_days, updated_at) VALUES (?, 1, 7, ?)").run(
      "chat-a",
      clock,
    );
    db.prepare("INSERT INTO chat_access(jid, can_read, retention_days, updated_at) VALUES (?, 1, 30, ?)").run(
      "chat-b",
      clock,
    );
    db.prepare("INSERT INTO chat_log(jid, text, ts) VALUES ('chat-a', 'old', ?)").run(clock - 8 * 86_400_000);
    db.prepare("INSERT INTO chat_log(jid, text, ts) VALUES ('chat-a', 'recent', ?)").run(clock - 2 * 86_400_000);
    db.prepare("INSERT INTO chat_log(jid, text, ts) VALUES ('chat-b', 'within retention', ?)").run(
      clock - 8 * 86_400_000,
    );
    db.prepare("INSERT INTO audit_log(ts, actor, event) VALUES (?, 'system', 'keep')").run(clock - 365 * 86_400_000);

    const scheduler = createScheduler({
      db,
      sendText: async () => {},
      provider: silentProvider(""),
      timezone: ZONE,
      morning: "23:59",
      evening: "23:58",
      now: () => clock,
    });
    const first = await scheduler.tick();
    const second = await scheduler.tick();
    assert.deepEqual(first.retention, { skipped: false, chatRowsDeleted: 1, conversationsDeleted: 1 });
    assert.deepEqual(second.retention, { skipped: true });
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM conversations").get().count, 1);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM chat_log").get().count, 2);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM audit_log").get().count, 1);
  });
});
