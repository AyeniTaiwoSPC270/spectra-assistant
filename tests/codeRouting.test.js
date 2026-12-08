import test from "node:test";
import assert from "node:assert/strict";
import { ROUTE_ENV, TASKS } from "../lib/spectra/providers/index.js";
import { TOOL_GROUPS, filterTools } from "../lib/spectra/toolGroups.js";

test("code is a route of its own and is seeded from SPECTRA_ROUTE_CODE", () => {
  assert.ok(TASKS.includes("code"));
  assert.equal(ROUTE_ENV.code, "SPECTRA_ROUTE_CODE");
});

test("the coding tool group exists and narrows a turn to the coding tools", () => {
  assert.ok(Object.keys(TOOL_GROUPS).includes("coding"));
  for (const name of ["read_file", "write_file", "edit_file", "apply_patch", "glob", "grep", "todo_write", "remember_note", "use_skill", "delegate_coding_agent", "notebook_read", "notebook_edit", "notebook_insert", "notebook_delete", "lsp_definition", "lsp_references", "lsp_hover", "lsp_symbols", "lsp_diagnostics"])
    assert.ok(TOOL_GROUPS.coding.includes(name), name);
  const offered = ["read_file", "edit_file", "send_audio", "run_command"].map((name) => ({
    type: "function",
    function: { name, parameters: { type: "object" } },
  }));
  const kept = filterTools(offered, { toolGroups: ["coding"] }).map((tool) => tool.function.name);
  assert.deepEqual(kept, ["read_file", "edit_file"]);
});

test("run_command keeps its shell group, so adding coding never remaps it", () => {
  assert.ok(TOOL_GROUPS.shell.includes("run_command"));
  assert.equal(TOOL_GROUPS.coding.includes("run_command"), false);
});

test("no coding tool shares a name with a tool in another group", () => {
  // Groups are looked up by tool name, so a shared name would silently move the other group's tool.
  for (const [group, names] of Object.entries(TOOL_GROUPS)) {
    if (group === "coding") continue;
    const shared = names.filter((name) => TOOL_GROUPS.coding.includes(name));
    assert.deepEqual(shared, [], `${group} shares ${shared.join(", ")} with coding`);
  }
});
