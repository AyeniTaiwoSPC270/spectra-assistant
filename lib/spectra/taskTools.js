import dayjs from "dayjs";
import utc from "dayjs/plugin/utc.js";
import timezonePlugin from "dayjs/plugin/timezone.js";
import { z } from "zod";
import { runHandler } from "./invalidArgs.js";
import { resolveRecipient } from "./messaging.js";
import { cancelTask, createTask, describeRule, listTaskRows, pauseTask, resumeTask, runTaskNow, splitForChat, takePendingResult } from "./tasks.js";

dayjs.extend(utc);
dayjs.extend(timezonePlugin);

const idSchema = z.number().int().positive();
const nonEmpty = (max = 4000) => z.string().trim().min(1).max(max);

const scheduleSchema = z
  .object({
    title: nonEmpty(120),
    instruction: nonEmpty(4000),
    timing: z.enum(["daily", "weekly", "interval", "once"]),
    at: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
      .optional(),
    days: z.array(z.number().int().min(0).max(6)).min(1).max(7).optional(),
    minutes: z.number().int().min(1).max(10080).optional(),
    when_local: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/)
      .optional(),
    output: z.enum(["owner", "chat", "silent"]).optional(),
    target: nonEmpty(200).optional(),
    ask_first: z.boolean().optional(),
    max_minutes: z.number().int().min(1).max(720).optional(),
    max_steps: z.number().int().min(1).max(60).optional(),
    run_now: z.boolean().optional(),
  })
  .strict();

const manageSchema = z.object({ id: idSchema, action: z.enum(["cancel", "pause", "resume", "run_now"]) }).strict();
const targetSchema = z.object({ id: idSchema }).strict();

