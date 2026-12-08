import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { handleDirectCommand } from "../lib/spectra/commands.js";
import { createCodeSessions } from "../lib/spectra/coding/session.js";
import { createCodeCheckpoints } from "../lib/spectra/coding/checkpoints.js";
import { createHeavyQueue } from "../lib/spectra/coding/queue.js";
import { buildCodingPrompt } from "../lib/spectra/coding/context.js";

const git = (root, ...args) => execFileSync("git", args, { cwd: root, stdio: ["ignore", "pipe", "pipe"] }).toString("utf8").trim();

function setup({ running = false } = {}) {
  const workspace = mkdtempSync(path.join(os.tmpdir(), "spectra-code-undo-"));
  const root = path.join(workspace, "demo");
  mkdirSync(root);
  git(root, "init", "-q");
  git(root, "config", "user.email", "t@example.com");
  git(root, "config", "user.name", "t");
  writeFileSync(path.join(root, "a.js"), "one\n");
  git(root, "add", ".");
  git(root, "commit", "-qm", "initial");
  const db = openSpectraDb(path.join(workspace, "spectra.db"));
  const sessions = createCodeSessions({ db });
  const checkpoints = createCodeCheckpoints({ db });
  const queue = createHeavyQueue();
  const started = [];
  const runner = {
    sessions,
    checkpoints,
    queue,
    state: () => ({ running }),
    start: (input) => (started.push(input), { ok: true, started: true, sessionId: 11 }),
  };
  const run = (args) => handleDirectCommand({ command: "code", args, db, codeRunner: runner, transport: "telegram", env: { SPECTRA_WORKSPACE: workspace } });
  const open = () => {
    const session = sessions.open({ repo: "demo", mode: "auto", goal: "x" }).session;
    db.prepare("UPDATE code_sessions SET repo_path = ? WHERE id = ?").run(root, session.id);
    return session;
  };
  return { workspace, root, db, sessions, checkpoints, queue, started, run, open };
}
const done = ({ workspace, db }) => (db.close(), rmSync(workspace, { recursive: true, force: true }));

test("with no session there is nothing to undo, list or queue", async () => {
  const ctx = setup();
  try {
    assert.equal(await ctx.run(["undo"]), "There is no session to undo.");
    assert.equal(await ctx.run(["checkpoints"]), "No checkpoints yet.");
    assert.equal(await ctx.run(["queue"]), "Nothing is running or waiting.");
    assert.equal(await ctx.run(["jobs"]), "No jobs yet.");
  } finally {
    done(ctx);
  }
});

test("undo puts the files back, removes what was made since, leaves HEAD and tells the next turn", async () => {
  const ctx = setup();
  try {
    const session = ctx.open();
    const head = git(ctx.root, "rev-parse", "HEAD");
    ctx.checkpoints.create({ root: ctx.root, sessionId: session.id, seq: 1, label: "edit_file a.js" });
    writeFileSync(path.join(ctx.root, "a.js"), "changed\n");
    writeFileSync(path.join(ctx.root, "made.js"), "new\n");

    assert.match(await ctx.run(["checkpoints"]), /seq=1 edit_file a\.js/);
    const reply = await ctx.run(["undo"]);
    assert.match(reply, /Undone to checkpoint 1: restored \d+ file\(s\)\. Removed 1 file\(s\) made since: made\.js\. HEAD did not move\./);
    assert.equal(readFileSync(path.join(ctx.root, "a.js"), "utf8").replace(/\r\n/g, "\n"), "one\n");
    assert.equal(existsSync(path.join(ctx.root, "made.js")), false);
    assert.equal(git(ctx.root, "rev-parse", "HEAD"), head);

    const events = ctx.sessions.events(session.id);
    assert.ok(events.some((event) => event.kind === "rollback" && event.result_code === "CHECKPOINT_1"));
    assert.match(buildCodingPrompt({ repo: "demo", mode: "auto", events }), /he undid the last change, so do not repeat it/);
    assert.match(await ctx.run(["undo", "5"]), /no checkpoint that far back/);
    assert.match(await ctx.run(["undo", "zero"]), /Usage/);
  } finally {
    done(ctx);
  }
});

test("a merge in progress is reported verbatim and a running turn blocks undo", async () => {
  const ctx = setup();
  try {
    const session = ctx.open();
    ctx.checkpoints.create({ root: ctx.root, sessionId: session.id, seq: 1 });
    writeFileSync(path.join(ctx.root, ".git", "MERGE_HEAD"), `${git(ctx.root, "rev-parse", "HEAD")}\n`);
    assert.equal(await ctx.run(["undo"]), "A merge is in progress, so I will not rewrite the working tree.");
  } finally {
    done(ctx);
  }
  const busy = setup({ running: true });
  try {
    const session = busy.open();
    busy.checkpoints.create({ root: busy.root, sessionId: session.id, seq: 1 });
    assert.match(await busy.run(["undo"]), /A turn is running\. Stop it first/);
  } finally {
    done(busy);
  }
});

test("the queue shows what runs and what waits, bg starts a run, and jobs lists them", async () => {
  const ctx = setup();
  try {
    const gate = { release: null };
    const first = ctx.queue.run("yarn test", () => new Promise((resolve) => (gate.release = resolve)));
    const second = ctx.queue.run("yarn build", async () => "built");
    const lines = (await ctx.run(["queue"])).split("\n");
    assert.match(lines[0], /^running: yarn test \(\d+s\)$/);
    assert.match(lines[1], /^waiting 1: yarn build \(\d+s\)$/);
    gate.release();
    await Promise.all([first, second]);

    assert.match(await ctx.run(["bg", "fix", "it"]), /Pick a repository first/);
    ctx.db.prepare("INSERT INTO state(key, value) VALUES ('code:repo', 'demo')").run();
    assert.equal(await ctx.run(["bg"]), "Usage: /code bg <goal>");
    assert.equal(await ctx.run(["bg", "fix", "it"]), "Started #11; it keeps going while we talk.");
    assert.equal(ctx.started[0].goal, "fix it");
    assert.equal(ctx.started[0].origin, "chat");

    ctx.db.prepare("INSERT INTO code_jobs(session_id, kind, state, detail, created_at) VALUES (1, 'unit', 'done', 'rename the helper', 1)").run();
    assert.match(await ctx.run(["jobs"]), /^#1 unit done rename the helper$/);
  } finally {
    done(ctx);
  }
});
