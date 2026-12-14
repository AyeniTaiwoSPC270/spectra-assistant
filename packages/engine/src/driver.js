import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { createCodeSessions } from "./session.js";
import { createCodingTools } from "./tools.js";
import { createCodeLoop } from "./loop.js";
import { createCodeCheckpoints } from "./checkpoints.js";
import { createHeavyQueue } from "./queue.js";
import { createCodeMemory } from "./memory.js";
import { buildCodingPrompt } from "./context.js";
import { gatherPromptInput } from "./gather.js";
import { GENERAL_SECRET_PATH } from "./paths.js";
import { readRules } from "./permissions.js";
import { createShellTools } from "./shell.js";
import { pendingQuestion } from "./interview.js";
import { createPreviewManager } from "./preview/manager.js";
import { BUILD_GUIDE, PREVIEW_GUIDE, YOLO_GUIDE, classifyRequest, classifyWithModel, inspectFolder, wantsDefaults } from "./intake.js";

function git(root, args) {
  try {
    return execFileSync("git", args, { cwd: root, stdio: ["ignore", "pipe", "ignore"] }).toString("utf8").trim();
  } catch {
    return "";
  }
}

const approvalKey = ({ tool, args }) => (tool === "run_command" ? `run_command:${args?.command ?? ""}` : tool);

/**
 * One session in one folder. The front end (terminal or browser) supplies `front`; everything else,
 * including the order of ask, plan, approve, build, check, lives here and in the loop.
 */
export function createDriver({ root, store, model, front, config = {}, auditFn = () => {}, resumeId = null, shell = null, createPreview = createPreviewManager }) {
  const repo = path.resolve(root);
  const sessions = createCodeSessions({ db: store, auditFn, onEvent: (event) => front.onEvent?.(event) });
  const resumed = resumeId ? sessions.get(resumeId) : null;
  const session = resumed ?? sessions.active(repo) ?? sessions.open({ repo, mode: "manual", model: model.label ?? null }).session;
  const memory = createCodeMemory({ db: store });
  const tools = createCodingTools({ root: repo, session, sessionStore: sessions, sessionId: session.id, memory, secretPattern: GENERAL_SECRET_PATH });
  const shellTools = shell ?? createShellTools({ env: { ...process.env, SPECTRA_WORKSPACE: repo } });
  const checkpoints = createCodeCheckpoints({ db: store });
  // Every state change is also a session event, which is how both front ends and a resumed session learn about it.
  const preview = createPreview({
    root: repo,
    onState: (state) => sessions.append(session.id, { kind: "preview", tool: "preview", resultCode: state.state, args: { url: state.url, kind: state.kind, reason: state.reason } }),
  });
  const loop = createCodeLoop({ provider: model, tools, sessions, shell: shellTools, db: store, auditFn, checkpoints, queue: createHeavyQueue(), preview });
  const rules = readRules(existsSync(path.join(repo, ".spectra", "code.json")) ? readFileSync(path.join(repo, ".spectra", "code.json"), "utf8") : "");
  const always = new Set();
  let currentMode = session.mode;
  let cancelled = false;
  let running = false;

  const approve = async (request) => {
    const key = approvalKey(request);
    if (always.has(key)) return true;
    const answer = await front.approve(request);
    if (answer === "always") {
      always.add(key);
      return true;
    }
    return answer === true;
  };

  async function send(message, { yolo = false } = {}) {
    if (running) return { status: "busy", text: "A turn is already running.", flow: "edit", verifyState: "none" };
    running = true;
    cancelled = false;
    try {
      const folder = inspectFolder(repo);
      let flow = classifyRequest({ message, folder });
      if (flow === "unsure") flow = await classifyWithModel({ model, message });
      const skipQuestions = flow === "build" && (yolo || wantsDefaults(message));
      let guide = "";
      if (flow === "build") {
        guide = skipQuestions ? YOLO_GUIDE : BUILD_GUIDE;
        currentMode = skipQuestions ? "acceptEdits" : "plan";
        sessions.touch(session.id, { mode: currentMode });
      }
      const gated = flow === "build" && !skipQuestions;
      const input = gatherPromptInput({
        root: repo, repo: path.basename(repo), branch: git(repo, ["rev-parse", "--abbrev-ref", "HEAD"]), mode: currentMode, goal: message,
        memory, todos: sessions.todos(session.id), events: sessions.events(session.id).slice(-12),
      });
      const system = [buildCodingPrompt(input), guide, flow === "build" ? PREVIEW_GUIDE : ""].filter(Boolean).join("\n\n");
      let result;
      try {
        result = await loop.run({
          session, goal: message, system, mode: currentMode, rules, root: repo, approve,
          ask: front.ask ? (questions) => front.ask(questions) : null,
          reviewPlan: front.reviewPlan && (gated || currentMode === "plan") ? (plan) => front.reviewPlan(plan) : null,
          onText: front.onText ?? null,
          isCancelled: () => cancelled,
          maxTokens: config.maxTokens ?? 8192,
          maxIterations: config.maxIterations ?? 120,
          wallClockMs: config.wallClockMs ?? 30 * 60_000,
        });
      } catch (error) {
        return { status: "failed", text: String(error?.message ?? error), reason: error?.code ?? "FAILED", verifyState: "none", flow };
      }
      // The loop may have switched the mode when a plan was approved.
      currentMode = sessions.get(session.id)?.mode ?? currentMode;
      return { ...result, flow };
    } finally {
      running = false;
    }
  }

  return {
    session,
    sessions,
    preview,
    send,
    get label() {
      return model.label ?? "";
    },
    stop() {
      cancelled = true;
    },
    get mode() {
      return currentMode;
    },
    setMode(mode) {
      currentMode = mode;
      sessions.touch(session.id, { mode });
    },
    pending: () => pendingQuestion(sessions.events(session.id, 1000)),
    undo() {
      const last = checkpoints.list(session.id, 1)[0];
      if (!last) return { ok: false, code: "NO_CHECKPOINT", message: "There is nothing to undo yet." };
      return checkpoints.restore({ root: repo, sessionId: session.id, sha: last.commit_sha });
    },
    diffStat: () => git(repo, ["--no-pager", "diff", "--stat"]),
    recent: (limit = 5) => store.prepare("SELECT id, mode, goal, status, verify_state, updated_at FROM code_sessions WHERE repo = ? ORDER BY id DESC LIMIT ?").all(repo, limit),
    close() {
      preview.stop();
      sessions.close(session.id, { status: "done", verifyState: sessions.get(session.id)?.verifyState ?? "none" });
    },
  };
}