const definitions = [
  {
    type: "function",
    function: {
      name: "schedule_task",
      description:
        "Give yourself work to do later or on a repeating clock, and keep it even if the bot restarts. Use for anything he says should happen again ('every morning at 8', 'every 30 minutes', 'check back on Thursday') or that will take many steps ('look into this properly and tell me when you're done'). `instruction` is what you do each time, written so a version of you with no memory of this conversation could carry it out. Timing: daily needs `at`; weekly needs `at` and `days` (0=Sunday); interval needs `minutes`; once needs `when_local`. `output` decides who sees the result: owner (just him, the default), chat (post in `target`, which must be a chat he lets you send to), or silent (store it, say nothing). `ask_first: true` means you prepare the result and ask him before it goes anywhere. Long jobs resume from their last finished step after a restart; `max_minutes` and `max_steps` are hard stops.",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string", description: "A short name he would recognise, e.g. 'Morning group summary'." },
          instruction: { type: "string", description: "What to do on each run, in full. Not a note to yourself: the actual work." },
          timing: { type: "string", enum: ["daily", "weekly", "interval", "once"] },
          at: { type: "string", description: "Local time HH:MM, for daily and weekly." },
          days: { type: "array", items: { type: "number" }, description: "Weekdays for weekly: 0 Sunday to 6 Saturday." },
          minutes: { type: "number", description: "Minutes between runs, for interval." },
          when_local: { type: "string", description: "Local date and time YYYY-MM-DDTHH:mm, for once." },
          output: { type: "string", enum: ["owner", "chat", "silent"] },
          target: { type: "string", description: "The chat to post in when output is chat — a name he uses or a jid." },
          ask_first: { type: "boolean", description: "Prepare it, then ask him before anything is sent." },
          max_minutes: { type: "number", description: "Most minutes one run may take. Default 60." },
          max_steps: { type: "number", description: "Most steps one run may take. Default 24." },
          run_now: { type: "boolean", description: "Start one run immediately instead of waiting for the first scheduled time." },
        },
        required: ["title", "instruction", "timing"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "list_tasks",
      description:
        "Everything you are scheduled to do, plus anything that finished in the last day, with its timing in words, when it next runs, how many times it has run, whether it is waiting on his approval, how the last run ended, and where it got to. Use it when he asks what you are working on, whether a job finished, why something did not happen, or what is still running.",
      parameters: { type: "object", properties: {}, additionalProperties: false },
    },
  },
  {
    type: "function",
    function: {
      name: "manage_task",
      description:
        "Cancel, pause, resume or run a scheduled task by id. Cancelling ends it for good. Pausing stops the clock without losing it. run_now makes it due straight away, which is also how 'do that again' works. Use list_tasks first when you do not know the id.",
      parameters: {
        type: "object",
        properties: {
          id: { type: "number", description: "The task id from list_tasks or from when it was created." },
          action: { type: "string", enum: ["cancel", "pause", "resume", "run_now"] },
        },
        required: ["id", "action"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "send_task_result",
      description:
        "Send the result a task prepared when it was set to ask first. Use it only after he says to go ahead, and only for the task he means. Sending it twice is refused, because the result leaves the queue once.",
      parameters: {
        type: "object",
        properties: { id: { type: "number", description: "The task whose result he approved." } },
        required: ["id"],
        additionalProperties: false,
      },
    },
  },
];

export function createTaskTools({ db, sendText, sendChat = null, timezone = process.env.TIMEZONE || "Africa/Lagos", now = Date.now } = {}) {
  if (!db) throw new TypeError("Task tools require a database");

  function describeTarget(jid) {
    return db.prepare("SELECT label FROM chat_access WHERE jid = ?").get(jid)?.label || jid || null;
  }

  async function scheduleTask(args) {
    const parsed = scheduleSchema.parse(args || {});
    const rule =
      parsed.timing === "interval"
        ? { kind: "interval", minutes: parsed.minutes }
        : parsed.timing === "once"
          ? { kind: "once", when: parsed.when_local }
          : parsed.timing === "weekly"
            ? { kind: "weekly", at: parsed.at, days: parsed.days }
            : { kind: "daily", at: parsed.at };

    let targetJid = null;
    let targetLabel = null;
    if (parsed.output === "chat") {
      if (!parsed.target) return { ok: false, code: "TASK_TARGET_REQUIRED", message: "Which chat should the result go to?" };
      const resolution = resolveRecipient(db, parsed.target);
      if (resolution.status !== "resolved")
        return {
          ok: false,
          code: resolution.status === "ambiguous" ? "TASK_TARGET_AMBIGUOUS" : "TASK_TARGET_NOT_ALLOWED",
          message:
            resolution.status === "ambiguous"
              ? `More than one chat matches (${resolution.candidates.map((entry) => entry.name).join(", ")}). Which one?`
              : "That is not a chat he lets me send to, so I have not scheduled it.",
        };
      targetJid = resolution.recipient.jid;
      targetLabel = resolution.recipient.name;
    }

    const created = createTask(
      db,
      {
        title: parsed.title,
        instruction: parsed.instruction,
        rule,
        output: parsed.output || "owner",
        target_jid: targetJid,
        target_label: targetLabel,
        ask_first: parsed.ask_first,
        max_minutes: parsed.max_minutes,
        max_steps: parsed.max_steps,
      },
      Number(now()),
      timezone,
    );
    if (!created.ok) return created;
    if (created.duplicate)
      return {
        ok: true,
        id: created.id,
        next_run_at: created.next_run_at,
        duplicate: true,
        confirmation: `"${parsed.title}" is already scheduled (id ${created.id}) — I did not add it twice.`,
      };
    if (parsed.run_now) runTaskNow(db, created.id, Number(now()));
    const when = parsed.run_now
      ? "starting now"
      : `next at ${dayjs(created.next_run_at).tz(timezone).format("ddd D MMM, HH:mm")}`;
    const where = parsed.output === "chat" ? `to ${targetLabel}` : parsed.ask_first ? "to him for approval" : parsed.output === "silent" ? "kept quiet" : "to him";
    return {
      ok: true,
      id: created.id,
      next_run_at: created.next_run_at,
      confirmation: `Scheduled "${parsed.title}" (id ${created.id}): ${describeRule(rule, timezone)}, ${when}, result ${where}.`,
    };
  }

  async function listTasks() {
    // Finished jobs stay visible for a day: a once-off that worked is otherwise
    // impossible to answer questions about, as though it never happened.
    const rows = listTaskRows(db, { finishedSince: Number(now()) - 24 * 60 * 60 * 1000 });
    if (!rows.length) return { ok: true, tasks: [], text: "Nothing is scheduled right now." };
    return {
      ok: true,
      tasks: rows.map((row) => ({
        id: row.id,
        title: row.title,
        when: describeRule(row.rule, timezone),
        status: row.status,
        next: row.status === "active" ? dayjs(row.next_run_at).tz(timezone).format("ddd D MMM, HH:mm") : null,
        last: row.last_run_at ? dayjs(row.last_run_at).tz(timezone).format("ddd D MMM, HH:mm") : null,
        last_run: row.last_status,
        runs: row.run_count,
        waiting_for_approval: Boolean(row.progress.pending),
        where_it_got_to: row.progress.steps.length ? row.progress.steps[row.progress.steps.length - 1].note : null,
        output: row.output,
        target: row.target_label || null,
        ask_first: row.ask_first,
      })),
    };
  }

  async function manageTask(args) {
    const parsed = manageSchema.parse(args || {});
    const row = db.prepare("SELECT * FROM tasks WHERE id = ?").get(parsed.id);
    if (!row) return { ok: false, code: "TASK_UNKNOWN", message: `There is no task with id ${parsed.id}.` };
    if (parsed.action === "cancel") {
      const result = cancelTask(db, parsed.id, Number(now()));
      if (!result.ok) return { ok: false, code: "TASK_CLOSED", message: `"${row.title}" is already finished.` };
      return { ok: true, id: parsed.id, confirmation: `Cancelled "${row.title}". It will not run again.` };
    }
    if (parsed.action === "pause") {
      const result = pauseTask(db, parsed.id, Number(now()));
      if (!result.ok) return { ok: false, code: "TASK_NOT_ACTIVE", message: `"${row.title}" is not active, so there is nothing to pause.` };
      return { ok: true, id: parsed.id, confirmation: `Paused "${row.title}". It keeps its place and can be resumed.` };
    }
    if (parsed.action === "resume") {
      const result = resumeTask(db, parsed.id, Number(now()), timezone);
      if (!result.ok) return { ok: false, code: "TASK_NOT_PAUSED", message: `"${row.title}" is not paused.` };
      return {
        ok: true,
        id: parsed.id,
        confirmation: `"${row.title}" is active again, next at ${dayjs(result.next_run_at).tz(timezone).format("ddd D MMM, HH:mm")}.`,
      };
    }
    const result = runTaskNow(db, parsed.id, Number(now()));
    if (!result.ok) return { ok: false, code: "TASK_CLOSED", message: `"${row.title}" is finished, so it cannot run again.` };
    return { ok: true, id: parsed.id, confirmation: `"${row.title}" is due now and will start on the next check.` };
  }

  async function sendTaskResult(args) {
    const parsed = targetSchema.parse(args || {});
    const taken = takePendingResult(db, parsed.id, Number(now()));
    if (!taken.ok) return taken;
    const text = taken.text.trim();
    if (!text) return { ok: false, code: "NOTHING_TO_SEND", message: "That result came out empty, so I have not sent it." };
    const destination = taken.jid;
    if (destination && typeof sendChat === "function") {
      for (const part of splitForChat(text)) await sendChat(destination, part);
      return { ok: true, id: parsed.id, confirmation: `Sent "${taken.title}" to ${describeTarget(destination)}.` };
    }
    for (const part of splitForChat(text)) await sendText(part);
    return { ok: true, id: parsed.id, confirmation: `Sent "${taken.title}" to him.` };
  }

  const handlers = {
    schedule_task: scheduleTask,
    list_tasks: listTasks,
    manage_task: manageTask,
    send_task_result: sendTaskResult,
  };

  return {
    toolDefinitions: definitions,
    handles: (name) => Object.prototype.hasOwnProperty.call(handlers, name),
    execute: (name, args) => runHandler(handlers, name, args),
  };
}
