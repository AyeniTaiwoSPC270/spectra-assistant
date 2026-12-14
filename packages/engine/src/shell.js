import { spawn } from "node:child_process";
import { existsSync, mkdirSync, realpathSync } from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Hands on the machine, on a leash. She runs commands inside one workspace folder and
 * nowhere else, and anything that cannot be undone stops at a numbered ask instead of
 * happening because a model decided it was a good idea.
 *
 * The approval is deliberately not her own: the tool returns the exact command with an id,
 * he answers with that id in the chat, and only then does it run.
 */

const MAX_CAPTURE = 200_000;
const MAX_MODEL_CHARS = 8000;
const DEFAULT_TIMEOUT_MS = 120_000;
const MAX_TIMEOUT_MS = 600_000;
const APPROVAL_TTL_MS = 30 * 60_000;
/**
 * Which bash runs commands: SPECTRA_SHELL_BIN if set, /bin/bash on Linux and Mac, and on Windows the Git Bash
 * in its usual install folders (a normal PowerShell rarely has it on PATH), else whatever `bash` is on PATH.
 */
export function defaultShellBin(env = process.env, platform = process.platform, exists = existsSync) {
  if (env.SPECTRA_SHELL_BIN) return env.SPECTRA_SHELL_BIN;
  if (platform !== "win32") return "/bin/bash";
  const roots = [env.ProgramFiles, env["ProgramFiles(x86)"], env.LOCALAPPDATA && `${env.LOCALAPPDATA}\\Programs`].filter(Boolean);
  for (const root of roots) {
    const candidate = `${root}\\Git\\bin\\bash.exe`;
    if (exists(candidate)) return candidate;
  }
  return "bash";
}

/** A command that could not even start, said so that a missing Git Bash on Windows points at its fix. */
export function spawnFailureMessage(error, platform = process.platform) {
  if (error?.code === "ENOENT" && platform === "win32")
    return "That command could not start because bash was not found. Install Git for Windows (it includes Git Bash), or set SPECTRA_SHELL_BIN to the full path of a bash.exe.";
  return `That command could not start: ${error?.message ?? error}`;
}

// Never, whatever he says: these can take the host or the whole project with them.
const NEVER = [
  /\brm\s+(-{1,2}[\w-]+\s+)*\/(\s|$)/,
  /\bmkfs(\.\w+)?\b/,
  /\bdd\b[^\n]*\bof=\/dev\//,
  /\bshutdown\b|\breboot\b|\bpoweroff\b|\bhalt\b/,
  /\b(useradd|userdel|passwd)\b/,
  /:\(\)\s*\{.*\};?\s*:/,
  /\bchmod\s+-R\s+777\s+\//,
  />\s*\/dev\/sd[a-z]/,
  /\b(curl|wget)\b[^|]*\|\s*(sudo\s+)?(ba)?sh\b/,
  /\bnpm\s+publish\b|\byarn\s+publish\b|\btwine\s+upload\b/,
];

// Undoable in principle, ruinous in practice: he gets the exact command first.
const ASK_FIRST = [
  /\brm\s+(-{1,2}[\w-]+\s+)*(-[a-z]*[rf][a-z]*|--recursive|--force)/i,
  /\bgit\s+(push|reset\s+--hard|clean\s+-[a-z]*f|filter-branch|checkout\s+--\s+\.)/i,
  /\bsudo\b/,
  /\b(apt|apt-get|dnf|yum|pacman|zypper|apk)\b/,
  /\b(npm|pnpm|yarn)\s+(install|add|remove|uninstall)\b/,
  /\bpip3?\s+install\b/,
  /\bpm2\s+(delete|kill|restart|stop|start|save)\b/,
  /\bsystemctl\b|\bservice\b/,
  /\bkill\b|\bpkill\b|\bkillall\b/,
  /\btruncate\b|\bshred\b/,
  /\bmv\s+[^\n]*\s\/(\s|$)/,
  /\bchown\b|\bchmod\b/,
  /\b(docker|podman)\b/,
  /\bdropdb\b|\bDROP\s+(TABLE|DATABASE)\b/i,
  /\btruncate\s+table\b/i,
];

