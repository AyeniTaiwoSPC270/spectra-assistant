import test from "node:test";
import assert from "node:assert/strict";
import { probes } from "../scripts/livecheck/probes/index.js";
import { DEFERRED, NEVER_RUN } from "../scripts/livecheck/safety.js";
import { classifyTool } from "../lib/spectra/autonomy.js";
import { ALL_KEYS, BASE_ENV, PUBLIC_LOOKUP, buildToolRegistry } from "../lib/spectra/toolRegistry.js";

test("every probe names a registered tool, once", () => {
  const kit = buildToolRegistry({ env: { ...BASE_ENV, ...ALL_KEYS }, lookup: PUBLIC_LOOKUP });
  try {
    const names = kit.names();
    const seen = new Set();
    for (const probe of probes) {
      assert.ok(names.has(probe.tool), `${probe.tool} is not a registered tool`);
      assert.equal(seen.has(probe.tool), false, `${probe.tool} has two probes`);
      seen.add(probe.tool);
    }
    for (const tool of [...NEVER_RUN.keys(), ...DEFERRED.keys()]) assert.ok(names.has(tool), `${tool} on a skip list is not registered`);
  } finally {
    kit.close();
  }
});

test("no probe names a never-run or deferred tool", () => {
  for (const probe of probes) {
    assert.equal(NEVER_RUN.has(probe.tool), false, probe.tool);
    assert.equal(DEFERRED.has(probe.tool), false, probe.tool);
  }
});

test("tier 1 probes are all read-class; tier 2 never reaches a person, a push or a login", () => {
  for (const probe of probes) {
    const { actionClass } = classifyTool(probe.tool);
    if (probe.tier === 1)
      assert.ok(["read", "internal"].includes(actionClass), `${probe.tool} is ${actionClass} but sits in tier 1`);
    else
      assert.ok(
        !["send_message", "send_email", "payment", "git_push", "browser_action_with_login"].includes(actionClass),
        `${probe.tool} is ${actionClass} and must never run`,
      );
  }
});

test("every probe has the fields the runner needs", () => {
  for (const probe of probes) {
    assert.ok([1, 2].includes(probe.tier), probe.tool);
    assert.equal(typeof probe.expect, "function", probe.tool);
    assert.ok(probe.args !== undefined, probe.tool);
  }
});
