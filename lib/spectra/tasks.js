import dayjs from "dayjs";
import customParseFormat from "dayjs/plugin/customParseFormat.js";
import utc from "dayjs/plugin/utc.js";
import timezonePlugin from "dayjs/plugin/timezone.js";

dayjs.extend(customParseFormat);
dayjs.extend(utc);
dayjs.extend(timezonePlugin);

/**
 * Work she does on a clock instead of in a conversation.
 *
 * Three shapes of timing are the same job with a different next-run rule: a time of
 * day (daily or on named weekdays), a plain interval, or one run at a moment he named.
 * The rule travels as JSON so it can be re-armed after a reboot and read back to him
 * in words, without a cron parser in the middle.
 */

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const LOCAL_DATE_TIME = /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/;
const OUTCOMES = new Set(["owner", "chat", "silent"]);
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function describeDateTime(rule, timezone) {
  const at = dayjs.tz(rule.when, "YYYY-MM-DDTHH:mm", timezone);
  return `${at.format("dddd, D MMMM")} at ${at.format("HH:mm")}`;
}

/** When this rule should next fire, strictly after `after`. */
export function nextRunAt(rule, after, timezone) {
  const kind = rule?.kind;
  if (kind === "interval") {
    const minutes = Math.max(1, Number(rule.minutes) || 0);
    return after + minutes * 60_000;
  }
  if (kind === "once") {
    if (!LOCAL_DATE_TIME.test(String(rule.when || ""))) throw new Error("Invalid task time");
    const at = dayjs.tz(rule.when, "YYYY-MM-DDTHH:mm", timezone);
    if (!at.isValid()) throw new Error("Invalid task time");
    return at.valueOf();
  }
  if (kind === "daily" || kind === "weekly") {
    if (!HHMM.test(String(rule.at || ""))) throw new Error("Invalid task time");
    const days =
      kind === "weekly" ? (Array.isArray(rule.days) && rule.days.length ? rule.days : [1]).filter((day) => Number.isInteger(day) && day >= 0 && day <= 6) : null;
    if (kind === "weekly" && !days.length) throw new Error("A weekly task needs at least one weekday");
    const local = dayjs(after).tz(timezone);
    for (let offset = 0; offset <= 8; offset += 1) {
      const day = local.add(offset, "day");
      const candidate = dayjs.tz(`${day.format("YYYY-MM-DD")} ${rule.at}`, "YYYY-MM-DD HH:mm", timezone);
      if (!candidate.isValid()) throw new Error("Invalid task time");
      if (candidate.valueOf() <= after) continue;
      if (days && !days.includes(candidate.day())) continue;
      return candidate.valueOf();
    }
    throw new Error("No next run within a week");
  }
  throw new Error("Unknown task timing");
}

export function describeRule(rule, timezone) {
  if (rule?.kind === "interval") {
    const minutes = Math.max(1, Number(rule.minutes) || 0);
    return minutes === 1 ? "Every minute" : minutes % 60 === 0 ? `Every ${minutes / 60} hour${minutes === 60 ? "" : "s"}` : `Every ${minutes} minutes`;
  }
  if (rule?.kind === "once") return `Once on ${describeDateTime(rule, timezone)}`;
  if (rule?.kind === "daily") return `Every day at ${rule.at}`;
  if (rule?.kind === "weekly") {
    const days = (rule.days?.length ? rule.days : [1]).slice().sort((a, b) => a - b);
    return `Every ${days.map((day) => DAY_NAMES[day]).join(", ")} at ${rule.at}`;
  }
  return "No timing";
}

