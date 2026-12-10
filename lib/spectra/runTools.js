import { z } from "zod";
import { runHandler } from "./invalidArgs.js";
import { markRingWhenDone } from "./jobAlarm.js";
import { createRun, getRun, listRunEvents, listRuns, listRunSteps, pauseRun, resumeRun, cancelRun, resolveBudgets } from "./runs.js";

/**
 * How the owner starts, inspects and stops a long-running goal.
 *
 * These are owner tools only: the guest lane never receives them, and a goal run
 * itself excludes them, so a run cannot start another run. Starting is explicit —
 * nothing a page or an email says can reach this code path.
 */

const goalSchema = z
  .object({
    goal: z.string().trim().min(1).max(2000),
    autonomy: z.enum(["observe", "draft", "act_with_approval"]).optional(),
    max_steps: z.number().int().min(1).max(300).optional(),
    max_minutes: z.number().int().min(1).max(2880).optional(),
    max_cost_usd: z.number().min(0.01).max(100).optional(),
    deadline: z.string().datetime({ offset: true }).optional(),
    review_plan: z.boolean().optional(),
    ring_me_when_done: z.boolean().optional(),
  })
  .strict();
const idSchema = z.object({ id: z.number().int().positive() }).strict();
const resumeSchema = z
  .object({ id: z.number().int().positive(), from_step: z.number().int().min(1).max(60).optional() })
  .strict();
const statusSchema = z.object({ id: z.number().int().positive(), events: z.number().int().min(0).max(40).optional() }).strict();

