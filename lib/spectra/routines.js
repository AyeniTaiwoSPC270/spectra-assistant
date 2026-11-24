import { z } from "zod";
import { AUTONOMY_LEVELS, createRun, resolveBudgets } from "./runs.js";

/**
 * Routines: a fixed plan the owner taught her, replayed with the same runner and the
 * same gates as a goal.
 *
 * Creation is deliberately two-step. The model can propose a routine, but it lands as
 * `pending`; only the owner's `/approve routine <id>` (or the dashboard) makes it
 * active. A schedule can never be created by a web page, an email or a watcher.
 */

const stepSchema = z
  .object({
    title: z.string().trim().min(1).max(120),
    instruction: z.string().trim().min(1).max(1200),
  })
  .strict();

const triggerSchema = z
  .object({
    kind: z.literal("weekly"),
    day: z.number().int().min(0).max(6),
    time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  })
  .strict();

const routineSchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    phrase: z.string().trim().max(200).optional(),
    trigger: triggerSchema.optional(),
    steps: z.array(stepSchema).min(1).max(20),
    autonomy: z.enum(["observe", "draft", "act_with_approval"]).optional(),
  })
  .strict();

function audit(db, now, actor, event, detail) {
  try {
    db.prepare("INSERT INTO audit_log(ts, actor, event, detail) VALUES (?, ?, ?, ?)").run(
      Number(now),
      actor,
      event,
      JSON.stringify(detail),
    );
  } catch {
    // The routine row is the durable record.
  }
}

