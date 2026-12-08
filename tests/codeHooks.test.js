import test from "node:test";
import assert from "node:assert/strict";
import { createCodeHooks, substitute } from "../lib/spectra/coding/hooks.js";

test("only the three named variables are substituted, and they are shell-quoted", () => {
  assert.equal(substitute("a ${TOOL} b ${SESSION} c ${FILES}", { tool: "edit_file", session: 7, files: ["src/a b.js"] }), "a 'edit_file' b '7' c 'src/a b.js'");
  assert.equal(substitute("${HOME} ${PATH}", { tool: "x", session: 1, files: [] }), "'' ''");
  assert.equal(substitute("${FILES}", { files: ["it's.js", "b.js"] }), "'it'\\''s.js' 'b.js'", "a quote in a file name cannot break out");
});

test("a non-blocking hook contributes output and never blocks", async () => {
  const ran = [];
  const hooks = createCodeHooks({
    rules: { hooks: { postEdit: [{ command: "format ${FILES}", timeoutSeconds: 5 }] } },
    runHook: async (command) => {
      ran.push(command);
      return { ok: true, exitCode: 0, stdout: "formatted", stderr: "" };
    },
  });
  const result = await hooks.afterEdit({ files: ["a.js"], tool: "edit_file", sessionId: 1 });
  assert.equal(result.blocked, false);
  assert.equal(result.output, "formatted");
  assert.deepEqual(ran, ["format 'a.js'"]);
});

test("a blocking hook with a non-zero exit stops the action", async () => {
  const hooks = createCodeHooks({
    rules: { hooks: { preCommand: [{ command: "yarn lint", blocking: true }] } },
    runHook: async () => ({ ok: false, exitCode: 2, stdout: "", stderr: "lint failed" }),
  });
  const result = await hooks.beforeCommand({ command: "yarn test", tool: "run_command", sessionId: 1 });
  assert.equal(result.blocked, true);
  assert.equal(result.code, "HOOK_BLOCKED");
  assert.match(result.output, /lint failed/);
});

test("a blocking hook that cannot run fails closed, and output is capped", async () => {
  const failing = createCodeHooks({
    rules: { hooks: { preTool: [{ command: "check", blocking: true }] } },
    runHook: async () => ({ ok: false, exitCode: null, stdout: "", stderr: "" }),
  });
  assert.equal((await failing.beforeTool({ tool: "edit_file", sessionId: 1 })).blocked, true);

  const throwing = createCodeHooks({
    rules: { hooks: { preTool: [{ command: "check", blocking: true }] } },
    runHook: async () => {
      throw new Error("spawn failed");
    },
  });
  assert.equal((await throwing.beforeTool({ tool: "edit_file", sessionId: 1 })).blocked, true);

  const chatty = createCodeHooks({
    rules: { hooks: { postEdit: [{ command: "noisy" }] } },
    runHook: async () => ({ ok: true, exitCode: 0, stdout: "x".repeat(10_000), stderr: "" }),
  });
  assert.ok((await chatty.afterEdit({ files: [], tool: "edit_file", sessionId: 1 })).output.length <= 2_000);
});

test("a non-blocking hook that fails is reported but does not stop anything", async () => {
  const hooks = createCodeHooks({
    rules: { hooks: { postEdit: [{ command: "format" }] } },
    runHook: async () => ({ ok: false, exitCode: 1, stdout: "", stderr: "prettier not found" }),
  });
  const result = await hooks.afterEdit({ files: ["a.js"], tool: "edit_file", sessionId: 1 });
  assert.equal(result.blocked, false);
  assert.match(result.output, /prettier not found[\s\S]*that hook failed/);
});

test("hooks do nothing until they are switched on, and declared() still says they exist", async () => {
  let ran = 0;
  const hooks = createCodeHooks({
    rules: { hooks: { preCommand: [{ command: "yarn lint", blocking: true }] } },
    enabled: false,
    runHook: async () => (ran += 1, { ok: false, exitCode: 1, stdout: "", stderr: "" }),
  });
  assert.equal(hooks.declared(), true);
  assert.equal(hooks.enabled(), false);
  assert.deepEqual(await hooks.beforeCommand({ sessionId: 1 }), { blocked: false, ran: false, output: "" });
  assert.equal(ran, 0, "an unswitched hook never runs, even a blocking one");
  assert.equal(createCodeHooks({ rules: {}, runHook: async () => ({ ok: true }) }).declared(), false);
});

test("every run is audited with its event and exit code, and the timeout is kept between 1 and 120 seconds", async () => {
  const audited = [];
  const timeouts = [];
  const hooks = createCodeHooks({
    rules: { hooks: { postEdit: [{ command: "a", timeoutSeconds: 9999 }, { command: "b", timeoutSeconds: 0 }, { command: "c" }], preCommand: [{ command: "d", blocking: true }] } },
    onAudit: (event, detail) => audited.push([event, detail.event, detail.exitCode]),
    runHook: async (command, { timeoutMs }) => (timeouts.push(timeoutMs), { ok: command !== "d", exitCode: command === "d" ? 3 : 0, stdout: "", stderr: "" }),
  });
  await hooks.afterEdit({ files: [], tool: "edit_file", sessionId: 1 });
  await hooks.beforeCommand({ sessionId: 1 });
  assert.deepEqual(timeouts, [120_000, 60_000, 60_000, 60_000], "a zero or missing timeout falls back to 60 seconds");
  assert.deepEqual(audited, [
    ["code_hook_ran", "postEdit", 0],
    ["code_hook_ran", "postEdit", 0],
    ["code_hook_ran", "postEdit", 0],
    ["code_hook_blocked", "preCommand", 3],
  ]);
});
