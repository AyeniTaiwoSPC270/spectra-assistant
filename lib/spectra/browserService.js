import express from "express";
import { createHash, timingSafeEqual } from "node:crypto";
import path from "node:path";
import { mkdir } from "node:fs/promises";
import { assertPublicUrl } from "./web.js";
import { PAYMENT_STEP_MESSAGE, elementFacts, isPaymentHost, paymentRefusal } from "./paymentGuard.js";
import { createRecorder, normaliseEvent } from "./teach.js";

/**
 * A real browser, in a process of its own.
 *
 * It lives apart from the bot on purpose: the WhatsApp connection drops on its own
 * schedule, and a heavy page on a one-core box must not be able to take it down too.
 * The bot talks to this over loopback with a shared token, so a hung page costs a
 * timeout and nothing more.
 *
 * One page at a time, and it all shuts down after ten idle minutes: the machine has
 * five gigabytes and the browser is the most expensive guest it can invite.
 */

const IDLE_MS = 10 * 60 * 1000;
const NAV_TIMEOUT_MS = 30_000;
const ACTION_TIMEOUT_MS = 10_000;
const TEXT_LIMIT = 20_000;

/**
 * Runs in every page while the owner teaches her something. It reports what he touches, as the same
 * plain facts the payment guard reads, and never reads the value of a password box.
 */
const TEACH_SCRIPT = `(() => {
  if (window.__spectraTeachInstalled) return;
  window.__spectraTeachInstalled = true;
  const facts = ${elementFacts.toString()};
  const describe = (element) => { try { return facts(element); } catch (error) { return null; } };
  const send = (raw) => { try { window.__spectraTeach(raw); } catch (error) { /* not recording */ } };
  document.addEventListener("click", (event) => {
    const start = event.target;
    const element = start && start.closest ? start.closest("a,button,input,select,textarea,[role=button],[role=link]") || start : null;
    if (element) send({ kind: "click", facts: describe(element) });
  }, true);
  document.addEventListener("change", (event) => {
    const element = event.target;
    if (element && /^(INPUT|TEXTAREA|SELECT)$/.test(element.tagName))
      send({ kind: "type", facts: describe(element), value: element.type === "password" ? "" : String(element.value == null ? "" : element.value) });
  }, true);
})();`;

class BrowserServiceError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "BrowserServiceError";
    this.code = code;
  }
}

function sameToken(actual, expected) {
  const left = Buffer.from(String(actual || ""));
  const right = Buffer.from(String(expected || ""));
  // Hash first so the comparison is over equal lengths and leaks nothing about the token.
  const leftHash = createHash("sha256").update(left).digest();
  const rightHash = createHash("sha256").update(right).digest();
  return Boolean(expected) && timingSafeEqual(leftHash, rightHash);
}

/** The words she can read off the page she is looking at. */
async function pageText(page) {
  const text = await page.evaluate(() => globalThis.document?.body?.innerText || "");
  return String(text).replace(/\n{3,}/g, "\n\n").trim().slice(0, TEXT_LIMIT);
}

/**
 * Whether the browser may make this request. Only the first URL used to be checked;
 * after that Chromium followed redirects, scripts and clicked links anywhere, the
 * machine's own ports and the cloud metadata address included, and read the page back.
 * Every request is now asked: data, blob and about pages are local by nature, http(s)
 * must be public, and any other scheme (file:, chrome:) is refused.
 */
