import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openStore } from "../src/store.js";
import { createCodeSessions } from "../src/session.js";
import { createCodingTools } from "../src/tools.js";
import { createCodeLoop } from "../src/loop.js";

const call = (id, name, args) => ({ id, name, args });
const questions = { questions: [{ question: "Which stack?", options: [{ label: "Vite + React (recommended)" }, { label: "Next.js" }] }] };
const plan = { summary: "A tracker", stack: "Vite + React", files: ["index.html"], commands: ["npm run build"], done: "npm run build passes" };

function setup({ replies, mode = "plan" }) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "engine-interview-"));
  const db = openStore(path.join(dir, "s.db"));
  const sessions = createCodeSessions({ db });
  const session = sessions.open({ repo: dir, mode }).session;
  const tools = createCodingTools({ root: dir, session, sessionStore: sessions, sessionId: session.id });
  const sent = [];
  const provider = {
    async generate(request) {
      // The loop hands over its live conversation array, so keep a copy of what was sent at this moment.
      sent.push({ ...request, messages: [...request.messages] });
      const next = replies.shift();
      if (!next) throw new Error("the loop asked for more turns than the test scripted");
      return next;
    },
  };
  const shell = { async execute() { return { ok: true, exitCode: 0, stdout: "", stderr: "" }; }, async approve() { return { ok: true, exitCode: 0 }; } };
  const loop = createCodeLoop({ provider, tools, sessions, shell, db });
  return { dir, db, sessions, session, loop, sent, cleanup: () => { db.close(); rmSync(dir, { recursive: true, force: true }); } };
}

test("ask_user pauses for the answer, records both sides and feeds the answer back", async () => {
  const t = setup({ replies: [{ text: "", toolCalls: [call("a", "ask_user", questions)] }, { text: "ok", toolCalls: [] }] });
  try {
    const seen = [];
    const result = await t.loop.run({
      session: t.session, goal: "habit tracker", system: "s", mode: "plan", root: t.dir,
      ask: async (qs) => { seen.push(qs); return [{ question: qs[0].question, answer: "Vite + React (recommended)" }]; },
    });
    assert.equal(seen.length, 1);
    assert.equal(result.status, "done");
    const kinds = t.sessions.events(t.session.id).map((event) => event.kind);
    assert.ok(kinds.indexOf("question") < kinds.indexOf("answer"));
    const fed = JSON.parse(t.sent[1].messages.at(-1).content);
    assert.equal(fed.answers[0].answer, "Vite + React (recommended)");
  } finally {
    t.cleanup();
  }
});

test("ask_user is not offered, and refused if invented, when nobody can answer", async () => {
  const t = setup({ replies: [{ text: "", toolCalls: [call("a", "ask_user", questions)] }, { text: "I chose defaults", toolCalls: [] }] });
  try {
    await t.loop.run({ session: t.session, goal: "x", system: "s", mode: "plan", root: t.dir });
    assert.ok(!t.sent[0].tools.some((tool) => tool.function.name === "ask_user"));
    assert.match(t.sent[1].messages.at(-1).content, /NO_ONE_TO_ASK/);
  } finally {
    t.cleanup();
  }
});

test("a null answer (he walked away) is reported to the model as no answer, not a crash", async () => {
  const t = setup({ replies: [{ text: "", toolCalls: [call("a", "ask_user", questions)] }, { text: "ok", toolCalls: [] }] });
  try {
    await t.loop.run({ session: t.session, goal: "x", system: "s", mode: "plan", root: t.dir, ask: async () => null });
    assert.match(t.sent[1].messages.at(-1).content, /NO_ANSWER/);
  } finally {
    t.cleanup();
  }
});

test("writes are denied until the plan is approved, then allowed", async () => {
  const t = setup({
    replies: [
      { text: "", toolCalls: [call("w1", "write_file", { path: "early.txt", content: "no" })] },
      { text: "", toolCalls: [call("p", "submit_plan", plan)] },
      { text: "", toolCalls: [call("w2", "write_file", { path: "index.html", content: "<h1>hi</h1>" })] },
      { text: "built", toolCalls: [] },
      // No check was run after the write, so the loop nudges once more before giving up.
      { text: "I could not run a check.", toolCalls: [] },
    ],
  });
  try {
    const reviews = [];
    await t.loop.run({
      session: t.session, goal: "build", system: "s", mode: "plan", root: t.dir,
      reviewPlan: async (p) => { reviews.push(p); return { decision: "approve" }; },
    });
    assert.equal(existsSync(path.join(t.dir, "early.txt")), false);
    assert.equal(existsSync(path.join(t.dir, "index.html")), true);
    assert.equal(reviews[0].stack, "Vite + React");
    assert.equal(t.sessions.get(t.session.id).mode, "acceptEdits");
    const events = t.sessions.events(t.session.id);
    const planAt = events.findIndex((e) => e.kind === "plan_review" && e.verdict === "approve");
    const writeAt = events.findIndex((e) => e.kind === "tool_call" && e.tool === "write_file" && e.verdict === "run");
    assert.ok(planAt >= 0 && writeAt > planAt);
    assert.equal(events.find((e) => e.kind === "tool_call" && e.tool === "write_file").verdict, "deny");
  } finally {
    t.cleanup();
  }
});

test("'edit' sends the feedback back and keeps writes blocked; 'cancel' ends the turn", async () => {
  const t = setup({
    replies: [
      { text: "", toolCalls: [call("p1", "submit_plan", plan)] },
      { text: "", toolCalls: [call("p2", "submit_plan", { ...plan, stack: "Next.js" })] },
    ],
  });
  try {
    const decisions = [{ decision: "edit", feedback: "use Next.js" }, { decision: "cancel" }];
    const result = await t.loop.run({ session: t.session, goal: "build", system: "s", mode: "plan", root: t.dir, reviewPlan: async () => decisions.shift() });
    assert.match(t.sent[1].messages.at(-1).content, /PLAN_REVISE/);
    assert.match(t.sent[1].messages.at(-1).content, /use Next\.js/);
    assert.equal(result.status, "cancelled");
    assert.equal(t.sessions.get(t.session.id).mode, "plan");
  } finally {
    t.cleanup();
  }
});

test("a malformed plan is bounced to the model with the reason", async () => {
  const t = setup({ replies: [{ text: "", toolCalls: [call("p", "submit_plan", { summary: "only a summary" })] }, { text: "ok", toolCalls: [] }] });
  try {
    await t.loop.run({ session: t.session, goal: "x", system: "s", mode: "plan", root: t.dir, reviewPlan: async () => ({ decision: "approve" }) });
    assert.match(t.sent[1].messages.at(-1).content, /BAD_PLAN/);
  } finally {
    t.cleanup();
  }
});