function truncate(text) {
  if (text.length <= MAX_MODEL_CHARS) return text;
  const head = text.slice(0, 4000);
  const tail = text.slice(-3500);
  return `${head}\n… [${text.length - 7500} characters cut out] …\n${tail}`;
}

/*
 * What may run without asking. The lists above were the only gate, and a list of bad
 * commands loses to shell syntax: "rm" -rf /, $(echo rm), base64 | sh, curl -d @config.env
 * and printenv all ran unattended. So the question is turned round: a command runs on its
 * own only when every part of it is a plain read, search, status or test from this list,
 * with nothing that builds a command at run time, writes a file, or names a secret.
 * Anything else is shown to him first, word for word.
 */
const SAFE_HEADS = new Set([
  "ls", "cat", "head", "tail", "grep", "egrep", "fgrep", "rg", "wc", "sort", "uniq", "cut", "tr", "diff",
  "echo", "printf", "pwd", "which", "file", "stat", "du", "df", "tree", "basename", "dirname", "realpath",
  "date", "true", "false", "sleep", "jq", "find", "git", "node", "npm", "yarn", "pnpm", "python", "python3", "cd",
]);
// Read-only git: nothing that writes, rewrites, talks to a remote, or reads its URL.
const SAFE_GIT = new Set(["status", "log", "diff", "show", "branch", "rev-parse", "ls-files", "blame", "shortlog", "describe", "tag"]);
// Shell features that hide the real command or write somewhere: always shown to him.
const INDIRECTION = /\$\(|`|<\(|>\(|>|\beval\b|\bexec\b|\bsource\b|(^|[;&|]\s*)\.\s|\bxargs\b|\\\n|\$\{?[A-Za-z_]/;
// Files whose contents are secrets or her own memory: reading them is his call.
const SECRET_PATH =
  /config\.env|(^|[\s/'"])\.env\b|\.ssh\b|id_rsa|id_ed25519|\/proc\/|\/etc\/(shadow|passwd|sudoers)|session|spectra\.db|baileys_store|store\.db|\.git-credentials|\.git\/config|\.npmrc|\.netrc|credentials|cookies|browser-profile/i;

function words(segment) {
  return segment.trim().split(/\s+/).filter(Boolean).map((word) => word.replace(/^['"]|['"]$/g, ""));
}

function safeSegment(segment) {
  const [head, ...rest] = words(segment);
  if (!head) return true;
  // A variable assignment in front of a command changes what the command does.
  if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(head) || !SAFE_HEADS.has(head)) return false;
  const args = rest.join(" ");
  if (head === "git") return SAFE_GIT.has(rest[0]) && !(rest[0] === "branch" && /\s-[dDmMcC]\b|--delete|--move|--copy/.test(` ${args}`)) && !(rest[0] === "tag" && rest.length > 1);
  if (head === "find") return !/-(delete|exec|execdir|ok|okdir|fprint|fprintf|fls)\b/.test(args);
  if (head === "node") return /^(--test\b|--version$|-v$)/.test(args);
  if (["npm", "yarn", "pnpm"].includes(head)) return /^(test|run\s+[\w:.-]+|ls|outdated|audit|--version|-v)\b/.test(args) || args === "";
  if (head === "python" || head === "python3") return /^(-m\s+pytest\b|--version$|-V$)/.test(args);
  return true;
}

/** Why a command must not run unattended, or null when it may. */
export function classify(command) {
  const flat = String(command || "");
  if (!flat.trim()) return { verdict: "run" };
  if (NEVER.some((pattern) => pattern.test(flat))) return { verdict: "never" };
  if (ASK_FIRST.some((pattern) => pattern.test(flat))) return { verdict: "ask" };
  // Joining stderr to stdout, or throwing output away, writes nothing worth asking about.
  const plain = flat.replace(/\s\d?>&\d\b/g, " ").replace(/\s\d?>\s*\/dev\/null\b/g, " ");
  if (INDIRECTION.test(plain) || SECRET_PATH.test(plain)) return { verdict: "ask" };
  const segments = plain.split(/&&|\|\||;|\||&/);
  return segments.every(safeSegment) ? { verdict: "run" } : { verdict: "ask" };
}

/**
 * What a command may see of her environment: enough to find programs and a home, never
 * a key. Every child used to inherit the whole process environment, so `printenv`
 * printed every API key and token she holds.
 */
const CHILD_ENV_KEYS = [
  "PATH", "HOME", "USER", "LOGNAME", "SHELL", "LANG", "LANGUAGE", "LC_ALL", "LC_CTYPE", "TERM", "TZ",
  "TMPDIR", "TEMP", "TMP", "SYSTEMROOT", "SYSTEMDRIVE", "COMSPEC", "PATHEXT", "WINDIR", "USERPROFILE",
  "APPDATA", "LOCALAPPDATA", "PROGRAMFILES", "PROGRAMDATA", "HOMEDRIVE", "HOMEPATH", "SSH_AUTH_SOCK",
];

/**
 * How a command is started. Approval is a question, not a fence: an approved command
 * runs as whoever runs her, and can read config.env. With SPECTRA_SHELL_USER set (Linux),
 * every command runs as that user through `sudo -n`, so the operator can give it the
 * workspace and nothing else (OPERATIONS.md, "Shell user"). -n means a missing sudo rule
 * fails the command instead of waiting for a password.
 */
export function shellInvocation(command, env = process.env, platform = process.platform, keep = [], exists = existsSync) {
  const bin = defaultShellBin(env, platform, exists);
  const user = String(env.SPECTRA_SHELL_USER || "").trim();
  if (user && /^[a-z_][a-z0-9_-]{0,31}$/.test(user) && platform !== "win32")
    return {
      file: "sudo",
      // sudo drops the environment; the few names a command was given on purpose (the git
      // credential header) are kept by name, which the sudoers rule allows with SETENV.
      args: ["-n", ...(keep.length ? [`--preserve-env=${keep.join(",")}`] : []), "-u", user, "--", bin, "-lc", command],
    };
  return { file: bin, args: ["-lc", command] };
}

export function childEnvironment(env = process.env) {
  const kept = {};
  for (const key of CHILD_ENV_KEYS) if (typeof env[key] === "string") kept[key] = env[key];
  // Windows spells PATH as Path; keep whichever exists.
  if (!kept.PATH && typeof env.Path === "string") kept.Path = env.Path;
  return kept;
}

export const shellToolDefinitions = [
  {
    type: "function",
    function: {
      name: "run_command",
      description:
        "Run a shell command on the machine inside my workspace folder, and read what it printed. Use it for reading files, grepping a repo, running tests, builds and project scripts. A command that could destroy something comes back needing his go-ahead: I give it to him with its number and wait instead of telling him it is done.",
      parameters: {
        type: "object",
        properties: {
          command: { type: "string", description: "The command line, exactly as it would be typed in bash." },
          cwd: {
            type: "string",
            description: "Folder to run it in, relative to the workspace. Defaults to the workspace root.",
          },
          timeout_seconds: {
            type: "integer",
            minimum: 1,
            maximum: 600,
            description: "How long to allow, 120 seconds by default, 600 at most.",
          },
        },
        required: ["command"],
        additionalProperties: false,
      },
    },
  },
];

export function createShellTools({ env = process.env, db = null, now = Date.now } = {}) {
  const enabled = env.SPECTRA_SHELL !== "off";
  const root = path.resolve(env.SPECTRA_WORKSPACE || path.join(os.homedir(), "work"));
  const pending = new Map();
  let nextId = 1;

  if (enabled) mkdirSync(root, { recursive: true });

  function audit(event, detail) {
    if (!db) return;
    try {
      db.prepare("INSERT INTO audit_log(ts, actor, event, detail) VALUES (?, 'owner', ?, ?)").run(
        Number(now()),
        event,
        JSON.stringify(detail),
      );
    } catch {
      // An audit failure must not turn a run command into a refused one.
    }
  }

  /** A folder inside the workspace, or nothing: a cwd cannot be used to escape it. */
  function insideRoot(cwd) {
    const wanted = path.resolve(root, String(cwd || "."));
    if (!existsSync(wanted)) return null;
    let real;
    try {
      real = realpathSync(wanted);
    } catch {
      return null;
    }
    const base = realpathSync(root);
    if (real !== base && !real.startsWith(base + path.sep)) return null;
    return real;
  }

  // extraEnv carries what one internal command needs (the git lane's credential header),
  // never anything a typed command could ask for.
  function run(command, cwd, timeoutMs, extraEnv = {}) {
    return new Promise((resolve) => {
      const startedAt = Number(now());
      let child;
      try {
        const how = shellInvocation(command, env, process.platform, Object.keys(extraEnv));
        child = spawn(how.file, how.args, {
          cwd,
          env: { ...childEnvironment(env), ...extraEnv, PWD: cwd, CI: "1" },
          stdio: ["ignore", "pipe", "pipe"],
          detached: true,
        });
      } catch (error) {
        resolve({ ok: false, code: "SPAWN_FAILED", message: spawnFailureMessage(error) });
        return;
      }
      let stdout = "";
      let stderr = "";
      let killed = false;
      const timer = setTimeout(() => {
        killed = true;
        try {
          process.kill(-child.pid, "SIGKILL");
        } catch {
          child.kill("SIGKILL");
        }
      }, timeoutMs);
      child.stdout.on("data", (chunk) => {
        if (stdout.length < MAX_CAPTURE) stdout += chunk.toString("utf8");
      });
      child.stderr.on("data", (chunk) => {
        if (stderr.length < MAX_CAPTURE) stderr += chunk.toString("utf8");
      });
      child.on("error", (error) => {
        clearTimeout(timer);
        resolve({ ok: false, code: "SPAWN_FAILED", message: spawnFailureMessage(error) });
      });
      child.on("close", (code, signal) => {
        clearTimeout(timer);
        const durationMs = Number(now()) - startedAt;
        audit("run_command", {
          command: command.slice(0, 500),
          cwd,
          exitCode: code,
          signal,
          killed,
          durationMs,
        });
        resolve({
          ok: true,
          command,
          cwd,
          exitCode: code,
          signal: signal || null,
          timedOut: killed,
          durationMs,
          stdout: truncate(stdout),
          stderr: truncate(stderr),
          message: killed
            ? "That took too long and I stopped it."
            : `It finished with exit code ${code}.`,
        });
      });
    });
  }

  async function runCommand(args, { forceAsk = false } = {}) {
    if (!enabled) return { ok: false, code: "SHELL_OFF", message: "I do not have command access in this setup." };
    const command = typeof args?.command === "string" ? args.command.trim() : "";
    if (!command) return { ok: false, code: "EMPTY_COMMAND", message: "There was no command in that." };
    if (command.length > 8000) return { ok: false, code: "COMMAND_TOO_LONG", message: "That command is too long." };
    const cwd = insideRoot(args?.cwd);
    if (!cwd)
      return {
        ok: false,
        code: "OUTSIDE_WORKSPACE",
        message: `I can only work inside my workspace, ${root}. That folder is not inside it.`,
      };
    const timeoutMs = Math.min(
      MAX_TIMEOUT_MS,
      Math.max(1000, Number(args?.timeout_seconds || 0) * 1000 || DEFAULT_TIMEOUT_MS),
    );
    const verdict = classify(command);
    if (verdict.verdict === "never")
      return {
        ok: false,
        code: "REFUSED_UNSAFE",
        message: "I will not run that, even with his permission: it can destroy the machine or the project.",
      };
    if (verdict.verdict === "ask" || forceAsk) {
      // The same command asked twice is one question, not two: a model that repeated
      // itself handed him a new number each time, and his "go ahead 3" then met number 4.
      const same = [...pending.entries()].find(
        ([, entry]) => entry.command === command && entry.cwd === cwd && entry.expiresAt > Number(now()),
      );
      const asked = same
        ? { id: same[0] }
        : requestApproval({
        label: command,
        detail: { command, cwd },
        run: () => run(command, cwd, timeoutMs),
      });
      audit("run_command_awaiting_approval", { id: asked.id, command: command.slice(0, 500) });
      return {
        ok: false,
        code: "NEEDS_APPROVAL",
        id: asked.id,
        command,
        message: `That command needs his go-ahead before it runs: ${command}\nIt is number ${asked.id}. He answers "go ahead ${asked.id}" to run it or "cancel ${asked.id}" to drop it. I tell him exactly that, in his chat, and I do not say it ran.`,
        confirmation: `Waiting for his go-ahead on command ${asked.id}: ${command}`,
      };
    }
    return run(command, cwd, timeoutMs);
  }

  /**
   * One door for every irreversible step, shell or git, so he answers with one number and
   * the thing that was described is the thing that runs.
   */
  function requestApproval({ label, detail = {}, run: action }) {
    const id = nextId++;
    pending.set(id, { command: label, detail, cwd: detail.cwd || root, expiresAt: Number(now()) + APPROVAL_TTL_MS, run: action });
    return { id, label };
  }

  /** He said go ahead. Runs only if the number is still waiting on him. */
  async function approve(id) {
    const entry = pending.get(Number(id));
    if (!entry) return { ok: false, code: "NO_SUCH_COMMAND", message: `Nothing is waiting on ${id}.` };
    pending.delete(Number(id));
    if (entry.expiresAt <= Number(now())) return { ok: false, code: "EXPIRED", message: `Command ${id} expired.` };
    // A command that was already vetted when he was asked is not re-judged here; a raw
    // shell line is, in case the rules tightened since it was queued.
    if (!entry.run && classify(entry.command).verdict === "never")
      return { ok: false, code: "REFUSED_UNSAFE", message: "That one is still refused, permission or not." };
    const result = entry.run ? await entry.run() : await run(entry.command, entry.cwd, DEFAULT_TIMEOUT_MS);
    return { ...result, id: Number(id), approved: true };
  }

  function reject(id) {
    const had = pending.delete(Number(id));
    audit("run_command_cancelled", { id: Number(id) });
    return { ok: had, code: had ? undefined : "NO_SUCH_COMMAND" };
  }

  function listPending() {
    const live = [];
    for (const [id, entry] of pending) {
      if (entry.expiresAt <= Number(now())) {
        pending.delete(id);
        continue;
      }
      live.push({ id, command: entry.command, cwd: entry.cwd });
    }
    return live;
  }

  const handlers = { run_command: runCommand };

  return {
    toolDefinitions: shellToolDefinitions,
    handles: (name) => Object.hasOwn(handlers, name),
    enabled,
    root,
    workspace: root,
    approve,
    reject,
    listPending,
    requestApproval,
    /** Hold one command for his go-ahead whatever it is, with the same number if it is already waiting. */
    holdForApproval: (args) => runCommand(args || {}, { forceAsk: true }),
    // A plain runner for callers that build their own commands (the git lane). It skips
    // the approval classification, so it is only for commands written here, never for one
    // somebody types.
    exec: (command, cwd, options = {}) =>
      run(command, cwd || realpathSync(root), Math.min(MAX_TIMEOUT_MS, Math.max(1000, Number(options.timeoutMs) || DEFAULT_TIMEOUT_MS)), options.env || {}),
    resolveInside: insideRoot,
    async execute(name, args) {
      const handler = handlers[name];
      if (!handler) return { ok: false, code: "UNKNOWN_TOOL", message: `There is no tool named ${name}.` };
      try {
        return await handler(args || {});
      } catch (error) {
        return { ok: false, code: "COMMAND_FAILED", message: `That command failed: ${error.message}` };
      }
    },
  };
}
