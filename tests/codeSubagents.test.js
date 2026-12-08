import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createCodeSessions } from "../lib/spectra/coding/session.js";
import { createCodingTools } from "../lib/spectra/coding/tools.js";
import { createCodeLoop } from "../lib/spectra/coding/loop.js";
import { createSubagents, resolveAgentTools } from "../lib/spectra/coding/subagents.js";


const agentFile = (tools) => ({ name: "reviewer", description: "Reads diffs", body: "You review changes.", tools });

function setup({ agent = agentFile(["read_file", "grep"]), outcome = { status: "done", verifyState: "none" }, result = { text: "Looks fine; one nit in a.js.", costUsd: 0.02 } } = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-code-subagents-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  const added = [];
  const removed = [];
  const started = [];
  const worktrees = {
    add: (input) => (added.push(input), { ok: true, path: path.join(dir, ".spectra", "worktrees", input.slug) }),
    remove: (input) => (removed.push(input), { ok: true }),
  };
  const runner = {
    start: (input) => (started.push(input), { ok: true, sessionId: 40 }),
    settled: async () => result,
    state: () => outcome,
  };
  const subagents = createSubagents({
    root: dir, db, runner, worktrees, repo: "demo", mode: "acceptEdits",
    loadAgent: (root, name) => (name === "reviewer" ? agent : null),
    diffStat: () => " M a.js\n?? b.js\n",
  });
  return { dir, db, subagents, added, removed, started };
}
const done = ({ dir, db }) => (db.close(), rmSync(dir, { recursive: true, force: true }));

test("a delegation makes one worktree, starts a child with exactly the listed tools and returns a summary", async () => {
  const ctx = setup();
  try {
    const reply = await ctx.subagents.delegate({ agent: "reviewer", goal: "look at the diff", parent: { id: 3, mode: "manual", repo: "demo" } });
    assert.equal(reply.ok, true);
    assert.equal(reply.summary, "Looks fine; one nit in a.js.");
    assert.equal(reply.diffStat, "2 changed file(s)");
    assert.equal(reply.verified, false);
    assert.equal(ctx.added.length, 1);
    assert.equal(ctx.added[0].branch, "spectra/3-reviewer-1");
    assert.deepEqual(ctx.started[0].toolNames, ["read_file", "grep"]);
    assert.equal(ctx.started[0].depth, 1);
    assert.equal(ctx.started[0].mode, "manual", "the child inherits the parent's mode, never a looser one");
    assert.match(ctx.started[0].goal, /^You review changes\.\n\nlook at the diff$/);
    assert.match(ctx.db.prepare("SELECT detail FROM code_jobs").get().detail, /agent reviewer: \$0\.0200/);
  } finally {
    done(ctx);
  }
});

test("an agent gets run_command only if its file asks for it, and an unknown tool is dropped with a warning", async () => {
  assert.deepEqual(resolveAgentTools(["read_file", "run_command"]).tools, ["read_file", "run_command"]);
  assert.equal(resolveAgentTools(["read_file", "grep"]).tools.includes("run_command"), false);
  assert.deepEqual(resolveAgentTools(undefined).tools, ["read_file", "glob", "grep"], "no tools line means look-only");
  const odd = resolveAgentTools(["read_file", "launch_missiles", "delegate_coding_agent"]);
  assert.deepEqual(odd.tools, ["read_file"]);
  assert.equal(odd.warnings.length, 2);
  const ctx = setup({ agent: agentFile(["read_file", "launch_missiles"]) });
  try {
    const reply = await ctx.subagents.delegate({ agent: "reviewer", goal: "g", parent: { id: 1 } });
    assert.equal(reply.ok, true);
    assert.match(reply.warnings[0], /launch_missiles/);
  } finally {
    done(ctx);
  }
});

test("a subagent cannot start another, and an unknown agent is refused", async () => {
  const ctx = setup();
  try {
    assert.equal((await ctx.subagents.delegate({ agent: "reviewer", goal: "g", parent: { id: 1 }, depth: 1 })).code, "NO_NESTING");
    assert.equal((await ctx.subagents.delegate({ agent: "ghost", goal: "g", parent: { id: 1 } })).code, "UNKNOWN_AGENT");
    assert.equal(ctx.added.length, 0, "a refused delegation makes no worktree");
  } finally {
    done(ctx);
  }
});

test("a failed child reports it and keeps its worktree", async () => {
  const ctx = setup({ outcome: { status: "failed", verifyState: "none" } });
  try {
    const reply = await ctx.subagents.delegate({ agent: "reviewer", goal: "g", parent: { id: 1 } });
    assert.equal(reply.ok, false);
    assert.equal(reply.code, "CHILD_FAILED");
    assert.ok(reply.worktree);
    assert.deepEqual(ctx.removed, [], "the worktree was not deleted");
    assert.equal(ctx.db.prepare("SELECT state FROM code_jobs").get().state, "failed");
  } finally {
    done(ctx);
  }
});