function parseJson(value) {
  if (!value) return null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function progressOf(task) {
  const parsed = parseJson(task?.progress);
  return {
    steps: Array.isArray(parsed?.steps) ? parsed.steps : [],
    output: typeof parsed?.output === "string" ? parsed.output : "",
    pending: parsed?.pending && typeof parsed.pending === "object" ? parsed.pending : null,
  };
}

function clamp(value, min, max, fallback) {
  const parsed = Number.parseInt(value ?? "", 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function writeProgress(db, id, progress, timestamp) {
  db.prepare("UPDATE tasks SET progress = ?, updated_at = ? WHERE id = ?").run(JSON.stringify(progress), timestamp, id);
}

function audit(db, timestamp, event, detail) {
  db.prepare("INSERT INTO audit_log(ts, actor, event, detail) VALUES (?, 'system', ?, ?)").run(timestamp, event, JSON.stringify(detail));
}

/** Long messages are split rather than cut: the end of a result is usually the point. */
export function splitForChat(text, limit = 3500) {
  const body = String(text || "").trim();
  if (!body) return [];
  const parts = [];
  let rest = body;
  while (rest.length > limit) {
    const cut = rest.lastIndexOf("\n", limit);
    const end = cut > limit / 2 ? cut : limit;
    parts.push(rest.slice(0, end).trim());
    rest = rest.slice(end).trim();
  }
  if (rest) parts.push(rest);
  return parts;
}

export function createTask(db, input, now = Date.now(), timezone = "Africa/Lagos") {
  const title = String(input?.title || "").trim();
  const instruction = String(input?.instruction || "").trim();
  if (!title || !instruction) return { ok: false, code: "TASK_INCOMPLETE", message: "A task needs a title and what to do." };
  const rule = input?.rule;
  let firstRun;
  try {
    firstRun = nextRunAt(rule, Number(now) - 1, timezone);
  } catch (error) {
    return { ok: false, code: "TASK_TIME_INVALID", message: error.message };
  }
  const output = OUTCOMES.has(input?.output) ? input.output : "owner";
  if (output === "chat" && !input?.target_jid)
    return { ok: false, code: "TASK_TARGET_REQUIRED", message: "Posting to a chat needs a chat I am allowed to send to." };
  // The same job, planned twice, used to run twice and report twice. A live task with
  // the same title and the same first run is the same job.
  const existing = db
    .prepare(
      `SELECT id, next_run_at FROM tasks
       WHERE status IN ('active', 'paused') AND lower(trim(title)) = lower(trim(?)) AND abs(next_run_at - ?) <= 120000
       ORDER BY id LIMIT 1`,
    )
    .get(title, firstRun);
  if (existing) return { ok: true, id: existing.id, next_run_at: existing.next_run_at, duplicate: true };
  const timestamp = Number(now);
  const result = db
    .prepare(
      `INSERT INTO tasks(title, instruction, rule, output, target_jid, target_label, ask_first, max_minutes, max_steps,
        status, next_run_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`,
    )
    .run(
      title.slice(0, 200),
      instruction.slice(0, 4000),
      JSON.stringify(rule),
      output,
      output === "chat" ? input.target_jid : null,
      output === "chat" ? (input.target_label || null) : null,
      input?.ask_first ? 1 : 0,
      clamp(input?.max_minutes, 1, 720, 60),
      // Twelve steps was a research plan cut off halfway. The ceiling stays, but it is
      // high enough for a real job, and the clock is still the stricter limit.
      clamp(input?.max_steps, 1, 60, 24),
      firstRun,
      timestamp,
      timestamp,
    );
  return { ok: true, id: Number(result.lastInsertRowid), next_run_at: firstRun };
}

export function listTaskRows(db, { includeClosed = false, finishedSince = 0 } = {}) {
  const rows = includeClosed
    ? db.prepare("SELECT * FROM tasks ORDER BY status = 'active' DESC, next_run_at, id").all()
    : db.prepare("SELECT * FROM tasks WHERE status IN ('active', 'paused') ORDER BY next_run_at, id").all();
  // A once-off that has already run disappears from her list, which is how she ends up
  // unable to answer what happened to it. The ones that finished recently come back too.
  if (!includeClosed && finishedSince > 0) {
    rows.push(
      ...db
        .prepare("SELECT * FROM tasks WHERE status = 'done' AND last_run_at >= ? ORDER BY last_run_at DESC")
        .all(finishedSince),
    );
  }
  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    rule: parseJson(row.rule) || { kind: "unknown" },
    output: row.output,
    target_label: row.target_label,
    ask_first: Boolean(row.ask_first),
    status: row.status,
    next_run_at: row.next_run_at,
    last_run_at: row.last_run_at,
    run_count: row.run_count,
    progress: progressOf(row),
    // How the last attempt actually ended, so a finished job can be talked about.
    last_status: db.prepare("SELECT status FROM task_runs WHERE task_id = ? ORDER BY id DESC LIMIT 1").get(row.id)?.status || null,
  }));
}