function parseSteps(row) {
  try {
    const parsed = JSON.parse(row.steps_json);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function parseTrigger(row) {
  try {
    return row.trigger_json ? JSON.parse(row.trigger_json) : null;
  } catch {
    return null;
  }
}

export function routineRow(row) {
  return row ? { ...row, steps: parseSteps(row), trigger: parseTrigger(row) } : null;
}

export function createRoutine(db, args, now = Date.now()) {
  let input;
  try {
    input = routineSchema.parse(args || {});
  } catch {
    return { ok: false, code: "INVALID_ROUTINE", message: "A routine needs a name and one or more steps." };
  }
  if (input.autonomy && !AUTONOMY_LEVELS.includes(input.autonomy)) {
    return { ok: false, code: "AUTONOMY_INVALID" };
  }
  const ts = Number(now);
  const inserted = db
    .prepare(
      `INSERT INTO routines(name, phrase, trigger_kind, trigger_json, steps_json, autonomy, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
    )
    .run(
      input.name,
      input.phrase || null,
      input.trigger ? "weekly" : "manual",
      input.trigger ? JSON.stringify(input.trigger) : null,
      JSON.stringify(input.steps),
      input.autonomy || "act_with_approval",
      ts,
      ts,
    );
  const id = Number(inserted.lastInsertRowid);
  audit(db, ts, "owner", "routine_proposed", { id, steps: input.steps.length, trigger: input.trigger?.kind || "manual" });
  return {
    ok: true,
    id,
    status: "pending",
    confirmation: `Routine #${id} "${input.name}" is written down but not active. Say /approve routine ${id} to keep it, or /reject routine ${id} to discard it.`,
  };
}

export function approveRoutine(db, id, now = Date.now(), via = "owner") {
  const ts = Number(now);
  const result = db
    .prepare("UPDATE routines SET status = 'active', updated_at = ? WHERE id = ? AND status = 'pending'")
    .run(ts, Number(id));
  if (result.changes !== 1) return { ok: false, code: "ROUTINE_NOT_PENDING" };
  audit(db, ts, via, "routine_activated", { id: Number(id) });
  return { ok: true, id: Number(id), routine: routineRow(db.prepare("SELECT * FROM routines WHERE id = ?").get(Number(id))) };
}

export function rejectRoutine(db, id, now = Date.now(), via = "owner") {
  const ts = Number(now);
  const result = db.prepare("DELETE FROM routines WHERE id = ? AND status = 'pending'").run(Number(id));
  if (result.changes !== 1) return { ok: false, code: "ROUTINE_NOT_PENDING" };
  audit(db, ts, via, "routine_rejected", { id: Number(id) });
  return { ok: true, id: Number(id) };
}

export function listRoutines(db, { status = null } = {}) {
  const rows = status
    ? db.prepare("SELECT * FROM routines WHERE status = ? ORDER BY id").all(status)
    : db.prepare("SELECT * FROM routines ORDER BY id").all();
  return rows.map(routineRow);
}

export function deleteRoutine(db, id, now = Date.now()) {
  const ts = Number(now);
  const result = db.prepare("DELETE FROM routines WHERE id = ?").run(Number(id));
  if (result.changes !== 1) return { ok: false, code: "ROUTINE_UNKNOWN" };
  audit(db, ts, "owner", "routine_deleted", { id: Number(id) });
  return { ok: true, id: Number(id) };
}

/** Start a routine as a normal run with a fixed plan. */
export function runRoutine(db, id, { now = Date.now(), budgets = null, env = process.env } = {}) {
  if (env.SPECTRA_AUTONOMY_KILL === "1" || env.SPECTRA_AUTONOMY_KILL === "true")
    return { ok: false, code: "AUTONOMY_OFF", message: "Long-running work is switched off right now, so the routine did not start." };
  const row = db.prepare("SELECT * FROM routines WHERE id = ?").get(Number(id));
  if (!row) return { ok: false, code: "ROUTINE_UNKNOWN", message: `There is no routine #${id}.` };
  if (row.status !== "active") return { ok: false, code: "ROUTINE_NOT_ACTIVE", message: `Routine #${id} is not active yet.` };
  const steps = parseSteps(row);
  if (!steps.length) return { ok: false, code: "ROUTINE_EMPTY" };
  const created = createRun(db, {
    goal: `Routine: ${row.name}`,
    autonomy: row.autonomy,
    origin: "routine",
    budgets: budgets || resolveBudgets(env),
    now,
  });
  if (!created.ok) return created;
  const ts = Number(now);
  db.transaction(() => {
    const insert = db.prepare(
      "INSERT INTO run_steps(run_id, seq, title, instruction, status) VALUES (?, ?, ?, ?, 'pending')",
    );
    steps.forEach((step, index) => insert.run(created.id, index + 1, step.title, step.instruction));
    db.prepare("UPDATE runs SET routine_id = ?, plan_summary = ? WHERE id = ?").run(
      Number(id),
      `Fixed routine: ${row.name}`,
      created.id,
    );
    db.prepare("UPDATE routines SET run_count = run_count + 1, updated_at = ? WHERE id = ?").run(ts, Number(id));
  })();
  audit(db, ts, "owner", "routine_run_started", { id: Number(id), run: created.id });
  return { ok: true, id: created.id, routineId: Number(id), steps: steps.length };
}

export function recordRoutineOutcome(db, runId, succeeded, now = Date.now()) {
  const row = db.prepare("SELECT routine_id FROM runs WHERE id = ?").get(Number(runId));
  if (!row?.routine_id) return false;
  db.prepare(
    `UPDATE routines SET success_count = success_count + ?, failure_count = failure_count + ?, updated_at = ? WHERE id = ?`,
  ).run(succeeded ? 1 : 0, succeeded ? 0 : 1, Number(now), row.routine_id);
  return true;
}

const WEEKDAY = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** Active routines whose weekly slot has arrived, at most once per local day. */
export function dueRoutines(db, now = Date.now(), timezone = "Africa/Lagos", catchupMin = 180) {
  const date = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(
    new Date(Number(now)),
  );
  const weekday = WEEKDAY[new Intl.DateTimeFormat("en-GB", { timeZone: timezone, weekday: "short" }).format(new Date(Number(now)))];
  const time = new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(Number(now)));
  const [hour, minute] = time.split(":").map(Number);
  const current = hour * 60 + minute;
  const due = [];
  for (const row of db.prepare("SELECT * FROM routines WHERE status = 'active' AND trigger_kind = 'weekly'").all()) {
    const trigger = parseTrigger(row);
    if (!trigger || Number(trigger.day) !== weekday) continue;
    const [dueHour, dueMinute] = String(trigger.time).split(":").map(Number);
    const slot = dueHour * 60 + dueMinute;
    if (current < slot || current - slot > Math.max(0, Number(catchupMin) || 0)) continue;
    const key = `routine:ran:${row.id}:${date}`;
    if (db.prepare("SELECT key FROM state WHERE key = ?").get(key)) continue;
    db.prepare("INSERT OR REPLACE INTO state(key, value) VALUES (?, ?)").run(key, JSON.stringify({ ts: Number(now) }));
    due.push(routineRow(row));
  }
  return due;
}

/** Start every weekly routine whose slot has arrived. Called from the scheduler tick. */
export function tickDueRoutines({ db, env = process.env, now = Date.now, timezone = env.TIMEZONE || "Africa/Lagos", manager = null } = {}) {
  const started = [];
  for (const routine of dueRoutines(db, now(), timezone, Number(env.SPECTRA_ROUTINE_CATCHUP_MIN) || 180)) {
    const run = runRoutine(db, routine.id, { now: now(), env });
    if (run.ok) started.push(run.id);
  }
  if (started.length && typeof manager?.tick === "function") void Promise.resolve(manager.tick()).catch(() => {});
  return { started };
}

export function createRoutineTools({ db, env = process.env, now = Date.now, manager = null } = {}) {
  if (!db) throw new TypeError("Routine tools require a database");
  const definitions = [
    {
      type: "function",
      function: {
        name: "create_routine",
        description:
          "Propose a repeatable routine the owner described — a fixed list of steps, optionally every week on a day and time. It is saved as pending and does nothing until he approves it with /approve routine <id>. Use his words for the steps; never add actions he did not ask for. Side effects still go through the normal approvals.",
        parameters: {
          type: "object",
          properties: {
            name: { type: "string" },
            phrase: { type: "string", description: "How he refers to it, if he named it." },
            trigger: {
              type: "object",
              properties: {
                kind: { type: "string", const: "weekly" },
                day: { type: "number", description: "0 Sunday through 6 Saturday." },
                time: { type: "string", description: "Local time HH:MM." },
              },
              required: ["kind", "day", "time"],
              additionalProperties: false,
            },
            steps: {
              type: "array",
              items: {
                type: "object",
                properties: { title: { type: "string" }, instruction: { type: "string" } },
                required: ["title", "instruction"],
                additionalProperties: false,
              },
            },
            autonomy: { type: "string", enum: ["observe", "draft", "act_with_approval"] },
          },
          required: ["name", "steps"],
          additionalProperties: false,
        },
      },
    },
    {
      type: "function",
      function: {
        name: "list_routines",
        description: "Routines the owner has proposed or approved, with their schedule and reliability.",
        parameters: { type: "object", properties: {}, additionalProperties: false },
      },
    },
    {
      type: "function",
      function: {
        name: "run_routine",
        description: "Start an approved routine now as a goal run with its fixed steps and normal budgets.",
        parameters: {
          type: "object",
          properties: { id: { type: "number" } },
          required: ["id"],
          additionalProperties: false,
        },
      },
    },
    {
      type: "function",
      function: {
        name: "delete_routine",
        description: "Delete a routine for good. Only when the owner asked to stop it.",
        parameters: {
          type: "object",
          properties: { id: { type: "number" } },
          required: ["id"],
          additionalProperties: false,
        },
      },
    },
  ];

  const handlers = {
    create_routine: (args) => createRoutine(db, args, now()),
    list_routines: () => ({ ok: true, routines: listRoutines(db) }),
    run_routine: (args) => {
      const result = runRoutine(db, Number(args?.id), { now: now(), env });
      if (result.ok && typeof manager?.tick === "function") void Promise.resolve(manager.tick()).catch(() => {});
      return result;
    },
    delete_routine: (args) => deleteRoutine(db, Number(args?.id), now()),
  };

  return {
    toolDefinitions: definitions,
    handles: (name) => Object.prototype.hasOwnProperty.call(handlers, name),
    execute(name, args) {
      try {
        return handlers[name](args);
      } catch (error) {
        if (error instanceof z.ZodError) return { ok: false, code: "INVALID_ROUTINE", message: "Those routine details were not valid." };
        throw error;
      }
    },
  };
}
