import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createCodeSessions } from "../lib/spectra/coding/session.js";
import { createCodingTools } from "../lib/spectra/coding/tools.js";
import { createCodeLoop } from "../lib/spectra/coding/loop.js";
import { createCodeHooks, createHookRunner } from "../lib/spectra/coding/hooks.js";
import { createShellTools, classify } from "../lib/spectra/shell.js";

const call = (id, name, args) => ({ id, type: "function", function: { name, arguments: JSON.stringify(args) } });

function setup({ hooks: hookConfig, enabled = true, replies }) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-code-hooksloop-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  mkdirSync(path.join(dir, "src"));
  writeFileSync(path.join(dir, "src", "a.js"), "one\n");
  // The "formatter": appends a marker line to each file it is given.
  writeFileSync(path.join(dir, "fmt.js"), "const fs = require('node:fs');\nfor (const f of process.argv.slice(2)) fs.appendFileSync(f, '// formatted\\n');\nconsole.log('formatted ' + process.argv.slice(2).join(' '));\n");
  const sessions = createCodeSessions({ db });
  const session = sessions.open({ repo: "r", mode: "bypassPermissions" }).session;
  const tools = createCodingTools({ root: dir, session, sessionStore: sessions, sessionId: session.id });
  const shell = createShellTools({ env: { ...process.env, SPECTRA_WORKSPACE: dir } });
  const audited = [];
  const hooks = createCodeHooks({
    rules: { hooks: hookConfig },
    enabled,
    runHook: createHookRunner({ shell, root: dir, classify }),
    onAudit: (event, detail) => audited.push([event, detail.event]),
  });
  const provider = { async generate() { return replies.shift() ?? { text: "done", toolCalls: [] }; } };
  const loop = createCodeLoop({ provider, tools, sessions, shell, db, hooks });
  return { dir, db, sessions, session, loop, audited };
}
const finish = ({ dir, db }) => (db.close(), rmSync(dir, { recursive: true, force: true }));
const run = (ctx) => ctx.loop.run({ session: ctx.session, goal: "g", system: "s", mode: "bypassPermissions", root: ctx.dir });
const results = (ctx) => ctx.sessions.events(ctx.session.id).filter((event) => event.kind === "tool_result").map((event) => [event.tool, event.result_code]);

test("a formatter runs after an edit and the file must be re-read before the next edit", async () => {
  const ctx = setup({
    hooks: { postEdit: [{ command: "node fmt.js ${FILES}" }] },
    replies: [
      { text: "", toolCalls: [call("r", "read_file", { path: "src/a.js" })] },
      { text: "", toolCalls: [call("e1", "edit_file", { path: "src/a.js", oldString: "one", newString: "two" })] },
      { text: "", toolCalls: [call("e2", "edit_file", { path: "src/a.js", oldString: "two", newString: "three" })] },
      { text: "", toolCalls: [call("r2", "read_file", { path: "src/a.js" })] },
      { text: "", toolCalls: [call("e3", "edit_file", { path: "src/a.js", oldString: "two", newString: "three" })] },
      { text: "ok", toolCalls: [] },
    ],
  });
  try {
    await run(ctx);
    assert.deepEqual(results(ctx), [
      ["read_file", "OK"],
      ["edit_file", "OK"],
      ["edit_file", "STALE_READ"],
      ["read_file", "OK"],
      ["edit_file", "OK"],
    ]);
    assert.match(readFileSync(path.join(ctx.dir, "src", "a.js"), "utf8").replace(/\r\n/g, "\n"), /^three\n\/\/ formatted\n/);
    assert.ok(ctx.audited.some(([event, what]) => event === "code_hook_ran" && what === "postEdit"));
  } finally {
    finish(ctx);
  }
});

test("a blocking preCommand hook stops the command with its output as the reason", async () => {
  const ctx = setup({
    hooks: { preCommand: [{ command: "node -e \"console.error('lint failed'); process.exit(1)\"", blocking: true }] },
    replies: [{ text: "", toolCalls: [call("c", "run_command", { command: "node --version" })] }, { text: "ok", toolCalls: [] }],
  });
  try {
    const result = await run(ctx);
    assert.equal(result.status, "done");
    assert.deepEqual(results(ctx), [["run_command", "HOOK_BLOCKED"]]);
    assert.ok(ctx.audited.some(([event]) => event === "code_hook_blocked"));
  } finally {
    finish(ctx);
  }
});

test("hooks that are not switched on never run, even a blocking one", async () => {
  const ctx = setup({
    enabled: false,
    hooks: { preCommand: [{ command: "node -e \"process.exit(1)\"", blocking: true }], postEdit: [{ command: "node fmt.js ${FILES}" }] },
    replies: [
      { text: "", toolCalls: [call("e1", "edit_file", { path: "src/a.js", oldString: "one", newString: "two" })] },
      { text: "", toolCalls: [call("c", "run_command", { command: "node --version" })] },
      { text: "ok", toolCalls: [] },
    ],
  });
  try {
    await run(ctx);
    assert.deepEqual(results(ctx), [["edit_file", "OK"], ["run_command", "OK"]]);
    assert.equal(readFileSync(path.join(ctx.dir, "src", "a.js"), "utf8").replace(/\r\n/g, "\n"), "two\n", "the formatter did not touch it");
    assert.deepEqual(ctx.audited, []);
  } finally {
    finish(ctx);
  }
});

test("a hook the shell would never run is refused, not run, and a blocking one blocks", async () => {
  const ctx = setup({
    hooks: { preTool: [{ command: "rm -rf /", blocking: true }] },
    replies: [{ text: "", toolCalls: [call("r", "read_file", { path: "src/a.js" })] }, { text: "ok", toolCalls: [] }],
  });
  try {
    await run(ctx);
    assert.deepEqual(results(ctx), [["read_file", "HOOK_BLOCKED"]]);
  } finally {
    finish(ctx);
  }
});

test("a turn-end hook's output goes to the owner and not into the conversation", async () => {
  const ctx = setup({
    hooks: { onStop: [{ command: "node -e \"console.log('summary for the owner')\"" }] },
    replies: [{ text: "all done", toolCalls: [] }],
  });
  try {
    const result = await run(ctx);
    assert.equal(result.hookOutput, "summary for the owner");
    assert.equal(result.text, "all done");
  } finally {
    finish(ctx);
  }
});
