import test from "node:test";
import assert from "node:assert/strict";
import { DEFERRED, NEVER_RUN, gate } from "../scripts/livecheck/safety.js";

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