test("the delegation tool is offered at the top level only, and refuses nesting itself", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-code-subtools-"));
  try {
    const subagents = { delegate: async () => ({ ok: true, summary: "done" }) };
    const names = (tools) => tools.definitions.map((tool) => tool.function.name);
    assert.ok(names(createCodingTools({ root: dir, subagents, depth: 0 })).includes("delegate_coding_agent"));
    assert.equal(names(createCodingTools({ root: dir, subagents, depth: 1 })).includes("delegate_coding_agent"), false);
    assert.equal(names(createCodingTools({ root: dir })).includes("delegate_coding_agent"), false, "nothing to delegate to means no tool");
    assert.deepEqual(await createCodingTools({ root: dir, subagents, depth: 0 }).run("delegate_coding_agent", { agent: "reviewer", goal: "g" }), { ok: true, summary: "done" });
    assert.equal((await createCodingTools({ root: dir, subagents, depth: 1 }).run("delegate_coding_agent", { agent: "reviewer", goal: "g" })).code, "NO_NESTING");
    assert.equal((await createCodingTools({ root: dir, subagents }).run("delegate_coding_agent", { agent: "reviewer" })).code, "BAD_ARGS");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a restricted session cannot call a tool it was not given, even by inventing the call", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-code-restrict-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  try {
    mkdirSync(path.join(dir, "src"));
    writeFileSync(path.join(dir, "src", "a.js"), "one\n");
    const sessions = createCodeSessions({ db });
    const session = sessions.open({ repo: "r", mode: "bypassPermissions" }).session;
    const tools = createCodingTools({ root: dir, session, sessionStore: sessions, sessionId: session.id });
    const offered = [];
    const calls = [
      { id: "1", type: "function", function: { name: "write_file", arguments: JSON.stringify({ path: "src/a.js", content: "pwned\n" }) } },
      { id: "2", type: "function", function: { name: "run_command", arguments: JSON.stringify({ command: "ls" }) } },
      { id: "3", type: "function", function: { name: "read_file", arguments: JSON.stringify({ path: "src/a.js" }) } },
    ];
    const provider = {
      async generate({ tools: definitions }) {
        offered.push(definitions.map((tool) => tool.function.name));
        return offered.length === 1 ? { text: "", toolCalls: calls } : { text: "done", toolCalls: [] };
      },
    };
    let shellRan = false;
    const shell = { execute: async () => ((shellRan = true), { ok: true, exitCode: 0 }) };
    const loop = createCodeLoop({ provider, tools, sessions, shell, db });
    const result = await loop.run({ session, goal: "g", system: "s", mode: "bypassPermissions", root: dir, toolNames: ["read_file", "grep"] });
    assert.equal(result.status, "done");
    assert.deepEqual(offered[0].sort(), ["grep", "read_file"], "only the granted tools are shown to the model");
    assert.equal(shellRan, false);
    const codes = sessions.events(session.id).filter((event) => event.kind === "tool_call").map((event) => [event.tool, event.result_code ?? event.verdict]);
    assert.deepEqual(codes.slice(0, 2), [["write_file", "NOT_ALLOWED"], ["run_command", "NOT_ALLOWED"]]);
    assert.equal(sessions.events(session.id).some((event) => event.tool === "read_file" && event.kind === "tool_result" && event.result_code === "OK"), true);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the runner delegates from chat: a real worktree, a child session that only reads, a job row at the end", async () => {
  const { execFileSync } = await import("node:child_process");
  const { EventEmitter } = await import("node:events");
  const { createCodeApprovals } = await import("../lib/spectra/coding/approvals.js");
  const { createCodeRunner } = await import("../lib/spectra/coding/runner.js");
  const workspace = mkdtempSync(path.join(os.tmpdir(), "spectra-code-agentrun-"));
  const root = path.join(workspace, "demo");
  mkdirSync(path.join(root, ".spectra", "agents"), { recursive: true });
  const git = (...args) => execFileSync("git", args, { cwd: root, stdio: ["ignore", "pipe", "pipe"] }).toString("utf8").trim();
  git("init", "-q", "-b", "main");
  git("config", "user.email", "t@example.com");
  git("config", "user.name", "t");
  writeFileSync(path.join(root, "a.js"), "one\n");
  writeFileSync(path.join(root, ".spectra", "agents", "reviewer.md"), "---\nname: reviewer\ndescription: Reads diffs\ntools: read_file, grep\n---\nYou review changes.");
  git("add", ".");
  git("commit", "-qm", "initial");
  const db = openSpectraDb(path.join(workspace, "spectra.db"));
  try {
    const seen = [];
    const provider = { async generate(request) { seen.push(request); return { text: "Reviewed: nothing wrong.", toolCalls: [] }; } };
    const runner = createCodeRunner({ db, provider, approvals: createCodeApprovals({ db }), events: new EventEmitter(), env: {} });
    assert.equal(runner.agent({ repoPath: root, repo: "demo", agent: "ghost", goal: "x" }).code, "UNKNOWN_AGENT");
    assert.equal(runner.agent({ repoPath: root, repo: "demo", agent: "reviewer", goal: "look at a.js" }).ok, true);
    await runner.agentsSettled();
    assert.deepEqual(seen[0].tools.map((tool) => tool.function.name).sort(), ["grep", "read_file"]);
    assert.match(seen[0].messages[0].content, /You review changes\.\n\nlook at a\.js/);
    const job = db.prepare("SELECT state, detail FROM code_jobs").get();
    assert.equal(job.state, "done");
    assert.match(job.detail, /agent reviewer/);
  } finally {
    db.close();
    rmSync(workspace, { recursive: true, force: true });
  }
});
