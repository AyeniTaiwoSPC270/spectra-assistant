import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openStore } from "../src/store.js";
import { createDriver } from "../src/driver.js";

const call = (id, name, args) => ({ id, name, args });

// The project folder and the store live apart, so the store's files never make a "new" folder look used.
function folder({ git = false, files = {} } = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "engine-driver-"));
  const home = mkdtempSync(path.join(os.tmpdir(), "engine-driver-home-"));
  for (const [name, text] of Object.entries(files)) writeFileSync(path.join(dir, name), text);
  if (git) {
    execFileSync("git", ["init", "-q"], { cwd: dir });
    execFileSync("git", ["-c", "user.email=a@b.c", "-c", "user.name=t", "add", "-A"], { cwd: dir });
    execFileSync("git", ["-c", "user.email=a@b.c", "-c", "user.name=t", "commit", "-q", "-m", "init", "--allow-empty"], { cwd: dir });
  }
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

function scripted(replies) {
  const sent = [];
  return {
    sent,
    generate: async (request) => {
      sent.push({ ...request, messages: [...request.messages] });
      const next = replies.shift();
      if (!next) throw new Error("model asked for more than was scripted");
      return next;
    },
  };
}

const quiet = { approve: async () => true, ask: async () => [], reviewPlan: async () => ({ decision: "approve" }) };

test("an edit request in an existing project runs in the session's mode with no interview guide", async () => {
  const t = folder({ files: { "package.json": "{}" } });
  try {
    const model = scripted([{ text: "looked", toolCalls: [] }]);
    const driver = createDriver({ root: t.dir, store: t.db, model, front: quiet, config: {} });
    const result = await driver.send("what does this do?");
    assert.equal(result.flow, "edit");
    assert.equal(driver.mode, "manual");
    assert.ok(!model.sent[0].system.includes("How to start"));
    assert.ok(!model.sent[0].tools.some((tool) => tool.function.name === "submit_plan"));
    assert.ok(model.sent[0].tools.some((tool) => tool.function.name === "ask_user"));
  } finally {
    t.cleanup();
  }
});

test("a build request in an empty folder starts in plan mode with the build guide and both interview tools", async () => {
  const t = folder();
  try {
    const model = scripted([{ text: "what stack?", toolCalls: [] }]);
    const driver = createDriver({ root: t.dir, store: t.db, model, front: quiet, config: {} });
    const result = await driver.send("build me a habit tracker");
    assert.equal(result.flow, "build");
    assert.match(model.sent[0].system, /How to start: this is a new project/);
    assert.deepEqual(model.sent[0].tools.map((tool) => tool.function.name).filter((name) => ["ask_user", "submit_plan"].includes(name)).sort(), ["ask_user", "submit_plan"]);
  } finally {
    t.cleanup();
  }
});

test("'just build it' skips the interview: acceptEdits, the defaults guide, no submit_plan", async () => {
  const t = folder();
  try {
    const model = scripted([{ text: "ok", toolCalls: [] }]);
    const driver = createDriver({ root: t.dir, store: t.db, model, front: quiet, config: {} });
    await driver.send("just build a todo app");
    assert.equal(driver.mode, "acceptEdits");
    assert.match(model.sent[0].system, /without questions/);
    assert.ok(!model.sent[0].tools.some((tool) => tool.function.name === "submit_plan"));
  } finally {
    t.cleanup();
  }
});

test("an unsure message asks the model once and treats a build answer as a build", async () => {
  const t = folder();
  try {
    const model = scripted([{ text: "build" }, { text: "ok", toolCalls: [] }]);
    const driver = createDriver({ root: t.dir, store: t.db, model, front: quiet, config: {} });
    const result = await driver.send("hello there");
    assert.equal(result.flow, "build");
    assert.equal(model.sent.length, 2);
  } finally {
    t.cleanup();
  }
});

test("'Always' on an approval remembers it for the rest of the session", async () => {
  const t = folder({ files: { "package.json": "{}", "a.txt": "x" } });
  try {
    const asked = [];
    const front = { ...quiet, approve: async (request) => { asked.push(request.tool); return "always"; } };
    const model = scripted([
      { text: "", toolCalls: [call("1", "write_file", { path: "one.txt", content: "1" })] },
      { text: "", toolCalls: [call("2", "write_file", { path: "two.txt", content: "2" })] },
      { text: "done", toolCalls: [] },
      // No check ran after the writes, so the loop nudges once.
      { text: "I did not run a check.", toolCalls: [] },
    ]);
    const driver = createDriver({ root: t.dir, store: t.db, model, front, config: {} });
    await driver.send("write two files");
    assert.deepEqual(asked, ["write_file"]);
    assert.equal(readFileSync(path.join(t.dir, "two.txt"), "utf8"), "2");
  } finally {
    t.cleanup();
  }
});

test("a provider failure ends the turn honestly instead of throwing", async () => {
  const t = folder({ files: { "package.json": "{}" } });
  try {
    const model = { generate: async () => { throw Object.assign(new Error("The provider rejected the API key."), { code: "BAD_KEY" }); } };
    const driver = createDriver({ root: t.dir, store: t.db, model, front: quiet, config: {} });
    const result = await driver.send("do something");
    assert.equal(result.status, "failed");
    assert.match(result.text, /rejected the API key/);
  } finally {
    t.cleanup();
  }
});

test("stop() cancels the running turn", async () => {
  const t = folder({ files: { "package.json": "{}" } });
  try {
    let driver;
    const model = { generate: async () => { driver.stop(); return { text: "", toolCalls: [{ id: "1", name: "glob", args: { pattern: "*" } }] }; } };
    driver = createDriver({ root: t.dir, store: t.db, model, front: quiet, config: {} });
    assert.equal((await driver.send("go")).status, "cancelled");
  } finally {
    t.cleanup();
  }
});

test("an unanswered question is reported by pending() after a resume", async () => {
  const t = folder({ files: { "package.json": "{}" } });
  try {
    const first = createDriver({
      root: t.dir,
      store: t.db,
      model: scripted([{ text: "", toolCalls: [call("q", "ask_user", { questions: [{ question: "Which?", options: [{ label: "a" }, { label: "b" }] }] })] }]),
      front: { ...quiet, ask: async () => { throw new Error("terminal closed"); } },
      config: {},
    });
    await first.send("go").catch(() => {});
    const resumed = createDriver({ root: t.dir, store: t.db, model: scripted([]), front: quiet, config: {}, resumeId: first.session.id });
    assert.equal(resumed.pending().questions[0].question, "Which?");
  } finally {
    t.cleanup();
  }
});

test("undo() puts the turn's files back using the checkpoint", async () => {
  const t = folder({ git: true, files: { "package.json": "{}", "keep.txt": "original" } });
  try {
    const model = scripted([
      { text: "", toolCalls: [call("1", "write_file", { path: "keep.txt", content: "changed" })] },
      { text: "done", toolCalls: [] },
      { text: "I did not run a check.", toolCalls: [] },
    ]);
    const driver = createDriver({ root: t.dir, store: t.db, model, front: quiet, config: {} });
    driver.setMode("acceptEdits");
    await driver.send("change keep.txt");
    assert.equal(readFileSync(path.join(t.dir, "keep.txt"), "utf8"), "changed");
    assert.equal(driver.undo().ok, true);
    assert.equal(readFileSync(path.join(t.dir, "keep.txt"), "utf8"), "original");
  } finally {
    t.cleanup();
  }
});
