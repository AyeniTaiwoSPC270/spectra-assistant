import test from "node:test";
import assert from "node:assert/strict";
import { DEFERRED, NEVER_RUN, gate } from "../scripts/livecheck/safety.js";
import { probes } from "../scripts/livecheck/probes/index.js";
import { classifyTool } from "../lib/spectra/autonomy.js";
import { ALL_KEYS, BASE_ENV, PUBLIC_LOOKUP, buildToolRegistry } from "../lib/spectra/toolRegistry.js";

test("tier 1 probes always run", () => {
  assert.deepEqual(gate({ probe: { tool: "get_weather", tier: 1 }, writes: false }), { run: true });
});

test("tier 2 probes need --writes", () => {
  assert.equal(gate({ probe: { tool: "add_goal", tier: 2 }, writes: false }).run, false);
  assert.match(gate({ probe: { tool: "add_goal", tier: 2 }, writes: false }).reason, /--writes/);
  assert.deepEqual(gate({ probe: { tool: "add_goal", tier: 2 }, writes: true }), { run: true });
});

test("gate fails closed: only tier 1 and tier 2 (with writes === true) run", () => {
  for (const tier of [3, undefined, "2", "1", null]) {
    const verdict = gate({ probe: { tool: "get_weather", tier }, writes: true });
    assert.equal(verdict.run, false, String(tier));
    assert.equal(verdict.reason, `unknown tier ${tier}`);
  }
  assert.equal(gate({ probe: { tool: "add_goal", tier: 2 }, writes: "false" }).run, false);
  assert.equal(gate({ probe: { tool: "add_goal", tier: 2 }, writes: "true" }).run, false);
});

test("the browser tools that drive the shared logged-in session are never run", () => {
  for (const tool of ["browse_page", "browse_screenshot"]) assert.match(NEVER_RUN.get(tool), /shared logged-in browser/);
  assert.match(NEVER_RUN.get("revise_persona"), /process.env, which the registry cannot redirect/);
  for (const tool of ["write_document", "revise_document"]) assert.match(NEVER_RUN.get(tool), /no executor wired/);
});

test("a never-run tool is refused even with --writes and a probe", () => {
  const verdict = gate({ probe: { tool: "post_message", tier: 2 }, writes: true });
  assert.equal(verdict.run, false);
  assert.match(verdict.reason, /never run/);
});

const NEVER_CLASSES = ["send_message", "send_email", "payment", "git_push", "browser_action_with_login"];

test("invariant: every registered tool that reaches a person, pays, pushes or logs in is never run, and has no probe", () => {
  const kit = buildToolRegistry({ env: { ...BASE_ENV, ...ALL_KEYS }, lookup: PUBLIC_LOOKUP });
  try {
    const dangerous = [...kit.names()].filter((name) => NEVER_CLASSES.includes(classifyTool(name).actionClass));
    assert.ok(dangerous.length >= 10, `only ${dangerous.length} dangerous tools found; has the classifier changed?`);
    const probed = new Set(probes.map((probe) => probe.tool));
    for (const name of dangerous) {
      assert.ok(NEVER_RUN.has(name), `${name} (${classifyTool(name).actionClass}) must be on NEVER_RUN`);
      assert.equal(probed.has(name), false, `${name} must not have a probe`);
    }
  } finally {
    kit.close();
  }
});

test("the never-run list covers every way to reach another person, spend autonomously, or loosen a ceiling", () => {
  for (const tool of [
    "post_message", "send_audio", "react_to_message", "send_sticker", "post_status", "set_profile_picture",
    "answer_guest_request", "send_task_result", "block_guest", "unblock_guest", "delete_message",
    "git_push", "browse_act", "show_desktop", "hide_desktop", "mellow_command", "todo_add",
    "start_goal", "pause_run", "resume_run", "cancel_run", "run_routine", "delegate_tasks",
    "browse_page", "browse_screenshot",
  ])
    assert.ok(NEVER_RUN.has(tool), `${tool} must be on the never-run list`);
});

test("no tool is on both lists, and every reason is a sentence", () => {
  for (const tool of NEVER_RUN.keys()) assert.equal(DEFERRED.has(tool), false, tool);
  for (const reason of [...NEVER_RUN.values(), ...DEFERRED.values()]) assert.ok(reason.length >= 10, reason);
  for (const reason of DEFERRED.values()) assert.match(reason, /^sub-project \d: /);
});
