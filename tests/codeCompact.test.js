import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createCodeSessions } from "../lib/spectra/coding/session.js";
import { createCodingTools } from "../lib/spectra/coding/tools.js";
import { createCodeLoop } from "../lib/spectra/coding/loop.js";
import { MAX_EVENTS, compactEvents, tailStart, trimConversation } from "../lib/spectra/coding/compact.js";

const events = (count, extra = {}) =>
  Array.from({ length: count }, (_, index) => ({
    seq: index + 1,
    kind: "tool_call",
    tool: "edit_file",
    args_json: JSON.stringify({ path: `src/f${index}.js`, content: "BODY" }),
    result_code: index % 7 === 0 ? "PATCH_HUNK_FAILED" : "OK",
    ...extra,
  }));

test("a short session is left alone", async () => {
  assert.deepEqual(await compactEvents({ events: events(MAX_EVENTS), summarise: async () => "x" }), { changed: false });
});

test("a long one keeps every path and failure code, never a body, and says what was denied", async () => {
  let seen = "";
  const list = events(60);
  list[3] = { ...list[3], verdict: "denied", tool: "run_command", args_json: JSON.stringify({ path: "scripts/deploy.sh" }) };
  const result = await compactEvents({
    events: list,
    keep: 12,
    summarise: async (facts) => {
      seen = facts;
      return "summary paragraph";
    },
  });
  assert.equal(result.changed, true);
  assert.equal(result.summary, "summary paragraph");
  assert.equal(result.through, 48, "through is the highest compacted seq");
  assert.match(seen, /src\/f0\.js -> PATCH_HUNK_FAILED/);
  assert.match(seen, /src\/f47\.js/);
  assert.doesNotMatch(seen, /src\/f48\.js/, "events inside the kept tail are not compacted");
  assert.doesNotMatch(seen, /BODY/, "file bodies never reach the summary");
  assert.match(seen, /run_command scripts\/deploy\.sh.*\(denied\)/);
});

test("an empty summary changes nothing and a prior summary is carried forward", async () => {
  assert.deepEqual(await compactEvents({ events: events(60), summarise: async () => "   " }), { changed: false });
  let seen = "";
  await compactEvents({ events: events(60), prior: "Task: x\n\nEarlier: edited a.js", summarise: async (facts) => ((seen = facts), "ok") });
  assert.match(seen, /^Earlier summary: Task: x/);
});

test("the cut never leaves a tool result without the call that made it", () => {
  const conversation = [{ role: "user", content: "goal" }];
  for (let index = 0; index < 20; index += 1) {
    conversation.push({ role: "assistant", content: "", tool_calls: [{ id: `c${index}` }] });
    conversation.push({ role: "tool", tool_call_id: `c${index}`, content: "{}" });
  }
  const start = tailStart(conversation, 11);
  assert.notEqual(conversation[start].role, "tool");
  const trimmed = trimConversation({ conversation, goal: "goal", summary: "did things", keepMessages: 11 });
  assert.match(trimmed[0].content, /^Task: goal\n\nEarlier in this session: did things/);
  assert.notEqual(trimmed[1].role, "tool");
  assert.ok(trimmed.length < conversation.length);
  assert.equal(trimConversation({ conversation: conversation.slice(0, 5), goal: "g", summary: "s" }).length, 5, "a short conversation is not trimmed");
});

test("a long loop sends the model a shorter conversation that still names the task", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-code-compact-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  try {
    writeFileSync(path.join(dir, "a.js"), "one\n");
    const sessions = createCodeSessions({ db });
    const session = sessions.open({ repo: "r", mode: "auto" }).session;
    const tools = createCodingTools({ root: dir, session, sessionStore: sessions, sessionId: session.id });
    const sizes = [];
    let summaries = 0;
    let calls = 0;
    const provider = {
      async generate({ messages, tools: offered }) {
        if (offered.length === 0) {
          summaries += 1;
          return { text: "compacted: read a.js many times", toolCalls: [] };
        }
        sizes.push(messages.length);
        calls += 1;
        if (calls > 30) return { text: "done", toolCalls: [] };
        return { text: "", toolCalls: [{ id: `c${calls}`, type: "function", function: { name: "read_file", arguments: JSON.stringify({ path: "a.js" }) } }] };
      },
    };
    const loop = createCodeLoop({ provider, tools, sessions, shell: { execute: async () => ({ ok: true }) }, db });
    const result = await loop.run({ session, goal: "read the file a lot", system: "s", mode: "auto", maxIterations: 80 });
    assert.equal(result.status, "done");
    assert.ok(summaries >= 1, "compaction ran");
    assert.ok(Math.max(...sizes) < 62, "the conversation never grew to its full length");
    assert.ok(sizes.at(-1) < 45, `ended at ${sizes.at(-1)} messages`);
    assert.ok(db.prepare("SELECT compacted_through FROM code_sessions WHERE id = ?").get(session.id).compacted_through > 0);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a summariser that throws does not stop the turn", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-code-compact-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  try {
    writeFileSync(path.join(dir, "a.js"), "one\n");
    const sessions = createCodeSessions({ db });
    const session = sessions.open({ repo: "r", mode: "auto" }).session;
    const tools = createCodingTools({ root: dir, session, sessionStore: sessions, sessionId: session.id });
    let calls = 0;
    const provider = {
      async generate({ tools: offered }) {
        if (offered.length === 0) throw new Error("summariser down");
        calls += 1;
        if (calls > 25) return { text: "finished anyway", toolCalls: [] };
        return { text: "", toolCalls: [{ id: `c${calls}`, type: "function", function: { name: "read_file", arguments: JSON.stringify({ path: "a.js" }) } }] };
      },
    };
    const loop = createCodeLoop({ provider, tools, sessions, shell: { execute: async () => ({ ok: true }) }, db });
    const result = await loop.run({ session, goal: "g", system: "s", mode: "auto", maxIterations: 80 });
    assert.equal(result.status, "done");
    assert.equal(result.text, "finished anyway");
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
