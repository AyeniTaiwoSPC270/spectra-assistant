import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { createCodeSessions } from "./session.js";
import { createCodingTools } from "./tools.js";
import { createCodeLoop } from "./loop.js";
import { createCodeCheckpoints } from "./checkpoints.js";
import { createHeavyQueue } from "./queue.js";
import { buildCodingPrompt } from "./context.js";
import { createCodeMemory } from "./memory.js";
import { gatherPromptInput, gitFiles } from "./gather.js";
import { readRules } from "./permissions.js";
import { createShellTools } from "../shell.js";
import { audit } from "../actions.js";
import { SPLIT_PROMPT, parseUnits, planBatch, runBatch } from "./batch.js";
import { createWorktrees } from "./worktrees.js";
import { createSubagents } from "./subagents.js";
import { listExtensions, loadAgent } from "./extensions.js";
import { createCodeHooks, createHookRunner } from "./hooks.js";
import { readRepoConfig } from "./repoConfig.js";
import { createServerManager, detect } from "./lsp/servers.js";
import { createLspTools } from "./lsp/tools.js";
import { resolveInside } from "./paths.js";
import { HOOKS_KEY, MCP_KEY } from "./repoConfig.js";
import { createCodeMcpTools } from "./mcpTools.js";
import { classify } from "../shell.js";

const MAX_ACTIVE = 2;
const APPROVAL_WAIT_MS = 30 * 60_000;

