import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createCodeSessions } from "../lib/spectra/coding/session.js";
import { createCodingTools } from "../lib/spectra/coding/tools.js";
import { createCodeLoop } from "../lib/spectra/coding/loop.js";

const call = (id, name, args) => ({ id, type: "function", function: { name, arguments: JSON.stringify(args) } });
const edit = (id = "e1") => call(id, "edit_file", { path: "src/a.js", oldString: "one", newString: "two" });

function setup({ replies, checkpointResult = null, queueDepth = 0 }) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-code-safety-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  mkdirSync(path.join(dir, "src"));
  writeFileSync(path.join(dir, "src", "a.js"), "one\n");
  const sessions = createCodeSessions({ db });
  const session = sessions.open({ repo: "r", mode: "auto" }).session;
  const tools = createCodingTools({ root: dir, session, sessionStore: sessions, sessionId: session.id });
  const taken = [];
  const checkpoints = {
    list: () => taken.map((row) => ({ seq: row.seq })).reverse(),
    create(input) {
      taken.push({ ...input, contentAtTheTime: readFileSync(path.join(dir, "src", "a.js"), "utf8") });
      return checkpointResult ?? { ok: true, sha: "abc", seq: input.seq };
    },
  };
  const queued = [];
  const queue = {
    depth: () => queueDepth,
    run: async (label, fn) => (queued.push(label), fn()),
  };
  const shellRan = [];
  const shell = {
    async execute(name, args) {
      shellRan.push(args.command);
      return { ok: true, exitCode: 0, stdout: "", stderr: "" };
    },
    approve: async () => ({ ok: true, exitCode: 0 }),
  };
  const provider = { async generate() { return replies.shift() ?? { text: "done", toolCalls: [] }; } };
  const loop = createCodeLoop({ provider, tools, sessions, shell, db, checkpoints, queue });
  return { dir, db, sessions, session, loop, taken, queued, shellRan };
}
const finish = ({ dir, db }) => (db.close(), rmSync(dir, { recursive: true, force: true }));
const run = (ctx, goal = "g") => ctx.loop.run({ session: ctx.session, goal, system: "s", mode: "bypassPermissions", root: ctx.dir });

test("a turn that writes takes exactly one checkpoint, before the write, labelled with its sequence", async () => {
  const ctx = setup({ replies: [{ text: "", toolCalls: [edit("e1")] }, { text: "", toolCalls: [call("e2", "edit_file", { path: "src/a.js", oldString: "two", newString: "three" })] }, { text: "ok", toolCalls: [] }] });
  try {
    await run(ctx);
    assert.equal(ctx.taken.length, 1);
    assert.equal(ctx.taken[0].seq, 1);
    assert.equal(ctx.taken[0].label, "edit_file src/a.js");
    assert.equal(ctx.taken[0].contentAtTheTime, "one\n", "the checkpoint holds the file as it was before the write");
    assert.equal(readFileSync(path.join(ctx.dir, "src", "a.js"), "utf8"), "three\n");
    const events = ctx.sessions.events(ctx.session.id).filter((event) => event.kind === "checkpoint");
    assert.deepEqual(events.map((event) => event.result_code), ["CHECKPOINT_1"]);
  } finally {
    finish(ctx);
  }
});

test("the next turn can checkpoint again, and a turn with no writes takes none", async () => {
  const ctx = setup({
    replies: [
      { text: "", toolCalls: [call("r1", "read_file", { path: "src/a.js" })] },
      { text: "just looked", toolCalls: [] },
      { text: "", toolCalls: [edit()] },
      { text: "changed", toolCalls: [] },
    ],
  });
  try {
    await run(ctx, "look");
    assert.equal(ctx.taken.length, 0, "reading is not writing");
    await run(ctx, "change");
    assert.equal(ctx.taken.length, 1);
    assert.equal(ctx.taken[0].seq, 1);
  } finally {
    finish(ctx);
  }
});

test("a repository that cannot be checkpointed is said so in the log and the write still happens", async () => {
  const ctx = setup({
    replies: [{ text: "", toolCalls: [edit()] }, { text: "ok", toolCalls: [] }],
    checkpointResult: { ok: false, code: "NO_COMMITS", message: "none" },
  });
  try {
    await run(ctx);
    assert.equal(readFileSync(path.join(ctx.dir, "src", "a.js"), "utf8"), "two\n");
    assert.deepEqual(ctx.sessions.events(ctx.session.id).filter((event) => event.kind === "checkpoint").map((event) => event.result_code), ["NO_COMMITS"]);
  } finally {
    finish(ctx);
  }
});

test("heavy commands go through the queue and plain ones do not", async () => {
  const ctx = setup({
    replies: [
      { text: "", toolCalls: [call("c1", "run_command", { command: "yarn test" }), call("c2", "run_command", { command: "ls src" }), call("c3", "run_command", { command: "yarn install" })] },
      { text: "ok", toolCalls: [] },
    ],
  });
  try {
    await run(ctx);
    assert.deepEqual(ctx.queued, ["yarn test", "yarn install"]);
    assert.deepEqual(ctx.shellRan, ["yarn test", "ls src", "yarn install"]);
  } finally {
    finish(ctx);
  }
});

test("a command that has to wait says where it is in the queue", async () => {
  const ctx = setup({
    replies: [{ text: "", toolCalls: [call("c1", "run_command", { command: "yarn test" })] }, { text: "ok", toolCalls: [] }],
    queueDepth: 2,
  });
  try {
    await run(ctx);
    assert.deepEqual(ctx.sessions.events(ctx.session.id).filter((event) => event.kind === "queued").map((event) => event.result_code), ["POSITION_3"]);
  } finally {
    finish(ctx);
  }
});
