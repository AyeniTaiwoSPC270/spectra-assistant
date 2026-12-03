import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import dayjs from "dayjs";
import utc from "dayjs/plugin/utc.js";
import timezonePlugin from "dayjs/plugin/timezone.js";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createBrief, normaliseMuteKey } from "../lib/spectra/brief.js";
import { createProactivity } from "../lib/spectra/proactivity.js";
import { createSpectraApi } from "../lib/spectra/api/server.js";
import { createPairingCode } from "../lib/spectra/devices.js";

dayjs.extend(utc);
dayjs.extend(timezonePlugin);
const TZ = "Africa/Lagos";
const at = (value) => dayjs.tz(value, TZ).valueOf();
const NOW = at("2026-12-04 07:45");

async function withDb(run) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-brief-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  try {
    await run(db, dir);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

function seed(db) {
  const run = (goal, state, updated, reason = null) =>
    db.prepare("INSERT INTO runs(goal, origin, autonomy, state, budget_json, created_at, updated_at, deadline_at, failure_reason) VALUES (?, 'goal', 'act_with_approval', ?, '{}', ?, ?, ?, ?)").run(goal, state, updated, updated, updated + 1_800_000, reason).lastInsertRowid;
  const done = run("Compare three suppliers", "done", at("2026-12-04 03:10"));
  const failed = run("Book the venue", "failed", at("2026-12-04 05:00"), "MAX_MINUTES");
  run("A task from last week", "done", at("2026-11-27 10:00"));
  const waiting = run("Plan the trip", "waiting_approval", at("2026-12-04 01:00"));
  db.prepare("INSERT INTO reminders(text, due_at, created_at) VALUES ('Call Ada', ?, ?)").run(at("2026-12-04 14:00"), NOW - 1000);
  db.prepare("INSERT INTO goals(title, created_at) VALUES ('Finish the report', ?)").run(NOW - 5000);
  db.prepare("INSERT INTO events(title, starts_at, created_at) VALUES ('Team standup', ?, ?)").run(at("2026-12-04 09:00"), NOW - 1000);
  return { done, failed, waiting };
}

const inbox = (messages) => async () => ({ ok: true, messages });
const mail = (id, from, address, subject, when) => ({ id: `INBOX:${id}`, from, address, subject, date: dayjs.tz(when, TZ).toISOString() });

test("the brief gathers overnight work, today, the inbox and what waits, each with a reason", async () => {
  await withDb(async (db) => {
    const ids = seed(db);
    const brief = createBrief({
      db,
      timezone: TZ,
      now: () => NOW,
      readInbox: inbox([
        mail(2, "Ada Obi", "ada@example.com", "Invoice 22: can you confirm?", "2026-12-03 18:10"),
        mail(1, "Shop", "news@shop.example", "Weekend sale", "2026-12-02 09:00"),
      ]),
      readCalendar: async () => ({ ok: true, events: [{ title: "Dentist", start: new Date(at("2026-12-04 11:30")).toISOString(), location: "Yaba" }, { title: "Next week", start: new Date(at("2026-12-10 11:30")).toISOString() }] }),
    });
    const out = await brief.compose();
    const by = Object.fromEntries(out.sections.map((s) => [s.id, s.items]));
    assert.deepEqual(by.overnight.map((i) => i.text.split(":")[0]), [`Task #${ids.failed} failed`, `Task #${ids.done} finished`], "only what changed in the last 16 hours, newest first");
    assert.match(by.overnight[0].why, /MAX_MINUTES/);
    assert.deepEqual(by.calendar.map((i) => i.text), ["11:30 Dentist at Yaba"], "only today, and Google's own events when connected");
    assert.equal(by.calendar[0].why, "it is on your Google Calendar today");
    assert.equal(by.inbox.length, 1, "mail older than a day is left out");
    assert.match(by.inbox[0].why, /needs an answer/, "a question in the subject is flagged, and said");
    assert.equal(by.inbox[0].mute, "from:ada@example.com");
    assert.ok(by.followup.some((i) => i.text.includes("waiting for your go-ahead") && i.text.includes(`#${ids.waiting}`)));
    assert.ok(by.followup.some((i) => i.text === "14:00 Call Ada"));
    assert.ok(by.followup.some((i) => i.text === "Open goal: Finish the report"));
    assert.ok(out.text.startsWith("Good morning."));
    assert.ok(out.text.length <= 1900);
    assert.deepEqual(out.notes, []);
  });
});

test("without Google it falls back to the calendar she keeps and says so; a dead mailbox is said too", async () => {
  await withDb(async (db) => {
    seed(db);
    const brief = createBrief({ db, timezone: TZ, now: () => NOW, readCalendar: async () => ({ ok: false }), readInbox: async () => ({ ok: false }) });
    const out = await brief.compose();
    assert.deepEqual(out.sections.find((s) => s.id === "calendar").items.map((i) => i.text), ["09:00 Team standup"]);
    assert.equal(out.sections.find((s) => s.id === "calendar").items[0].why, "it is on your calendar today");
    assert.deepEqual(out.notes, ["Google Calendar is not connected, so this is the calendar I keep myself.", "I could not read the mailbox just now."]);
  });
});

test("a quiet day says so, and nothing is invented", async () => {
  await withDb(async (db) => {
    const out = await createBrief({ db, timezone: TZ, now: () => NOW }).compose();
    assert.deepEqual(out.sections, []);
    assert.equal(out.text, "Good morning. Nothing needs you and nothing ran overnight. A clear day.");
  });
});

test("a muted sender, event or task stays out of the brief, and can be brought back", async () => {
  await withDb(async (db) => {
    const ids = seed(db);
    const brief = createBrief({
      db,
      timezone: TZ,
      now: () => NOW,
      readInbox: inbox([mail(2, "Ada Obi", "Ada@Example.com", "Hello", "2026-12-03 18:10")]),
      readCalendar: async () => ({ ok: false }),
    });
    assert.equal(brief.mute("from:ada@example.com"), "from:ada@example.com");
    assert.equal(brief.mute("event:Team standup"), "event:team standup");
    assert.equal(brief.mute(`task:${ids.done}`), `task:${ids.done}`);
    const out = await brief.compose();
    const ids2 = out.sections.map((s) => s.id);
    assert.ok(!ids2.includes("inbox") && !ids2.includes("calendar"), "emptied sections disappear");
    assert.ok(!out.text.includes("Compare three suppliers"));
    assert.ok(out.text.includes("Book the venue"), "what is not muted stays");
    assert.deepEqual(brief.unmute("from:ada@example.com"), "from:ada@example.com");
    assert.ok((await brief.compose()).sections.some((s) => s.id === "inbox"));
    assert.equal(brief.mute("nonsense"), null);
    assert.deepEqual(brief.muted().sort(), [`task:${ids.done}`, "event:team standup"].sort());
  });
});

test("mute keys are only sender, event or task, in lower case", () => {
  assert.equal(normaliseMuteKey(" FROM:Ada@X.com "), "from:ada@x.com");
  for (const bad of ["", "x", "from:", "url:http://a", "from: spaced", null, undefined]) assert.equal(normaliseMuteKey(bad), null, String(bad));
});

test("a long brief is trimmed to six items a section and under the notice limit", async () => {
  await withDb(async (db) => {
    for (let i = 0; i < 12; i += 1)
      db.prepare("INSERT INTO runs(goal, origin, autonomy, state, budget_json, created_at, updated_at, deadline_at) VALUES (?, 'goal', 'act_with_approval', 'done', '{}', ?, ?, ?)").run("A long task title ".repeat(8), NOW - 60_000, NOW - 60_000, NOW);
    const out = await createBrief({ db, timezone: TZ, now: () => NOW }).compose();
    assert.equal(out.text.split("\n").filter((l) => l.startsWith("· Task")).length, 6);
    assert.match(out.text, /· and 6 more/);
    assert.ok(out.text.length <= 1900);
  });
});

test("the morning job sends the composed brief once, from the set time, and never before it", async () => {
  await withDb(async (db) => {
    seed(db);
    const sent = [];
    const brief = createBrief({ db, timezone: TZ, now: () => NOW, readCalendar: async () => ({ ok: false }) });
    const make = (now) =>
      createProactivity({ db, env: { SPECTRA_MORNING_BRIEF: "07:30", TIMEZONE: TZ }, timezone: TZ, now: () => now, notify: async (text, meta) => (sent.push({ text, meta }), { sent: true }), brief });
    assert.equal((await make(at("2026-12-04 07:00")).morning()).sent, false, "not before 07:30");
    assert.equal((await make(NOW).morning()).sent, true);
    assert.equal((await make(NOW + 60_000).morning()).sent, false, "one a day");
    assert.equal(sent.length, 1);
    assert.equal(sent[0].meta.kind, "morning_brief");
    assert.ok(sent[0].text.includes("Waiting on you") && sent[0].text.includes("(it finished at 03:10)"));
    assert.ok(db.prepare("SELECT value FROM state WHERE key = 'brief:last'").get(), "what he was told is kept for the app");
  });
});

test("a failing brief falls back to the plain one rather than sending nothing", async () => {
  await withDb(async (db) => {
    const sent = [];
    const broken = { compose: async () => { throw new Error("boom"); }, remember() {} };
    const p = createProactivity({ db, env: { SPECTRA_MORNING_BRIEF: "07:30", TIMEZONE: TZ }, timezone: TZ, now: () => NOW, notify: async (text) => (sent.push(text), { sent: true }), brief: broken });
    assert.equal((await p.morning()).sent, true);
    assert.match(sent[0], /^Morning\. What is already on today:/);
  });
});

test("the app can preview the brief and mute or unmute a source, with the phone's token only", async () => {
  await withDb(async (db, dir) => {
    seed(db);
    const brief = createBrief({ db, timezone: TZ, now: () => NOW, readCalendar: async () => ({ ok: false }) });
    const api = createSpectraApi({ db, runtime: { events: new EventEmitter() }, env: { SPECTRA_WEB_NO_AUTH: "true", SPECTRA_WEB_ORIGIN: "http://localhost:5173" }, secureCookie: false, docsRoot: path.join(dir, "docs"), audioRoot: path.join(dir, "audio"), brief });
    const server = await api.listen(0, "127.0.0.1");
    const base = `http://127.0.0.1:${server.address().port}`;
    try {
      const paired = await (await fetch(`${base}/api/pair`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: createPairingCode(db).code, name: "Pixel" }) })).json();
      const auth = { authorization: `Bearer ${paired.token}`, "content-type": "application/json" };
      const preview = await (await fetch(`${base}/api/app/brief`, { headers: auth })).json();
      assert.ok(preview.sections.length >= 3);
      assert.deepEqual(preview.muted, []);
      const post = (action, key, headers = auth) => fetch(`${base}/api/app/brief/${action}`, { method: "POST", headers, body: JSON.stringify({ key }) });
      const muted = await post("mute", "event:team standup");
      assert.equal(muted.status, 200);
      assert.deepEqual((await muted.json()).muted, ["event:team standup"]);
      assert.equal((await post("mute", "garbage")).status, 400);
      assert.equal((await post("mute", "event:x", { "content-type": "application/json" })).status, 403, "no token and no CSRF header");
      assert.deepEqual((await (await post("unmute", "event:team standup")).json()).muted, []);
    } finally {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
