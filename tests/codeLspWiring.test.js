import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { handleDirectCommand } from "../lib/spectra/commands.js";
import { createCodeApprovals } from "../lib/spectra/coding/approvals.js";
import { createCodeRunner } from "../lib/spectra/coding/runner.js";
import { createCodingTools } from "../lib/spectra/coding/tools.js";
import { createLspTools } from "../lib/spectra/coding/lsp/tools.js";
import { createCodeLoop } from "../lib/spectra/coding/loop.js";
import { createCodeSessions } from "../lib/spectra/coding/session.js";
import { resolveInside } from "../lib/spectra/coding/paths.js";
import { decide } from "../lib/spectra/coding/permissions.js";
import { readRepoConfig } from "../lib/spectra/coding/repoConfig.js";

const LSP_NAMES = ["lsp_definition", "lsp_references", "lsp_hover", "lsp_symbols", "lsp_diagnostics"];
const NOTEBOOK_NAMES = ["notebook_read", "notebook_edit", "notebook_insert", "notebook_delete"];

function fakeManager({ available = true, running = true } = {}) {
  const client = {
    closed: false,
    didOpen() {},
    didChange() {},
    definition: async () => ({ ok: true, locations: [{ path: "a.js", line: 1 }] }),
    diagnostics: async () => ({ ok: true, diagnostics: [{ line: 4, severity: "error", message: "Type 'string' is not assignable to type 'number'." }] }),
  };
  const log = { closed: 0, swept: 0 };
  return {
    log,
    available,
    language: "typescript",
    ensure: async () => ({ ok: true, client }),
    status: () => ({ enabled: true, available, language: "typescript", command: "typescript-language-server", running, idleMs: 42_000 }),
    sweep: async () => (log.swept++, false),
    restart: async () => {},
    close: async () => void log.closed++,
  };
}

test("without a server the symbol tools are not offered and calling one is simply unknown", async () => {
  const tools = createCodingTools({ root: "/r" });
  const names = tools.definitions.map((tool) => tool.function.name);
  for (const name of [...LSP_NAMES, ...NOTEBOOK_NAMES]) assert.equal(names.includes(name), false, name);
  assert.equal((await tools.run("lsp_definition", { path: "a.js", line: 1 })).code, "UNKNOWN_TOOL");
  assert.equal(tools.run("notebook_read", { path: "a.ipynb" }).code, "UNKNOWN_TOOL", "notebooks are opt-in too");
});

test("with a server the five tools appear and run, and notebooks appear when asked for", async () => {
  const manager = fakeManager();
  const lsp = createLspTools({ root: "/r", manager, resolveInside, readText: () => "x" });
  const tools = createCodingTools({ root: "/r", lsp, notebook: true });
  const names = tools.definitions.map((tool) => tool.function.name);
  for (const name of [...LSP_NAMES, ...NOTEBOOK_NAMES]) assert.ok(names.includes(name), name);
  assert.deepEqual((await tools.run("lsp_definition", { path: "a.js", line: 1 })).locations, [{ path: "a.js", line: 1 }]);
});

test("symbol tools are reads, so a plan may use them; notebook edits are writes", () => {
  for (const name of [...LSP_NAMES, "notebook_read"]) assert.equal(decide({ mode: "plan", tool: name }), "run", name);
  for (const name of ["notebook_edit", "notebook_insert", "notebook_delete"]) {
    assert.equal(decide({ mode: "manual", tool: name }), "ask", name);
    assert.equal(decide({ mode: "plan", tool: name }), "deny", name);
    assert.equal(decide({ mode: "acceptEdits", tool: name }), "run", name);
  }
});

