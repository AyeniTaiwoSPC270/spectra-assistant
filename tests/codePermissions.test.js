import test from "node:test";
import assert from "node:assert/strict";
import { MODES, decide, globMatch, isMode, readRules } from "../lib/spectra/coding/permissions.js";

const call = { tool: "edit_file", relative: "src/a.js" };

test("globMatch keeps * inside a segment and lets ** cross one", () => {
  assert.equal(globMatch("src/*.js", "src/a.js"), true);
  assert.equal(globMatch("src/*.js", "src/deep/a.js"), false);
  assert.equal(globMatch("src/**/*.js", "src/deep/a.js"), true);
  assert.equal(globMatch("yarn test*", "yarn test --watch"), true);
  assert.equal(globMatch("yarn test*", "yarn build"), false);
});

test("every mode has a defined answer for reads, writes and commands", () => {
  // "ask" probes are commands shell.classify puts on its ask-list; only bypassPermissions runs them.
  const table = {
    manual: { read: "run", write: "ask", ask: "ask" },
    acceptEdits: { read: "run", write: "run", ask: "ask" },
    plan: { read: "run", write: "deny", ask: "deny" },
    auto: { read: "run", write: "run", ask: "ask" },
    dontAsk: { read: "run", write: "run", ask: "deny" },
    bypassPermissions: { read: "run", write: "run", ask: "run" },
  };
  for (const mode of MODES) {
    assert.equal(decide({ mode, tool: "read_file" }), table[mode].read, `${mode} read`);
    assert.equal(decide({ mode, tool: "edit_file" }), table[mode].write, `${mode} write`);
    assert.equal(decide({ mode, tool: "run_command", command: "yarn test" }), "run", `${mode} safe command`);
    assert.equal(decide({ mode, tool: "run_command", command: "yarn build" }), table[mode].ask, `${mode} ask-list`);
    assert.equal(decide({ mode, tool: "run_command", command: "git push origin main" }), table[mode].ask, `${mode} push`);
    assert.equal(decide({ mode, tool: "run_command", command: "rm -rf /" }), "deny", `${mode} never`);
  }
});

test("plan mode withholds writes and refuses commands that are not plain reads", () => {
  assert.equal(decide({ mode: "plan", tool: "apply_patch" }), "deny");
  assert.equal(decide({ mode: "plan", tool: "run_command", command: "node --test" }), "run");
  assert.equal(decide({ mode: "plan", tool: "run_command", command: "yarn install" }), "deny");
  assert.equal(decide({ mode: "plan", tool: "todo_write" }), "run");
});

test("repo rules win in the documented order and deny beats every mode", () => {
  const rules = {
    deny: [{ tool: "run_command", match: "pm2 *" }],
    ask: [{ tool: "edit_file", path: "config*.env" }],
    allow: [{ tool: "run_command", match: "yarn test*" }],
  };
  assert.equal(decide({ mode: "bypassPermissions", tool: "run_command", command: "pm2 restart spectra", rules }), "deny");
  assert.equal(decide({ mode: "acceptEdits", tool: "edit_file", relative: "config.env", rules }), "ask");
  assert.equal(decide({ mode: "manual", tool: "run_command", command: "yarn test --watch=false", rules }), "run");
  assert.equal(decide({ mode: "manual", tool: "run_command", command: "yarn build" }), "ask");
  assert.equal(decide({ mode: "dontAsk", tool: "edit_file", relative: "config.env", rules }), "deny");
});

test("an invalid rules file grants nothing and an unknown mode falls back to manual", () => {
  assert.deepEqual(readRules("{not json"), { deny: [], ask: [], allow: [] });
  assert.deepEqual(readRules('{"permissions":{"allow":[{"tool":"run_command"}]}}').allow, [{ tool: "run_command" }]);
  assert.equal(isMode("auto"), true);
  assert.equal(isMode("yolo"), false);
  assert.equal(decide({ mode: "yolo", tool: "edit_file" }), "ask");
  assert.equal(decide({ tool: "edit_file" }), "ask");
});
