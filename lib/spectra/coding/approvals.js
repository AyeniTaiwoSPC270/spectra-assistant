import { createHash } from "node:crypto";

const EXCERPT = 2_000;
const DEFAULT_TTL_MS = 30 * 60_000;

/** Approvals are rows, not promises, so the answer can arrive from a phone an hour later. */
export function createCodeApprovals({ db, now = Date.now, ttlMs = DEFAULT_TTL_MS, tick = null }) {
  return {
    /** Test hook: advance an injected clock. A no-op in production. */
    tick: (ms) => tick?.(ms),

    request({ sessionId, callId = null, tool, args = {}, label = null }) {
      const json = JSON.stringify(args ?? {});
      const ts = now();
      const info = db
        .prepare(
          "INSERT INTO code_approvals(session_id, call_id, tool, args_sha, args_json, label, status, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)",
        )
        .run(
          sessionId,
          callId,
          tool,
          createHash("sha256").update(json).digest("hex").slice(0, 16),
          json.slice(0, EXCERPT),
          label,
          ts,
          ts + ttlMs,
        );
      return { ok: true, id: info.lastInsertRowid };
    },

    get(id) {
      return db.prepare("SELECT * FROM code_approvals WHERE id = ?").get(Number(id));
    },

    pending(sessionId = null) {
      return sessionId === null
        ? db.prepare("SELECT * FROM code_approvals WHERE status = 'pending' ORDER BY id").all()
        : db.prepare("SELECT * FROM code_approvals WHERE status = 'pending' AND session_id = ? ORDER BY id").all(sessionId);
    },

    decide(id, allow, by = "owner") {
      const row = this.get(id);
      if (!row) return { ok: false, code: "NO_SUCH_APPROVAL" };
      if (row.status !== "pending") return { ok: false, code: row.status === "expired" ? "EXPIRED" : "ALREADY_DECIDED" };
      if (row.expires_at <= now()) {
        db.prepare("UPDATE code_approvals SET status = 'expired', decided_at = ? WHERE id = ?").run(now(), id);
        return { ok: false, code: "EXPIRED" };
      }
      const changed = db
        .prepare("UPDATE code_approvals SET status = ?, decided_at = ?, decided_by = ? WHERE id = ? AND status = 'pending'")
        .run(allow ? "approved" : "denied", now(), String(by).slice(0, 20), id);
      if (changed.changes !== 1) return { ok: false, code: "ALREADY_DECIDED" };
      return { ok: true, allow: Boolean(allow) };
    },

    /** Turn anything past its deadline into `expired`; returns how many changed. */
    sweep() {
      return db
        .prepare("UPDATE code_approvals SET status = 'expired', decided_at = ? WHERE status = 'pending' AND expires_at <= ?")
        .run(now(), now()).changes;
    },
  };
}
