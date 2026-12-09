import test from "node:test";
import assert from "node:assert/strict";
import { runRemoteCli } from "../lib/spectra/coding/cli.js";

const sink = () => {
  const lines = [];
  return { lines, write: (text) => lines.push(text) };
};

test("the remote CLI prints events, answers an approval once, and reports an unverified end", async () => {
  const out = sink();
  const approved = [];
  let polls = 0;
  const client = {
    start: async () => ({ ok: true, sessionId: 3 }),
    events: async (id, after) =>
      ({ ok: true, items: after === 0 ? [{ seq: 1, kind: "tool_call", tool: "edit_file", verdict: "ask" }] : [] }),
    session: async () => {
      polls += 1;
      return polls < 3
        ? { ok: true, status: "active", approvals: [{ id: 8, tool: "edit_file", label: "edit a.js" }] }
        : { ok: true, status: "done", verifyState: "unverified", approvals: [] };
    },
    approve: async (id, allow) => (approved.push([id, allow]), { ok: true }),
  };
  const result = await runRemoteCli({ client, repo: "demo", mode: "manual", goal: "fix", stream: out, ask: async () => "y", sleep: async () => {} });
  assert.deepEqual(approved, [[8, true]]);
  assert.equal(result.status, "done");
  const text = out.lines.join("");
  assert.match(text, /session 3 started in demo/);
  assert.match(text, /tool_call edit_file \(ask\)/);
  assert.match(text, /session 3 done \(unverified\)/);
});

test("a refused start is reported and returns its code", async () => {
  const out = sink();
  const client = { start: async () => ({ ok: false, code: "NO_SUCH_REPO", message: "That is not a repository." }) };
  const result = await runRemoteCli({ client, repo: "x", goal: "y", stream: out });
  assert.deepEqual(result, { ok: false, code: "NO_SUCH_REPO" });
  assert.match(out.lines.join(""), /That request failed: That is not a repository\./);
});

test("anything but a clear yes denies the approval", async () => {
  const out = sink();
  const decisions = [];
  const client = {
    start: async () => ({ ok: true, sessionId: 1 }),
    events: async () => ({ ok: true, items: [] }),
    session: async () => ({ ok: true, status: "cancelled", approvals: [{ id: 2, tool: "run_command" }] }),
    approve: async (id, allow) => (decisions.push(allow), { ok: true }),
  };
  await runRemoteCli({ client, repo: "d", goal: "g", stream: out, ask: async () => "maybe", sleep: async () => {} });
  assert.deepEqual(decisions, [false]);
});

test("the remote CLI prints what the session ended by saying", async () => {
  const out = sink();
  const client = {
    start: async () => ({ ok: true, sessionId: 2 }),
    events: async () => ({ ok: true, items: [] }),
    session: async () => ({ ok: true, status: "done", verifyState: "none", resultText: "It is a small demo project.", approvals: [] }),
  };
  const result = await runRemoteCli({ client, repo: "demo", goal: "g", stream: out, sleep: async () => {} });
  assert.match(out.lines.join(""), /session 2 done\n\nIt is a small demo project\.\n/);
  assert.equal(result.text, "It is a small demo project.");
});
