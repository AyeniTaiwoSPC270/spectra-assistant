import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createCodeSessions } from "../lib/spectra/coding/session.js";
import { createCodeApprovals } from "../lib/spectra/coding/approvals.js";
import { handleDirectCommand } from "../lib/spectra/commands.js";

function setup(overrides = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-code-commands-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  const calls = [];
  const fake = {
    start: (input) => (calls.push(["start", input]), { ok: true, started: true, sessionId: 9 }),
    setMode: (id, mode) => (calls.push(["setMode", id, mode]), { ok: true }),
    stop: (id) => (calls.push(["stop", id]), { ok: true }),
    decide: (id, allow, by) => (calls.push(["decide", id, allow, by]), { ok: true, allow }),
    ...overrides,
  };
  const run = (args) =>
    handleDirectCommand({ command: "code", args, db, codeRunner: fake, transport: "telegram", env: { SPECTRA_WORKSPACE: dir } });
  return { dir, db, calls, run };
}

test("/code with no arguments and /code status give the same plain report", async () => {
  const { dir, db, run } = setup();
  try {
    assert.match(await run([]), /No coding session is running/);
    const sessions = createCodeSessions({ db });
    const session = sessions.open({ repo: "demo", mode: "manual", goal: "x" }).session;
    sessions.append(session.id, { kind: "tool_call", tool: "read_file" });
    createCodeApprovals({ db }).request({ sessionId: session.id, tool: "edit_file", args: {}, label: "edit" });
    const bare = await run([]);
    assert.equal(bare, await run(["status"]));
    assert.match(bare, /demo · manual · active/);
    assert.match(bare, /Lately: tool_call read_file/);
    assert.match(bare, /Waiting on you: #1 edit_file/);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("/code use remembers the repo and a goal starts a run there from chat", async () => {
  const { dir, db, calls, run } = setup();
  try {
    assert.match(await run(["fix", "the", "failing", "test"]), /Pick a repository first/);
    assert.equal(await run(["use", "demo"]), "Coding in demo.");
    assert.equal(db.prepare("SELECT value FROM state WHERE key = 'code:repo'").get().value, "demo");
    assert.equal(await run(["use", "../etc"]), "A repository name has no slashes in it.");
    assert.match(await run(["fix", "the", "failing", "test"]), /Started session #9 in demo/);
    const [, input] = calls.find(([name]) => name === "start");
    assert.equal(input.origin, "chat");
    assert.equal(input.goal, "fix the failing test");
    assert.equal(input.repoPath, path.join(dir, "demo"));
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("mode, stop, approve and reject are passed through and reported honestly", async () => {
  const mid = setup({ setMode: () => ({ ok: false, code: "TURN_RUNNING" }) });
  try {
    assert.equal(await mid.run(["mode", "auto"]), "There is no session to change.");
    createCodeSessions({ db: mid.db }).open({ repo: "demo", mode: "manual" });
    assert.match(await mid.run(["mode", "auto"]), /turn is running/);
    assert.match(await mid.run(["mode", "yolo"]), /Choose one of/);
    assert.equal(await mid.run(["stop"]), "Stopping it.");
    assert.equal(await mid.run(["approve", "4"]), "Allowed.");
    assert.equal(await mid.run(["reject", "5"]), "Refused.");
    assert.deepEqual(mid.calls.filter(([name]) => name === "decide"), [
      ["decide", 4, true, "telegram"],
      ["decide", 5, false, "telegram"],
    ]);
    assert.match(await mid.run(["approve", "x"]), /Usage/);
  } finally {
    mid.db.close();
    rmSync(mid.dir, { recursive: true, force: true });
  }
  const gone = setup({ decide: () => ({ ok: false, code: "EXPIRED" }) });
  try {
    assert.match(await gone.run(["approve", "1"]), /ran out of time/);
  } finally {
    gone.db.close();
    rmSync(gone.dir, { recursive: true, force: true });
  }
});

test("/code help lists every subcommand and /help mentions /code", async () => {
  const { dir, db, run } = setup();
  try {
    const help = await run(["help"]);
    for (const word of ["use", "sessions", "diff", "mode", "stop", "approve", "reject"]) assert.match(help, new RegExp(word));
    const general = await handleDirectCommand({ command: "help", db });
    assert.match(general, /\/code/);
    assert.equal(await handleDirectCommand({ command: "code", args: [], db }), "Coding is not switched on in this setup.");
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
