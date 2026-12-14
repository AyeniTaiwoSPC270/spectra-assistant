import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openStore } from "../src/store.js";
import { createCodeSessions } from "../src/session.js";
import { createCodingTools } from "../src/tools.js";
import { createCodeLoop } from "../src/loop.js";
import { decide } from "../src/permissions.js";
import { PREVIEW_TOOL_NAMES, previewToolDefinitions, runPreviewTool } from "../src/preview/tools.js";

const call = (id, name, args = {}) => ({ id, name, args });

test("the three tools are defined with no parameters, so the agent can never name a command", () => {
  assert.deepEqual([...PREVIEW_TOOL_NAMES].sort(), ["preview_status", "start_preview", "stop_preview"]);
  for (const tool of previewToolDefinitions) {
    assert.deepEqual(Object.keys(tool.function.parameters.properties), []);
    assert.equal(tool.function.parameters.additionalProperties, false);
  }
});

test("permissions: start_preview asks in manual and acceptEdits, runs in auto, is refused in plan; look and stop never ask", () => {
  assert.equal(decide({ mode: "manual", tool: "start_preview" }), "ask");
  assert.equal(decide({ mode: "acceptEdits", tool: "start_preview" }), "ask");
  assert.equal(decide({ mode: "auto", tool: "start_preview" }), "run");
  assert.equal(decide({ mode: "plan", tool: "start_preview" }), "deny");
  for (const mode of ["manual", "acceptEdits", "plan", "auto"]) {
    assert.equal(decide({ mode, tool: "preview_status" }), "run", mode);
    assert.equal(decide({ mode, tool: "stop_preview" }), "run", mode);
  }
  assert.equal(decide({ mode: "auto", tool: "start_preview", rules: { deny: [{ tool: "start_preview" }] } }), "deny");
});

test("runPreviewTool maps each tool to the manager", async () => {
  const seen = [];
  const manager = {
    start: async () => { seen.push("start"); return { ok: true, ready: true }; },
    status: async () => { seen.push("status"); return { running: true }; },
    stop: () => { seen.push("stop"); return { ok: true }; },
  };
  assert.deepEqual(await runPreviewTool(manager, "start_preview"), { ok: true, ready: true });
  assert.deepEqual(await runPreviewTool(manager, "preview_status"), { running: true });
  assert.deepEqual(await runPreviewTool(manager, "stop_preview"), { ok: true });
  assert.deepEqual(seen, ["start", "status", "stop"]);
  assert.equal((await runPreviewTool(manager, "other")).code, "UNKNOWN_TOOL");
});

function setup({ replies, preview, mode = "auto" }) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "preview-loop-"));
  const db = openStore(path.join(dir, "s.db"));
  const sessions = createCodeSessions({ db });
  const session = sessions.open({ repo: dir, mode }).session;
  const tools = createCodingTools({ root: dir, session, sessionStore: sessions, sessionId: session.id });
  const sent = [];
  const provider = {
    async generate(request) {
      sent.push({ ...request, messages: [...request.messages] });
      const next = replies.shift();
      if (!next) throw new Error("scripted replies ran out");
      return next;
    },
  };
  const shell = { async execute() { return { ok: true, exitCode: 0 }; }, async approve() { return { ok: true, exitCode: 0 }; } };
  const loop = createCodeLoop({ provider, tools, sessions, shell, db, preview });
  return { dir, sessions, session, loop, sent, cleanup: () => { db.close(); rmSync(dir, { recursive: true, force: true }); } };
}

test("with a manager the loop offers the tools and runs them; the result goes back to the model", async () => {
  const manager = { start: async () => ({ ok: true, url: "http://127.0.0.1:1", kind: "static", ready: true, log: [] }), status: async () => ({ running: true }), stop: () => ({ ok: true }) };
  const t = setup({ preview: manager, replies: [{ text: "", toolCalls: [call("a", "start_preview")] }, { text: "done", toolCalls: [] }] });
  try {
    await t.loop.run({ session: t.session, goal: "preview it", system: "s", mode: "auto", root: t.dir });
    const names = t.sent[0].tools.map((tool) => tool.function.name);
    for (const name of ["start_preview", "preview_status", "stop_preview"]) assert.ok(names.includes(name), name);
    assert.equal(JSON.parse(t.sent[1].messages.at(-1).content).url, "http://127.0.0.1:1");
  } finally { t.cleanup(); }
});

test("without a manager the tools are not offered, and a made-up call is unknown and never asks", async () => {
  const t = setup({ preview: null, mode: "manual", replies: [{ text: "", toolCalls: [call("a", "start_preview")] }, { text: "ok", toolCalls: [] }] });
  try {
    let asked = false;
    await t.loop.run({ session: t.session, goal: "x", system: "s", mode: "manual", root: t.dir, approve: async () => { asked = true; return true; } });
    assert.ok(!t.sent[0].tools.some((tool) => tool.function.name === "start_preview"));
    assert.equal(JSON.parse(t.sent[1].messages.at(-1).content).code, "UNKNOWN_TOOL");
    assert.equal(asked, false);
  } finally { t.cleanup(); }
});

test("plan mode refuses start_preview and the manager is never touched", async () => {
  let started = false;
  const manager = { start: async () => { started = true; return { ok: true }; }, status: async () => ({}), stop: () => ({ ok: true }) };
  const t = setup({ preview: manager, mode: "plan", replies: [{ text: "", toolCalls: [call("a", "start_preview")] }, { text: "ok", toolCalls: [] }] });
  try {
    await t.loop.run({ session: t.session, goal: "x", system: "s", mode: "plan", root: t.dir });
    assert.equal(started, false);
    assert.equal(JSON.parse(t.sent[1].messages.at(-1).content).code, "DENIED");
  } finally { t.cleanup(); }
});

test("in manual mode start_preview asks first, and a no means it does not start", async () => {
  let started = false;
  const manager = { start: async () => { started = true; return { ok: true }; }, status: async () => ({}), stop: () => ({ ok: true }) };
  const t = setup({ preview: manager, mode: "manual", replies: [{ text: "", toolCalls: [call("a", "start_preview")] }, { text: "ok", toolCalls: [] }] });
  try {
    const asked = [];
    await t.loop.run({ session: t.session, goal: "x", system: "s", mode: "manual", root: t.dir, approve: async (request) => { asked.push(request.tool); return false; } });
    assert.deepEqual(asked, ["start_preview"]);
    assert.equal(started, false);
    assert.equal(JSON.parse(t.sent[1].messages.at(-1).content).code, "DECLINED");
  } finally { t.cleanup(); }
});
