import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import dayjs from "dayjs";
import utc from "dayjs/plugin/utc.js";
import timezonePlugin from "dayjs/plugin/timezone.js";
import { openSpectraDb } from "../lib/spectra/db.js";
import { actionSchemas } from "../lib/spectra/actions.js";
import { createRunManager, RUN_EXCLUDED_TOOLS } from "../lib/spectra/runner.js";
import {
  cancelRun,
  createRun,
  getRun,
  listRunSteps,
  markInterrupted,
  pauseRun,
  recordUsage,
  resolveBudgets,
  resumeRun,
} from "../lib/spectra/runs.js";
import { createRunTools } from "../lib/spectra/runTools.js";
import { estimateCostUsd } from "../lib/spectra/usage.js";
import { filterTools, groupForTool, TOOL_GROUPS } from "../lib/spectra/toolGroups.js";
import { confidentEnough, routeTurn, routerEnabled, shouldRoute } from "../lib/spectra/router.js";
import { handleDirectCommand } from "../lib/spectra/commands.js";

dayjs.extend(utc);
dayjs.extend(timezonePlugin);

const TZ = "Africa/Lagos";

async function withDb(run) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-runs-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  try {
    await run(db);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

function clockAt(value) {
  const clock = { value };
  const now = () => clock.value;
  now.clock = clock;
  return now;
}

/**
 * A provider with a scripted answer per task. The verifier and a step share the same
 * task name, so the fake looks at the prompt rather than pretending the runner does.
 */
function fakeProvider(scripts) {
  const calls = [];
  return {
    calls,
    async generate(request) {
      calls.push(request);
      const isVerify = String(request.messages?.[0]?.content || "").startsWith("You are checking a finished job");
      const key = isVerify ? "verify" : request.task;
      const entry = scripts[key];
      const next = Array.isArray(entry) ? entry.shift() : entry;
      if (next === undefined) throw new Error(`No scripted answer for ${key}`);
      if (typeof next === "string")
        return { text: next, toolCalls: [], model: "fake/model", usage: { prompt_tokens: 100, completion_tokens: 50 } };
      return { toolCalls: [], usage: { prompt_tokens: 100, completion_tokens: 50 }, model: "fake/model", ...next };
    },
  };
}

function planText(count = 2) {
  return JSON.stringify({
    summary: "Two small steps",
    steps: Array.from({ length: count }, (_, index) => ({ title: `Step ${index + 1}`, instruction: `Do part ${index + 1}` })),
  });
}

test("migration 016 creates run tables, budgets resolve and pre-approval is a stored level", async () => {
  await withDb(async (db) => {
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('runs', 'run_steps', 'run_events') ORDER BY name")
      .all()
      .map((row) => row.name);
    assert.deepEqual(tables, ["run_events", "run_steps", "runs"]);

    const budgets = resolveBudgets(
      { SPECTRA_RUN_MAX_STEPS: "12", SPECTRA_RUN_MAX_MODEL_CALLS: "9999", SPECTRA_RUN_MAX_MINUTES: "0" },
      {},
    );
    assert.equal(budgets.maxSteps, 12);
    assert.equal(budgets.maxModelCalls, 500, "an absurd cap is clamped, not accepted");
    assert.equal(budgets.maxMinutes, 1, "zero minutes clamps to a usable minimum");
    assert.equal(budgets.maxCostUsd, 0.5);

    // The level is stored here; the owner-facing tools/API require at least one
    // explicit grant before a pre-approved run can be created.
    const preApproved = createRun(db, { goal: "Do it all", autonomy: "pre_approved" });
    assert.equal(preApproved.ok, true);
    assert.equal(getRun(db, preApproved.id).autonomy, "pre_approved");

    const created = createRun(db, { goal: "  Check the price  ", autonomy: "act_with_approval", budgets });
    assert.equal(created.ok, true);
    const run = getRun(db, created.id);
    assert.equal(run.goal, "Check the price");
    assert.equal(run.state, "queued");
    assert.equal(run.budgets.maxSteps, 12);
  });
});

test("a plan that uses exactly the step cap still reaches verification", async () => {
  await withDb(async (db) => {
    const now = clockAt(Date.UTC(2026, 10, 24, 9, 0));
    const provider = fakeProvider({
      plan: planText(1),
      step: [{ text: JSON.stringify({ note: "Did it", result: "One step only", done: true }) }],
      verify: JSON.stringify({ goalMet: true, report: "Checked: one step.", achieved: ["one"], unverified: [] }),
    });
    const manager = createRunManager({
      db,
      provider,
      env: { SPECTRA_RUN_MAX_STEPS: "1" },
      now,
      timezone: TZ,
      toolbox: { definitions: [], handles: () => false, execute: async () => ({ ok: true }) },
      notify: async () => {},
    });
    const created = createRun(db, { goal: "One step", now, budgets: resolveBudgets({ SPECTRA_RUN_MAX_STEPS: "1" }) });
    assert.equal(await manager.runOnce(created.id), true);
    assert.equal(getRun(db, created.id).state, "done");
  });
});

test("a goal plans, calls a tool, finishes its steps and only then reports done", async () => {
  await withDb(async (db) => {
    const now = clockAt(Date.UTC(2026, 10, 24, 9, 0));
    const provider = fakeProvider({
      plan: planText(2),
      step: [
        {
          toolCalls: [{ id: "call-1", name: "web_search", args: { query: "answer" } }],
          text: "",
        },
        { text: JSON.stringify({ note: "Looked it up", result: "The answer is 42", done: true }) },
        { text: JSON.stringify({ note: "Wrote it down", result: "Saved the note", done: true }) },
      ],
      verify: JSON.stringify({ goalMet: true, report: "Checked: the answer is 42.", achieved: ["found 42"], unverified: [] }),
    });
    const toolsUsed = [];
    const manager = createRunManager({
      db,
      provider,
      env: { SPECTRA_RUN_UPDATE_MINUTES: "0" },
      now,
      timezone: TZ,
      toolbox: {
        definitions: [{ type: "function", function: { name: "web_search", parameters: {} } }],
        handles: (name) => name === "web_search",
        execute: async (name, args) => {
          toolsUsed.push({ name, args });
          return { ok: true, value: "42", confirmation: "found" };
        },
      },
      notify: async () => {},
    });

    const created = createRun(db, { goal: "Find the answer", now, budgets: resolveBudgets({}) });
    const result = await manager.runOnce(created.id);

    assert.equal(result, true);
    const run = getRun(db, created.id);
    assert.equal(run.state, "done");
    assert.equal(run.plan_summary, "Two small steps");
    assert.equal(run.steps_used, 2);
    assert.equal(run.tool_calls_used, 1);
    assert.match(run.result, /the answer is 42/i);
    assert.equal(listRunSteps(db, created.id).filter((step) => step.status === "done").length, 2);
    assert.deepEqual(toolsUsed, [{ name: "web_search", args: { query: "answer" } }]);
    assert.ok(run.tokens_in > 0 && run.tokens_out > 0);

    // A finished run is never executed again, even if it is asked to.
    assert.equal(await manager.runOnce(created.id), null);
  });
});

test("verification that does not confirm the goal fails the run instead of claiming success", async () => {
  await withDb(async (db) => {
    const provider = fakeProvider({
      plan: planText(1),
      step: [{ text: JSON.stringify({ note: "Tried", result: "", done: true }) }],
      verify: JSON.stringify({
        goalMet: false,
        report: "The price was never found.",
        achieved: [],
        unverified: ["current price"],
      }),
    });
    const sent = [];
    const manager = createRunManager({
      db,
      provider,
      env: {},
      now: Date.UTC(2026, 10, 24, 9, 0),
      toolbox: { definitions: [], handles: () => false, execute: async () => ({}) },
      notify: async (text) => sent.push(text),
    });
    const created = createRun(db, { goal: "Find the price", now: Date.UTC(2026, 10, 24, 9, 0) });
    assert.equal(await manager.runOnce(created.id), false);
    const run = getRun(db, created.id);
    assert.equal(run.state, "failed");
    assert.match(run.failure_reason, /verification/);
    assert.ok(sent.some((text) => /couldn't finish/i.test(text)));
  });
});

test("a model-call budget pauses the run in place instead of failing it", async () => {
  await withDb(async (db) => {
    const now = clockAt(Date.UTC(2026, 10, 24, 9, 0));
    const provider = fakeProvider({ plan: planText(3) });
    const sent = [];
    const manager = createRunManager({
      db,
      provider,
      env: {},
      now,
      toolbox: { definitions: [], handles: () => false, execute: async () => ({}) },
      notify: async (text) => sent.push(text),
    });
    const created = createRun(db, {
      goal: "A job with no model room",
      now: now(),
      budgets: { ...resolveBudgets({}), maxModelCalls: 1 },
    });
    await manager.runOnce(created.id);
    const run = getRun(db, created.id);
    assert.equal(run.state, "paused");
    assert.match(run.failure_reason, /MAX_MODEL_CALLS/);
    assert.ok(sent.some((text) => /Paused/.test(text)));

    // A paused run has spent its clock whether or not it is resumed early.
    const resumed = resumeRun(db, created.id, now());
    assert.equal(resumed.ok, true);
    assert.equal(getRun(db, created.id).state, "queued");
  });
});

test("a run interrupted mid-step is recovered at that step and is not run twice at once", async () => {
  await withDb(async (db) => {
    const now = clockAt(Date.UTC(2026, 10, 24, 9, 0));
    const created = createRun(db, { goal: "Recover me", now: now() });
    db.prepare(
      "INSERT INTO run_steps(run_id, seq, title, instruction, status, started_at) VALUES (?, 1, 'One', 'Do one', 'active', ?)",
    ).run(created.id, now());
    db.prepare("UPDATE runs SET state = 'running', heartbeat_at = ? WHERE id = ?").run(now() - 10 * 60_000, created.id);

    db.prepare("UPDATE runs SET heartbeat_at = ? WHERE id = ?").run(now(), created.id);
    assert.equal(markInterrupted(db, created.id, now()), null, "a fresh run is not stolen from its worker");
    db.prepare("UPDATE runs SET heartbeat_at = ? WHERE id = ?").run(now() - 3 * 60 * 60_000, created.id);
    assert.ok(markInterrupted(db, created.id, now()));
    assert.equal(getRun(db, created.id).state, "queued");
    assert.equal(listRunSteps(db, created.id)[0].status, "pending");

    const provider = fakeProvider({
      plan: planText(1),
      step: [{ text: JSON.stringify({ note: "Done after the crash", result: "kept", done: true }) }],
      verify: JSON.stringify({ goalMet: true, report: "Recovered and finished.", achieved: ["kept"], unverified: [] }),
    });
    const manager = createRunManager({
      db,
      provider,
      env: {},
      now,
      toolbox: { definitions: [], handles: () => false, execute: async () => ({}) },
      notify: async () => {},
    });
    await manager.tick();
    // tick starts runs in the background; wait for this one to settle.
    for (let i = 0; i < 50 && !["done", "failed", "paused"].includes(getRun(db, created.id).state); i += 1)
      await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(getRun(db, created.id).state, "done");
  });
});

test("the kill switch and the owner controls all stop starting new work", async () => {
  await withDb(async (db) => {
    const now = clockAt(Date.UTC(2026, 10, 24, 9, 0));
    const provider = fakeProvider({});
    const manager = createRunManager({
      db,
      provider,
      env: { SPECTRA_AUTONOMY_KILL: "1" },
      now,
      toolbox: { definitions: [], handles: () => false, execute: async () => ({}) },
      notify: async () => {},
    });
    const created = createRun(db, { goal: "Never starts", now: now() });
    const tick = await manager.tick();
    assert.equal(tick.started, 0);
    assert.equal(getRun(db, created.id).state, "queued");

    const paused = pauseRun(db, created.id, now());
    assert.equal(paused.ok, true, "a queued goal can be paused before it starts");
    assert.equal(cancelRun(db, created.id, now()).ok, true);
    assert.equal(cancelRun(db, created.id, now()).ok, false);
    assert.equal(getRun(db, created.id).state, "cancelled");
  });
});

test("run tools start a goal, list it, and refuse to resume past the deadline", async () => {
  await withDb(async (db) => {
    const now = clockAt(Date.UTC(2026, 10, 24, 9, 0));
    const manager = { tick: async () => {} };
    const tools = createRunTools({ db, manager, env: {}, now });
    const started = await tools.execute("start_goal", { goal: "Compare three options", max_steps: 10 });
    assert.equal(started.ok, true);
    assert.match(started.confirmation, /Started goal #/);
    const listed = await tools.execute("list_runs", {});
    assert.equal(listed.runs.length, 1);
    assert.equal(listed.runs[0].state, "queued");

    const paused = await tools.execute("pause_run", { id: started.id });
    assert.equal(paused.ok, true, "a queued goal can be paused before it starts");

    db.prepare("UPDATE runs SET deadline_at = ? WHERE id = ?").run(now() - 1, started.id);
    db.prepare("UPDATE runs SET state = 'paused' WHERE id = ?").run(started.id);
    const resumed = await tools.execute("resume_run", { id: started.id });
    assert.equal(resumed.ok, false);
    assert.equal(resumed.code, "RUN_OUT_OF_TIME");
  });
});

test("/goal starts, lists and stops a run without a model call", async () => {
  await withDb(async (db) => {
    const now = Date.UTC(2026, 10, 24, 9, 0);
    const started = await handleDirectCommand({ command: "goal", args: ["check", "the", "roof"], db, now, timezone: TZ });
    assert.match(started, /Started goal #1/);
    const listed = await handleDirectCommand({ command: "goal", args: [], db, now, timezone: TZ });
    assert.match(listed, /#1/);
    assert.match(listed, /check the roof/);
    const paused = await handleDirectCommand({ command: "goal", args: ["pause", "1"], db, now, timezone: TZ });
    assert.match(paused, /Paused goal #1/);
    const cancelled = await handleDirectCommand({ command: "goal", args: ["cancel", "1"], db, now, timezone: TZ });
    assert.match(cancelled, /Cancelled goal #1/);
  });
});

test("cost is real when reported, estimated from the price table, and honestly unknown otherwise", () => {
  const prices = { SPECTRA_MODEL_PRICES: JSON.stringify({ "cheap/model": { in: 1, out: 2 } }) };
  assert.equal(estimateCostUsd("cheap/model", { prompt_tokens: 1_000_000, completion_tokens: 500_000 }, prices), 2);
  assert.equal(estimateCostUsd("unknown/model", { prompt_tokens: 10, completion_tokens: 10 }, prices), null);
  assert.equal(estimateCostUsd("cheap/model", { prompt_tokens: 1 }, prices), null);
});

test("recordUsage prefers a reported charge and marks the total unknown when a price is missing", async () => {
  await withDb(async (db) => {
    const first = createRun(db, { goal: "Cost one" });
    createRun(db, { goal: "Cost two" });
    recordUsage(db, first.id, { model: "paid/model", usage: { prompt_tokens: 10, completion_tokens: 5, cost: 0.0123 } }, {});
    let run = db.prepare("SELECT * FROM runs WHERE id = ?").get(first.id);
    assert.equal(Number(run.cost_usd.toFixed(4)), 0.0123);
    assert.equal(run.cost_known, 1);

    recordUsage(db, first.id, { model: "unpriced/model", usage: { prompt_tokens: 10, completion_tokens: 5 } }, {});
    run = db.prepare("SELECT * FROM runs WHERE id = ?").get(first.id);
    assert.equal(run.cost_known, 0);
  });
});

test("the router is off until a route exists, and can be forced on or off", () => {
  assert.equal(routerEnabled(null, {}), false);
  assert.equal(routerEnabled(null, { SPECTRA_ROUTE_ROUTER: "openai/gpt-4o-mini" }), true);
  assert.equal(routerEnabled(null, { SPECTRA_ROUTER: "on" }), true);
  assert.equal(routerEnabled(null, { SPECTRA_ROUTE_ROUTER: "openai/gpt-4o-mini", SPECTRA_ROUTER: "off" }), false);
  const db = {
    prepare: () => ({ get: () => ({ models: '["router/model"]' }) }),
  };
  assert.equal(routerEnabled(db, {}), true);
});

test("router decisions are strict, skip trivial turns, and fail open on any error", async () => {
  assert.equal(shouldRoute("/status"), false);
  assert.equal(shouldRoute("yes 12"), false);
  assert.equal(shouldRoute("thanks"), false);
  assert.equal(shouldRoute("compare the price of rice in Lagos and Abuja"), true);

  const db = { prepare: () => ({ run: () => {} }) };
  const ok = await routeTurn({
    db,
    text: "compare rice prices",
    provider: {
      generate: async () => ({
        text: JSON.stringify({
          needsTools: true,
          toolGroups: ["web"],
          modelTier: "cheap",
          mode: "chat",
          risk: "low",
          reason: "needs current prices",
          confidence: 0.9,
        }),
        model: "router/model",
      }),
    },
  });
  assert.deepEqual(ok.decision.toolGroups, ["web"]);
  assert.equal(confidentEnough(ok.decision, { SPECTRA_ROUTER_MIN_CONFIDENCE: "0.8" }), true);
  assert.equal(confidentEnough(ok.decision, { SPECTRA_ROUTER_MIN_CONFIDENCE: "0.95" }), false);

  const invalid = await routeTurn({
    db,
    text: "compare rice prices",
    provider: { generate: async () => ({ text: '{"needsTools":true,"toolGroups":["everything"]}' }) },
  });
  assert.equal(invalid.decision, null);
  assert.match(invalid.code, /ROUTER/);

  const broken = await routeTurn({
    db,
    text: "compare rice prices",
    provider: {
      generate: async () => {
        throw Object.assign(new Error("no route"), { code: "NO_MODEL_CONFIGURED" });
      },
    },
  });
  assert.equal(broken.decision, null);
  assert.equal(broken.code, "NO_MODEL_CONFIGURED");
});

test("the narrow turn keeps core tools, adds only chosen groups, and never drops an unmapped tool silently", () => {
  const tools = [
    { function: { name: "remember" } },
    { function: { name: "set_instruction" } },
    { function: { name: "web_search" } },
    { function: { name: "run_command" } },
    { function: { name: "unmapped_tool" } },
    { function: { name: "server__read" } },
  ];
  const kept = filterTools(tools, { needsTools: true, toolGroups: ["web", "mcp"] });
  assert.deepEqual(
    kept.map((tool) => tool.function.name),
    ["remember", "set_instruction", "web_search", "server__read"],
  );
  const none = filterTools(tools, { needsTools: false, toolGroups: [] });
  assert.deepEqual(
    none.map((tool) => tool.function.name),
    ["remember", "set_instruction"],
  );
  assert.equal(groupForTool("server__write"), "mcp");
  assert.equal(groupForTool("not_a_tool"), null);
});

test("every action and shipped tool name is in a group, or explicitly excluded from runs", () => {
  const groups = new Set(Object.values(TOOL_GROUPS).flat());
  for (const name of Object.keys(actionSchemas)) {
    assert.ok(groupForTool(name), `action ${name} has a group`);
  }
  const excluded = [...RUN_EXCLUDED_TOOLS];
  // Side effects are available to a run now, but gated by Phase 3; the things a run
  // may never do are starting/stopping work and managing other people.
  assert.ok(excluded.includes("start_goal"));
  assert.ok(!excluded.includes("post_message"));
  assert.ok(!excluded.includes("git_push"));
  assert.ok(groups.has("post_message"));
  assert.ok(groups.has("add_watcher"));
  assert.ok(groups.has("create_routine"));
});

test("a failed run whose notice cannot be sent is retried and then recorded", async () => {
  await withDb(async (db) => {
    const now = clockAt(Date.UTC(2026, 10, 24, 9, 0));
    const provider = fakeProvider({ plan: "not a plan at all" });
    const attempts = [];
    const manager = createRunManager({
      db,
      provider,
      env: { SPECTRA_RUN_NOTICE_RETRY_MS: "0" },
      now,
      timezone: TZ,
      toolbox: { definitions: [], handles: () => false, execute: async () => ({ ok: true }) },
      notify: async (text) => {
        attempts.push(text);
        throw new Error("sending failed");
      },
    });
    const created = createRun(db, { goal: "something impossible", now, budgets: resolveBudgets({}) });
    await manager.runOnce(created.id);
    assert.equal(getRun(db, created.id).state, "failed");
    // Every notice is attempted twice, and the undelivered one leaves a row behind.
    const starting = attempts.filter((text) => text.startsWith("Starting:"));
    assert.equal(starting.length, 2);
    const failed = db.prepare("SELECT detail FROM audit_log WHERE event = 'run_notice_failed'").all();
    assert.ok(failed.some((row) => row.detail.includes('"event":"failed"')), JSON.stringify(failed));
  });
});

test("asking for the same goal again joins the goal already running instead of starting a twin", async () => {
  await withDb(async (db) => {
    const now = clockAt(Date.UTC(2026, 10, 24, 9, 0));
    const tools = createRunTools({ db, manager: { tick: async () => {} }, env: {}, now });
    const first = await tools.execute("start_goal", { goal: "Compare three options" });
    const second = await tools.execute("start_goal", { goal: "compare  three options." });
    assert.equal(first.duplicate, undefined);
    assert.equal(second.duplicate, true);
    assert.equal(second.id, first.id);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM runs").get().n, 1);

    // A finished run is not reused: the same goal asked again later is new work.
    db.prepare("UPDATE runs SET state = 'done' WHERE id = ?").run(first.id);
    const third = await tools.execute("start_goal", { goal: "Compare three options" });
    assert.equal(third.duplicate, undefined);
    assert.notEqual(third.id, first.id);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM runs").get().n, 2);
  });
});

const T0 = Date.UTC(2026, 10, 24, 9, 0);
const emptyBox = { definitions: [], handles: () => false, execute: async () => ({}) };

test("a run that found real results but not every detail finishes with caveats instead of failing", async () => {
  await withDb(async (db) => {
    const provider = fakeProvider({
      plan: planText(1),
      step: [{ text: JSON.stringify({ note: "Found three", result: "v26.14.0, v24.23.0", done: true }) }],
      verify: JSON.stringify({
        goalMet: false,
        report: "Three releases found; third place is a tie.",
        achieved: ["v26.14.0 and v24.23.0 confirmed"],
        unverified: ["which one is third"],
      }),
    });
    const sent = [];
    const manager = createRunManager({ db, provider, env: {}, now: T0, toolbox: emptyBox, notify: async (text, metadata) => sent.push({ text, metadata }) });
    const created = createRun(db, { goal: "Find the releases", now: T0 });
    await manager.runOnce(created.id);
    const run = getRun(db, created.id);
    assert.equal(run.state, "done");
    assert.equal(run.failure_reason, "done with caveats");
    assert.match(run.result, /third place is a tie/);
    const report = sent.find(({ metadata }) => metadata.event === "finished");
    assert.match(report.text, /^Done, with caveats: Find the releases/);
    assert.match(report.text, /Still unverified:\n- which one is third/);
    assert.doesNotMatch(report.text, /couldn't finish/);
  });
});

test("a plan is asked for in few steps, with no step that only re-checks the work", async () => {
  await withDb(async (db) => {
    const provider = fakeProvider({ plan: planText(1), step: [{ text: JSON.stringify({ note: "ok", result: "x", done: true }) }], verify: JSON.stringify({ goalMet: true, report: "ok", achieved: ["x"], unverified: [] }) });
    const manager = createRunManager({ db, provider, env: {}, now: T0, toolbox: emptyBox, notify: async () => {} });
    const created = createRun(db, { goal: "Do one small thing", now: T0 });
    await manager.runOnce(created.id);
    const prompt = provider.calls.find((call) => call.task === "plan").messages[0].content;
    assert.match(prompt, /two to four/i);
    assert.match(prompt, /Never make a step of confirming the scope, choosing a name/);
    assert.doesNotMatch(prompt, /Include a final step that checks/);
  });
});

test("a file a step makes is handed over, and the run never says it was attached when it was not sent", async () => {
  await withDb(async (db) => {
    const handed = [];
    const toolbox = {
      definitions: [{ type: "function", function: { name: "make_pdf", description: "d", parameters: { type: "object", properties: {} } } }],
      handles: (name) => name === "make_pdf",
      execute: async () => ({ ok: true, id: "f1", fileName: "dns.pdf", text: "PDF ready. It is attached." }),
    };
    const seenByModel = [];
    const provider = fakeProvider({
      plan: planText(1),
      step: [
        { toolCalls: [{ id: "t1", name: "make_pdf", args: {} }], text: "" },
        { text: JSON.stringify({ note: "Made it", result: "dns.pdf", done: true }) },
      ],
      verify: JSON.stringify({ goalMet: true, report: "Made dns.pdf", achieved: ["pdf"], unverified: [] }),
    });
    const wrapped = { generate: async (request) => ((request.messages || []).forEach((m) => m.role === "tool" && seenByModel.push(m.content)), provider.generate(request)) };
    const manager = createRunManager({
      db, provider: wrapped, env: {}, now: T0, toolbox, notify: async () => {},
      onArtifact: async ({ name, result }) => (handed.push({ name, id: result.id }), { text: "The file was sent to him as an attachment." }),
    });
    const created = createRun(db, { goal: "Make a pdf", autonomy: "draft", now: T0 });
    await manager.runOnce(created.id);
    assert.deepEqual(handed, [{ name: "make_pdf", id: "f1" }]);
    assert.ok(seenByModel.some((content) => /sent to him as an attachment/.test(content)), JSON.stringify(seenByModel));
    assert.ok(!seenByModel.some((content) => /It is attached/.test(content)), "the tool's unverified claim reached the model");
  });
});

test("a delivery that throws does not fail the step", async () => {
  await withDb(async (db) => {
    const toolbox = {
      definitions: [{ type: "function", function: { name: "make_pdf", description: "d", parameters: { type: "object", properties: {} } } }],
      handles: (name) => name === "make_pdf",
      execute: async () => ({ ok: true, id: "f1", text: "PDF ready." }),
    };
    const provider = fakeProvider({
      plan: planText(1),
      step: [{ toolCalls: [{ id: "t1", name: "make_pdf", args: {} }], text: "" }, { text: JSON.stringify({ note: "ok", result: "x", done: true }) }],
      verify: JSON.stringify({ goalMet: true, report: "ok", achieved: ["x"], unverified: [] }),
    });
    const manager = createRunManager({ db, provider, env: {}, now: T0, toolbox, notify: async () => {}, onArtifact: async () => { throw new Error("transport down"); } });
    const created = createRun(db, { goal: "Make a pdf", autonomy: "draft", now: T0 });
    await manager.runOnce(created.id);
    assert.equal(getRun(db, created.id).state, "done");
  });
});

test("what he is waiting on is never held for quiet hours, and plain progress still is", async () => {
  const { isUrgentRunEvent } = await import("../lib/spectra/runner.js");
  for (const event of ["approval_required", "failed", "finished", "budget"]) assert.equal(isUrgentRunEvent(event), true, event);
  for (const event of ["started", "progress", undefined]) assert.equal(isUrgentRunEvent(event), false, String(event));
});

test("the owner resuming a paused run whose time ran out gets one fresh window; other callers do not", async () => {
  await withDb(async (db) => {
    const T = Date.UTC(2026, 10, 24, 9, 0);
    const created = createRun(db, { goal: "Compare three options", now: () => T });
    db.prepare("UPDATE runs SET state = 'paused', deadline_at = ? WHERE id = ?").run(T - 1, created.id);

    assert.equal(resumeRun(db, created.id, T + 5).code, "RUN_OUT_OF_TIME", "the strict rule stays for anything but the owner");
    const resumed = resumeRun(db, created.id, T + 5, { owner: true });
    assert.equal(resumed.ok, true);
    assert.equal(resumed.deadline_at, T + 5 + 30 * 60_000);
    const row = getRun(db, created.id);
    assert.equal(row.state, "queued");
    assert.equal(row.deadline_at, T + 5 + 30 * 60_000);
  });
});

test("the owner can retry a failed run from where it stopped, and nothing else may", async () => {
  await withDb(async (db) => {
    const T = Date.UTC(2026, 10, 24, 9, 0);
    const created = createRun(db, { goal: "Compare three options", now: () => T });
    db.prepare("INSERT INTO run_steps(run_id, seq, title, instruction, status) VALUES (?, 1, 'Gather', 'x', 'done'), (?, 2, 'Compare', 'x', 'active'), (?, 3, 'Write', 'x', 'pending')").run(created.id, created.id, created.id);
    db.prepare("UPDATE runs SET state = 'failed', failure_reason = 'MAX_MINUTES', finished_at = ?, deadline_at = ? WHERE id = ?").run(T, T - 1, created.id);

    assert.equal(resumeRun(db, created.id, T + 5).code, "RUN_NOT_PAUSED", "only the owner may retry a failed run");
    assert.equal(resumeRun(db, created.id, T + 5, { owner: true }).ok, true);

    const row = db.prepare("SELECT state, failure_reason, finished_at FROM runs WHERE id = ?").get(created.id);
    assert.deepEqual({ ...row }, { state: "queued", failure_reason: null, finished_at: null });
    const steps = db.prepare("SELECT seq, status FROM run_steps WHERE run_id = ? ORDER BY seq").all(created.id).map((s) => `${s.seq}:${s.status}`);
    assert.deepEqual(steps, ["1:done", "2:pending", "3:pending"], "finished work is kept and the interrupted step starts again");
  });
});