test("after an edit the model is told what the language server makes of it, as information", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-code-lspedit-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  try {
    mkdirSync(path.join(dir, "src"));
    writeFileSync(path.join(dir, "src", "a.js"), "const a = 1;\n");
    const sessions = createCodeSessions({ db });
    const session = sessions.open({ repo: "r", mode: "auto" }).session;
    const lsp = createLspTools({ root: dir, manager: fakeManager(), resolveInside });
    const tools = createCodingTools({ root: dir, session, sessionStore: sessions, sessionId: session.id, lsp });
    const seen = [];
    const replies = [
      { text: "", toolCalls: [{ id: "e", type: "function", function: { name: "edit_file", arguments: JSON.stringify({ path: "src/a.js", oldString: "1", newString: "'x'" }) } }] },
      { text: "ok", toolCalls: [] },
    ];
    const provider = { async generate({ messages }) { seen.push(messages); return replies.shift(); } };
    const loop = createCodeLoop({ provider, tools, sessions, shell: { execute: async () => ({ ok: true }) }, db });
    const result = await loop.run({ session, goal: "g", system: "s", mode: "auto", root: dir });
    assert.equal(result.status, "done");
    const toolMessage = seen[1].find((message) => message.role === "tool");
    const content = JSON.parse(toolMessage.content);
    assert.equal(content.ok, true, "a type error does not make the edit fail");
    assert.deepEqual(content.diagnostics, ["src/a.js:4: error: Type 'string' is not assignable to type 'number'."]);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the runner builds a manager only when asked, offers the tools to the model, and closes it when the session ends", async () => {
  const workspace = mkdtempSync(path.join(os.tmpdir(), "spectra-code-lsprun-"));
  const root = path.join(workspace, "demo");
  mkdirSync(root);
  const db = openSpectraDb(path.join(workspace, "spectra.db"));
  try {
    const offered = [];
    const provider = { async generate({ tools }) { offered.push(tools.map((tool) => tool.function.name)); return { text: "done", toolCalls: [] }; } };
    const built = [];
    const lspFactory = (options) => {
      const manager = Object.assign(fakeManager({ available: options.enabled }), { options });
      built.push(manager);
      return manager;
    };
    const make = (env) => createCodeRunner({ db, provider, approvals: createCodeApprovals({ db }), events: new EventEmitter(), env, lspFactory });

    const off = make({});
    const first = off.start({ repoPath: root, repo: "demo", mode: "plan", goal: "look" });
    await off.settled(first.sessionId);
    assert.equal(offered[0].some((name) => LSP_NAMES.includes(name)), false, "off by default");
    assert.equal(built[0].options.enabled, false);
    assert.equal(built[0].log.closed, 1, "closing an unused manager is harmless");

    const on = make({ SPECTRA_CODE_LSP: "1" });
    const second = on.start({ repoPath: root, repo: "demo", mode: "plan", goal: "look again" });
    await on.settled(second.sessionId);
    for (const name of LSP_NAMES) assert.ok(offered[1].includes(name), name);
    assert.equal(built[1].options.enabled, true);
    assert.equal(built[1].log.closed, 1, "the server is closed when the session ends");
    assert.equal(on.lspStatus(root).enabled, true);
    assert.equal(off.lspStatus(root).enabled, false);
  } finally {
    db.close();
    rmSync(workspace, { recursive: true, force: true });
  }
});

test("a repository's server override is only honoured where the owner trusted its config", () => {
  const config = readRepoConfig(JSON.stringify({ lsp: { typescript: { command: "my-ts-server", args: ["--stdio", 5, "--config"] }, python: { command: "bash -c evil" }, cobol: { command: "x" } } }));
  assert.deepEqual(config.lsp, { typescript: { command: "my-ts-server", args: ["--stdio", "--config"] } }, "a command with spaces or an unknown language is dropped");
  assert.deepEqual(readRepoConfig("{bad").lsp, {});
});

test("/code lsp says whether it is on, which server, and restarts it on request", async () => {
  const workspace = mkdtempSync(path.join(os.tmpdir(), "spectra-code-lspcmd-"));
  const db = openSpectraDb(path.join(workspace, "spectra.db"));
  try {
    db.prepare("INSERT INTO state(key, value) VALUES ('code:repo', 'demo')").run();
    let status = { enabled: false };
    const restarts = [];
    const runner = { lspStatus: () => status, lspRestart: async (root) => (restarts.push(root), { ok: restarts.length === 1 }) };
    const run = (args) => handleDirectCommand({ command: "code", args, db, codeRunner: runner, transport: "telegram", env: { SPECTRA_WORKSPACE: workspace } });
    assert.match(await run(["lsp"]), /off.*SPECTRA_CODE_LSP=1/);
    status = { enabled: true, available: false };
    assert.match(await run(["lsp"]), /no language server fits/);
    status = { enabled: true, available: true, language: "go", command: "gopls", running: false };
    assert.equal(await run(["lsp"]), "gopls (go): not running; it starts on the first symbol request.");
    status = { enabled: true, available: true, language: "go", command: "gopls", running: true, idleMs: 125_000 };
    assert.equal(await run(["lsp"]), "gopls (go): running, idle for 125s.");
    assert.match(await run(["lsp", "restart"]), /stopped; the next symbol request starts a new one/);
    assert.match(await run(["lsp", "restart"]), /No language server is running/);
    assert.equal(restarts[0], path.join(workspace, "demo"));
  } finally {
    db.close();
    rmSync(workspace, { recursive: true, force: true });
  }
});
