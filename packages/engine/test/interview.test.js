import test from "node:test";
import assert from "node:assert/strict";
import { ASK_TOOL, PLAN_TOOL, interviewToolDefinitions, pendingQuestion, validatePlan, validateQuestions } from "../src/interview.js";

test("the two tools are defined with the names the loop looks for", () => {
  assert.deepEqual(interviewToolDefinitions.map((tool) => tool.function.name), [ASK_TOOL, PLAN_TOOL]);
});

test("validateQuestions accepts 1 to 4 questions with 2 to 4 options and trims long text", () => {
  const ok = validateQuestions({ questions: [{ question: "Which stack?", options: [{ label: "Vite + React (recommended)", description: "fast" }, { label: "Next.js" }] }] });
  assert.equal(ok.ok, true);
  assert.equal(ok.questions[0].options.length, 2);
  assert.equal(validateQuestions({ questions: [{ question: "x".repeat(900), options: [{ label: "a" }, { label: "b" }] }] }).questions[0].question.length, 280);
});

test("validateQuestions rejects empty, too many, and one-option questions with a reason the model can act on", () => {
  assert.equal(validateQuestions({}).ok, false);
  assert.equal(validateQuestions({ questions: [] }).ok, false);
  const five = Array.from({ length: 5 }, () => ({ question: "q", options: [{ label: "a" }, { label: "b" }] }));
  assert.match(validateQuestions({ questions: five }).message, /at most 4/);
  assert.match(validateQuestions({ questions: [{ question: "q", options: [{ label: "a" }] }] }).message, /2 to 4 options/);
});

test("validatePlan needs a summary, a stack and a done condition, and caps list sizes", () => {
  const plan = validatePlan({ summary: "A habit tracker", stack: "Vite + React", files: ["package.json", "src/App.jsx"], commands: ["npm install", "npm run build"], done: "npm run build passes" });
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.plan.files, ["package.json", "src/App.jsx"]);
  assert.equal(validatePlan({ summary: "s" }).ok, false);
  const big = validatePlan({ summary: "s".repeat(900), stack: "x", files: Array.from({ length: 80 }, (_, i) => `f${i}`), commands: [], done: "d" });
  assert.equal(big.plan.summary.length, 280);
  assert.equal(big.plan.files.length, 40);
});

test("pendingQuestion finds an unanswered question and ignores an answered one", () => {
  const q = { kind: "question", seq: 3, args_json: JSON.stringify({ questions: [{ question: "Stack?", options: [{ label: "a" }, { label: "b" }] }] }) };
  assert.equal(pendingQuestion([{ kind: "note", seq: 1 }, q]).questions[0].question, "Stack?");
  assert.equal(pendingQuestion([q, { kind: "answer", seq: 4 }]), null);
  assert.equal(pendingQuestion([]), null);
});
