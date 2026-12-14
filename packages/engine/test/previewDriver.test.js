import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openStore } from "../src/store.js";
import { createDriver } from "../src/driver.js";
import { PREVIEW_GUIDE } from "../src/intake.js";

const call = (id, name, args = {}) => ({ id, name, args });

function folder() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "pd-"));
  const home = mkdtempSync(path.join(os.tmpdir(), "pd-home-"));
  writeFileSync(path.join(dir, "package.json"), JSON.stringify({ scripts: { dev: "vite" } }));
  const db = openStore(path.join(home, "s.db"));
  return { dir, db, cleanup: () => { db.close(); rmSync(dir, { recursive: true, force: true }); rmSync(home, { recursive: true, force: true }); } };
}

function fakeManager() {
  const log = [];
  let onState = () => {};
  const manager = {
    log,
    start: async () => { onState({ state: "starting", url: "http://127.0.0.1:9", kind: "dev-script", reason: "" }); onState({ state: "ready", url: "http://127.0.0.1:9", kind: "dev-script", reason: "" }); log.push("start"); return { ok: true, url: "http://127.0.0.1:9", kind: "dev-script", ready: true, log: [] }; },
    status: async () => ({ running: true }),
    stop: () => { log.push("stop"); return { ok: true }; },
    snapshot: () => ({ state: "idle", url: null, kind: null, reason: "" }),
    logTail: () => [],
  };
  return { manager, factory: (options) => { onState = options.onState; return manager; } };
}

function scripted(replies) {
  const sent = [];
  return { sent, generate: async (request) => { sent.push({ ...request, messages: [...request.messages] }); const next = replies.shift(); if (!next) throw new Error("ran out"); return next; } };
}

test("the standalone driver offers the preview tools and turns manager states into preview events", async () => {
  const t = folder();
  const fake = fakeManager();
  const events = [];
  try {
    const model = scripted([{ text: "", toolCalls: [call("a", "start_preview")] }, { text: "running", toolCalls: [] }]);
    const driver = createDriver({
      root: t.dir, store: t.db, model, createPreview: fake.factory,
      front: { approve: async () => true, onEvent: (event) => events.push(event) },
    });
    driver.setMode("auto");
    await driver.send("tweak the header");
    assert.ok(model.sent[0].tools.some((tool) => tool.function.name === "start_preview"));
    const previews = events.filter((event) => event.kind === "preview");
    assert.deepEqual(previews.map((event) => event.resultCode), ["starting", "ready"]);
    assert.equal(previews[1].args.url, "http://127.0.0.1:9");
    assert.equal(driver.preview, fake.manager);
  } finally { t.cleanup(); }
});

test("plan mode refuses start_preview through the driver", async () => {
  const t = folder();
  const fake = fakeManager();
  try {
    const model = scripted([{ text: "", toolCalls: [call("a", "start_preview")] }, { text: "ok", toolCalls: [] }]);
    const driver = createDriver({ root: t.dir, store: t.db, model, createPreview: fake.factory, front: { approve: async () => true } });
    driver.setMode("plan");
    await driver.send("tweak the header");
    assert.ok(!fake.manager.log.includes("start"));
    assert.equal(JSON.parse(model.sent[1].messages.at(-1).content).code, "DENIED");
  } finally { t.cleanup(); }
});

test("closing the session stops the preview", () => {
  const t = folder();
  const fake = fakeManager();
  try {
    const driver = createDriver({ root: t.dir, store: t.db, model: scripted([]), createPreview: fake.factory, front: { approve: async () => true } });
    driver.close();
    assert.deepEqual(fake.manager.log, ["stop"]);
  } finally { t.cleanup(); }
});

test("the preview guide tells the agent to check status, and never to claim the app works", () => {
  assert.match(PREVIEW_GUIDE, /start_preview/);
  assert.match(PREVIEW_GUIDE, /preview_status/);
  assert.match(PREVIEW_GUIDE, /never say it works/i);
  assert.ok(!/guarantee/i.test(PREVIEW_GUIDE));
});

test("a build request gets the preview guide in its system prompt", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "pd-empty-"));
  const home = mkdtempSync(path.join(os.tmpdir(), "pd-empty-home-"));
  const db = openStore(path.join(home, "s.db"));
  const fake = fakeManager();
  try {
    const model = scripted([{ text: "hi", toolCalls: [] }]);
    const driver = createDriver({ root: dir, store: db, model, createPreview: fake.factory, front: { approve: async () => true, ask: async () => [], reviewPlan: async () => ({ decision: "approve" }) } });
    await driver.send("build me a habit tracker, just use defaults");
    assert.match(model.sent[0].system, /preview_status/);
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }); rmSync(home, { recursive: true, force: true }); }
});
