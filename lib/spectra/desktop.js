import { z } from "zod";

/**
 * Her way to ask for a screen and to give it back. The desktop itself is a separate process:
 * this is only the hand on its door, so a stuck screen can never be a stuck bot.
 */

export const desktopToolDefinitions = [
  {
    type: "function",
    function: {
      name: "show_desktop",
      description:
        "Open a visible screen with my browser on it, so he can log into a site himself. Use it when a task needs a sign-in I must not hold. The returned link is local to my server unless SPECTRA_DESKTOP_PUBLIC_URL is set, so it may need an SSH port forward; the message says which. He signs in and tells me, then hide_desktop closes it. The login stays in the browser profile I already use.",
      parameters: {
        type: "object",
        properties: { reason: { type: "string", description: "What he needs to log into, in a few words." } },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "hide_desktop",
      description: "Close the visible screen when the sign-in is done, so it stops using the machine.",
      parameters: { type: "object", properties: {}, additionalProperties: false },
    },
  },
];

const showSchema = z.object({ reason: z.string().trim().max(200).optional() }).strict();

export class DesktopToolError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "DesktopToolError";
    this.code = code;
  }
}

export function createDesktopTools({ env = process.env, fetchImpl = fetch, db = null, now = Date.now } = {}) {
  const token = String(env.SPECTRA_DESKTOP_TOKEN || "").trim();
  const base = String(env.SPECTRA_DESKTOP_URL || "http://127.0.0.1:3998").replace(/\/$/, "");
  const enabled = Boolean(token);

  function audit(event, detail) {
    if (!db) return;
    try {
      db.prepare("INSERT INTO audit_log(ts, actor, event, detail) VALUES (?, 'owner', ?, ?)").run(
        Number(now()),
        event,
        JSON.stringify(detail),
      );
    } catch {
      // A screen that opened is not undone by a failed note about it.
    }
  }

  async function call(path, body) {
    try {
      const response = await fetchImpl(`${base}${path}`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-spectra-desktop-token": token },
        body: JSON.stringify(body || {}),
        signal: AbortSignal.timeout(20_000),
      });
      return await response.json();
    } catch (error) {
      throw new DesktopToolError(
        "DESKTOP_DOWN",
        `The screen service is not answering (${String(error.message).slice(0, 80)}).`,
      );
    }
  }

  async function showDesktop(args) {
    if (!enabled)
      return { ok: false, code: "DESKTOP_NOT_CONFIGURED", message: "I have no virtual desktop set up." };
    const { reason } = showSchema.parse(args || {});
    const result = await call("/start", {});
    if (!result?.ok)
      return { ok: false, code: result?.code || "DESKTOP_FAILED", message: result?.message || "The screen did not open." };
    audit("show_desktop", { reason: reason || null, url: result.url });
    const url = String(result.url || "");
    const loopback = /^https?:\/\/(127\.0\.0\.1|localhost)\b/i.test(url);
    // A loopback link dies on his phone, so it is never handed over as if it just opens.
    const where = loopback
      ? `That address lives on my server, not on his phone: he forwards the port with \`ssh -N -L 6080:127.0.0.1:6080 <user>@<server>\` and then opens ${url} in his own browser.`
      : `He opens ${url}.`;
    const viewerPassword = result.password ? String(result.password) : null;
    return {
      ok: true,
      url,
      display: result.display,
      password: viewerPassword,
      message: `The screen is open${reason ? ` for ${reason}` : ""}. ${where}${viewerPassword ? ` The viewer asks for a password: ${viewerPassword}. It changes every time the screen opens.` : ""} He signs in himself; I never ask for the password to his accounts.`,
      confirmation: "The virtual desktop is open and my browser is on it.",
    };
  }

  async function hideDesktop() {
    if (!enabled) return { ok: false, code: "DESKTOP_NOT_CONFIGURED", message: "I have no virtual desktop set up." };
    const result = await call("/stop", {});
    audit("hide_desktop", { ok: Boolean(result?.ok) });
    return {
      ok: true,
      message: "The screen is closed. The sign-in stays in my browser profile, so I can use it from now on.",
      confirmation: "Closed the virtual desktop.",
    };
  }

  const handlers = { show_desktop: showDesktop, hide_desktop: hideDesktop };

  /** Whether the screen is open right now and where to find it, without opening it. */
  async function status() {
    if (!enabled) return { ok: false, running: false, url: null };
    try {
      const response = await fetchImpl(`${base}/url`, {
        headers: { "x-spectra-desktop-token": token },
        signal: AbortSignal.timeout(5_000),
      });
      const body = await response.json();
      return { ok: Boolean(body?.ok), running: Boolean(body?.running), url: body?.running && body?.url ? String(body.url) : null };
    } catch {
      return { ok: false, running: false, url: null };
    }
  }

  return {
    toolDefinitions: desktopToolDefinitions,
    handles: (name) => Object.hasOwn(handlers, name),
    status,
    enabled,
    async execute(name, args) {
      const handler = handlers[name];
      if (!handler) return { ok: false, code: "UNKNOWN_TOOL", message: `There is no tool named ${name}.` };
      try {
        return await handler(args || {});
      } catch (error) {
        if (error instanceof z.ZodError)
          return { ok: false, code: "INVALID_TOOL_ARGS", message: "Those arguments were not valid." };
        if (error instanceof DesktopToolError) return { ok: false, code: error.code, message: error.message };
        return { ok: false, code: "DESKTOP_FAILED", message: "The screen could not be opened." };
      }
    },
  };
}