export function cancelTask(db, id, now = Date.now()) {
  const result = db
    .prepare("UPDATE tasks SET status = 'cancelled', updated_at = ? WHERE id = ? AND status IN ('active', 'paused')")
    .run(Number(now), id);
  return { ok: result.changes === 1, id };
}

export function pauseTask(db, id, now = Date.now()) {
  const result = db.prepare("UPDATE tasks SET status = 'paused', updated_at = ? WHERE id = ? AND status = 'active'").run(Number(now), id);
  return { ok: result.changes === 1, id };
}

export function resumeTask(db, id, now = Date.now(), timezone = "Africa/Lagos") {
  const row = db.prepare("SELECT * FROM tasks WHERE id = ?").get(id);
  if (!row || row.status !== "paused") return { ok: false, id };
  const next = Math.max(nextRunAt(parseJson(row.rule) || {}, Number(now) - 1, timezone), Number(now));
  db.prepare("UPDATE tasks SET status = 'active', next_run_at = ?, updated_at = ? WHERE id = ?").run(next, Number(now), id);
  return { ok: true, id, next_run_at: next };
}

/** Make a task due now, which is how "do it again" and "run it now" work. */
export function runTaskNow(db, id, now = Date.now()) {
  const result = db.prepare("UPDATE tasks SET next_run_at = ?, updated_at = ? WHERE id = ? AND status IN ('active', 'paused')").run(
    Number(now),
    Number(now),
    id,
  );
  if (result.changes) db.prepare("UPDATE tasks SET status = 'active' WHERE id = ?").run(id);
  return { ok: result.changes === 1, id };
}

/** The result he approved, taken out of the queue exactly once. */
export function takePendingResult(db, id, now = Date.now()) {
  const row = db.prepare("SELECT * FROM tasks WHERE id = ?").get(id);
  if (!row) return { ok: false, code: "TASK_UNKNOWN", message: "There is no task with that id." };
  const progress = progressOf(row);
  if (!progress.pending) return { ok: false, code: "NOTHING_TO_SEND", message: "That one has nothing waiting to go out." };
  const pending = progress.pending;
  progress.pending = null;
  writeProgress(db, id, progress, Number(now));
  return { ok: true, id, text: pending.text || "", jid: pending.jid || null, label: pending.label || null, title: row.title };
}