/** Owns background coding runs: one per repo, at most two at once, and their approvals. */
export function createCodeRunner({ db, provider, approvals, events = null, env = process.env, now = Date.now, shellEnvironment = null, mcp = null, lspFactory = createServerManager }) {
  const sessions = createCodeSessions({ db, now });
  const memory = createCodeMemory({ db, now });
  const checkpoints = createCodeCheckpoints({ db, now });
  // One queue for the whole server: the contention a queue guards against is the CPU.
  const queue = createHeavyQueue();
  const runs = new Map(); // sessionId -> { cancelled, running, promise }
  const agentRuns = new Set();
  const lspManagers = new Map(); // repository root -> the one language server it may have
  const cleanups = new Map(); // sessionId -> what to close when it ends
  const waiters = new Map(); // approvalId -> resolve(allow)

  const emit = (type, detail) => {
    try {
      events?.emit("event", { type, ts: now(), ...detail });
    } catch {
      // A client that cannot be reached is not a reason to stop the work.
    }
  };

  /**
   * Things that reach beyond the repository (its hooks, the owner's MCP servers) run only where the
   * owner switched them on for that repository, or everywhere with the env switch.
   */
  const switchedOn = (key, envName, root) => {
    if (env[envName] === "1") return true;
    // A unit or subagent works in a worktree under the repository, and the choice belongs to the repository.
    const base = root.split(`${path.sep}.spectra${path.sep}worktrees${path.sep}`)[0];
    try {
      const row = db.prepare("SELECT value FROM state WHERE key = ?");
      return row.get(`${key}:${root}`)?.value === "on" || row.get(`${key}:${base}`)?.value === "on";
    } catch {
      return false;
    }
  };
  const hooksOn = (root) => switchedOn(HOOKS_KEY, "SPECTRA_CODE_HOOKS", root);
  const mcpOn = (root) => switchedOn(MCP_KEY, "SPECTRA_CODE_MCP", root);

  const settle = (sessionId, cancelled = false) => {
    const state = runs.get(sessionId);
    if (!state) return;
    state.cancelled = cancelled;
  };

  const runner = {
    sessions,
    checkpoints,
    queue,

    /** True when a `code` model route exists, in the database or the environment. */
    hasRoute() {
      try {
        if (db.prepare("SELECT 1 FROM provider_routes WHERE task = 'code'").get()) return true;
      } catch {
        // An older database has no routes table; the environment decides.
      }
      return Boolean(String(env.SPECTRA_ROUTE_CODE ?? "").trim());
    },

    start({ repoPath, repo, mode = "manual", goal, origin = "cli", worktree = "", toolNames = null, depth = 0 }) {
      const root = path.resolve(String(repoPath ?? ""));
      if (!existsSync(root)) return { ok: false, code: "NO_SUCH_REPO", message: "That folder does not exist." };
      const active = [...runs.values()].filter((state) => state.running).length;
      if (active >= MAX_ACTIVE) return { ok: false, code: "TOO_MANY_RUNS", message: "Two coding sessions are already running." };
      const opened = sessions.open({ repo, mode, goal, worktree, model: null });
      if (!opened.ok) return { ok: false, code: opened.code, message: opened.message, session: opened.session };
      db.prepare("UPDATE code_sessions SET origin = ?, repo_path = ? WHERE id = ?").run(origin, root, opened.session.id);
      const session = opened.session;
      const state = { running: true, cancelled: false, promise: null };
      runs.set(session.id, state);
      emit("code_event", { sessionId: session.id, kind: "run_started", status: "active" });

      state.promise = (async () => {
        // Delegation is only offered at the top level, and only when the repository defines an agent to delegate to.
        const subagents =
          depth === 0 && listExtensions({ root }).agents.length
            ? createSubagents({ root, db, runner, worktrees: createWorktrees(), loadAgent, repo, mode, now })
            : null;
        const rulesFile = path.join(root, ".spectra", "code.json");
        const configText = existsSync(rulesFile) ? readFileSync(rulesFile, "utf8") : "";
        const rules = readRules(configText);
        // Code intelligence is off unless SPECTRA_CODE_LSP=1: a language server is hundreds of megabytes on a
        // machine with one core. When it is on, at most one server runs, and it is closed when this session ends.
        const lspManager = lspFactory({
          enabled: env.SPECTRA_CODE_LSP === "1" && depth === 0,
          root,
          files: env.SPECTRA_CODE_LSP === "1" ? gitFiles(root) : [],
          // A repository may name its own server binary only where the owner has trusted its config (hooks on): a
          // program named in a cloned repository would otherwise start just because language tools are switched on.
          overrides: hooksOn(root) ? readRepoConfig(configText).lsp : {},
        });
        const lsp = lspManager.available ? createLspTools({ root, manager: lspManager, resolveInside }) : null;
        if (lspManager.available) lspManagers.set(root, lspManager);
        const sweeper = lspManager.available ? setInterval(() => void lspManager.sweep(), 60_000) : null;
        sweeper?.unref?.();
        cleanups.set(session.id, async () => {
          clearInterval(sweeper);
          if (lspManagers.get(root) === lspManager) lspManagers.delete(root);
          await lspManager.close();
        });
        const tools = createCodingTools({ root, session, sessionStore: sessions, sessionId: session.id, memory, subagents, depth, lsp, notebook: true });
        const shell = createShellTools({ env: shellEnvironment ? { ...env, ...shellEnvironment() } : env });
        // A repository's hooks are shell commands it chose, so they run only when the owner has switched
        // them on for it; a hostile clone cannot start running commands just by shipping a config.
        const hooks = createCodeHooks({
          rules: { hooks: readRepoConfig(configText).hooks },
          enabled: hooksOn(root),
          runHook: createHookRunner({ shell, root, classify }),
          onAudit: (event, detail) => audit(db, now(), event, detail),
          now,
        });
        if (hooks.declared() && !hooks.enabled())
          sessions.append(session.id, { kind: "note", tool: "hooks", resultCode: "HOOKS_OFF" });
        // The owner's MCP servers: offered only where he switched them on, after they have had a chance to connect.
        const enabledMcp = Boolean(mcp) && mcpOn(root);
        if (enabledMcp) await Promise.resolve(mcp.ready?.()).catch(() => {});
        const mcpTools = createCodeMcpTools({ mcp, enabled: enabledMcp, readOnly: readRepoConfig(configText).mcp.readOnly });
        for (const server of mcpTools.unreachable()) sessions.append(session.id, { kind: "note", tool: "mcp", resultCode: `MCP_FAILED_${server}` });
        const loop = createCodeLoop({ provider, tools, sessions, shell, db, now, checkpoints, queue, hooks, mcp: mcpTools });
        const system = buildCodingPrompt(
          gatherPromptInput({
            root,
            repo,
            mode,
            goal,
            memory,
            todos: sessions.todos(session.id),
            events: sessions.events(session.id).slice(-12),
          }),
        );
        const result = await loop.run({
          session,
          goal,
          system,
          mode,
          rules,
          root,
          toolNames,
          isCancelled: () => state.cancelled || runner.state(session.id).cancelled,
          approve: async ({ tool, args, verdict }) => {
            const made = approvals.request({ sessionId: session.id, tool, args, label: `${tool} ${args?.path ?? args?.command ?? ""}`.trim() });
            emit("code_approval", { sessionId: session.id, approvalId: made.id, tool, verdict });
            const allow = await new Promise((resolve) => {
              const timer = setTimeout(() => {
                waiters.delete(made.id);
                approvals.sweep();
                resolve(false);
              }, APPROVAL_WAIT_MS);
              timer.unref?.();
              waiters.set(made.id, (answer) => {
                clearTimeout(timer);
                resolve(answer);
              });
            });
            emit("code_approval_decided", { sessionId: session.id, approvalId: made.id, allow });
            return allow;
          },
        });
        sessions.close(session.id, { status: state.cancelled ? "cancelled" : result.status === "capped" ? "paused" : "done", verifyState: result.verifyState, costUsd: result.costUsd, resultText: result.text });
        audit(db, now(), "code_run_finished", { session: session.id, status: result.status, verifyState: result.verifyState });
        emit("code_event", { sessionId: session.id, kind: "run_finished", status: result.status, verifyState: result.verifyState });
        return result;
      })()
        .catch((error) => {
          // The error code (never its message, which could hold anything) is kept so a failed run explains itself.
          const code = String(error?.code ?? "FAILED").slice(0, 40);
          sessions.close(session.id, { status: "failed", verifyState: "unverified", costUsd: 0, resultText: `This session failed: ${code}.` });
          audit(db, now(), "code_run_failed", { session: session.id, code });
          emit("code_event", { sessionId: session.id, kind: "run_failed" });
        })
        .finally(async () => {
          // The language server never outlives the session that started it.
          const cleanup = cleanups.get(session.id);
          cleanups.delete(session.id);
          await cleanup?.().catch(() => {});
          state.running = false;
        });

      return { ok: true, started: true, sessionId: session.id };
    },

    state(sessionId) {
      const row = db.prepare("SELECT status, verify_state FROM code_sessions WHERE id = ?").get(Number(sessionId));
      const state = runs.get(Number(sessionId));
      return {
        running: Boolean(state?.running),
        cancelled: Boolean(state?.cancelled),
        status: row?.status ?? null,
        verifyState: row?.verify_state ?? null,
      };
    },

    settled(sessionId) {
      return runs.get(Number(sessionId))?.promise ?? Promise.resolve();
    },

    /** The next pending approval for a session, waiting briefly for one to appear. */
    async waitForApproval(sessionId, timeoutMs = 5_000) {
      const deadline = now() + timeoutMs;
      for (;;) {
        const [row] = approvals.pending(Number(sessionId));
        if (row) return [row];
        if (now() >= deadline || !runner.state(sessionId).running) return [];
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
    },

    decide(approvalId, allow, by = "owner") {
      const decided = approvals.decide(approvalId, allow, by);
      if (!decided.ok) return decided;
      const waiter = waiters.get(Number(approvalId));
      if (waiter) {
        waiters.delete(Number(approvalId));
        waiter(Boolean(allow));
      }
      return { ok: true, allow: Boolean(allow) };
    },

    stop(sessionId) {
      const state = runs.get(Number(sessionId));
      if (!state?.running) return { ok: false, code: "NOT_RUNNING", message: "That session is not running." };
      settle(sessionId, true);
      return { ok: true };
    },

    setMode(sessionId, mode) {
      if (runs.get(Number(sessionId))?.running) return { ok: false, code: "TURN_RUNNING", message: "A turn is running; change the mode when it stops." };
      sessions.touch(Number(sessionId), { mode });
      return { ok: true };
    },

    /** What /code lsp reports: whether it is on, which server this repository would get, and whether one is running. */
    lspStatus(repoPath) {
      const root = path.resolve(String(repoPath ?? ""));
      if (env.SPECTRA_CODE_LSP !== "1") return { enabled: false };
      const live = lspManagers.get(root)?.status();
      if (live) return live;
      const server = (() => {
        try {
          const configFile = path.join(root, ".spectra", "code.json");
          const config = readRepoConfig(existsSync(configFile) ? readFileSync(configFile, "utf8") : "");
          return detect({ files: gitFiles(root), readFile: (name) => readFileSync(path.join(root, name), "utf8"), overrides: hooksOn(root) ? config.lsp : {} });
        } catch {
          return null;
        }
      })();
      return { enabled: true, available: Boolean(server), language: server?.language ?? null, command: server?.command ?? null, running: false, idleMs: null };
    },

    /** Kill and forget the repository's language server; the next symbol request starts a new one. */
    async lspRestart(repoPath) {
      const manager = lspManagers.get(path.resolve(String(repoPath ?? "")));
      if (!manager) return { ok: false, code: "NOT_RUNNING" };
      await manager.restart();
      return { ok: true };
    },

    /**
     * Hand a job to one of the repository's subagents from chat. A child session can run for minutes,
     * so this answers once the agent is known to exist; the outcome lands in /code jobs.
     */
    agent({ repoPath, repo, agent, goal, mode = "manual" }) {
      const root = path.resolve(String(repoPath ?? ""));
      if (!existsSync(root)) return { ok: false, code: "NO_SUCH_REPO", message: "That folder does not exist." };
      if (!loadAgent(root, agent)) return { ok: false, code: "UNKNOWN_AGENT", message: `There is no subagent called ${String(agent).slice(0, 40)}.` };
      const subagents = createSubagents({ root, db, runner, worktrees: createWorktrees(), loadAgent, repo, mode, now });
      const finished = subagents
        .delegate({ agent, goal, parent: { id: 0, repo, mode } })
        .then((result) => audit(db, now(), "code_agent_finished", { agent, ok: Boolean(result?.ok), code: result?.code ?? null }))
        .catch(() => {});
      agentRuns.add(finished);
      finished.finally(() => agentRuns.delete(finished));
      return { ok: true, started: true };
    },

    /** Resolves when every chat-started subagent run has ended. */
    agentsSettled: () => Promise.all([...agentRuns]),

    /**
     * Split a goal into disjoint units and run them one at a time, each in its own worktree. It
     * answers as soon as the split is known; the units run in the background and are visible in
     * /code jobs. The parent session holds the repository for the whole batch.
     */
    async batch({ repoPath, repo, mode = "auto", goal, origin = "chat" }) {
      const root = path.resolve(String(repoPath ?? ""));
      if (!existsSync(root)) return { ok: false, code: "NO_SUCH_REPO", message: "That folder does not exist." };
      const opened = sessions.open({ repo, mode, goal: `batch: ${goal}`, worktree: "", model: null });
      if (!opened.ok) return { ok: false, code: opened.code, message: opened.message };
      const parent = opened.session;
      db.prepare("UPDATE code_sessions SET origin = ?, repo_path = ? WHERE id = ?").run(origin, root, parent.id);
      const fail = (code, message) => {
        sessions.close(parent.id, { status: "failed", verifyState: "none", costUsd: 0 });
        return { ok: false, code, message };
      };
      let reply;
      try {
        reply = await provider.generate({
          task: "code",
          system: "You plan coding work. Answer with the JSON object asked for and nothing else.",
          messages: [{ role: "user", content: SPLIT_PROMPT(goal) }],
          tools: [],
          maxTokens: 800,
        });
      } catch {
        return fail("SPLIT_FAILED", "I could not reach the coding model to split that.");
      }
      const parsed = parseUnits(reply?.text);
      if (!parsed.ok) return fail(parsed.code, parsed.message);
      const units = planBatch({ goal, units: parsed.units });
      const state = { running: true, cancelled: false, promise: null };
      runs.set(parent.id, state);
      state.promise = runBatch({ db, parentId: parent.id, repoRoot: root, units, worktrees: createWorktrees(), runner, repo, mode, origin, now })
        .then((result) => {
          sessions.close(parent.id, { status: result.ok ? "done" : "failed", verifyState: "none", costUsd: 0 });
          audit(db, now(), "code_batch_finished", { session: parent.id, ok: result.ok, stoppedAt: result.stoppedAt ?? null });
          emit("code_event", { sessionId: parent.id, kind: "batch_finished", status: result.ok ? "done" : "failed" });
          return result;
        })
        .catch(() => {
          sessions.close(parent.id, { status: "failed", verifyState: "none", costUsd: 0 });
          return { ok: false };
        })
        .finally(() => {
          state.running = false;
        });
      return { ok: true, started: true, sessionId: parent.id, units: units.map((unit) => unit.title) };
    },

    /** A session left active by a dead process cannot be resumed mid-turn. */
    recover() {
      // A unit that was mid-run when the process died cannot be resumed, and its siblings never started.
      db.prepare("UPDATE code_jobs SET state = 'failed', finished_at = ? WHERE state = 'running'").run(now());
      db.prepare("UPDATE code_jobs SET state = 'cancelled', finished_at = ? WHERE state = 'queued'").run(now());
      const stuck = db.prepare("SELECT id FROM code_sessions WHERE status = 'active'").all();
      for (const row of stuck) {
        db.prepare("UPDATE code_sessions SET status = 'failed', updated_at = ? WHERE id = ?").run(now(), row.id);
        audit(db, now(), "code_session_recovered", { session: row.id });
      }
      return stuck.length;
    },
  };

  return runner;
}
