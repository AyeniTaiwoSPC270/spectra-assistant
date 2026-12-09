import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createCodeSessions } from "../lib/spectra/coding/session.js";
import { createCodeApprovals } from "../lib/spectra/coding/approvals.js";
import { buildApprovals, buildDiff, buildRepos, buildSession, buildSessions } from "../lib/spectra/api/appCode.js";
import { withAppApi } from "./helpers/appApi.js";

function seeded() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-api-code-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  let clock = 1_000;
  const sessions = createCodeSessions({ db, now: () => (clock += 10) });
  const first = sessions.open({ repo: "alpha", mode: "plan", goal: "look" }).session;
  sessions.close(first.id, { status: "done", verifyState: "verified", costUsd: 0.1234567 });
  const second = sessions.open({ repo: "beta", mode: "manual", goal: "fix the test" }).session;
  sessions.append(second.id, { kind: "tool_call", tool: "read_file", verdict: "run" });
  sessions.append(second.id, { kind: "tool_result", tool: "read_file", resultCode: "OK" });
  sessions.setTodos(second.id, [{ text: "read", state: "done" }]);
  const approvals = createCodeApprovals({ db, now: () => clock });
  const made = approvals.request({ sessionId: second.id, tool: "edit_file", args: { path: "a.js" }, label: "edit a.js" });
  return { dir, db, first, second, made };
}

test("sessions come newest first with status, mode and verify state", () => {
  const { dir, db, first, second } = seeded();
  try {
    const list = buildSessions(db, {});
    assert.deepEqual(list.map((item) => item.id), [second.id, first.id]);
    assert.equal(list[1].status, "done");
    assert.equal(list[1].verifyState, "verified");
    assert.equal(list[1].costUsd, 0.1235);
    assert.equal(list[0].mode, "manual");
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("one session carries its checklist, latest events and the approval waiting on the owner", () => {
  const { dir, db, second, made } = seeded();
  try {
    const detail = buildSession(db, second.id, { events: 50 });
    assert.deepEqual(detail.todos, [{ text: "read", state: "done" }]);
    assert.deepEqual(detail.events.map((event) => event.seq), [1, 2]);
    assert.equal(detail.approvals.length, 1);
    assert.equal(detail.approvals[0].id, made.id);
    assert.equal(detail.resultText, null, "a session still working has said nothing yet");
    db.prepare("UPDATE code_sessions SET result_text = ? WHERE id = ?").run("All done.", second.id);
    assert.equal(buildSession(db, second.id).resultText, "All done.");
    assert.equal(buildSession(db, 999), null);
    assert.equal(buildApprovals(db, { sessionId: second.id }).length, 1);
    assert.equal(buildApprovals(db, { status: "denied" }).length, 0);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a repo is dirty when git status is not empty, and a broken repo is still listed", () => {
  const { dir, db } = seeded();
  try {
    const git = {
      branch: (cwd) => (cwd.endsWith("clean") ? "main" : "feature"),
      status: (cwd) => {
        if (cwd.endsWith("broken")) throw new Error("not a repo");
        return cwd.endsWith("clean") ? "" : " M a.js\n";
      },
    };
    const repos = buildRepos(db, { root: "/work", git, listFolders: () => ["clean", "dirty", "broken"] });
    assert.deepEqual(repos.map((repo) => [repo.name, repo.branch, repo.dirty]), [
      ["clean", "main", false],
      ["dirty", "feature", true],
      ["broken", "feature", false],
    ]);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a diff is capped and counted", () => {
  const long = Array.from({ length: 500 }, (_, index) => `+line ${index}`).join("\n");
  const git = (args) => (args.includes("--numstat") ? "500\t2\ta.js\n1\t0\tb.js\n" : long);
  const result = buildDiff("/repo", { git });
  assert.equal(result.truncated, true);
  assert.equal(result.diff.split("\n").length, 400);
  assert.deepEqual([result.files, result.added, result.removed], [2, 501, 2]);
});

test("a session can be started, read and stopped over the API", async () => {
  const workspace = mkdtempSync(path.join(os.tmpdir(), "spectra-api-code-ws-"));
  mkdirSync(path.join(workspace, "demo", ".git"), { recursive: true });
  const fakeRunner = {
    started: [],
    hasRoute: () => true,
    start(input) {
      this.started.push(input);
      return { ok: true, started: true, sessionId: 7 };
    },
    state: () => ({ running: true, status: "active" }),
    stop: () => ({ ok: true }),
    setMode: (id, mode) => (mode === "auto" ? { ok: false, code: "TURN_RUNNING", message: "A turn is running." } : { ok: true }),
    decide: (id) => (id === 3 ? { ok: false, code: "EXPIRED" } : { ok: true, allow: true }),
  };
  try {
    await withAppApi(
      async ({ post, get }) => {
        const started = await post("/api/code/sessions", { repo: "demo", goal: "fix it", mode: "plan" });
        assert.equal(started.status, 202);
        assert.deepEqual(await started.json(), { sessionId: 7 });
        assert.equal(fakeRunner.started[0].origin, "app");
        assert.equal(fakeRunner.started[0].repoPath, path.join(workspace, "demo"));
        assert.equal((await get("/api/code/sessions")).status, 200);
        assert.equal((await get("/api/code/repos")).status, 200);
        assert.equal((await get("/api/code/sessions/7")).status, 404);
        assert.equal((await post("/api/code/sessions/7/stop", {})).status, 202);
        assert.equal((await post("/api/code/sessions/7/mode", { mode: "plan" })).status, 200);
        assert.equal((await post("/api/code/sessions/7/mode", { mode: "auto" })).status, 409);
        assert.equal((await post("/api/code/approvals/2", { allow: true })).status, 200);
        assert.equal((await post("/api/code/approvals/3", { allow: true })).status, 410);
        assert.equal((await post("/api/code/sessions", { repo: "../etc", goal: "x" })).status, 404);
        assert.equal((await post("/api/code/sessions", { repo: "missing", goal: "x" })).status, 404);
      },
      { runtime: { codeRunner: fakeRunner }, env: { SPECTRA_WORKSPACE: workspace } },
    );
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});

test("a server without coding answers 503, an empty route 409 and a bad goal 400", async () => {
  await withAppApi(async ({ post }) => {
    assert.equal((await post("/api/code/sessions", { repo: "demo", goal: "x" })).status, 503);
  });
  const workspace = mkdtempSync(path.join(os.tmpdir(), "spectra-api-code-ws-"));
  try {
    await withAppApi(
      async ({ post }) => {
        assert.equal((await post("/api/code/sessions", { repo: "demo", goal: "x" })).status, 409);
        assert.equal((await post("/api/code/sessions", { repo: "demo", goal: "" })).status, 400);
      },
      { runtime: { codeRunner: { hasRoute: () => false } }, env: { SPECTRA_WORKSPACE: workspace } },
    );
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});
