import { defaultGit } from "./worktrees.js";

/** The coding tools a subagent may be given, plus the shell. Delegation itself is never on the list. */
const GRANTABLE = new Set(["read_file", "write_file", "edit_file", "apply_patch", "glob", "grep", "todo_write", "remember_note", "use_skill", "run_command"]);
/** A subagent with no `tools:` line can look and not touch. */
const DEFAULT_TOOLS = ["read_file", "glob", "grep"];
const SUMMARY_CAP = 1_500;

const clip = (text) => {
  const flat = String(text ?? "").trim();
  return flat.length > SUMMARY_CAP ? `${flat.slice(0, SUMMARY_CAP - 14).trimEnd()}\n…[cut]` : flat;
};

/**
 * The tools an agent file asks for, kept to ones that exist. Anything else is dropped with a warning
 * rather than failing the whole delegation, and the agent can never gain a tool its file did not name.
 */
export function resolveAgentTools(requested) {
  const names = Array.isArray(requested) && requested.length ? requested : DEFAULT_TOOLS;
  const tools = [...new Set(names.filter((name) => GRANTABLE.has(name)))];
  const dropped = [...new Set(names.filter((name) => !GRANTABLE.has(name)))];
  return { tools: tools.length ? tools : DEFAULT_TOOLS, warnings: dropped.map((name) => `The agent asked for ${name}, which is not a tool I can give it.`) };
}

/**
 * Delegation to a repo-defined specialist. The child is an ordinary session, in its own worktree and
 * under the parent's mode, so every rule that applies to the parent applies to it unchanged. It
 * answers with a short summary, and depth is one: a subagent cannot start another.
 */
export function createSubagents({ root, db = null, runner, worktrees, loadAgent, repo, mode = "manual", diffStat = (cwd) => defaultGit(cwd, ["status", "--porcelain"]), now = Date.now }) {
  let counter = 0;
  return {
    async delegate({ agent, goal, parent, depth = 0 }) {
      if (depth >= 1) return { ok: false, code: "NO_NESTING", message: "A subagent cannot start another subagent." };
      const definition = loadAgent(root, agent);
      if (!definition) return { ok: false, code: "UNKNOWN_AGENT", message: `There is no subagent called ${String(agent).slice(0, 40)}.` };
      const { tools, warnings } = resolveAgentTools(definition.tools);
      counter += 1;
      const slug = `${parent?.id ?? 0}-${definition.name}-${counter}`;
      const tree = worktrees.add({ repoRoot: root, branch: `spectra/${slug}`, slug });
      if (!tree.ok) return { ok: false, code: tree.code, message: tree.message };

      const insert = db?.prepare("INSERT INTO code_jobs(session_id, kind, state, detail, created_at, started_at) VALUES (?, 'unit', 'running', ?, ?, ?)");
      const job = insert ? Number(insert.run(parent?.id ?? 0, `agent ${definition.name}`, now(), now()).lastInsertRowid) : null;
      const finishJob = (state, detail) =>
        job && db.prepare("UPDATE code_jobs SET state = ?, detail = ?, finished_at = ? WHERE id = ?").run(state, detail, now(), job);

      const started = runner.start({
        repoPath: tree.path,
        repo: repo ?? parent?.repo ?? "repo",
        mode: parent?.mode ?? mode,
        goal: `${definition.body ? `${definition.body}\n\n` : ""}${goal}`,
        origin: "chat",
        worktree: slug,
        toolNames: tools,
        depth: depth + 1,
      });
      if (!started.ok) {
        finishJob("failed", `agent ${definition.name}: ${started.message ?? started.code}`);
        worktrees.remove({ repoRoot: root, path: tree.path, force: true });
        return { ok: false, code: started.code, message: started.message };
      }
      const result = await runner.settled(started.sessionId);
      const outcome = runner.state(started.sessionId);
      const cost = Number(result?.costUsd ?? 0);
      if (outcome.status !== "done") {
        finishJob("failed", `agent ${definition.name}: ended ${outcome.status}, $${cost.toFixed(4)}`);
        // The worktree stays: a failed child's partial work is evidence, not rubbish.
        return { ok: false, code: "CHILD_FAILED", message: `The ${definition.name} subagent ended ${outcome.status}.`, worktree: tree.path };
      }
      let changed = "";
      try {
        changed = diffStat(tree.path).split("\n").filter(Boolean).length;
      } catch {
        // A diff count is a courtesy; the summary is what matters.
      }
      finishJob("done", `agent ${definition.name}: $${cost.toFixed(4)}`);
      return {
        ok: true,
        summary: clip(result?.text),
        diffStat: changed === "" ? null : `${changed} changed file(s)`,
        worktree: tree.path,
        verified: outcome.verifyState === "verified",
        ...(warnings.length ? { warnings } : {}),
      };
    },
  };
}
