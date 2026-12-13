const OUTPUT_CAP = 2_000;
const MIN_TIMEOUT_S = 1;
const MAX_TIMEOUT_S = 120;
const DEFAULT_TIMEOUT_S = 60;

/**
 * Runs a hook through the shell's own runner: its scrubbed environment, its timeout, and its
 * refusal list. A command the shell would never run is not run as a hook either, and a hook that
 * times out or exits non-zero is a failure.
 */
export function createHookRunner({ shell, root, classify }) {
  return async (command, { timeoutMs }) => {
    if (classify(command).verdict === "never") return { ok: false, exitCode: null, stdout: "", stderr: "The shell never runs that command, so I did not run this hook." };
    const result = await shell.exec(command, root, { timeoutMs });
    const exitCode = result?.exitCode ?? null;
    return {
      ok: Boolean(result?.ok) && exitCode === 0 && !result?.timedOut,
      exitCode,
      stdout: result?.stdout ?? "",
      stderr: result?.timedOut ? "The hook took too long and was stopped." : (result?.stderr ?? result?.message ?? ""),
    };
  };
}

const quote = (value) => `'${String(value).replace(/'/g, "'\\''")}'`;

/**
 * Only three names are filled in, each as a single-quoted shell value. Anything else a template
 * names becomes an empty string, so a hook cannot read config.env or the environment through it.
 */
export function substitute(template, { tool = "", session = "", files = [] }) {
  const values = { TOOL: quote(tool), SESSION: quote(session), FILES: files.map(quote).join(" ") };
  return String(template).replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (_, name) => (name in values ? values[name] : "''"));
}

const clip = (text) => {
  const flat = String(text ?? "").trim();
  return flat.length > OUTPUT_CAP ? `${flat.slice(0, OUTPUT_CAP - 14).trimEnd()}\n…[cut]` : flat;
};

const clampTimeout = (seconds) => Math.min(MAX_TIMEOUT_S, Math.max(MIN_TIMEOUT_S, Number(seconds) || DEFAULT_TIMEOUT_S)) * 1000;

/**
 * Repo hooks. A hook can stop an action or add output to it; it cannot allow anything, change the
 * mode or touch the tool list, because the engine decides first and this only ever says "no" later.
 * `runHook(command, { timeoutMs })` is injected; in production it is the shell's own runner.
 */
export function createCodeHooks({ rules = {}, runHook, enabled = true, onAudit = () => {}, now = Date.now }) {
  const config = rules?.hooks ?? {};
  const list = (name) => (Array.isArray(config[name]) ? config[name].filter((hook) => hook && typeof hook.command === "string" && hook.command.trim()) : []);

  async function runAll(event, hooks, context) {
    const outputs = [];
    for (const hook of hooks) {
      const command = substitute(hook.command, context);
      const started = now();
      let result;
      try {
        result = await runHook(command, { timeoutMs: clampTimeout(hook.timeoutSeconds) });
      } catch {
        result = { ok: false, exitCode: null, stdout: "", stderr: "" };
      }
      const failed = !result?.ok || (result.exitCode !== 0 && result.exitCode !== undefined);
      const text = clip(`${result?.stdout ?? ""}${result?.stderr ? `\n${result.stderr}` : ""}`);
      if (hook.blocking && failed) {
        onAudit("code_hook_blocked", { event, session: context.session, exitCode: result?.exitCode ?? null, ms: now() - started });
        return { blocked: true, ran: true, code: "HOOK_BLOCKED", output: clip(text || "The hook could not run, so I stopped.") };
      }
      onAudit("code_hook_ran", { event, session: context.session, exitCode: result?.exitCode ?? null, ms: now() - started });
      if (text) outputs.push(failed ? `${text}\n(that hook failed)` : text);
    }
    return { blocked: false, ran: true, output: clip(outputs.join("\n")) };
  }

  const gate = (event, hooks, context) =>
    enabled && hooks.length ? runAll(event, hooks, context) : Promise.resolve({ blocked: false, ran: false, output: "" });

  return {
    /** True when this repo declares hooks, whether or not they are switched on. */
    declared: () => ["preTool", "preCommand", "postEdit", "onStop"].some((name) => list(name).length > 0),
    enabled: () => Boolean(enabled),
    beforeTool: ({ tool, sessionId }) => gate("preTool", list("preTool"), { tool, session: sessionId }),
    beforeCommand: ({ tool = "run_command", sessionId }) => gate("preCommand", list("preCommand"), { tool, session: sessionId }),
    afterEdit: ({ files = [], tool, sessionId }) => gate("postEdit", list("postEdit"), { tool, session: sessionId, files }),
    onStop: ({ sessionId }) => gate("onStop", list("onStop"), { tool: "", session: sessionId }),
  };
}
