import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { handleDirectCommand } from "../lib/spectra/commands.js";
import { createCodingTools } from "../lib/spectra/coding/tools.js";
import { createCodeMemory } from "../lib/spectra/coding/memory.js";
import { decide } from "../lib/spectra/coding/permissions.js";

function setup({ withRepo = true } = {}) {
  const workspace = mkdtempSync(path.join(os.tmpdir(), "spectra-code-memcmd-"));
  const root = path.join(workspace, "demo");
  mkdirSync(root);
  execFileSync("git", ["init", "-q"], { cwd: root, stdio: "ignore" });
  writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "demo", description: "A demo repo.", scripts: { test: "node --test" } }));
  mkdirSync(path.join(root, "src"));
  writeFileSync(path.join(root, "src", "a.js"), "x\n");
  const db = openSpectraDb(path.join(workspace, "spectra.db"));
  if (withRepo) db.prepare("INSERT INTO state(key, value) VALUES ('code:repo', 'demo')").run();
  const run = (args) =>
    handleDirectCommand({ command: "code", args, db, codeRunner: {}, transport: "telegram", env: { SPECTRA_WORKSPACE: workspace } });
  return { workspace, root, db, run };
}
const done = ({ workspace, db }) => (db.close(), rmSync(workspace, { recursive: true, force: true }));

test("every memory command asks for a repo first", async () => {
  const ctx = setup({ withRepo: false });
  try {
    for (const args of [["init"], ["context"], ["memory"], ["remember", "x"], ["forget", "1"]])
      assert.match(await ctx.run(args), /Pick a repository first/, args[0]);
  } finally {
    done(ctx);
  }
});

test("init drafts AGENTS.md from what the repo declares and will not overwrite it", async () => {
  const ctx = setup();
  try {
    const first = await ctx.run(["init"]);
    assert.match(first, /Wrote AGENTS\.md/);
    assert.match(first, /test=yarn test/);
    const file = readFileSync(path.join(ctx.root, "AGENTS.md"), "utf8");
    assert.match(file, /A demo repo\./);
    assert.match(file, /test: `yarn test`/);
    assert.match(file, /src \(1\)/);
    assert.match(await ctx.run(["init"]), /already exists/);
    assert.match(await ctx.run(["init", "--force"]), /Wrote AGENTS\.md/);
  } finally {
    done(ctx);
  }
});

test("remember, memory and forget work on the chosen repo, with refusals said plainly", async () => {
  const ctx = setup();
  try {
    assert.equal(await ctx.run(["memory"]), "No notes yet.");
    assert.match(await ctx.run(["remember", "auth", "tokens", "refresh", "in", "lib/auth.js"]), /Kept as #1/);
    assert.match(await ctx.run(["remember", "Auth tokens refresh in lib/auth.js."]), /already have that as #1/);
    assert.match(await ctx.run(["remember"]), /needs a sentence/);
    assert.match(await ctx.run(["memory"]), /#1 auth tokens refresh in lib\/auth\.js/);
    assert.match(await ctx.run(["memory", "auth"]), /#1/);
    assert.equal(await ctx.run(["memory", "kubernetes"]), "No notes match that.");
    assert.equal(await ctx.run(["forget", "1"]), "Forgotten.");
    assert.match(await ctx.run(["forget", "1"]), /no such note/);
    assert.match(await ctx.run(["forget", "x"]), /Usage/);
    const memory = createCodeMemory({ db: ctx.db });
    for (let index = 0; index < 200; index += 1) memory.add({ repo: ctx.root, text: `filler ${index}` });
    assert.match(await ctx.run(["remember", "one more"]), /Forget some notes first/);
  } finally {
    done(ctx);
  }
});

test("context prints one line per section with its size and cap", async () => {
  const ctx = setup();
  try {
    await ctx.run(["init"]);
    await ctx.run(["remember", "tests live in tests"]);
    const lines = (await ctx.run(["context"])).split("\n");
    assert.deepEqual(lines.map((line) => line.split(" ")[0]), ["role", "instructions", "memory", "repo", "skills", "agents", "checklist", "events"]);
    assert.match(lines[1], /^instructions \d+\/8000$/);
    assert.match(lines[2], /^memory \d+\/3000$/);
    assert.ok(Number(lines[1].split(" ")[1].split("/")[0]) > 0, "the drafted AGENTS.md is in the prompt");
  } finally {
    done(ctx);
  }
});

test("the remember_note tool writes to the session's own repo, ignores any repo argument, and never asks", () => {
  const ctx = setup();
  try {
    const memory = createCodeMemory({ db: ctx.db });
    const tools = createCodingTools({ root: ctx.root, memory });
    assert.equal(tools.run("remember_note", { text: "the entry point is bin/x.js", repo: "/somewhere/else" }).ok, true);
    assert.equal(memory.list({ repo: ctx.root }).length, 1);
    assert.equal(memory.list({ repo: "/somewhere/else" }).length, 0);
    assert.equal(tools.run("remember_note", { text: "the entry point is BIN/x.js" }).duplicate, true);
    assert.equal(tools.run("remember_note", { text: "" }).code, "EMPTY_NOTE");
    assert.equal(tools.run("remember_note", { text: 5 }).code, "BAD_ARGS");
    assert.equal(createCodingTools({ root: ctx.root }).run("remember_note", { text: "x" }).code, "NO_MEMORY");
    for (const mode of ["manual", "acceptEdits", "plan", "dontAsk"]) assert.equal(decide({ mode, tool: "remember_note" }), "run", mode);
  } finally {
    done(ctx);
  }
});
