import path from "node:path";
import { MODES, isMode } from "./permissions.js";
import { buildDiff } from "../api/appCode.js";

export const CODE_HELP = [
  "/code shows the session · /code <what to do> starts one in the repo you chose.",
  "/code use <repo> · /code sessions · /code diff · /code mode <mode> · /code stop · /code approve <id> · /code reject <id>.",
  `Modes: ${MODES.join(", ")}.`,
].join("\n");

const REPO_KEY = "code:repo";

function activeSession(db) {
  return db.prepare("SELECT * FROM code_sessions WHERE status = 'active' ORDER BY id DESC LIMIT 1").get();
}

/**
 * The owner's `/code` commands. Short, plain replies, because a phone notification is where
 * most of them are read, and no model is involved in any of them.
 */
export function handleCodeCommand({ args = [], db, codeRunner, env = process.env, transport = "chat", diff = buildDiff }) {
  if (!codeRunner) return "Coding is not switched on in this setup.";
  const [sub, ...rest] = args;
  const repo = db.prepare("SELECT value FROM state WHERE key = ?").get(REPO_KEY)?.value || "";

  if (!sub || sub === "status") {
    const active = activeSession(db);
    if (!active) return "No coding session is running. Say /code <what to do> to start one.";
    const pending = db.prepare("SELECT id, tool FROM code_approvals WHERE status = 'pending' AND session_id = ? ORDER BY id").all(active.id);
    const recent = db.prepare("SELECT kind, tool FROM code_events WHERE session_id = ? ORDER BY seq DESC LIMIT 3").all(active.id).reverse();
    const lines = [`${active.repo} · ${active.mode} · ${active.status}`];
    if (recent.length) lines.push(`Lately: ${recent.map((event) => `${event.kind}${event.tool ? ` ${event.tool}` : ""}`).join(", ")}`);
    if (pending.length) lines.push(`Waiting on you: ${pending.map((row) => `#${row.id} ${row.tool}`).join(", ")} — /code approve <id> or /code reject <id>`);
    return lines.join("\n");
  }
  if (sub === "help") return CODE_HELP;

  if (sub === "use") {
    const name = String(rest[0] ?? "").trim();
    if (!name) return "Which repository?";
    if (!/^[\w.-]+$/.test(name) || name === "." || name === "..") return "A repository name has no slashes in it.";
    db.prepare("INSERT INTO state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(REPO_KEY, name);
    return `Coding in ${name}.`;
  }

  if (sub === "sessions") {
    const rows = db.prepare("SELECT id, repo, mode, status, verify_state FROM code_sessions ORDER BY id DESC LIMIT 5").all();
    return rows.length ? rows.map((row) => `#${row.id} ${row.repo} ${row.mode} ${row.status} ${row.verify_state}`).join("\n") : "No sessions yet.";
  }

  if (sub === "diff") {
    const session = activeSession(db) ?? db.prepare("SELECT * FROM code_sessions ORDER BY id DESC LIMIT 1").get();
    if (!session?.repo_path) return "There is no session with a repository to diff.";
    try {
      const result = diff(session.repo_path);
      if (!result.files) return "No changes against HEAD.";
      const head = `${result.files} file(s), +${result.added} −${result.removed}`;
      return `${head}\n${result.diff.split("\n").slice(0, 60).join("\n")}${result.truncated || result.diff.split("\n").length > 60 ? "\n…" : ""}`;
    } catch {
      return "I could not read the diff for that repository.";
    }
  }

  if (sub === "mode") {
    const wanted = String(rest[0] ?? "");
    if (!isMode(wanted)) return `Choose one of: ${MODES.join(", ")}.`;
    const active = activeSession(db);
    if (!active) return "There is no session to change.";
    const changed = codeRunner.setMode(active.id, wanted);
    if (changed.ok) return `Mode is now ${wanted} from the next turn.`;
    return changed.code === "TURN_RUNNING" ? "A turn is running; change the mode when it stops." : "I could not change the mode.";
  }

  if (sub === "stop") {
    const active = activeSession(db);
    if (!active) return "Nothing is running.";
    return codeRunner.stop(active.id).ok ? "Stopping it." : "It was not running.";
  }

  if (sub === "approve" || sub === "reject") {
    const id = Number(rest[0]);
    if (!Number.isSafeInteger(id) || id <= 0) return `Usage: /code ${sub} <id>`;
    const decided = codeRunner.decide(id, sub === "approve", transport);
    if (decided.ok) return sub === "approve" ? "Allowed." : "Refused.";
    return decided.code === "EXPIRED" ? "That request ran out of time and was refused." : "That request has already gone.";
  }

  if (!repo) return "Pick a repository first: /code use <repo>.";
  const goal = [sub, ...rest].join(" ").trim();
  const started = codeRunner.start({
    repoPath: path.join(env.SPECTRA_WORKSPACE || "", repo),
    repo,
    mode: "manual",
    goal,
    origin: "chat",
  });
  return started.ok ? `Started session #${started.sessionId} in ${repo}.` : started.message || "That did not start.";
}