export function createRequestGuard({ check = assertPublicUrl, ttlMs = 60_000, now = Date.now } = {}) {
  const verdicts = new Map();
  return async function allowed(rawUrl) {
    const url = String(rawUrl || "");
    if (/^(data|blob|about):/i.test(url)) return true;
    if (!/^https?:\/\//i.test(url)) return false;
    let origin;
    try {
      origin = new URL(url).origin;
    } catch {
      return false;
    }
    const cached = verdicts.get(origin);
    if (cached && now() - cached.at < ttlMs) return cached.ok;
    let ok;
    try {
      await check(url);
      ok = true;
    } catch {
      ok = false;
    }
    verdicts.set(origin, { ok, at: now() });
    if (verdicts.size > 500) verdicts.delete(verdicts.keys().next().value);
    return ok;
  };
}

export function createBrowserService({
  token,
  port = 3999,
  host = "127.0.0.1",
  profileDir = path.resolve(process.cwd(), "data/browser-profile"),
  screenshotsDir = path.resolve(process.cwd(), "data/browser"),
  headless = true,
  // The X display the visible browser is drawn on, started only when he wants to log in.
  display = "",
  log = () => {},
  loadPlaywright = () => import("playwright"),
} = {}) {
  // Switching between invisible and visible means relaunching on the same profile, so the
  // cookies from his login are the ones she uses afterwards.
  let showWindow = !headless;
  const app = express();
  app.use(express.json({ limit: "256kb" }));

  let context = null;
  let page = null;
  let launching = null;
  let idleTimer = null;
  let queue = Promise.resolve();
  // Teaching: one session at a time, held in memory, handed to the owner's app when it stops.
  const recorder = createRecorder();
  let teachHooked = false;
  let onNavigate = null;

  function touchIdle() {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      void shutdown("idle");
    }, IDLE_MS);
    idleTimer.unref?.();
  }

  async function ensurePage() {
    if (page && !page.isClosed()) return page;
    if (launching) return launching;
    launching = (async () => {
      await mkdir(profileDir, { recursive: true });
      let chromium;
      try {
        ({ chromium } = await loadPlaywright());
      } catch {
        throw new BrowserServiceError(
          "BROWSER_NOT_INSTALLED",
          "The browser engine is not installed on this machine.",
        );
      }
      // A persistent profile is the whole point of the login story: he signs in once in a
      // real desktop, and the session is still there for the next task.
      context = await chromium.launchPersistentContext(profileDir, {
        headless: !showWindow,
        viewport: { width: 1280, height: 900 },
        locale: "en-GB",
        timezoneId: process.env.TZ || "Africa/Lagos",
        args: showWindow ? [] : ["--disable-dev-shm-usage"],
        ...(showWindow && display ? { env: { ...process.env, DISPLAY: display } } : {}),
      });
      // Every request the profile makes, from any page or redirect, passes the same gate.
      const allowed = createRequestGuard();
      await context.route("**/*", async (route) => {
        if (await allowed(route.request().url())) return route.continue();
        log("browser request blocked");
        return route.abort("blockedbyclient");
      });
      const [first] = context.pages();
      page = first || (await context.newPage());
      page.setDefaultTimeout(ACTION_TIMEOUT_MS);
      page.setDefaultNavigationTimeout(NAV_TIMEOUT_MS);
      context.on("close", () => {
        context = null;
        page = null;
        // A session that was being recorded cannot survive its browser, and the hooks went with it.
        teachHooked = false;
        onNavigate = null;
        recorder.stop();
      });
      log("browser started");
      return page;
    })();
    try {
      return await launching;
    } finally {
      launching = null;
      touchIdle();
    }
  }

  /** Every action runs one at a time: one core, one page, no interleaved clicks. */
  function serial(run) {
    const next = queue.then(run, run);
    queue = next.catch(() => {});
    return next;
  }

  async function openUrl(rawUrl) {
    const url = await assertPublicUrl(rawUrl);
    return serial(async () => {
      const current = await ensurePage();
      let response;
      try {
        response = await current.goto(url.toString(), { waitUntil: "domcontentloaded" });
      } catch (error) {
        if (/timeout/i.test(String(error?.message || "")))
          throw new BrowserServiceError("PAGE_TIMEOUT", "That page took too long to answer.");
        throw new BrowserServiceError("PAGE_UNREACHABLE", "I could not open that page.");
      }
      touchIdle();
      return {
        url: current.url(),
        title: (await current.title()).slice(0, 300),
        status: response?.status() ?? null,
        text: await pageText(current),
      };
    });
  }

  /** Locate what he pointed at: a CSS selector when it looks like one, else its words. */
  function locatorFor(current, target) {
    const value = String(target || "").trim();
    if (!value) throw new BrowserServiceError("NO_TARGET", "I need to know what to click.");
    const looksLikeSelector = /^[#.[]|^\w+[\s>+~]|\[.*=/.test(value) && /[#.[\]]/.test(value);
    if (looksLikeSelector) return current.locator(value).first();
    return current.getByText(value, { exact: false }).first();
  }

  /**
   * Money is never moved from here. What the element is, and where the browser is, are read
   * from the page and judged in Node (paymentGuard.js). If the page cannot be asked, the
   * action goes ahead: the guard is a second fence, and the final tap is always his.
   */
  async function refuseIfPayment(current, { kind, target = null, text = "" }) {
    const facts = target ? await target.evaluate(elementFacts).catch(() => null) : null;
    const reason = paymentRefusal({ kind, facts, text, url: current.url() });
    if (reason) {
      log(`payment step stopped (${reason})`);
      throw new BrowserServiceError("PAYMENT_STEP", PAYMENT_STEP_MESSAGE);
    }
  }

  async function act(body) {
    const kind = String(body?.kind || "").trim();
    return serial(async () => {
      const current = await ensurePage();
      try {
        switch (kind) {
          case "click": {
            const target = locatorFor(current, body.target);
            if (!(await target.count())) throw new BrowserServiceError("NOT_FOUND", `I found nothing to click called "${body.target}".`);
            await refuseIfPayment(current, { kind: "click", target });
            await target.click({ timeout: ACTION_TIMEOUT_MS });
            break;
          }
          case "type": {
            const target = locatorFor(current, body.target);
            if (!(await target.count())) throw new BrowserServiceError("NOT_FOUND", `I found no field called "${body.target}".`);
            await refuseIfPayment(current, { kind: "type", target, text: String(body.text ?? "") });
            await target.click({ timeout: ACTION_TIMEOUT_MS });
            await target.fill(String(body.text ?? ""), { timeout: ACTION_TIMEOUT_MS });
            break;
          }
          case "press": {
            // Enter submits whichever form has focus: judged by the focused control.
            const key = String(body.key || "Enter");
            if (/^enter$/i.test(key)) {
              const focused = current.locator(":focus").first();
              if (await focused.count()) await refuseIfPayment(current, { kind: "press", target: focused });
              else if (isPaymentHost(current.url())) throw new BrowserServiceError("PAYMENT_STEP", PAYMENT_STEP_MESSAGE);
            }
            await current.keyboard.press(key);
            break;
          }
          case "scroll":
            await current.mouse.wheel(0, String(body.direction) === "up" ? -800 : 800);
            break;
          case "back":
            await current.goBack({ waitUntil: "domcontentloaded" });
            break;
          case "wait": {
            const seconds = Math.min(15, Math.max(1, Number(body.seconds) || 2));
            await current.waitForTimeout(seconds * 1000);
            break;
          }
          default:
            throw new BrowserServiceError("UNKNOWN_ACTION", "I do not know that browser action.");
        }
      } catch (error) {
        if (error instanceof BrowserServiceError) throw error;
        throw new BrowserServiceError(
          "ACTION_FAILED",
          `That did not work on the page: ${String(error?.message || "").split("\n")[0].slice(0, 160)}`,
        );
      }
      touchIdle();
      return { url: current.url(), title: (await current.title()).slice(0, 300), text: await pageText(current) };
    });
  }

  async function screenshot() {
    return serial(async () => {
      const current = await ensurePage();
      await mkdir(screenshotsDir, { recursive: true });
      const file = path.join(screenshotsDir, `shot-${Date.now()}.jpg`);
      await current.screenshot({ path: file, type: "jpeg", quality: 72 });
      touchIdle();
      return { path: file, url: current.url(), title: (await current.title()).slice(0, 300) };
    });
  }

  async function shutdown(reason = "asked") {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = null;
    const dying = context;
    context = null;
    page = null;
    if (dying) {
      await dying.close().catch(() => {});
      log(`browser stopped (${reason})`);
    }
  }

  app.use((req, res, next) => {
    if (req.path === "/health") return next();
    if (!sameToken(req.get("x-spectra-browser-token"), token))
      return res.status(401).json({ ok: false, code: "UNAUTHORIZED", message: "That token is not mine." });
    return next();
  });

  app.get("/health", (_req, res) => {
    res.json({ ok: true, running: Boolean(page && !page.isClosed()) });
  });

  // Playwright's own errors are multi-page install instructions; one sentence is what can
  // safely reach a chat.
  function refusal(error) {
    const message = String(error?.message || "The browser could not do that.").split("\n")[0].slice(0, 200);
    return { ok: false, code: error?.code || "BROWSER_FAILED", message };
  }

  app.post("/open", async (req, res) => {
    try {
      res.json({ ok: true, ...(await openUrl(req.body?.url)) });
    } catch (error) {
      res.status(400).json(refusal(error));
    }
  });

  app.post("/act", async (req, res) => {
    try {
      res.json({ ok: true, ...(await act(req.body)) });
    } catch (error) {
      res.status(400).json(refusal(error));
    }
  });

  app.post("/screenshot", async (_req, res) => {
    try {
      res.json({ ok: true, ...(await screenshot()) });
    } catch (error) {
      res.status(400).json(refusal(error));
    }
  });

  function keepEvent(raw) {
    const event = normaliseEvent(raw, { pageUrl: page && !page.isClosed() ? page.url() : "" });
    if (recorder.record(event)) touchIdle();
  }

  async function startTeach() {
    return serial(async () => {
      const current = await ensurePage();
      if (recorder.active()) throw new BrowserServiceError("ALREADY_TEACHING", "I am already watching you do something.");
      if (!teachHooked) {
        await context.exposeFunction("__spectraTeach", keepEvent);
        await context.addInitScript(TEACH_SCRIPT);
        teachHooked = true;
      }
      // Pages that are already open need the listeners now; pages opened later get them from the init script.
      await current.evaluate(TEACH_SCRIPT).catch(() => {});
      onNavigate = (frame) => {
        if (frame === current.mainFrame()) keepEvent({ kind: "open", url: frame.url() });
      };
      current.on("framenavigated", onNavigate);
      recorder.start();
      keepEvent({ kind: "open", url: current.url() });
      touchIdle();
      return recorder.state();
    });
  }

  async function stopTeach() {
    if (!recorder.active()) throw new BrowserServiceError("NOT_TEACHING", "I am not watching you do anything right now.");
    if (page && !page.isClosed() && onNavigate) page.off("framenavigated", onNavigate);
    onNavigate = null;
    return recorder.stop();
  }

  app.post("/teach/start", async (_req, res) => {
    try {
      res.json({ ok: true, ...(await startTeach()) });
    } catch (error) {
      res.status(400).json(refusal(error));
    }
  });

  app.get("/teach/state", (_req, res) => res.json({ ok: true, ...recorder.state() }));

  app.post("/teach/stop", async (_req, res) => {
    try {
      res.json({ ok: true, events: await stopTeach() });
    } catch (error) {
      res.status(400).json(refusal(error));
    }
  });

  app.post("/shutdown", async (_req, res) => {
    await shutdown("asked");
    res.json({ ok: true });
  });

  // A window he can see and type in, on the desktop in front of him, for the logins she
  // must never hold herself.
  app.post("/desktop", async (req, res) => {
    const show = Boolean(req.body?.show);
    if (show && !display)
      return res.status(400).json({ ok: false, code: "NO_DISPLAY", message: "There is no display to draw on." });
    if (show === showWindow) return res.json({ ok: true, showing: showWindow });
    await serial(async () => {
      showWindow = show;
      await shutdown(show ? "switching to the desktop" : "switching to invisible");
    });
    log(show ? `browser is visible on ${display}` : "browser is invisible again");
    res.json({ ok: true, showing: showWindow });
  });

  let server = null;

  return {
    app,
    /** Launch (or reuse) the page; exposed so a test can check what launch installs. */
    ensurePage,
    /** The guarded action itself, exposed so a test can drive it without HTTP. */
    act,
    async listen(listenPort = port, listenHost = host) {
      await new Promise((resolve, reject) => {
        server = app.listen(listenPort, listenHost, resolve);
        server.on("error", reject);
      });
      log(`browser service listening on ${listenHost}:${listenPort}`);
      return server;
    },
    async close() {
      await shutdown("closing");
      if (server) await new Promise((resolve) => server.close(resolve));
      server = null;
    },
  };
}