export function createTaskRunner({
  db,
  sendText,
  sendChat = null,
  runStep,
  timezone = process.env.TIMEZONE || "Africa/Lagos",
  env = process.env,
  now = Date.now,
  intervalMs = 30_000,
  log = null,
}) {
  if (!db) throw new TypeError("Task runner requires a database");
  if (typeof runStep !== "function") throw new TypeError("Task runner requires runStep(task)");
  if (typeof sendText !== "function") throw new TypeError("Task runner requires sendText(text, metadata)");

  const milestoneMs = Math.max(1, Number(env.TASK_MILESTONE_MIN) || 25) * 60_000;
  const catchupMs = Math.max(1, Number(env.TASK_CATCHUP_MIN) || 360) * 60_000;
  let timer = null;
  let busy = false;
  let active = null;

  function note(message) {
    if (typeof log === "function") log(message);
  }

  // What a send actually did, so the audit can say "delivered" only when it was.
  async function say(text, metadata) {
    const parts = splitForChat(text);
    for (const part of parts) await sendText(part, metadata);
    return { delivered: parts.length > 0, parts: parts.length };
  }

  // A message that fails to send must not take the run's bookkeeping down with it.
  async function notify(text, metadata) {
    try {
      return await say(text, metadata);
    } catch (error) {
      note(`task message failed: ${error.message}`);
      return { delivered: false };
    }
  }

  function finishRun(runId, status, step, lastNote, error) {
    db.prepare("UPDATE task_runs SET finished_at = ?, status = ?, step = ?, note = ?, error = ? WHERE id = ?").run(
      Number(now()),
      status,
      step,
      lastNote ? String(lastNote).slice(0, 400) : null,
      error ? String(error).slice(0, 200) : null,
      runId,
    );
  }

  /** A run that was cut off by a restart keeps its steps, so the next one continues. */
  function recoverInterrupted() {
    const open = db.prepare("SELECT id, task_id, step FROM task_runs WHERE status = 'running'").all();
    for (const run of open) {
      db.prepare("UPDATE task_runs SET status = 'interrupted', finished_at = ?, note = ? WHERE id = ?").run(
        Number(now()),
        "interrupted by a restart",
        run.id,
      );
    }
    return open.length;
  }

  async function deliver(task, text, { finished = true, steps = 0 } = {}) {
    const body = String(text || "").trim();
    if (!body) return { delivered: false };
    // The output alone reads like she suddenly started talking to herself: no title, no
    // word that a job produced it. Say what finished, then give what it found.
    const headline = finished ? `"${task.title}" is done.` : `"${task.title}" did not finish: it stopped after ${steps} step${steps === 1 ? "" : "s"}.`;
    if (task.ask_first) {
      const progress = progressOf(task);
      progress.pending = { text: body, jid: task.target_jid || null, label: task.target_label || null, asked_at: Number(now()) };
      writeProgress(db, task.id, progress, Number(now()));
      await say(`${headline} Where it should go is your call — tell me to send it and it goes${task.target_label ? ` to ${task.target_label}` : ""}.`, {
        kind: "task_ready",
        id: task.id,
      });
      return { delivered: true, asked: true };
    }
    if (task.output === "silent") return { delivered: false };
    if (task.output === "chat" && task.target_jid && typeof sendChat === "function") {
      // A group gets the result and nothing about her bookkeeping.
      for (const part of splitForChat(body)) await sendChat(task.target_jid, part);
      audit(db, Number(now()), "task_posted", { id: task.id, jid: task.target_jid });
      return { delivered: true };
    }
    const sent = await notify(`${headline}\n\n${body}`, { kind: "task", id: task.id });
    return { delivered: sent.delivered };
  }

  async function runTask(task) {
    const timestamp = Number(now());
    const rule = parseJson(task.rule) || {};
    const previous = db.prepare("SELECT status FROM task_runs WHERE task_id = ? ORDER BY id DESC LIMIT 1").get(task.id);
    // A once-off that stopped at its step ceiling is paused, not finished, so picking it
    // up again continues the work it already did instead of starting over. A repeating
    // job starts each run clean, or its next report would repeat the last one's work.
    const resuming =
      previous?.status === "interrupted" || (previous?.status === "stopped" && rule.kind === "once");
    const carried = progressOf(task);
    const progress = resuming ? carried : { steps: [], output: "", pending: carried.pending };

    if (rule.kind === "once" && !resuming && timestamp - task.next_run_at > catchupMs) {
      db.prepare("UPDATE tasks SET status = 'done', last_run_at = ?, updated_at = ? WHERE id = ?").run(timestamp, timestamp, task.id);
      audit(db, timestamp, "task_missed", { id: task.id, late_by_ms: timestamp - task.next_run_at });
      await say(`"${task.title}" was due while I was offline and it is too late to run it now, so I let it go.`, {
        kind: "task_missed",
        id: task.id,
      });
      return { id: task.id, status: "missed" };
    }

    const runId = Number(db.prepare("INSERT INTO task_runs(task_id, started_at, status) VALUES (?, ?, 'running')").run(task.id, timestamp).lastInsertRowid);
    const deadline = timestamp + clamp(task.max_minutes, 1, 720, 60) * 60_000;
    const maxSteps = clamp(task.max_steps, 1, 60, 24);
    let step = 0;
    let done = false;
    let failure = null;
    let lastNote = "";
    let milestoneAt = timestamp;
    audit(db, timestamp, "task_started", { id: task.id, resumed: resuming, run: runId });

    try {
      while (step < maxSteps) {
        if (Number(now()) >= deadline) break;
        step += 1;
        const result = await runStep({ task, step: progress.steps.length + 1, progress, deadline });
        lastNote = String(result?.note || "").slice(0, 400);
        if (result?.output && String(result.output).trim()) {
          progress.output = [progress.output, String(result.output).trim()].filter(Boolean).join("\n\n");
        }
        progress.steps.push({ n: progress.steps.length + 1, note: lastNote, at: Number(now()) });
        writeProgress(db, task.id, progress, Number(now()));
        db.prepare("UPDATE task_runs SET step = ?, note = ? WHERE id = ?").run(step, lastNote || null, runId);
        if (Number(now()) - milestoneAt >= milestoneMs) {
          milestoneAt = Number(now());
          await say(`Still on "${task.title}" — step ${progress.steps.length}: ${lastNote || "working"}`, {
            kind: "task_progress",
            id: task.id,
          });
        }
        if (result?.done) {
          done = true;
          break;
        }
      }
    } catch (error) {
      failure = error;
    }

    const found = progress.output.trim();
    // Silence is a failure, not a result. The old fallback delivered the literal word
    // "no output" and recorded `delivered: true`, which is how a job that did nothing
    // looked like a job that worked. A silent task is exempt: told to stay quiet, it does.
    const emptyResult = !failure && !found && task.output !== "silent";
    const failed = Boolean(failure) || emptyResult;
    const status = failed ? "failed" : done ? "done" : "stopped";
    finishRun(
      runId,
      status,
      step,
      lastNote,
      failure ? failure.message || "failed" : emptyResult ? "the job produced no result" : null,
    );
    const body = found || lastNote;
    const fresh = db.prepare("SELECT * FROM tasks WHERE id = ?").get(task.id);
    writeProgress(db, task.id, progress, Number(now()));

    let delivery = { delivered: false };
    if (failure) {
      // Recorded from the send itself: the message does go out, and the audit used to
      // claim otherwise because this branch never tracked it.
      delivery = await notify(`"${task.title}" could not finish: ${String(failure.message || "an unknown error").slice(0, 200)}${body ? `\n\nWhat I had so far:\n${body}` : ""}`, {
        kind: "task_failed",
        id: task.id,
      });
    } else if (emptyResult) {
      const count = progress.steps.length;
      delivery = await notify(
        `"${task.title}" failed: it ran ${count} step${count === 1 ? "" : "s"} and produced no result, so nothing was delivered.`,
        { kind: "task_failed", id: task.id },
      );
      audit(db, Number(now()), "task_failed", { id: task.id, reason: "empty_result", steps: count });
    } else if (!body) {
      // Only a silent task reaches here with nothing to send, which is what it asked for.
    } else {
      // A job cut short is a partial answer, and saying so is the difference between a
      // report and a false claim that the work is done.
      try {
        delivery = await deliver(fresh || task, body, { finished: done, steps: progress.steps.length });
      } catch (error) {
        note(`task ${task.id} delivery failed: ${error.message}`);
      }
    }

    const finishedAt = Number(now());
    if (rule.kind === "once") {
      // Only a run that actually finished closes the task. A run cut off by the step or
      // time ceiling is paused so it can be resumed, and so the list does not claim it
      // is done.
      db.prepare("UPDATE tasks SET status = ?, run_count = run_count + 1, last_run_at = ?, updated_at = ? WHERE id = ?").run(
        failed || !done ? "paused" : "done",
        finishedAt,
        finishedAt,
        task.id,
      );
    } else {
      let next;
      try {
        next = nextRunAt(rule, finishedAt, timezone);
      } catch {
        // A rule that can no longer be read still fires again rather than dying quietly.
        next = finishedAt + 60_000;
      }
      // One catch-up, then the clock moves on: a week offline must not replay seven dailies.
      db.prepare("UPDATE tasks SET run_count = run_count + 1, last_run_at = ?, next_run_at = ?, updated_at = ? WHERE id = ?").run(
        finishedAt,
        next,
        finishedAt,
        task.id,
      );
    }
    audit(db, finishedAt, "task_finished", { id: task.id, status, steps: progress.steps.length, delivered: Boolean(delivery.delivered) });
    return { id: task.id, status, steps: progress.steps.length, delivered: Boolean(delivery.delivered) };
  }

  async function tick() {
    if (busy) return { skipped: true };
    busy = true;
    const results = [];
    try {
      const timestamp = Number(now());
      const due = db.prepare("SELECT * FROM tasks WHERE status = 'active' AND next_run_at <= ? ORDER BY next_run_at, id LIMIT 5").all(timestamp);
      for (const task of due) {
        // Deliberately one at a time: this box has one core, and a long job that starves
        // her replies is worse than a job that waits a minute.
        results.push(await runTask(task));
      }
      return { results };
    } finally {
      busy = false;
    }
  }

  function start() {
    if (timer) return;
    recoverInterrupted();
    const loop = () => {
      if (active) return;
      active = tick()
        .catch((error) => note(`task tick failed: ${error.message}`))
        .finally(() => {
          active = null;
        });
    };
    loop();
    timer = setInterval(loop, intervalMs);
  }

  async function stop() {
    if (timer) clearInterval(timer);
    timer = null;
    if (active) await active;
  }

  return { tick, start, stop, recoverInterrupted };
}
