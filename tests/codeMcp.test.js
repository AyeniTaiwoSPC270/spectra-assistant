import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createCodeSessions } from "../lib/spectra/coding/session.js";
import { createCodingTools } from "../lib/spectra/coding/tools.js";
import { createCodeLoop } from "../lib/spectra/coding/loop.js";
import { createCodeApprovals } from "../lib/spectra/coding/approvals.js";
import { createCodeRunner } from "../lib/spectra/coding/runner.js";
import { createCodeMcpTools } from "../lib/spectra/coding/mcpTools.js";
import { decide, isMcpTool } from "../lib/spectra/coding/permissions.js";
import { readRepoConfig } from "../lib/spectra/coding/repoConfig.js";
import { filterTools } from "../lib/spectra/toolGroups.js";

const definition = (name) => ({ type: "function", function: { name, description: name, parameters: { type: "object", properties: {}, additionalProperties: false } } });

function fakeMcp({ servers = ["search", "docs"], tools = ["search__issues", "docs__read"], calls = [] } = {}) {
  return {
    toolDefinitions: tools.map(definition),
    handles: (name) => tools.includes(name),
    execute: async (name, args) => (calls.push([name, args]), { ok: true, content: `result of ${name}` }),
    ready: async () => [],
    summary: () => ({ servers }),
    calls,
  };
}

test("an MCP tool asks in manual and acceptEdits, is denied in plan, and runs in plan only on a read-only server", () => {
  assert.equal(isMcpTool("search__issues"), true);
  assert.equal(isMcpTool("read_file"), false);
  assert.equal(decide({ mode: "manual", tool: "search__issues" }), "ask");
  assert.equal(decide({ mode: "acceptEdits", tool: "search__issues" }), "ask");
  assert.equal(decide({ mode: "plan", tool: "search__issues" }), "deny");
  assert.equal(decide({ mode: "plan", tool: "search__issues", readOnlyServers: ["search"] }), "run");
  assert.equal(decide({ mode: "plan", tool: "docs__read", readOnlyServers: ["search"] }), "deny", "only the named server");
  assert.equal(decide({ mode: "auto", tool: "search__issues" }), "run");
  assert.equal(decide({ mode: "dontAsk", tool: "docs__read", rules: { deny: [{ tool: "docs__read" }] } }), "deny", "deny rules still win");
});

test("MCP tools are offered only when switched on, and toolGroups maps them to the mcp group", () => {
  const off = createCodeMcpTools({ mcp: fakeMcp(), enabled: false });
  assert.deepEqual(off.definitions(), []);
  assert.equal(off.handles("search__issues"), false);
  const on = createCodeMcpTools({ mcp: fakeMcp(), enabled: true });
  assert.deepEqual(on.definitions().map((tool) => tool.function.name), ["search__issues", "docs__read"]);
  assert.equal(on.handles("docs__read"), true);
  const kept = filterTools([...on.definitions(), definition("read_file")], { toolGroups: ["mcp"] }).map((tool) => tool.function.name);
  assert.deepEqual(kept, ["search__issues", "docs__read"]);
  assert.equal(createCodeMcpTools({ mcp: null, enabled: true }).enabled, false, "no client means nothing to offer");
});

test("a configured server with no tools is reported as unreachable", () => {
  const mcp = fakeMcp({ servers: ["search", "docs", "broken"] });
  assert.deepEqual(createCodeMcpTools({ mcp, enabled: true }).unreachable(), ["broken"]);
  assert.deepEqual(createCodeMcpTools({ mcp, enabled: false }).unreachable(), []);
});

test("the repo can mark servers read-only but cannot switch MCP on for itself", () => {
  const config = readRepoConfig(JSON.stringify({ mcp: { enabled: true, readOnly: ["search", 5, " docs "] } }));
  assert.deepEqual(config.mcp.readOnly, ["search", "docs"]);
  assert.equal(config.mcp.enabled, true, "the file's own flag is read, but the runner does not use it to switch anything on");
  assert.deepEqual(readRepoConfig("{broken").mcp, { enabled: false, readOnly: [] });
});

function loopFor({ mcp, replies }) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-code-mcp-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  const sessions = createCodeSessions({ db });
  const session = sessions.open({ repo: "r", mode: "auto" }).session;
  const tools = createCodingTools({ root: dir, session, sessionStore: sessions, sessionId: session.id });
  const offered = [];
  const provider = { async generate({ tools: definitions }) { offered.push(definitions.map((tool) => tool.function.name)); return replies.shift() ?? { text: "done", toolCalls: [] }; } };
  const loop = createCodeLoop({ provider, tools, sessions, shell: { execute: async () => ({ ok: true, exitCode: 0 }) }, db, mcp });
  return { dir, db, sessions, session, loop, offered };
}
const mcpCall = (name) => ({ id: name, type: "function", function: { name, arguments: "{}" } });
const results = (ctx) => ctx.sessions.events(ctx.session.id).filter((event) => event.kind === "tool_result").map((event) => [event.tool, event.result_code]);

