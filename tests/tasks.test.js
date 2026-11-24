import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import dayjs from "dayjs";
import utc from "dayjs/plugin/utc.js";
import timezonePlugin from "dayjs/plugin/timezone.js";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createTask, createTaskRunner, nextRunAt, resumeTask } from "../lib/spectra/tasks.js";
import { createTaskTools } from "../lib/spectra/taskTools.js";

dayjs.extend(utc);
dayjs.extend(timezonePlugin);

const TZ = "Africa/Lagos";
const GROUP = "120363000000000001@g.us";

async function withDb(run) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-tasks-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  try {
    await run(db);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

function at(local) {
  return dayjs.tz(local, "YYYY-MM-DD HH:mm", TZ).valueOf();
}

function harness(db, { step, now, env = {} } = {}) {
  const sent = [];
  const clock = { value: now };
  const runner = createTaskRunner({
    db,
    timezone: TZ,
    env: { TASK_MILESTONE_MIN: "25", TASK_CATCHUP_MIN: "360", ...env },
    now: () => clock.value,
    sendText: async (text, metadata) => sent.push({ text, metadata }),
    sendChat: async (jid, body) => sent.push({ jid, text: body }),
    runStep: step || (async () => ({ note: "looked", output: "found it", done: true })),
  });
  return { runner, sent, clock };
}

test("timing rules land on the next real moment, never the one just passed", () => {
  const base = at("2026-11-18 09:00");
  const show = (ms) => dayjs(ms).tz(TZ).format("YYYY-MM-DD HH:mm");

  assert.equal(show(nextRunAt({ kind: "daily", at: "08:00" }, base, TZ)), "2026-11-19 08:00");
  assert.equal(show(nextRunAt({ kind: "daily", at: "12:00" }, base, TZ)), "2026-11-18 12:00");
  assert.equal(show(nextRunAt({ kind: "interval", minutes: 30 }, base, TZ)), "2026-11-18 09:30");
  assert.equal(show(nextRunAt({ kind: "once", when: "2026-12-01T07:15" }, base, TZ)), "2026-12-01 07:15");

  const weekday = dayjs(base).tz(TZ).day();
  // Still ahead today, so today wins; a time already gone waits for next week.
  const weeklyToday = nextRunAt({ kind: "weekly", at: "19:00", days: [weekday] }, base, TZ);
  assert.equal(show(weeklyToday), "2026-11-18 19:00");
  const weeklyLater = nextRunAt({ kind: "weekly", at: "08:00", days: [weekday] }, base, TZ);
  assert.equal(show(weeklyLater), "2026-11-25 08:00");
  assert.equal(dayjs(weeklyLater).tz(TZ).day(), weekday);
});

test("a task that runs once reports what it found and closes", async () => {
  await withDb(async (db) => {
    const created = createTask(
      db,
      { title: "Price check", instruction: "Look up the price", rule: { kind: "once", when: "2026-11-18T09:30" }, output: "owner" },
      at("2026-11-18 09:00"),
      TZ,
    );
    assert.equal(created.ok, true);
    const { runner, sent, clock } = harness(db, { now: at("2026-11-18 09:31") });
    await runner.tick();

    assert.equal(sent.length, 1);
    assert.equal(sent[0].text, '"Price check" is done.\n\nfound it');
    assert.equal(sent[0].metadata.kind, "task");
    const row = db.prepare("SELECT status, run_count, last_run_at FROM tasks WHERE id = ?").get(created.id);
    assert.equal(row.status, "done");
    assert.equal(row.run_count, 1);
    assert.equal(db.prepare("SELECT status, step FROM task_runs WHERE task_id = ?").get(created.id).status, "done");
    clock.value += 60_000;
    await runner.tick();
    assert.equal(sent.length, 1, "a finished task does not run again");
  });
});

test("a repeating task catches up once, then keeps its clock", async () => {
  await withDb(async (db) => {
    const start = at("2026-11-18 09:00");
    const created = createTask(
      db,
      { title: "Sweep", instruction: "Check the inbox", rule: { kind: "interval", minutes: 60 } },
      start,
      TZ,
    );
    // A week offline: the clock says it is very late.
    db.prepare("UPDATE tasks SET next_run_at = ? WHERE id = ?").run(start - 7 * 86_400_000, created.id);
    const { runner, sent, clock } = harness(db, { now: start });
    await runner.tick();
    assert.equal(sent.length, 1);
    const row = db.prepare("SELECT status, run_count, next_run_at FROM tasks WHERE id = ?").get(created.id);
    assert.equal(row.status, "active");
    assert.equal(row.run_count, 1);
    assert.equal(row.next_run_at, start + 3_600_000);
    clock.value = start + 30_000;
    await runner.tick();
    assert.equal(sent.length, 1, "a catch-up run does not immediately run again");
  });
});

test("a long job that was interrupted wakes up at the step after the last finished one", async () => {
  await withDb(async (db) => {
    const start = at("2026-11-18 09:00");
    const created = createTask(
      db,
      {
        title: "Deep research",
        instruction: "Read everything and write it up",
        rule: { kind: "once", when: "2026-11-18T09:00" },
        max_steps: 6,
      },
      start - 60_000,
      TZ,
    );
    db.prepare("UPDATE tasks SET progress = ?, next_run_at = ? WHERE id = ?").run(
      JSON.stringify({ steps: [{ n: 1, note: "collected the sources", at: start - 30_000 }], output: "first page" }),
      start,
      created.id,
    );
    db.prepare("INSERT INTO task_runs(task_id, started_at, status, step) VALUES (?, ?, 'interrupted', 1)").run(created.id, start - 60_000);

    const steps = [];
    const { runner, sent } = harness(db, {
      now: start,
      step: async ({ step, progress }) => {
        steps.push({ step, seen: progress.steps.length, carried: progress.output });
        return { note: "wrote it up", output: "the writeup", done: true };
      },
    });
    await runner.tick();

    assert.deepEqual(steps, [{ step: 2, seen: 1, carried: "first page" }]);
    assert.equal(sent[0].text, '"Deep research" is done.\n\nfirst page\n\nthe writeup');
    assert.equal(db.prepare("SELECT status FROM tasks WHERE id = ?").get(created.id).status, "done");
  });
});

test("the step and time limits are hard stops, and what it managed is still delivered", async () => {
  await withDb(async (db) => {
    const start = at("2026-11-18 09:00");
    const created = createTask(
      db,
      {
        title: "Never ending",
        instruction: "Keep going",
        rule: { kind: "once", when: "2026-11-18T09:00" },
        max_steps: 3,
        max_minutes: 30,
      },
      start - 60_000,
      TZ,
    );
    db.prepare("UPDATE tasks SET next_run_at = ? WHERE id = ?").run(start, created.id);
    let calls = 0;
    const { runner, sent } = harness(db, {
      now: start,
      step: async () => {
        calls += 1;
        return { note: `step ${calls}`, output: `part ${calls}`, done: false };
      },
    });
    await runner.tick();

    assert.equal(calls, 3);
    // The partial result still arrives, but it no longer pretends the job finished.
    assert.equal(sent[0].text, '"Never ending" did not finish: it stopped after 3 steps.\n\npart 1\n\npart 2\n\npart 3');
    assert.equal(db.prepare("SELECT status FROM task_runs WHERE task_id = ?").get(created.id).status, "stopped");
  });
});

test("a once-off that stopped at its step ceiling is paused, and resuming carries its steps", async () => {
  await withDb(async (db) => {
    const start = at("2026-11-18 09:00");
    const created = createTask(
      db,
      {
        title: "Long read",
        instruction: "Keep reading",
        rule: { kind: "once", when: "2026-11-18T09:00" },
        max_steps: 2,
      },
      start - 60_000,
      TZ,
    );
    db.prepare("UPDATE tasks SET next_run_at = ? WHERE id = ?").run(start, created.id);
    const first = harness(db, {
      now: start,
      step: async () => ({ note: "read", output: "found", done: false }),
    });
    await first.runner.tick();

    // The ceiling was reached, so the job is not done; it waits to be picked up.
    assert.equal(db.prepare("SELECT status FROM tasks WHERE id = ?").get(created.id).status, "paused");
    assert.equal(db.prepare("SELECT status FROM task_runs WHERE task_id = ?").get(created.id).status, "stopped");

    resumeTask(db, created.id, start + 1000, TZ);
    const seen = [];
    const second = harness(db, {
      now: start + 2000,
      step: async ({ step }) => {
        seen.push(step);
        return { note: "read more", output: "more", done: true };
      },
    });
    await second.runner.tick();

    assert.deepEqual(seen, [3], "the resumed run starts after the steps already taken");
    assert.equal(db.prepare("SELECT status FROM tasks WHERE id = ?").get(created.id).status, "done");
  });
});

test("the same job planned twice is kept once", async () => {
  await withDb(async (db) => {
    const start = at("2026-11-18 09:00");
    const input = {
      title: "Lineup",
      instruction: "Check the lineup",
      rule: { kind: "once", when: "2026-11-18T10:00" },
    };
    const first = createTask(db, input, start, TZ);
    const second = createTask(db, { ...input, title: "  lineup " }, start + 1000, TZ);

    assert.equal(second.duplicate, true);
    assert.equal(second.id, first.id);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM tasks").get().n, 1);
  });
});

test("a job that produces nothing is reported as a failure, not as a result", async () => {
  await withDb(async (db) => {
    const start = at("2026-11-18 09:00");
    const created = createTask(
      db,
      { title: "Silent research", instruction: "Look things up", rule: { kind: "once", when: "2026-11-18T09:00" }, max_steps: 3 },
      start - 60_000,
      TZ,
    );
    db.prepare("UPDATE tasks SET next_run_at = ? WHERE id = ?").run(start, created.id);
    const { runner, sent } = harness(db, {
      now: start,
      step: async () => ({ note: "no output", output: "", done: false }),
    });
    await runner.tick();

    assert.equal(sent.length, 1);
    assert.match(sent[0].text, /"Silent research" failed: it ran 3 steps and produced no result, so nothing was delivered\./);
    assert.equal(sent[0].metadata.kind, "task_failed");
    assert.equal(db.prepare("SELECT status FROM task_runs WHERE task_id = ?").get(created.id).status, "failed");
    // A once-off that failed stays resumable instead of closing as though it had worked.
    assert.equal(db.prepare("SELECT status FROM tasks WHERE id = ?").get(created.id).status, "paused");
  });
});

test("a failed run records that its message actually went out", async () => {
  await withDb(async (db) => {
    const start = at("2026-11-18 09:00");
    const created = createTask(
      db,
      { title: "Broken research", instruction: "Look it up", rule: { kind: "once", when: "2026-11-18T09:00" }, max_steps: 2 },
      start - 60_000,
      TZ,
    );
    db.prepare("UPDATE tasks SET next_run_at = ? WHERE id = ?").run(start, created.id);
    const { runner, sent } = harness(db, {
      now: start,
      step: async () => {
        throw new Error("the provider timed out");
      },
    });
    await runner.tick();

    assert.equal(sent.length, 1);
    assert.equal(sent[0].metadata.kind, "task_failed");
    assert.match(sent[0].text, /"Broken research" could not finish: the provider timed out/);
    // The old code sent this message and still audited `delivered: false`.
    const finished = JSON.parse(db.prepare("SELECT detail FROM audit_log WHERE event = 'task_finished'").get().detail);
    assert.equal(finished.status, "failed");
    assert.equal(finished.delivered, true);
  });
});

test("a job that finished is still in her list, with how it ended", async () => {
  await withDb(async (db) => {
    const start = at("2026-11-18 09:00");
    const created = createTask(
      db,
      { title: "Price check", instruction: "Look up the price", rule: { kind: "once", when: "2026-11-18T09:00" } },
      start - 60_000,
      TZ,
    );
    db.prepare("UPDATE tasks SET next_run_at = ? WHERE id = ?").run(start, created.id);
    await harness(db, { now: start }).runner.tick();

    const tools = createTaskTools({ db, timezone: TZ, sendText: async () => {}, now: () => start + 60_000 });
    const listed = await tools.execute("list_tasks", {});
    assert.equal(listed.tasks.length, 1);
    assert.equal(listed.tasks[0].id, created.id);
    assert.equal(listed.tasks[0].status, "done");
    assert.equal(listed.tasks[0].last_run, "done");

    // Older than a day: it has stopped being news.
    const later = createTaskTools({ db, timezone: TZ, sendText: async () => {}, now: () => start + 25 * 60 * 60 * 1000 });
    assert.equal((await later.execute("list_tasks", {})).tasks.length, 0);
  });
});

test("a silent task is allowed to produce nothing", async () => {
  await withDb(async (db) => {
    const start = at("2026-11-18 09:00");
    const created = createTask(
      db,
      { title: "Quiet check", instruction: "Check quietly", rule: { kind: "once", when: "2026-11-18T09:00" }, max_steps: 2, output: "silent" },
      start - 60_000,
      TZ,
    );
    db.prepare("UPDATE tasks SET next_run_at = ? WHERE id = ?").run(start, created.id);
    const { runner, sent } = harness(db, {
      now: start,
      step: async () => ({ note: "nothing to report", output: "", done: true }),
    });
    await runner.tick();

    assert.deepEqual(sent, []);
    assert.equal(db.prepare("SELECT status FROM tasks WHERE id = ?").get(created.id).status, "done");
  });
});

test("ask first holds the result back until he says send, and only once", async () => {
  await withDb(async (db) => {
    const start = at("2026-11-18 09:00");
    db.prepare("INSERT INTO chat_access(jid, label, can_read, can_send, retention_days, updated_at) VALUES (?, ?, 1, 1, 30, ?)").run(
      GROUP,
      "Team group",
      start,
    );
    const created = createTask(
      db,
      {
        title: "Weekly note",
        instruction: "Write the note",
        rule: { kind: "once", when: "2026-11-18T09:00" },
        output: "chat",
        target_jid: GROUP,
        target_label: "Team group",
        ask_first: true,
      },
      start - 60_000,
      TZ,
    );
    db.prepare("UPDATE tasks SET next_run_at = ? WHERE id = ?").run(start, created.id);

    const { runner, sent } = harness(db, { now: start });
    await runner.tick();
    assert.equal(sent.length, 1);
    assert.equal(sent[0].metadata.kind, "task_ready");
    assert.equal(sent[0].jid, undefined, "nothing reached the group");

    const tools = createTaskTools({ db, timezone: TZ, sendText: async () => {}, sendChat: async (jid, body) => sent.push({ jid, text: body }) });
    const delivered = await tools.execute("send_task_result", { id: created.id });
    assert.equal(delivered.ok, true);
    assert.equal(sent[1].jid, GROUP);
    assert.equal(sent[1].text, "found it");

    const again = await tools.execute("send_task_result", { id: created.id });
    assert.equal(again.ok, false);
    assert.equal(again.code, "NOTHING_TO_SEND");
    assert.equal(sent.length, 2);
  });
});

test("a once-off missed while she was offline for days is let go, and he is told", async () => {
  await withDb(async (db) => {
    const start = at("2026-11-18 09:00");
    const created = createTask(
      db,
      { title: "Stale reminder", instruction: "Do it", rule: { kind: "once", when: "2026-11-15T09:00" } },
      start - 4 * 86_400_000,
      TZ,
    );
    const { runner, sent } = harness(db, { now: start });
    await runner.tick();
    assert.equal(sent[0].metadata.kind, "task_missed");
    assert.equal(db.prepare("SELECT status FROM tasks WHERE id = ?").get(created.id).status, "done");
    assert.equal(db.prepare("SELECT COUNT(*) AS c FROM task_runs WHERE task_id = ?").get(created.id).c, 0);
  });
});

test("a silent task keeps its result to itself, and she can pause, resume, cancel and re-run", async () => {
  await withDb(async (db) => {
    const start = at("2026-11-18 09:00");
    const tools = createTaskTools({ db, timezone: TZ, sendText: async () => {}, now: () => start });
    const created = await tools.execute("schedule_task", {
      title: "Quiet watch",
      instruction: "Look, say nothing",
      timing: "interval",
      minutes: 60,
      output: "silent",
      run_now: true,
    });
    assert.equal(created.ok, true);

    const { runner, sent } = harness(db, { now: start });
    await runner.tick();
    assert.equal(sent.length, 0);

    const paused = await tools.execute("manage_task", { id: created.id, action: "pause" });
    assert.equal(paused.ok, true);
    assert.equal(db.prepare("SELECT status FROM tasks WHERE id = ?").get(created.id).status, "paused");

    const resumed = await tools.execute("manage_task", { id: created.id, action: "resume" });
    assert.equal(resumed.ok, true);
    assert.equal(db.prepare("SELECT status FROM tasks WHERE id = ?").get(created.id).status, "active");

    const listed = await tools.execute("list_tasks", {});
    assert.equal(listed.tasks.length, 1);
    assert.match(listed.tasks[0].when, /Every 1 hour/);

    const cancelled = await tools.execute("manage_task", { id: created.id, action: "cancel" });
    assert.equal(cancelled.ok, true);
    assert.equal((await tools.execute("list_tasks", {})).tasks.length, 0);
  });
});
