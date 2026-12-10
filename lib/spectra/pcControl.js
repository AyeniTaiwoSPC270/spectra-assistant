import { z } from "zod";
import { runHandler } from "./invalidArgs.js";

/**
 * Spectra's side of using the owner's Windows PC. The PC runs a small helper (pc-helper/) that keeps its
 * own session switch, indicator and no-go list; this only asks it to start, step and stop, and tells her
 * plainly what to do with each answer. She never gets a way to name a payment or a password step.
 */

const KINDS = ["open_app", "type", "key", "click", "scroll", "send", "delete", "install", "uninstall", "change_settings", "grant_permission"];

const argsSchema = z
  .object({
    action: z.enum(["start", "stop", "step"]),
    kind: z.enum(KINDS).optional(),
    app: z.string().trim().max(80).optional(),
    field: z.string().trim().max(80).optional(),
    text: z.string().max(2000).optional(),
    x: z.number().int().min(0).max(20000).optional(),
    y: z.number().int().min(0).max(20000).optional(),
    approved: z.boolean().optional(),
  })
  .strict();

const definition = {
  type: "function",
  function: {
    name: "pc_control",
    description:
      "Use his Windows PC, but only inside a session he can see (a small window on the PC says so and has a Stop button). action start opens a session, stop ends it, step does one thing: open_app (a program from his short list), type (text, into the window in front), key (enter, tab, esc, arrows, ctrl+c, ctrl+v and a few more), click (x, y), scroll (up or down). Risky steps (send, delete, install, uninstall, change_settings, grant_permission) need his yes first, then repeat with approved true. Payments, passwords, banking and password apps are refused for good, and nothing happens while a shell, a password manager or a bank is in front.",
    parameters: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["start", "stop", "step"] },
        kind: { type: "string", enum: KINDS, description: "For a step." },
        app: { type: "string", description: "Program name for open_app." },
        field: { type: "string", description: "The name of the field being typed into." },
        text: { type: "string", description: "What to type, which key to press, or up or down for scroll." },
        x: { type: "number", description: "Screen x for click." },
        y: { type: "number", description: "Screen y for click." },
        approved: { type: "boolean", description: "True only after he said yes to a risky step." },
      },
      required: ["action"],
      additionalProperties: false,
    },
  },
};

const GUIDANCE = {
  NEEDS_APPROVAL: "That step is risky, so it needs his yes first. Ask him what you are about to do and wait. Only after he says yes, repeat the step with approved set to true.",
  NEVER_ALLOWED: "That is refused for good: payments, passwords and banking or password apps are never touched, whatever he says. Tell him, and hand it to him to do himself.",
  FOREGROUND_BLOCKED: "A shell, a password manager or a bank is the window in front, so nothing was touched. Ask him to switch to the right window first.",
  FOREGROUND_UNKNOWN: "I could not tell which window is in front, so nothing was touched.",
  SESSION_OFF: "No session is on, so nothing happened. Start one first (he will see a window on his PC).",
  UNKNOWN_STEP: "The PC does not know that step.",
  STEP_FAILED: "That step did not work on the PC. Say so; do not claim it happened.",
  UNAUTHORIZED: "The PC refused my token, so the helper and the server do not share the same secret. He needs to fix that.",
};

export function createPcTools({ env = process.env, fetchImpl = globalThis.fetch } = {}) {
  const base = String(env.SPECTRA_PC_URL || "").replace(/\/$/, "");
  const token = String(env.SPECTRA_PC_TOKEN || "");
  const enabled = Boolean(base && token);

  async function post(path, body) {
    const response = await fetchImpl(`${base}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-spectra-pc-token": token },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
    return response.json();
  }

  const handlers = {
    async pc_control(args) {
      const input = argsSchema.parse(args);
      if (!enabled) return { ok: false, code: "PC_NOT_CONFIGURED", message: "I have no PC helper set up. He installs it from the pc-helper folder and sets SPECTRA_PC_URL and SPECTRA_PC_TOKEN." };
      let answer;
      try {
        if (input.action === "step") {
          const { action, ...step } = input;
          answer = await post("/step", step);
        } else answer = await post("/session", { action: input.action });
      } catch {
        return { ok: false, code: "PC_UNREACHABLE", message: "I could not reach his PC. It may be off, asleep or the helper is not running." };
      }
      if (answer?.ok) {
        const text =
          input.action === "start"
            ? "A session is on. A small window on his PC says so and has a Stop button; it also ends by itself after 15 minutes idle."
            : input.action === "stop"
              ? "The session is over."
              : "Done.";
        return { ok: true, confirmation: text, text };
      }
      const code = String(answer?.code || "STEP_FAILED");
      const message = GUIDANCE[code] || GUIDANCE.STEP_FAILED;
      return { ok: false, code, message, confirmation: message, text: message };
    },
  };

  return {
    toolDefinitions: [definition],
    enabled,
    handles: (name) => Object.hasOwn(handlers, name),
    execute: (name, args) => runHandler(handlers, name, args),
  };
}
