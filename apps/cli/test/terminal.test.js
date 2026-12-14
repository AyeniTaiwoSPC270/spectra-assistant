import test from "node:test";
import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { createTerminal, formatEvent, formatPlan, formatQuestion, parseChoice } from "../terminal.js";

test("a tool call that ran is a compact line with its target; a hidden kind is null", () => {
  assert.equal(formatEvent({ kind: "tool_call", tool: "edit_file", verdict: "run", args: { path: "src/App.tsx" } }), "· edit_file src/App.tsx");
  assert.equal(formatEvent({ kind: "tool_call", tool: "run_command", verdict: "run", args: { command: "npm run build" } }), "· run_command npm run build");
  assert.equal(formatEvent({ kind: "tool_call", tool: "write_file", verdict: "deny", args: { path: "x" } }), "· write_file x  (blocked)");
  assert.equal(formatEvent({ kind: "tool_result", tool: "edit_file", resultCode: "OK", diffStat: JSON.stringify({ added: 12, removed: 3 }) }), "  +12 −3");
  assert.equal(formatEvent({ kind: "tool_result", tool: "run_command", resultCode: "OK" }), null);
  assert.equal(formatEvent({ kind: "tool_result", tool: "edit_file", resultCode: "STALE_READ" }), "  failed: STALE_READ");
  assert.equal(formatEvent({ kind: "checkpoint" }), null);
  assert.equal(formatEvent({ kind: "plan_review", verdict: "approve" }), "· plan approved");
});

test("a question prints numbered options, and a number or typed text becomes the answer", () => {
  const q = { question: "Which stack?", options: [{ label: "Vite + React (recommended)", description: "fast" }, { label: "Next.js" }] };
  const text = formatQuestion(q, 0, 2);
  assert.match(text, /\(1\/2\) Which stack\?/);
  assert.match(text, /1\) Vite \+ React \(recommended\) — fast/);
  assert.match(text, /2\) Next\.js/);
  assert.equal(parseChoice("2", q.options), "Next.js");
  assert.equal(parseChoice(" 1 ", q.options), "Vite + React (recommended)");
  assert.equal(parseChoice("9", q.options), "9");
  assert.equal(parseChoice("svelte please", q.options), "svelte please");
});

test("a plan prints the stack, files, commands and what done means", () => {
  const text = formatPlan({ summary: "A tracker", stack: "Vite + React", files: ["a.js", "b.js"], commands: ["npm run build"], done: "build passes" });
  for (const part of ["A tracker", "Vite \\+ React", "a\\.js", "b\\.js", "npm run build", "build passes"]) assert.match(text, new RegExp(part));
});

test("lines that arrive before anyone asks are kept, not lost, and end of input answers null", async () => {
  const input = new PassThrough();
  const output = new PassThrough();
  const terminal = createTerminal({ input, output });
  input.write("first\nsecond\n");
  input.end();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(await terminal.prompt("> "), "first");
  assert.equal(await terminal.prompt("> "), "second");
  assert.equal(await terminal.prompt("> "), null);
  terminal.close();
});

test("abortPrompt answers a waiting prompt with null", async () => {
  const input = new PassThrough();
  const output = new PassThrough();
  const terminal = createTerminal({ input, output });
  const waiting = terminal.prompt("> ");
  terminal.abortPrompt();
  assert.equal(await waiting, null);
  terminal.close();
});

test("preview events print the address when ready and the reason when failed, and nothing else", () => {
  assert.equal(formatEvent({ kind: "preview", resultCode: "ready", args: { url: "http://127.0.0.1:5173" } }), "· preview ready: http://127.0.0.1:5173");
  assert.equal(formatEvent({ kind: "preview", resultCode: "failed", args: { reason: "Nothing answered" } }), "· preview failed: Nothing answered");
  assert.equal(formatEvent({ kind: "preview", resultCode: "starting", args: { url: "http://127.0.0.1:5173" } }), null);
  assert.equal(formatEvent({ kind: "preview", resultCode: "stopped", args: {} }), null);
});
