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
  ])
    assert.ok(NEVER_RUN.has(tool), `${tool} must be on the never-run list`);
});

test("no tool is on both lists, and every reason is a sentence", () => {
  for (const tool of NEVER_RUN.keys()) assert.equal(DEFERRED.has(tool), false, tool);
  for (const reason of [...NEVER_RUN.values(), ...DEFERRED.values()]) assert.ok(reason.length >= 10, reason);
  for (const reason of DEFERRED.values()) assert.match(reason, /^sub-project \d: /);
});