const definitions = [
  {
    type: "function",
    function: {
      name: "start_goal",
      description:
        "Start a long-running goal that takes more than one turn: planning, several steps of real work, then a honest check against the goal. Use it when he asks for something that needs research, building, checking or comparing over several steps ('look into X properly', 'find and compare Y', 'work out Z and tell me'). The run survives a restart, reports progress, and pauses itself at its step, time, model, tool and cost limits. Any message, email, calendar write, shell command or push waits for his explicit yes unless he granted that class for this run; a destructive action always asks. Say that it has started; do not claim any result yet.",
      parameters: {
        type: "object",
        properties: {
          goal: { type: "string", description: "What to achieve, in his words, including what 'done' looks like." },
          autonomy: {
            type: "string",
            enum: ["observe", "draft", "act_with_approval"],
            description: "How much it may do. act_with_approval is the default; observe only reads.",
          },
          max_steps: { type: "number", description: "Most steps. Default 25, maximum 300." },
          max_minutes: { type: "number", description: "Most minutes. Default 30, maximum 2880 (48 hours)." },
          max_cost_usd: { type: "number", description: "Most estimated spend for this goal, in dollars. Never more than the operator's cap." },
          deadline: { type: "string", description: "Optional ISO-8601 deadline with an offset; it can only shorten the run, never extend it." },
          review_plan: {
            type: "boolean",
            description: "True when he asks to see or approve the plan first. The plan is shown in his app and nothing starts until he says go ahead.",
          },
          ring_me_when_done: {
            type: "boolean",
            description: "True when he says to ring him, wake him or alarm him when it is done (for example 'ring me when the build finishes'). A real alarm goes off on his phone a minute after the job finishes or fails.",
          },
        },
        required: ["goal"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "list_runs",
      description:
        "The goals he has started, what state each is in, how far it has got, what it cost and how it ended. Use it when he asks what you are working on, how a goal is going, or why one stopped.",
      parameters: { type: "object", properties: {}, additionalProperties: false },
    },
  },
  {
    type: "function",
    function: {
      name: "run_status",
      description:
        "One goal run in detail: its plan, each step and what it found, recent events, and its budget use. Use list_runs first if you do not know the id.",
      parameters: {
        type: "object",
        properties: {
          id: { type: "number", description: "The run id from list_runs or start_goal." },
          events: { type: "number", description: "How many recent events to include, at most 40." },
        },
        required: ["id"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "pause_run",
      description: "Pause a goal run at its next safe point. It keeps its place and can be resumed. Nothing is sent or discarded.",
      parameters: { type: "object", properties: { id: { type: "number" } }, required: ["id"], additionalProperties: false },
    },
  },
  {
    type: "function",
    function: {
      name: "resume_run",
      description:
        "Resume a paused goal run from the step after the last finished one, or from a named step when an earlier step needs another attempt. A run whose time limit has passed cannot resume; start a new goal instead.",
      parameters: {
        type: "object",
        properties: {
          id: { type: "number" },
          from_step: { type: "number", description: "Optional step number to start again from; earlier finished steps are kept." },
        },
        required: ["id"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "cancel_run",
      description: "Cancel a goal run for good. It cannot be resumed afterwards. Use pause_run when he only wants it to stop for now.",
      parameters: { type: "object", properties: { id: { type: "number" } }, required: ["id"], additionalProperties: false },
    },
  },
];

function stateLine(row, steps) {
  const done = steps.filter((step) => step.status === "done").length;
  return `${done}/${steps.length} steps`;
}

export function createRunTools({ db, manager, env = process.env, now = Date.now } = {}) {
  if (!db) throw new TypeError("Run tools require a database");

  async function startGoal(args) {
    const input = goalSchema.parse(args || {});
    if (env.SPECTRA_AUTONOMY_KILL === "1" || env.SPECTRA_AUTONOMY_KILL === "true")
      return { ok: false, code: "AUTONOMY_OFF", message: "Long-running work is switched off right now, so I have not started it." };
    // The same ask twice in one conversation became three parallel runs doing identical
    // work. A run already on the same goal is the answer to the second ask; it keeps
    // working and is reported back, not duplicated.
    const goalKey = String(input.goal || "")
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, "")
      .replace(/\s+/g, " ")
      .trim();
    const active = db
      .prepare(
        "SELECT id, goal, state FROM runs WHERE state IN ('queued', 'running', 'waiting_approval', 'paused') ORDER BY id",
      )
      .all()
      .find(
        (row) =>
          String(row.goal || "")
            .toLowerCase()
            .replace(/[^a-z0-9\s]/g, "")
            .replace(/\s+/g, " ")
            .trim() === goalKey,
      );
    if (active)
      return {
        ok: true,
        id: active.id,
        duplicate: true,
        confirmation: `Goal #${active.id} is already on that.`,
        text: `Goal #${active.id} is already working on exactly this. Tell him it is already underway and what its state is; do not start or imply a second one.`,
      };
    const defaults = resolveBudgets(env);
    const created = createRun(db, {
      goal: input.goal,
      autonomy: input.autonomy || "act_with_approval",
      origin: "goal",
      now,
      planReview: Boolean(input.review_plan),
      deadlineAt: input.deadline ? Date.parse(input.deadline) : null,
      budgets: {
        ...defaults,
        // A run may ask for less than the operator allows, never more.
        ...(input.max_steps ? { maxSteps: Math.min(input.max_steps, defaults.maxSteps) } : {}),
        ...(input.max_minutes ? { maxMinutes: Math.min(input.max_minutes, defaults.maxMinutes) } : {}),
        ...(input.max_cost_usd ? { maxCostUsd: Math.min(input.max_cost_usd, defaults.maxCostUsd) } : {}),
      },
    });
    if (!created.ok) return created;
    if (input.ring_me_when_done) markRingWhenDone(db, created.id);
    if (typeof manager?.tick === "function") void Promise.resolve(manager.tick()).catch(() => {});
    if (input.review_plan)
      return {
        ok: true,
        id: created.id,
        deadline_at: created.deadline_at,
        confirmation: `Planning goal #${created.id}; it waits for his go-ahead.`,
        text: `Goal #${created.id} is being planned. Tell him the plan will wait for his go-ahead in the app and that nothing has started.`,
      };
    return {
      ok: true,
      id: created.id,
      deadline_at: created.deadline_at,
      confirmation: `Started goal #${created.id}. It plans, works through the steps, and checks the result before calling it done.`,
      text: `Goal #${created.id} is queued. Tell him it has started, what its time limit is, and that he can ask for progress or pause it. Do not imply any of it is finished.`,
    };
  }

  async function listRunsTool() {
    const rows = listRuns(db, { finishedSince: Number(now()) - 24 * 60 * 60 * 1000, limit: 20 });
    if (!rows.length) return { ok: true, runs: [], text: "No goal runs yet. Nothing is working in the background." };
    return {
      ok: true,
      runs: rows.map((row) => {
        const steps = listRunSteps(db, row.id);
        return {
          id: row.id,
          goal: row.goal,
          state: row.state,
          progress: stateLine(row, steps),
          plan: row.plan_summary,
          failure: row.failure_reason,
          cost_usd: row.cost_known ? Number(row.cost_usd.toFixed(4)) : null,
          budget_usd: row.budgets.maxCostUsd,
          deadline_at: row.deadline_at,
          result: row.result ? row.result.slice(0, 500) : null,
        };
      }),
    };
  }

  async function runStatus(args) {
    const input = statusSchema.parse(args || {});
    const run = getRun(db, input.id);
    if (!run) return { ok: false, code: "RUN_UNKNOWN", message: `There is no goal run with id ${input.id}.` };
    const steps = listRunSteps(db, run.id);
    const events = listRunEvents(db, run.id, input.events ?? 12);
    return {
      ok: true,
      id: run.id,
      goal: run.goal,
      state: run.state,
      plan: run.plan_summary,
      result: run.result,
      failure: run.failure_reason,
      budgets: {
        steps: `${run.steps_used}/${run.budgets.maxSteps}`,
        model_calls: `${run.model_calls_used}/${run.budgets.maxModelCalls}`,
        tool_calls: `${run.tool_calls_used}/${run.budgets.maxToolCalls}`,
        minutes: run.budgets.maxMinutes,
        cost_usd: run.cost_known ? Number(run.cost_usd.toFixed(4)) : "unknown",
        cost_limit_usd: run.budgets.maxCostUsd,
      },
      steps: steps.map((step) => ({
        seq: step.seq,
        title: step.title,
        status: step.status,
        note: step.note,
        result: step.result ? step.result.slice(0, 800) : null,
      })),
      events,
    };
  }

  async function pause(args) {
    const input = idSchema.parse(args || {});
    const result = pauseRun(db, input.id, Number(now()), "owner");
    if (!result.ok) {
      const run = getRun(db, input.id);
      return {
        ok: false,
        code: run ? "RUN_NOT_RUNNING" : "RUN_UNKNOWN",
        message: run ? `Goal #${input.id} is ${run.state}, so there is nothing to pause.` : `There is no goal run with id ${input.id}.`,
      };
    }
    return { ok: true, id: input.id, confirmation: `Paused goal #${input.id}. It keeps its place.` };
  }

  async function resume(args) {
    const input = resumeSchema.parse(args || {});
    const result = resumeRun(db, input.id, Number(now()), { fromStep: input.from_step || null });
    if (!result.ok) {
      const run = getRun(db, input.id);
      return {
        ok: false,
        code: result.code,
        message:
          result.code === "RUN_OUT_OF_TIME"
            ? `Goal #${input.id} is past its time limit, so it cannot resume. Start it again as a new goal.`
            : run
              ? `Goal #${input.id} is ${run.state}, so there is nothing to resume.`
              : `There is no goal run with id ${input.id}.`,
      };
    }
    if (typeof manager?.tick === "function") void Promise.resolve(manager.tick()).catch(() => {});
    return { ok: true, id: input.id, confirmation: `Resumed goal #${input.id} from its next unfinished step.` };
  }

  async function cancel(args) {
    const input = idSchema.parse(args || {});
    const result = cancelRun(db, input.id, Number(now()), "owner");
    if (!result.ok)
      return { ok: false, code: "RUN_CLOSED", message: `Goal #${input.id} is already finished or cancelled.` };
    return { ok: true, id: input.id, confirmation: `Cancelled goal #${input.id}. It will not run again.` };
  }

  const handlers = {
    start_goal: startGoal,
    list_runs: listRunsTool,
    run_status: runStatus,
    pause_run: pause,
    resume_run: resume,
    cancel_run: cancel,
  };

  return {
    toolDefinitions: definitions,
    handles: (name) => Object.prototype.hasOwnProperty.call(handlers, name),
    execute: (name, args) => runHandler(handlers, name, args),
  };
}