test("a loop with MCP on shows the tools and runs them; with it off the same call is just unknown", async () => {
  const calls = [];
  const on = loopFor({ mcp: createCodeMcpTools({ mcp: fakeMcp({ calls }), enabled: true }), replies: [{ text: "", toolCalls: [mcpCall("docs__read")] }, { text: "ok", toolCalls: [] }] });
  try {
    await on.loop.run({ session: on.session, goal: "g", system: "s", mode: "auto", root: on.dir });
    assert.ok(on.offered[0].includes("docs__read"));
    assert.deepEqual(calls, [["docs__read", {}]]);
    assert.deepEqual(results(on), [["docs__read", "OK"]]);
  } finally {
    on.db.close();
    rmSync(on.dir, { recursive: true, force: true });
  }
  const off = loopFor({ mcp: createCodeMcpTools({ mcp: fakeMcp({ calls }), enabled: false }), replies: [{ text: "", toolCalls: [mcpCall("docs__read")] }, { text: "ok", toolCalls: [] }] });
  try {
    await off.loop.run({ session: off.session, goal: "g", system: "s", mode: "auto", root: off.dir });
    assert.equal(off.offered[0].some((name) => name.includes("__")), false);
    assert.deepEqual(results(off), [], "an unknown tool never reaches the client");
    assert.equal(calls.length, 1, "the client was not called the second time");
  } finally {
    off.db.close();
    rmSync(off.dir, { recursive: true, force: true });
  }
});

test("in plan mode only a read-only server's tools run", async () => {
  const calls = [];
  const ctx = loopFor({
    mcp: createCodeMcpTools({ mcp: fakeMcp({ calls }), enabled: true, readOnly: ["search"] }),
    replies: [{ text: "", toolCalls: [mcpCall("search__issues"), mcpCall("docs__read")] }, { text: "ok", toolCalls: [] }],
  });
  try {
    await ctx.loop.run({ session: ctx.session, goal: "g", system: "s", mode: "plan", root: ctx.dir });
    assert.deepEqual(calls.map(([name]) => name), ["search__issues"]);
    assert.deepEqual(results(ctx), [["search__issues", "OK"]]);
  } finally {
    ctx.db.close();
    rmSync(ctx.dir, { recursive: true, force: true });
  }
});

test("the runner offers MCP tools only after the owner switches them on, and says so once when a server is down", async () => {
  const workspace = mkdtempSync(path.join(os.tmpdir(), "spectra-code-mcprun-"));
  const root = path.join(workspace, "demo");
  mkdirSync(path.join(root, ".spectra"), { recursive: true });
  writeFileSync(path.join(root, ".spectra", "code.json"), JSON.stringify({ mcp: { enabled: true } }));
  const db = openSpectraDb(path.join(workspace, "spectra.db"));
  try {
    const seen = [];
    const provider = { async generate({ tools }) { seen.push(tools.map((tool) => tool.function.name)); return { text: "done", toolCalls: [] }; } };
    const mcp = fakeMcp({ servers: ["search", "docs", "broken"] });
    const runner = createCodeRunner({ db, provider, approvals: createCodeApprovals({ db }), events: new EventEmitter(), env: {}, mcp });

    const first = runner.start({ repoPath: root, repo: "demo", mode: "plan", goal: "look" });
    await runner.settled(first.sessionId);
    assert.equal(seen[0].some((name) => name.includes("__")), false, "the repository's own enabled flag does not switch anything on");

    db.prepare("INSERT INTO state(key, value) VALUES (?, 'on')").run(`code:mcp:${root}`);
    const second = runner.start({ repoPath: root, repo: "demo", mode: "plan", goal: "look again" });
    await runner.settled(second.sessionId);
    assert.ok(seen[1].includes("search__issues") && seen[1].includes("docs__read"));
    const notes = runner.sessions.events(second.sessionId).filter((event) => event.tool === "mcp").map((event) => event.result_code);
    assert.deepEqual(notes, ["MCP_FAILED_broken"]);
  } finally {
    db.close();
    rmSync(workspace, { recursive: true, force: true });
  }
});
