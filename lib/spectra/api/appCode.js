import { execFileSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";

/**
 * What the Code section shows: repos, sessions, one session in detail, pending approvals and
 * a diff. Reads only; the controls are the routes in server.js. Pure over the database, with
 * git injected, so none of it needs a repository to be tested.
 */

const DIFF_LINE_CAP = 400;
const GIT_TIMEOUT_MS = 10_000;

/** A table an older database does not have simply has nothing in it. */
function rowsOf(run) {
  try {
    return run();
  } catch {
    return [];
  }
}

const money = (value) => Number(Number(value ?? 0).toFixed(4));

function sessionCard(row) {
  return {
    id: row.id,
    repo: row.repo,
    mode: row.mode,
    status: row.status,
    verifyState: row.verify_state,
    goal: row.goal,
    origin: row.origin ?? "cli",
    costUsd: money(row.cost_usd),
    startedAt: row.started_at,
    updatedAt: row.updated_at,
  };
}

function runGit(cwd, args) {
  return execFileSync("git", args, { cwd, timeout: GIT_TIMEOUT_MS, maxBuffer: 8 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] }).toString("utf8");
}

const defaultGit = {
  branch: (cwd) => runGit(cwd, ["rev-parse", "--abbrev-ref", "HEAD"]).trim(),
  status: (cwd) => runGit(cwd, ["status", "--porcelain"]),
};

/** Folders directly under the workspace that are git repositories. */
export function listRepoFolders(root) {
  try {
    return readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && existsSync(path.join(root, entry.name, ".git")))
      .map((entry) => entry.name)
      .sort();
  } catch {
    return [];
  }
}

export function buildRepos(db, { root, git = defaultGit, listFolders = listRepoFolders } = {}) {
  if (!root) return [];
  return listFolders(root).map((name) => {
    const repoPath = path.join(root, name);
    let branch = null;
    let dirty = false;
    try {
      branch = git.branch(repoPath) || null;
      dirty = Boolean(String(git.status(repoPath) ?? "").trim());
    } catch {
      // A folder git cannot read is listed without a branch rather than hidden.
    }
    const last = rowsOf(() => db.prepare("SELECT * FROM code_sessions WHERE repo = ? ORDER BY id DESC LIMIT 1").all(name))[0];
    return { name, path: repoPath, branch, dirty, lastSession: last ? sessionCard(last) : null };
  });
}

export function buildSessions(db, { limit = 20 } = {}) {
  const capped = Math.min(Math.max(1, Number(limit) || 20), 100);
  return rowsOf(() => db.prepare("SELECT * FROM code_sessions ORDER BY id DESC LIMIT ?").all(capped)).map(sessionCard);
}

export function buildApprovals(db, { sessionId = null, status = "pending" } = {}) {
  const rows = rowsOf(() =>
    sessionId === null
      ? db.prepare("SELECT * FROM code_approvals WHERE status = ? ORDER BY id").all(status)
      : db.prepare("SELECT * FROM code_approvals WHERE status = ? AND session_id = ? ORDER BY id").all(status, Number(sessionId)),
  );
  return rows.map((row) => ({
    id: row.id,
    sessionId: row.session_id,
    tool: row.tool,
    label: row.label,
    status: row.status,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
  }));
}

export function buildEvents(db, sessionId, { afterSeq = 0, limit = 50 } = {}) {
  const capped = Math.min(Math.max(1, Number(limit) || 50), 200);
  return rowsOf(() =>
    db.prepare("SELECT * FROM code_events WHERE session_id = ? AND seq > ? ORDER BY seq LIMIT ?").all(Number(sessionId), Number(afterSeq) || 0, capped),
  ).map((row) => ({
    seq: row.seq,
    kind: row.kind,
    tool: row.tool,
    verdict: row.verdict,
    resultCode: row.result_code,
    diffStat: row.diff_stat,
    ts: row.ts,
  }));
}

/** One session: the card, its checklist, its latest events and anything waiting on the owner. */
export function buildSession(db, id, { events = 50 } = {}) {
  const row = rowsOf(() => db.prepare("SELECT * FROM code_sessions WHERE id = ?").all(Number(id)))[0];
  if (!row) return null;
  const all = rowsOf(() => db.prepare("SELECT seq FROM code_events WHERE session_id = ? ORDER BY seq DESC LIMIT ?").all(row.id, events));
  const floor = all.length ? all[all.length - 1].seq - 1 : 0;
  return {
    ...sessionCard(row),
    repoPath: row.repo_path ?? null,
    resultText: row.result_text ?? null,
    todos: rowsOf(() => db.prepare("SELECT text, state FROM code_todos WHERE session_id = ? ORDER BY seq").all(row.id)),
    events: buildEvents(db, row.id, { afterSeq: floor, limit: events }),
    approvals: buildApprovals(db, { sessionId: row.id }),
  };
}

/** The repo against HEAD, capped so a huge change cannot flood a phone. */
export function buildDiff(repoPath, { git = (args) => runGit(repoPath, args) } = {}) {
  const patch = git(["diff", "HEAD", "--no-color"]);
  const stat = git(["diff", "HEAD", "--numstat"]);
  let added = 0;
  let removed = 0;
  let files = 0;
  for (const line of stat.split("\n")) {
    const [a, r] = line.split("\t");
    if (!line.trim()) continue;
    files += 1;
    added += Number(a) || 0;
    removed += Number(r) || 0;
  }
  const lines = patch.split("\n");
  const truncated = lines.length > DIFF_LINE_CAP;
  return { diff: lines.slice(0, DIFF_LINE_CAP).join("\n"), truncated, files, added, removed };
}
