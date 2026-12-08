import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createCodeSessions } from "../lib/spectra/coding/session.js";
import { createCodingTools } from "../lib/spectra/coding/tools.js";
import { createCodeLoop } from "../lib/spectra/coding/loop.js";
import { createShellTools } from "../lib/spectra/shell.js";

test("a session edits a real repository, runs its tests and is audited", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "spectra-code-e2e-"));
  const dbPath = path.join(root, "spectra.db");
  const git = (...args) => execFileSync("git", args, { cwd: root, stdio: "ignore" });
  git("init", "-q");
  git("config", "user.email", "t@example.com");
  git("config", "user.name", "t");
  writeFileSync(path.join(root, "math.js"), "export const add = (a, b) => a - b;\n");
  writeFileSync(
    path.join(root, "math.test.js"),
    "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { add } from './math.js';\ntest('adds', () => assert.equal(add(2, 3), 5));\n",
  );
  git("add", ".");
  git("commit", "-qm", "initial");

  const db = openSpectraDb(dbPath);
  try {
    const sessions = createCodeSessions({ db });
    const session = sessions.open({ repo: "e2e", mode: "acceptEdits", model: "fake" }).session;
    const tools = createCodingTools({ root, session, sessionStore: sessions, sessionId: session.id });
    const shell = createShellTools({ env: { ...process.env, SPECTRA_WORKSPACE: root } });
    const replies = [
      {
        text: "reading",
        toolCalls: [{ id: "1", type: "function", function: { name: "read_file", arguments: JSON.stringify({ path: "math.js" }) } }],
      },
      {
        text: "fixing",
        toolCalls: [
          {
            id: "2",
            type: "function",
            function: {
              name: "edit_file",
              arguments: JSON.stringify({ path: "math.js", oldString: "a - b", newString: "a + b" }),
            },
          },
        ],
      },
      {
        text: "testing",
        toolCalls: [
          { id: "3", type: "function", function: { name: "run_command", arguments: JSON.stringify({ command: "node --test" }) } },
        ],
      },
      { text: "Done: the sum is fixed and the test passes.", toolCalls: [] },
    ];
    const provider = { async generate() { return replies.shift() ?? { text: "done", toolCalls: [] }; } };
    const loop = createCodeLoop({ provider, tools, sessions, shell, db });

    const result = await loop.run({ session, goal: "the add test fails, fix it", system: "code", mode: "acceptEdits" });

    assert.equal(result.status, "done");
    assert.equal(result.verifyState, "verified");
    assert.match(readFileSync(path.join(root, "math.js"), "utf8"), /a \+ b/);
    sessions.close(session.id, { status: "done", verifyState: result.verifyState });

    const events = db.prepare("SELECT tool, kind, verdict FROM code_events WHERE session_id = ? ORDER BY seq").all(session.id);
    assert.ok(events.some((event) => event.tool === "edit_file" && event.verdict === "run"));
    assert.ok(events.some((event) => event.tool === "run_command" && event.kind === "tool_result"));
    const audited = db.prepare("SELECT event FROM audit_log ORDER BY id").all().map((row) => row.event);
    assert.ok(audited.includes("code_session_opened"));
    assert.ok(audited.includes("code_session_closed"));
    assert.equal(audited.includes("code_tool_call"), true, "tool calls reach the audit table, not just the event log");
  } finally {
    db.close();
    rmSync(root, { recursive: true, force: true });
  }
});
