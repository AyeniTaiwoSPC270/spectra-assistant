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
import { executeAction } from "../lib/spectra/actions.js";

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

test("the same reminder set twice is kept once, so it cannot fire twice", async () => {
  await withDb(async (db) => {
    const now = ms("2027-03-14 08:00");
    const first = executeAction({
      db,
      name: "add_reminder",
      args: { text: "Call clinic", due_local: "2027-03-14T09:15" },
      now,
      timezone: ZONE,
    });
    const second = executeAction({
      db,
      name: "add_reminder",
      args: { text: "call CLINIC ", due_local: "2027-03-14T09:15" },
      now: now + 5000,
      timezone: ZONE,
    });

    assert.equal(second.duplicate, true);
    assert.equal(second.id, first.id);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM reminders").get().n, 1);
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

test("a check-in is handed the times already worked out, so the model never does date sums", async () => {
  await withDb(async (db) => {
    const clock = ms("2027-06-01 07:31");
    db.prepare("INSERT INTO reminders(text, due_at, created_at) VALUES (?, ?, ?)").run("Submit form", ms("2027-06-01 08:00"), clock - 1000);
    db.prepare("INSERT INTO events(title, starts_at, ends_at, created_at) VALUES (?, ?, ?, ?)").run(
      "Class",
      ms("2027-06-01 09:15"),
      ms("2027-06-01 10:45"),
      clock - 1000,
    );
    let request;
    const scheduler = createScheduler({
      db,
      sendText: async () => {},
      provider: silentProvider("Good morning!", (seen) => {
        request = seen;
      }),
      env: { SPECTRA_ROUTE_CHECKIN: "mock/checkin" },
      timezone: ZONE,
      morning: "07:30",
      evening: "21:00",
      checkinCatchupWindowMin: 90,
      now: () => clock,
    });
    await scheduler.tick();
    const context = JSON.parse(request.messages[1].content);
    assert.equal(context.now, "07:31");
    assert.deepEqual(context.reminders[0], { text: "Submit form", at: "08:00", when: "in 29 minutes" });
    assert.equal(context.events[0].at, "09:15");
    assert.equal(context.events[0].until, "10:45");
    assert.equal(context.events[0].when, "in 1 hour 44 minutes");
    // No epoch milliseconds are left for the model to convert.
    assert.doesNotMatch(request.messages[1].content, /\d{13}/);
    assert.match(request.messages[0].content, /use the `when` and `at` values exactly/i);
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

test("initiative sends one plain-text message and never more than the daily cap", async () => {
  await withDb(async (db) => {
    const sent = [];
    const asked = [];
    const clock = { value: ms("2027-06-01 10:05") };
    const scheduler = createScheduler({
      db,
      sendText: async (text, metadata) => sent.push({ text, metadata }),
      provider: {
        async generate(request) {
          asked.push(request);
          return {
            text: '{"speak":true,"text":"**that goal** is still sitting there"}',
            toolCalls: [],
            model: "mock/initiative",
          };
        },
      },
      env: { SPECTRA_ROUTE_INITIATIVE: "mock/initiative", INITIATIVE_PER_DAY: "1", INITIATIVE_MIN_GAP_MIN: "0" },
      timezone: ZONE,
      morning: "23:59",
      evening: "23:58",
      now: () => clock.value,
    });

    const first = await scheduler.tick();
    await scheduler.tick();
    assert.equal(asked.length, 1, "a slot is checked once, not on every tick");
    assert.equal(asked[0].task, "initiative");
    assert.equal(asked[0].tools.length, 0);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].text, "that goal is still sitting there");
    assert.equal(sent[0].metadata.kind, "initiative");
    assert.equal(first.initiative.sent, true);

    clock.value = ms("2027-06-01 15:00");
    const later = await scheduler.tick();
    assert.equal(later.initiative.skipped, "daily_cap");
    assert.equal(asked.length, 1);
    assert.equal(sent.length, 1);

    const events = db
      .prepare("SELECT event, detail FROM audit_log WHERE event LIKE 'initiative%' ORDER BY id")
      .all()
      .map((row) => row.event);
    assert.deepEqual(events, ["initiative_tick", "initiative_sent", "initiative_skipped"]);
    assert.doesNotMatch(
      db.prepare("SELECT detail FROM audit_log WHERE event = 'initiative_sent'").get().detail,
      /goal/,
    );
  });
});

test("initiative stays silent outside her waking window and when disabled", async () => {
  await withDb(async (db) => {
    let calls = 0;
    let clock = ms("2027-06-01 03:00");
    const sent = [];
    const scheduler = createScheduler({
      db,
      sendText: async (text) => sent.push(text),
      provider: {
        async generate() {
          calls += 1;
          return { text: '{"speak":true,"text":"hey"}', toolCalls: [], model: "mock/initiative" };
        },
      },
      env: { SPECTRA_ROUTE_INITIATIVE: "mock/initiative" },
      timezone: ZONE,
      morning: "23:59",
      evening: "23:58",
      now: () => clock,
    });
    await scheduler.tick();
    assert.equal(calls, 0);
    assert.equal(sent.length, 0);

    clock = ms("2027-06-01 10:05");
    const disabled = createScheduler({
      db,
      sendText: async (text) => sent.push(text),
      provider: {
        async generate() {
          calls += 1;
          return { text: '{"speak":true,"text":"hey"}', toolCalls: [], model: "mock/initiative" };
        },
      },
      env: { SPECTRA_ROUTE_INITIATIVE: "mock/initiative", INITIATIVE_CHECKS_PER_DAY: "0" },
      timezone: ZONE,
      morning: "23:59",
      evening: "23:58",
      now: () => clock,
    });
    const result = await disabled.tick();
    assert.equal(calls, 0);
    assert.equal(sent.length, 0);
    assert.equal(result.initiative.checked, false);
  });
});

test("initiative never calls a model without a route, and silence is audited", async () => {
  await withDb(async (db) => {
    let calls = 0;
    const clock = ms("2027-06-01 10:05");
    const noRoute = createScheduler({
      db,
      sendText: async () => assert.fail("must not send"),
      provider: {
        async generate() {
          calls += 1;
          return { text: "{}", toolCalls: [], model: "mock/initiative" };
        },
      },
      env: {},
      timezone: ZONE,
      morning: "23:59",
      evening: "23:58",
      now: () => clock,
    });
    const held = await noRoute.tick();
    assert.equal(calls, 0);
    assert.equal(held.initiative.skipped, "no_route");

    const sent = [];
    const silent = createScheduler({
      db,
      sendText: async (text) => sent.push(text),
      provider: {
        async generate() {
          calls += 1;
          return { text: '{"speak":false}', toolCalls: [], model: "mock/initiative" };
        },
      },
      env: { SPECTRA_ROUTE_INITIATIVE: "mock/initiative", INITIATIVE_MIN_GAP_MIN: "0" },
      timezone: ZONE,
      morning: "23:59",
      evening: "23:58",
      now: () => clock,
    });
    const quiet = await silent.tick();
    assert.equal(quiet.initiative.skipped, "chose_silence");
    assert.equal(sent.length, 0);
    const reasons = db
      .prepare("SELECT detail FROM audit_log WHERE event = 'initiative_skipped' ORDER BY id")
      .all()
      .map((row) => JSON.parse(row.detail).reason);
    assert.deepEqual(reasons, ["chose_silence"], "without a route there is no decision to log");
  });
});

test("initiative runs on the chat route when it has no route of its own", async () => {
  await withDb(async (db) => {
    const clock = ms("2027-06-01 10:05");
    const sent = [];
    const scheduler = createScheduler({
      db,
      sendText: async (text) => sent.push(text),
      provider: silentProvider('{"speak":true,"text":"still thinking about that call?"}'),
      env: { SPECTRA_ROUTE_CHAT: "mock/chat", INITIATIVE_MIN_GAP_MIN: "0" },
      timezone: ZONE,
      morning: "23:59",
      evening: "23:58",
      now: () => clock,
    });
    const result = await scheduler.tick();
    assert.equal(result.initiative.sent, true);
    assert.deepEqual(sent, ["still thinking about that call?"]);
  });
});

test("initiative skips a garbled answer instead of sending it", async () => {
  await withDb(async (db) => {
    const clock = ms("2027-06-01 10:05");
    const sent = [];
    const scheduler = createScheduler({
      db,
      sendText: async (text) => sent.push(text),
      provider: silentProvider("I think I will say hello"),
      env: { SPECTRA_ROUTE_INITIATIVE: "mock/initiative", INITIATIVE_MIN_GAP_MIN: "0" },
      timezone: ZONE,
      morning: "23:59",
      evening: "23:58",
      now: () => clock,
    });
    const result = await scheduler.tick();
    assert.equal(result.initiative.skipped, "invalid_output");
    assert.equal(sent.length, 0);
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
    db.prepare("INSERT INTO guest_log(jid, chat_jid, role, text, ts) VALUES ('member', 'chat-a', 'guest', 'old', ?)")
      .run(clock - 8 * 86_400_000);
    db.prepare("INSERT INTO guest_log(jid, chat_jid, role, text, ts) VALUES ('member', 'chat-a', 'guest', 'recent', ?)")
      .run(clock - 2 * 86_400_000);
    db.prepare("INSERT INTO group_signals(chat_jid, kind, ts) VALUES ('chat-a', 'reaction', ?)")
      .run(clock - 8 * 86_400_000);
    db.prepare("INSERT INTO group_signals(chat_jid, kind, ts) VALUES ('chat-a', 'reaction', ?)")
      .run(clock - 2 * 86_400_000);
    db.prepare("INSERT INTO group_outbound(chat_jid, kind, ts) VALUES ('chat-a', 'reply', ?)")
      .run(clock - 8 * 86_400_000);
    db.prepare("INSERT INTO group_outbound(chat_jid, kind, ts) VALUES ('chat-a', 'reply', ?)")
      .run(clock - 2 * 86_400_000);
    db.prepare("INSERT INTO group_notes(chat_jid, note, created_at) VALUES ('chat-a', 'old note', ?)")
      .run(clock - 8 * 86_400_000);
    db.prepare("INSERT INTO group_summaries(chat_jid, window_start, window_end, message_count, summary, ts) VALUES ('chat-a', 0, 1, 1, 'old summary', ?)")
      .run(clock - 8 * 86_400_000);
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
    assert.deepEqual(first.retention, {
      skipped: false,
      chatRowsDeleted: 1,
      guestTurnsDeleted: 1,
      groupSignalsDeleted: 1,
      groupOutboundDeleted: 1,
      groupNotesDeleted: 1,
      groupSummariesDeleted: 1,
      conversationsDeleted: 1,
    });
    assert.deepEqual(second.retention, { skipped: true });
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM conversations").get().count, 1);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM chat_log").get().count, 2);
    // Retention keeps audit history; the nightly digest adds rows of its own, so the
    // check is that the old row survived rather than that nothing else was written.
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM audit_log WHERE event = 'keep'").get().count, 1);
  });
});

test("the news briefing fires once at the chosen time and never invents a headline", async () => {
  await withDb(async (db) => {
    let clock = ms("2027-04-02 07:00");
    const sent = [];
    const scheduler = createScheduler({
      db,
      sendText: async (text, metadata) => sent.push({ text, metadata }),
      provider: silentProvider(""),
      timezone: ZONE,
      morning: "23:59",
      evening: "23:58",
      checkinCatchupWindowMin: 1,
      newsBriefingAt: "07:00",
      newsBriefingCatchupWindowMin: 5,
      newsSource: async () => ({
        ok: true,
        label: "Top stories — Nigeria",
        headlines: [{ title: "Rail line opens", source: "The Guardian" }],
      }),
      now: () => clock,
    });
    const first = await scheduler.tick();
    assert.equal(first.newsBriefing.sent, true);
    const briefing = sent.find((entry) => entry.metadata?.kind === "news");
    assert.ok(briefing, "the briefing was sent");
    assert.match(briefing.text, /Top stories — Nigeria/);
    assert.match(briefing.text, /1\. Rail line opens — The Guardian/);

    await scheduler.tick();
    assert.equal(sent.filter((entry) => entry.metadata?.kind === "news").length, 1, "once per day");
  });
});

test("the news briefing is skipped when the source has nothing, and stays off when turned off", async () => {
  await withDb(async (db) => {
    let clock = ms("2027-04-03 07:00");
    const sent = [];
    const scheduler = createScheduler({
      db,
      sendText: async (text, metadata) => sent.push({ text, metadata }),
      provider: silentProvider(""),
      timezone: ZONE,
      morning: "23:59",
      evening: "23:58",
      checkinCatchupWindowMin: 1,
      newsBriefingAt: "07:00",
      newsBriefingCatchupWindowMin: 5,
      newsSource: async () => ({ ok: false, code: "NO_RESULTS" }),
      now: () => clock,
    });
    const result = await scheduler.tick();
    assert.equal(result.newsBriefing.sent, false);
    assert.equal(sent.filter((entry) => entry.metadata?.kind === "news").length, 0);

    db.prepare("INSERT INTO state(key, value) VALUES ('setting.schedule.news_briefing', 'off')").run();
    clock = ms("2027-04-04 07:00");
    let asked = 0;
    const offScheduler = createScheduler({
      db,
      sendText: async () => {},
      provider: silentProvider(""),
      timezone: ZONE,
      morning: "23:59",
      evening: "23:58",
      checkinCatchupWindowMin: 1,
      newsBriefingAt: "07:00",
      newsSource: async () => {
        asked += 1;
        return { ok: true, label: "x", headlines: [{ title: "y" }] };
      },
      now: () => clock,
    });
    const off = await offScheduler.tick();
    assert.equal(off.newsBriefing.sent, false);
    assert.equal(asked, 0, "an off briefing does not even call the source");
  });
});
