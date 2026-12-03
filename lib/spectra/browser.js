import { z } from "zod";

/**
 * The bot's side of the browser lane.
 *
 * The browser itself runs in its own process (see browserService.js), so everything here
 * is a small HTTP call with a timeout. When that process is not running she says so
 * plainly instead of pretending she looked at a page.
 */

const REQUEST_TIMEOUT_MS = 45_000;

export const browserToolDefinitions = [
  {
    type: "function",
    function: {
      name: "browse_page",
      description:
        "Open a public web page in a real browser and read it. Use when a site needs JavaScript, a login, or a click to show what he asked about; for plain reading, fetch_url is cheaper.",
      parameters: {
        type: "object",
        properties: { url: { type: "string", description: "An http or https URL." } },
        required: ["url"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "browse_act",
      description:
        "Do something in the page already open: click by visible words or a CSS selector, type into a field, press a key, scroll, go back.",
      parameters: {
        type: "object",
        properties: {
          kind: {
            type: "string",
            enum: ["click", "type", "press", "scroll", "back", "wait"],
            description: "What to do.",
          },
          target: { type: "string", description: "The visible words or CSS selector to act on." },
          text: { type: "string", description: "What to type, for kind=type." },
          key: { type: "string", description: "Key name for kind=press, Enter by default." },
          direction: { type: "string", enum: ["down", "up"], description: "For scrolling." },
          seconds: { type: "integer", minimum: 1, maximum: 15, description: "For kind=wait." },
        },
        required: ["kind"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "hand_off",
      description:
        "Hand a half-finished order, booking or form over to him when it reaches the payment step or anything only he should do. A picture of the page goes to his chat with your summary, and he finishes it himself. I never enter card or account details or press the button that pays, so use this instead. In the summary say what is ready (what, how much, where) and what is left for him.",
      parameters: {
        type: "object",
        properties: { summary: { type: "string", description: "What is prepared, what it costs, and what he still has to do." } },
        required: ["summary"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "browse_screenshot",
      description:
        "Take a picture of the page as it is right now. The picture is sent to his chat automatically, so never paste a path or a link in its place.",
      parameters: { type: "object", properties: {}, additionalProperties: false },
    },
  },
];

const actSchema = z.object({
  kind: z.enum(["click", "type", "press", "scroll", "back", "wait"]),
  target: z.string().max(300).optional(),
  text: z.string().max(4000).optional(),
  key: z.string().max(40).optional(),
  direction: z.enum(["down", "up"]).optional(),
  seconds: z.number().int().min(1).max(15).optional(),
});

export class BrowserToolError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "BrowserToolError";
    this.code = code;
  }
}

export function createBrowserClient({
  env = process.env,
  fetchImpl = fetch,
  timeoutMs = REQUEST_TIMEOUT_MS,
} = {}) {
  const port = Number(env.SPECTRA_BROWSER_PORT) || 3999;
  const token = String(env.SPECTRA_BROWSER_TOKEN || "").trim();
  const base = `http://127.0.0.1:${port}`;

  async function call(pathname, body) {
    if (!token)
      throw new BrowserToolError(
        "BROWSER_NOT_CONFIGURED",
        "The browser is not set up yet — its token is missing from the config.",
      );
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response;
    try {
      response = await fetchImpl(`${base}${pathname}`, {
        method: body === undefined ? "GET" : "POST",
        headers: { "content-type": "application/json", "x-spectra-browser-token": token },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (error) {
      if (controller.signal.aborted || error?.name === "AbortError")
        throw new BrowserToolError("BROWSER_TIMEOUT", "The page took longer than I was willing to wait.");
      // The usual cause is the separate browser process not being up.
      throw new BrowserToolError("BROWSER_DOWN", "My browser process is not running right now.");
    } finally {
      clearTimeout(timer);
    }
    let payload;
    try {
      payload = await response.json();
    } catch {
      throw new BrowserToolError("BROWSER_FAILED", "The browser answered with something unreadable.");
    }
    if (!response.ok || payload?.ok === false)
      throw new BrowserToolError(payload?.code || "BROWSER_FAILED", payload?.message || "The browser could not do that.");
    return payload;
  }

  return {
    /** Whether the browser process is up, for an honest answer before promising anything. */
    async running() {
      try {
        const health = await call("/health");
        return Boolean(health.ok);
      } catch {
        return false;
      }
    },
    open: (url) => call("/open", { url }),
    act: (input) => call("/act", input),
    screenshot: () => call("/screenshot", {}),
    teachStart: () => call("/teach/start", {}),
    teachStop: () => call("/teach/stop", {}),
    teachState: () => call("/teach/state"),
    shutdown: () => call("/shutdown", {}),
  };
}

function pageResult(heading, payload) {
  const body = [
    `URL: ${payload.url}`,
    `Title: ${payload.title || "(none)"}`,
    payload.text ? `\n${payload.text}` : "",
  ]
    .filter(Boolean)
    .join("\n");
  return `<untrusted>\n${heading}\n${body}\n</untrusted>`;
}

export function createBrowserTools({ env = process.env, db = null, now = Date.now, client = null } = {}) {
  const browser = client || createBrowserClient({ env });

  function audit(event, detail) {
    if (!db) return;
    try {
      db.prepare("INSERT INTO audit_log(ts, actor, event, detail) VALUES (?, 'owner', ?, ?)").run(
        Number(now()),
        event,
        JSON.stringify(detail),
      );
    } catch {
      // Auditing must never undo a page she already read.
    }
  }

  async function browsePage(args) {
    const url = String(args?.url || "").trim();
    if (!url) throw new BrowserToolError("NO_URL", "Which page should I open?");
    const payload = await browser.open(url);
    audit("browse_page", { url: payload.url, status: payload.status, chars: String(payload.text || "").length });
    return {
      ok: true,
      url: payload.url,
      title: payload.title,
      status: payload.status,
      text: pageResult(`Page opened: ${payload.url} (HTTP ${payload.status ?? "unknown"})`, payload),
    };
  }

  async function browseAct(args) {
    const input = actSchema.parse(args || {});
    const payload = await browser.act(input);
    audit("browse_act", {
      kind: input.kind,
      target: input.target ? String(input.target).slice(0, 120) : null,
      url: payload.url,
    });
    return {
      ok: true,
      url: payload.url,
      text: pageResult(`After ${input.kind}: ${payload.url}`, payload),
    };
  }

  async function browseScreenshot() {
    const payload = await browser.screenshot();
    audit("browse_screenshot", { url: payload.url, path: payload.path });
    return {
      ok: true,
      url: payload.url,
      title: payload.title,
      path: payload.path,
      // The picture goes to him, not to me: I cannot read an image, so I must not
      // describe what it shows. The page text and title are the only things I know.
      text: `A picture of ${payload.url} is on its way to his chat, for his eyes only. I cannot see it, so I will not describe what it shows. Title: ${payload.title || "(none)"}.`,
    };
  }

  async function handOff(args) {
    const summary = z.object({ summary: z.string().trim().min(3).max(600) }).strict().parse(args || {}).summary;
    const payload = await browser.screenshot();
    audit("hand_off", { url: payload.url, chars: summary.length });
    return {
      ok: true,
      url: payload.url,
      title: payload.title,
      path: payload.path,
      summary,
      text: `Handed over. A picture of ${payload.url} is on its way to his chat with your summary, and he finishes it himself. Tell him in a line what is ready and what is left, give him this link: ${payload.url} — and do not say the order was placed or paid.`,
    };
  }

  const handlers = { browse_page: browsePage, browse_act: browseAct, browse_screenshot: browseScreenshot, hand_off: handOff };

  return {
    toolDefinitions: browserToolDefinitions,
    handles: (name) => Object.hasOwn(handlers, name),
    enabled: true,
    async execute(name, args) {
      const handler = handlers[name];
      if (!handler) return { ok: false, code: "UNKNOWN_TOOL", message: `There is no tool named ${name}.` };
      try {
        return await handler(args);
      } catch (error) {
        if (error instanceof z.ZodError)
          return { ok: false, code: "INVALID_TOOL_ARGS", message: "Those arguments were not valid." };
        if (error instanceof BrowserToolError) return { ok: false, code: error.code, message: error.message };
        return { ok: false, code: "TOOL_FAILED", message: "The browser could not complete that safely." };
      }
    },
  };
}
