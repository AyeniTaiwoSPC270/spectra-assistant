import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createRun, getRun } from "../lib/spectra/runs.js";
import { addGrant, approveRunAction, createActionGate, NEVER_AUTO, pendingActions } from "../lib/spectra/autonomy.js";
import { LOCKED_FREE, appForTool, createRules } from "../lib/spectra/rules.js";

async function withDb(run) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-rules-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  try {
    await run(db);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

const T = 1_800_000_000_000;
const newRun = (db, autonomy = "act_with_approval") => getRun(db, createRun(db, { goal: "Post the launch note", autonomy, now: T }).id);
const gateFor = (db, extra = {}) => createActionGate({ db, now: () => T, rules: createRules(db, { now: () => T }), ...extra });

test("without rules the gate behaves exactly as before", async () => {
  await withDb(async (db) => {
    const gate = createActionGate({ db, now: () => T });
    const decision = await gate.authorize({ run: newRun(db), stepId: 1, tool: "post_message", args: { text: "hi" } });
    assert.equal(decision.decision, "ask");
  });
});

test("a hand-off rule denies the action and creates nothing to approve", async () => {
  await withDb(async (db) => {
    const rules = createRules(db, { now: () => T });
    assert.equal(rules.setMode("send_message", "handoff").ok, true);
    const gate = createActionGate({ db, now: () => T, rules });
    const run = newRun(db);
    const decision = await gate.authorize({ run, stepId: 1, tool: "post_message", args: { text: "hi" } });
    assert.equal(decision.decision, "deny");
    assert.equal(decision.code, "RULE_HAND_OFF");
    assert.equal(pendingActions(db, run.id).length, 0);
  });
});

test("act freely still shows the first use, then lets the class through", async () => {
  await withDb(async (db) => {
    const rules = createRules(db, { now: () => T });
    rules.setMode("send_message", "free");
    const gate = createActionGate({ db, now: () => T, rules });
    const run = newRun(db);

    const first = await gate.authorize({ run, stepId: 1, tool: "post_message", args: { text: "one" } });
    assert.equal(first.decision, "ask");
    const pending = pendingActions(db, run.id);
    assert.equal(pending.length, 1);
    assert.equal(pending[0].first_use, 1);

    approveRunAction(db, pending[0].id, { now: T });
    assert.equal(rules.ruleRow("send_message").first_use_confirmed, 1);

    const second = await gate.authorize({ run, stepId: 2, tool: "post_message", args: { text: "two" } });
    assert.equal(second.decision, "allow");
    assert.equal(second.granted, true);
    const row = db.prepare("SELECT decided_via FROM run_actions WHERE id = ?").get(second.approvalId);
    assert.equal(row.decided_via, "rule");
  });
});

test("a critic concern sends an act-freely action to the owner", async () => {
  await withDb(async (db) => {
    const rules = createRules(db, { now: () => T });
    rules.setMode("send_message", "free");
    rules.confirmFirstUse("send_message");
    const critic = { check: async () => ({ matches: false, concerns: ["not what the goal asked"] }) };
    const gate = createActionGate({ db, now: () => T, rules, critic });
    const decision = await gate.authorize({ run: newRun(db), stepId: 1, tool: "post_message", args: { text: "x" } });
    assert.equal(decision.decision, "ask");
  });
});

test("locked classes cannot be loosened but can be made stricter", async () => {
  await withDb(async (db) => {
    const rules = createRules(db, { now: () => T });
    assert.deepEqual(rules.setMode("shell_command", "free"), { ok: false, code: "LOCKED_CLASS" });
    assert.deepEqual(rules.setMode("payment", "ask"), { ok: false, code: "LOCKED_CLASS" });
    assert.deepEqual(rules.setMode("nonsense", "ask"), { ok: false, code: "UNKNOWN_CLASS" });
    assert.deepEqual(rules.setMode("send_message", "sometimes"), { ok: false, code: "INVALID_MODE" });
    assert.equal(rules.setMode("shell_command", "handoff").ok, true);
    const gate = createActionGate({ db, now: () => T, rules });
    const decision = await gate.authorize({ run: newRun(db), stepId: 1, tool: "run_command", args: { command: "ls" } });
    assert.equal(decision.code, "RULE_HAND_OFF");
    assert.equal(rules.modeFor("payment"), "handoff");
  });
});

test("the locked list matches the gate's never-auto list", () => {
  for (const actionClass of NEVER_AUTO) {
    if (actionClass === "payment") continue;
    assert.ok(LOCKED_FREE.includes(actionClass), `${actionClass} must be locked against Act freely`);
  }
  for (const actionClass of LOCKED_FREE) assert.ok(NEVER_AUTO.has(actionClass), `${actionClass} is not never-auto`);
});

test("changing a rule resets the first-use confirmation", async () => {
  await withDb(async (db) => {
    const rules = createRules(db, { now: () => T });
    rules.setMode("send_message", "free");
    rules.confirmFirstUse("send_message");
    assert.equal(rules.ruleRow("send_message").first_use_confirmed, 1);
    rules.setMode("send_message", "ask");
    assert.equal(rules.ruleRow("send_message").first_use_confirmed, 0);
    rules.setMode("send_message", "free");
    assert.equal(rules.ruleRow("send_message").first_use_confirmed, 0);
  });
});

test("a read-only app lets her look but not draft or change", async () => {
  await withDb(async (db) => {
    const rules = createRules(db, { now: () => T });
    rules.setCeiling("mail", "read");
    const gate = createActionGate({ db, now: () => T, rules });
    const run = newRun(db, "draft");
    const draft = await gate.authorize({ run, stepId: 1, tool: "draft_email_reply", args: { to: "a@b.c" } });
    assert.equal(draft.decision, "deny");
    assert.equal(draft.code, "APP_READ_ONLY");
    const read = await gate.authorize({ run, stepId: 2, tool: "read_email", args: {} });
    assert.equal(read.decision, "allow");
  });
});

test("a draft-only app lets her prepare but not send", async () => {
  await withDb(async (db) => {
    const rules = createRules(db, { now: () => T });
    rules.setCeiling("messages", "draft");
    const gate = createActionGate({ db, now: () => T, rules });
    const run = newRun(db);
    const prepared = await gate.authorize({ run, stepId: 1, tool: "draft_message", args: { text: "hi" } });
    assert.equal(prepared.decision, "allow");
    const sent = await gate.authorize({ run, stepId: 2, tool: "post_message", args: { text: "hi" } });
    assert.equal(sent.decision, "deny");
    assert.equal(sent.code, "APP_DRAFT_ONLY");
  });
});

test("an ask ceiling beats a per-run grant and a standing act-freely rule", async () => {
  await withDb(async (db) => {
    const rules = createRules(db, { now: () => T });
    rules.setCeiling("mcp:files", "ask");
    const gate = createActionGate({ db, now: () => T, rules });
    const run = newRun(db);
    addGrant(db, { runId: run.id, actionClass: "external_mcp_write", maxActions: 5, now: T });
    // Confirm the grant's first use so only the ceiling can be what asks.
    db.prepare("UPDATE run_grants SET first_use_confirmed = 1 WHERE run_id = ?").run(run.id);
    const decision = await gate.authorize({ run, stepId: 1, tool: "files__write", args: { path: "a" } });
    assert.equal(decision.decision, "ask");

    rules.setMode("external_mcp_write", "free");
    rules.confirmFirstUse("external_mcp_write");
    const again = await gate.authorize({ run, stepId: 2, tool: "files__write", args: { path: "b" } });
    assert.equal(again.decision, "ask");
  });
});

test("a per-run grant still covers a class whose rule is Ask", async () => {
  await withDb(async (db) => {
    const gate = gateFor(db);
    const run = newRun(db);
    addGrant(db, { runId: run.id, actionClass: "send_message", maxActions: 5, now: T });
    db.prepare("UPDATE run_grants SET first_use_confirmed = 1 WHERE run_id = ?").run(run.id);
    const decision = await gate.authorize({ run, stepId: 1, tool: "post_message", args: { text: "hi" } });
    assert.equal(decision.decision, "allow");
  });
});

test("setting drafts to Ask makes a draft wait, while making files stays free", async () => {
  await withDb(async (db) => {
    const rules = createRules(db, { now: () => T });
    rules.setMode("draft", "ask");
    const gate = createActionGate({ db, now: () => T, rules });
    const run = newRun(db);
    const made = await gate.authorize({ run, stepId: 1, tool: "write_document", args: { title: "x" } });
    assert.equal(made.decision, "allow");
    const drafted = await gate.authorize({ run, stepId: 2, tool: "draft_message", args: { text: "x" } });
    assert.equal(drafted.decision, "ask");
  });
});

test("tools are mapped to apps", () => {
  assert.equal(appForTool("read_email"), "mail");
  assert.equal(appForTool("notion_search"), "notion");
  assert.equal(appForTool("browse_page"), "browser");
  assert.equal(appForTool("files__write"), "mcp:files");
  assert.equal(appForTool("remember"), null);
});

test("no tool a model can call reaches the rules", () => {
  for (const file of ["toolbelt.js", "runTools.js", "taskTools.js", "mellowTools.js", "actions.js"]) {
    const source = readFileSync(new URL(`../lib/spectra/${file}`, import.meta.url), "utf8");
    assert.equal(/from\s+["']\.\/rules\.js["']/.test(source), false, `${file} must not import rules.js`);
  }
});
