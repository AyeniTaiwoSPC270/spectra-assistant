import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createCodeSessions } from "../lib/spectra/coding/session.js";
import { createCodingTools } from "../lib/spectra/coding/tools.js";
import { createCodeLoop, isVerificationCommand } from "../lib/spectra/coding/loop.js";

function setup({ replies, shellResults = [] }) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-code-loop-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  mkdirSync(path.join(dir, "src"));
  writeFileSync(path.join(dir, "src", "a.js"), "one\n");
  const sessions = createCodeSessions({ db });
  const session = sessions.open({ repo: "r", mode: "acceptEdits" }).session;
  const tools = createCodingTools({ root: dir, session, sessionStore: sessions, sessionId: session.id });
  const sent = [];
  const provider = {
    async generate(request) {
      sent.push(request);
      const next = replies.shift();
      if (!next) throw new Error("the loop asked for more turns than the test scripted");
      return next;
    },
  };
  const shellCalls = [];
  const shell = {
    async execute(name, args) {
      shellCalls.push(args);
      return shellResults.shift() ?? { ok: true, exitCode: 0, stdout: "", stderr: "" };
    },
    async approve() {
      return { ok: true, exitCode: 0, stdout: "green", stderr: "" };
    },
  };
  const loop = createCodeLoop({ provider, tools, sessions, shell, db });
  return { dir, db, sessions, session, loop, sent, shellCalls };
}

const editCall = {
  id: "c1",
  type: "function",
  function: { name: "edit_file", arguments: JSON.stringify({ path: "src/a.js", oldString: "one", newString: "two" }) },
};
const testCall = {
  id: "c2",
  type: "function",
  function: { name: "run_command", arguments: JSON.stringify({ command: "yarn test" }) },
};

test("verification commands are recognised", () => {
  for (const command of ["yarn test", "npm run test", "node --test", "yarn build", "pnpm lint", "pytest -q"])
    assert.equal(isVerificationCommand(command), true, command);
  for (const command of ["ls", "yarn dev", "git status", "echo test"]) assert.equal(isVerificationCommand(command), false, command);
});

test("a turn edits, runs the tests and comes back verified", async () => {
  const { dir, db, sessions, session, loop, shellCalls } = setup({
    replies: [
      { text: "changing it", toolCalls: [editCall], model: "m", costUsd: 0.01 },
      { text: "testing", toolCalls: [testCall], model: "m", costUsd: 0.01 },
      { text: "done and green", toolCalls: [], model: "m", costUsd: 0.01 },
    ],
  });
  try {
    const result = await loop.run({ session, goal: "fix it", system: "you code", mode: "acceptEdits" });
    assert.equal(result.status, "done");
    assert.equal(result.verifyState, "verified");
    assert.equal(result.iterations, 3);
    assert.equal(shellCalls.length, 1);
    assert.equal(sessions.get(session.id).verifyState, "verified");
    const events = sessions.events(session.id).map((event) => `${event.kind}:${event.tool ?? ""}`);
    assert.deepEqual(events, ["tool_call:edit_file", "tool_result:edit_file", "tool_call:run_command", "tool_result:run_command"]);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a claimed finish without a passing test is labelled unverified", async () => {
  const { dir, db, session, loop } = setup({
    replies: [
      { text: "changing it", toolCalls: [editCall], model: "m", costUsd: 0 },
      { text: "done", toolCalls: [], model: "m", costUsd: 0 },
      { text: "still done", toolCalls: [], model: "m", costUsd: 0 },
    ],
  });
  try {
    const result = await loop.run({ session, goal: "fix it", system: "you code", mode: "acceptEdits" });
    assert.equal(result.status, "done");
    assert.equal(result.verifyState, "unverified");
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a declined approval, a cap and a cancellation all stop honestly", async () => {
  const first = setup({
    replies: [
      { text: "x", toolCalls: [editCall], model: "m", costUsd: 0 },
      { text: "I did not change anything.", toolCalls: [], model: "m", costUsd: 0 },
    ],
  });
  try {
    const result = await first.loop.run({
      session: first.session,
      goal: "edit",
      system: "s",
      mode: "manual",
      approve: async () => false,
    });
    assert.equal(result.status, "done");
    assert.equal(readFileSync(path.join(first.dir, "src", "a.js"), "utf8"), "one\n", "the file was left alone");
    assert.ok(first.sessions.events(first.session.id).some((event) => event.kind === "approval" && event.verdict === "declined"));
  } finally {
    first.db.close();
    rmSync(first.dir, { recursive: true, force: true });
  }

  const second = setup({ replies: Array.from({ length: 10 }, () => ({ text: "again", toolCalls: [editCall], model: "m", costUsd: 0.5 })) });
  try {
    const capped = await second.loop.run({ session: second.session, goal: "g", system: "s", mode: "auto", costCapUsd: 0.5 });
    assert.equal(capped.status, "capped");
    const cancelled = await second.loop.run({ session: second.session, goal: "g", system: "s", mode: "auto", isCancelled: () => true });
    assert.equal(cancelled.status, "cancelled");
  } finally {
    second.db.close();
    rmSync(second.dir, { recursive: true, force: true });
  }
});
