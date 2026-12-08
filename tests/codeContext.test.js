import test from "node:test";
import assert from "node:assert/strict";
import { buildCodingPrompt, readInstructions } from "../lib/spectra/coding/context.js";

test("the instructions file is read from the repo when it is there", () => {
  assert.equal(readInstructions(() => "Use tabs.\n"), "Use tabs.");
  assert.equal(readInstructions(() => null), "");
  assert.equal(readInstructions(() => "   \n"), "");
  assert.ok(readInstructions(() => "x".repeat(20_000)).length <= 8_000, "instructions are capped");
});

test("the prompt carries the role, the instructions, the checklist and the last events", () => {
  const prompt = buildCodingPrompt({
    repo: "spectra-assistant",
    branch: "main",
    mode: "acceptEdits",
    instructions: "Use tabs.",
    todos: [{ text: "fix tests", state: "active" }],
    events: [{ kind: "tool_call", tool: "read_file" }, { kind: "tool_result", tool: "read_file", result_code: "OK" }],
  });
  assert.match(prompt, /acceptEdits/);
  assert.match(prompt, /Use tabs\./);
  assert.match(prompt, /fix tests/);
  assert.match(prompt, /read_file/);
  assert.match(prompt, /spectra-assistant/);
});
