import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openStore } from "../src/store.js";
import { createDriver } from "../src/driver.js";

const call = (id, name, args) => ({ id, name, args });

function project() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "engine-e2e-"));
  const home = mkdtempSync(path.join(os.tmpdir(), "engine-e2e-home-"));
  const db = openStore(path.join(home, "s.db"));
  return {
    dir,
    db,
    cleanup: () => {
      db.close();
      rmSync(dir, { recursive: true, force: true });
      rmSync(home, { recursive: true, force: true });
    },
  };
}

test("idea -> questions -> plan -> approve -> files -> passing check -> verified, with no network", async () => {
  const t = project();
  try {
    const replies = [
      // A misbehaving first move: writing before asking. The plan gate must refuse it.
      { text: "", toolCalls: [call("w0", "write_file", { path: "early.js", content: "// too soon" })] },
      { text: "", toolCalls: [call("q", "ask_user", { questions: [
        { question: "Which stack?", options: [{ label: "Plain Node (recommended)" }, { label: "Vite + React" }] },
        { question: "Where should data live?", options: [{ label: "A JSON file" }, { label: "In memory" }] },
      ] })] },
      { text: "", toolCalls: [call("p", "submit_plan", { summary: "A tiny habit counter", stack: "Plain Node", files: ["habits.js", "habits.test.js"], commands: ["node --test"], done: "node --test passes" })] },
      { text: "", toolCalls: [
        call("w1", "write_file", { path: "habits.js", content: "export const count = (list) => list.length;\n" }),
        call("w2", "write_file", { path: "habits.test.js", content: "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { count } from './habits.js';\ntest('counts', () => assert.equal(count([1, 2]), 2));\n" }),
        call("w3", "write_file", { path: "package.json", content: "{\"type\":\"module\"}\n" }),
      ] },
      { text: "", toolCalls: [call("t", "run_command", { command: "node --test" })] },
      { text: "Built a habit counter; node --test passes.", toolCalls: [] },
    ];
    const model = { generate: async () => replies.shift() };
    const log = [];
    const front = {
      approve: async (request) => { log.push(`approve:${request.tool}`); return true; },
      ask: async (questions) => { log.push("ask"); return questions.map((q) => ({ question: q.question, answer: q.options[0].label })); },
      reviewPlan: async () => { log.push("plan"); return { decision: "approve" }; },
    };
    const driver = createDriver({ root: t.dir, store: t.db, model, front, config: {} });
    const result = await driver.send("build me a habit tracker");

    assert.equal(result.flow, "build");
    assert.equal(result.status, "done");
    assert.equal(result.verifyState, "verified");
    assert.equal(existsSync(path.join(t.dir, "early.js")), false, "a write before approval must be refused");
    assert.equal(existsSync(path.join(t.dir, "habits.js")), true);
    assert.deepEqual(log.filter((entry) => entry === "ask" || entry === "plan"), ["ask", "plan"]);

    const kinds = driver.sessions.events(driver.session.id).map((event) => event.kind);
    assert.ok(kinds.indexOf("question") < kinds.indexOf("plan"));
    assert.ok(kinds.indexOf("plan") < kinds.indexOf("plan_review"));
  } finally {
    t.cleanup();
  }
});

test("the same build with no passing check is reported unverified, never done-and-fine", async () => {
  const t = project();
  try {
    const replies = [
      { text: "", toolCalls: [call("p", "submit_plan", { summary: "s", stack: "Plain Node", files: ["a.js"], commands: [], done: "d" })] },
      { text: "", toolCalls: [call("w", "write_file", { path: "a.js", content: "export const a = 1;\n" })] },
      { text: "Done.", toolCalls: [] },
      { text: "I could not run a check.", toolCalls: [] },
    ];
    const model = { generate: async () => replies.shift() };
    const front = { approve: async () => true, ask: async () => [], reviewPlan: async () => ({ decision: "approve" }) };
    const driver = createDriver({ root: t.dir, store: t.db, model, front, config: {} });
    const result = await driver.send("build me a small tool");
    assert.equal(result.verifyState, "unverified");
  } finally {
    t.cleanup();
  }
});
