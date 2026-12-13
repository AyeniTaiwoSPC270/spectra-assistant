import { createHash } from "node:crypto";

const MAX_ARG_CHARS = 8_000;
const MAX_TODOS = 30;
const TODO_STATES = new Set(["pending", "active", "done"]);
// Fields that carry file contents. The log keeps their size, never their text.
const CONTENT_KEYS = new Set(["content", "patch", "old_string", "new_string", "text"]);

function redact(args) {
  if (!args || typeof args !== "object" || Array.isArray(args)) return args;
  const out = {};
  for (const [key, value] of Object.entries(args))
    out[key] = typeof value === "string" && (CONTENT_KEYS.has(key) || value.length > 300) ? `[${value.length} chars]` : value;
  return out;
}

export function createCodeSessions({ db, now = Date.now, auditFn = () => {}, onEvent = null }) {
  const read = db.prepare("SELECT * FROM code_sessions WHERE id = ?");
  const live = db.prepare("SELECT * FROM code_sessions WHERE repo = ? AND worktree = ? AND status = 'active'");

  const shape = (row) =>
    row
      ? {
          id: row.id,
          repo: row.repo,
          worktree: row.worktree,
          mode: row.mode,
          model: row.model,
          goal: row.goal,
          status: row.status,
          verifyState: row.verify_state,
          costUsd: row.cost_usd,
          startedAt: row.started_at,
          updatedAt: row.updated_at,
          endedAt: row.ended_at,
          // What the session has read, so a blind overwrite can be refused.
          readHashes: new Map(),
        }
      : null;

  return {
    open({ repo, worktree = "", mode = "manual", model = null, goal = null }) {
      const existing = live.get(repo, worktree);
      if (existing) return { ok: false, code: "SESSION_ACTIVE", message: "That repository already has a live session.", session: shape(existing) };
      const ts = now();
      const info = db
        .prepare(
          "INSERT INTO code_sessions(repo, worktree, mode, model, goal, status, verify_state, started_at, updated_at) VALUES (?, ?, ?, ?, ?, 'active', 'none', ?, ?)",
        )
        .run(repo, worktree, mode, model, goal, ts, ts);
      const session = shape(read.get(info.lastInsertRowid));
      auditFn(db, ts, "code_session_opened", { repo, worktree, mode, model });
      return { ok: true, session };
    },

    get(id) {
      return shape(read.get(Number(id)));
    },

    active(repo, worktree = "") {
      return shape(live.get(repo, worktree));
    },

    append(sessionId, event) {
      const next = db.prepare("SELECT COALESCE(MAX(seq), 0) + 1 AS seq FROM code_events WHERE session_id = ?").get(sessionId).seq;
      const args = event.args === undefined ? null : JSON.stringify(event.args);
      db.prepare(
        "INSERT INTO code_events(session_id, seq, kind, tool, verdict, args_sha, args_json, result_code, diff_stat, ts) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      ).run(
        sessionId,
        next,
        String(event.kind),
        event.tool ?? null,
        event.verdict ?? null,
        args === null ? null : createHash("sha256").update(args).digest("hex").slice(0, 16),
        args === null ? null : JSON.stringify(redact(event.args)).slice(0, MAX_ARG_CHARS),
        event.resultCode ?? null,
        event.diffStat ?? null,
        event.ts ?? now(),
      );
      db.prepare("UPDATE code_sessions SET updated_at = ? WHERE id = ?").run(now(), sessionId);
      if (onEvent) {
        try {
          onEvent({ sessionId, seq: next, kind: String(event.kind), tool: event.tool ?? null, verdict: event.verdict ?? null, resultCode: event.resultCode ?? null, diffStat: event.diffStat ?? null, args: event.args === undefined ? null : redact(event.args), ts: event.ts ?? now() });
        } catch {
          // A broken listener must never stop a coding turn.
        }
      }
      return { ok: true, seq: next };
    },

    events(sessionId, limit = 200) {
      return db
        .prepare("SELECT * FROM code_events WHERE session_id = ? ORDER BY seq LIMIT ?")
        .all(sessionId, limit);
    },

    setTodos(sessionId, todos) {
      if (!Array.isArray(todos) || todos.length > MAX_TODOS)
        return { ok: false, code: "TOO_MANY_TODOS", message: `A checklist holds at most ${MAX_TODOS} items.` };
      const clean = todos.map((todo) => ({
        text: String(todo?.text ?? "").trim().slice(0, 300),
        state: TODO_STATES.has(todo?.state) ? todo.state : "pending",
      }));
      if (clean.some((todo) => !todo.text)) return { ok: false, code: "BAD_TODO", message: "Every checklist item needs a line of text." };
      const write = db.transaction(() => {
        db.prepare("DELETE FROM code_todos WHERE session_id = ?").run(sessionId);
        const insert = db.prepare("INSERT INTO code_todos(session_id, seq, text, state, updated_at) VALUES (?, ?, ?, ?, ?)");
        clean.forEach((todo, index) => insert.run(sessionId, index + 1, todo.text, todo.state, now()));
      });
      write();
      return { ok: true, todos: clean };
    },

    todos(sessionId) {
      return db.prepare("SELECT * FROM code_todos WHERE session_id = ? ORDER BY seq").all(sessionId);
    },

    close(sessionId, { status = "done", verifyState = "none", costUsd = 0, resultText = null } = {}) {
      const session = shape(read.get(Number(sessionId)));
      if (!session) return { ok: false, code: "NO_SESSION", message: "There is no such coding session." };
      const ts = now();
      db.prepare("UPDATE code_sessions SET status = ?, verify_state = ?, cost_usd = ?, updated_at = ?, ended_at = ?, result_text = COALESCE(?, result_text) WHERE id = ?").run(
        status,
        verifyState,
        Number(costUsd) || 0,
        ts,
        ts,
        resultText === null ? null : String(resultText).slice(0, 6_000),
        sessionId,
      );
      auditFn(db, ts, "code_session_closed", { session: Number(sessionId), repo: session.repo, status, verifyState, costUsd: Number(costUsd) || 0 });
      return { ok: true };
    },

    touch(sessionId, fields = {}) {
      const sets = [];
      const values = [];
      for (const [column, value] of [
        ["mode", fields.mode],
        ["model", fields.model],
        ["verify_state", fields.verifyState],
        ["cost_usd", fields.costUsd],
      ]) {
        if (value === undefined) continue;
        sets.push(`${column} = ?`);
        values.push(value);
      }
      if (!sets.length) return { ok: true };
      db.prepare(`UPDATE code_sessions SET ${sets.join(", ")}, updated_at = ? WHERE id = ?`).run(...values, now(), sessionId);
      return { ok: true };
    },
  };
}
