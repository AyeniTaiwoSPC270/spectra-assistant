import { timingSafeEqual } from "node:crypto";
import http from "node:http";
import { createDeviceSessions, judgeDeviceStep } from "../lib/spectra/deviceSession.js";
import { containsCardNumber } from "./luhn.js";
import { foregroundBlocked } from "./windows.js";

/**
 * The part of the PC helper that decides things, with no Windows in it so it can be tested anywhere.
 * It listens only where it is told to, answers only a caller with the token, does nothing until the owner
 * has started a session, applies the same no-go rules as the phone, shows an indicator while a session is
 * on, and closes the session itself when it has been idle. What was typed is never kept.
 */

const RISKY = new Set(["send", "delete", "install", "uninstall", "change_settings", "grant_permission"]);
const NEVER = new Set(["pay", "enter_password", "transfer_money"]);
const MAX_BODY = 16 * 1024;
const TOUCHES_FRONT = new Set(["type", "key", "click", "double_click", "right_click", "drag", "scroll"]);
const NEEDS_POINT = new Set(["click", "double_click", "right_click", "drag"]);
// Executor functions the helper itself calls; a step can never name them.
const NOT_STEPS = new Set(["foreground", "screenshot", "idleMs", "killAll"]);

/**
 * The title of the window in front, tried at most twice: a PowerShell call that is slow or hung (a cold start, a
 * PC short of memory while a browser loads) must not end a whole task. When both tries fail, only a fixed reason
 * ("timed_out" or "failed") comes back; the exception text can hold contents and stays on the PC.
 */
export async function readForeground(exec) {
  let why = "failed";
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      return { title: String(await exec.foreground()) };
    } catch (error) {
      why = /timed out/i.test(String(error?.message)) ? "timed_out" : "failed";
    }
  }
  return { why };
}

function sameToken(given, expected) {
  const a = Buffer.from(String(given || ""));
  const b = Buffer.from(String(expected || ""));
  return a.length === b.length && a.length > 0 && timingSafeEqual(a, b);
}

/** True when the window in front is a shell, a password manager, a bank or the like: nothing may touch or look at it. */
export function windowBlocked(title) {
  return foregroundBlocked(title, (text) => judgeDeviceStep({ kind: "check", app: text }).verdict === "never");
}

export function createPcHelper({
  token,
  exec = {},
  indicator = { show() {}, hide() {} },
  now = Date.now,
  idleMs = 15 * 60_000,
  log = () => {},
} = {}) {
  if (!token) throw new TypeError("The PC helper needs a token");
  const sessions = createDeviceSessions({ now });
  const known = new Set([...Object.keys(exec).filter((name) => !NOT_STEPS.has(name)), ...RISKY, ...NEVER]);
  let lastActivity = now();
  let server = null;
  let sweeper = null;

  const active = () => sessions.indicator("pc").active;
  const touch = () => {
    lastActivity = now();
  };

  function start() {
    const result = sessions.start("pc", { startedBy: "owner" });
    if (result.ok) {
      touch();
      indicator.show();
      log("session started");
    }
    return { ok: true };
  }

  function stop(reason = "asked") {
    // A step still running (a hung PowerShell) must not click or type after the session has ended.
    try {
      exec.killAll?.();
    } catch {
      // Nothing left to kill.
    }
    const result = sessions.stop("pc");
    if (result.ok) {
      indicator.hide();
      log(`session ended (${reason})`);
    }
    return { ok: true };
  }

  function sweep() {
    if (active() && now() - lastActivity > idleMs) stop("idle");
  }

  async function step(input) {
    if (!active()) return { ok: false, code: "SESSION_OFF" };
    touch();
    const request = {
      kind: String(input?.kind || ""),
      app: input?.app ? String(input.app).slice(0, 120) : undefined,
      field: input?.field ? String(input.field).slice(0, 120) : undefined,
      approved: input?.approved === true,
      risk: RISKY.has(String(input?.risk)) ? String(input.risk) : undefined,
    };
    if (!known.has(request.kind)) return { ok: false, code: "UNKNOWN_STEP" };
    // A card number is never typed, yes or no. The text is only checked, never kept or logged.
    if (request.kind === "type" && containsCardNumber(input?.text)) return { ok: false, code: "NEVER_ALLOWED", reason: "card_number" };
    // Number(null) is 0: a missing position must not become a click in the corner.
    if (NEEDS_POINT.has(request.kind) && !(Number.isFinite(input?.x) && Number.isFinite(input?.y))) return { ok: false, code: "STEP_FAILED" };
    if (request.kind === "drag" && !(Number.isFinite(input?.x2) && Number.isFinite(input?.y2))) return { ok: false, code: "STEP_FAILED" };
    // Input goes to whatever window is in front, so a shell, a password manager or a bank in front stops it.
    if (TOUCHES_FRONT.has(request.kind) && typeof exec.foreground === "function") {
      const front = await readForeground(exec);
      if (front.why) return { ok: false, code: "FOREGROUND_UNKNOWN", why: front.why };
      if (windowBlocked(front.title)) return { ok: false, code: "FOREGROUND_BLOCKED" };
    }
    // The gate sees only the kind, the app and the field name, never what is typed.
    const verdict = sessions.attempt("pc", { ...request, kind: request.risk ?? request.kind });
    if (!verdict.ok) return { ok: false, code: verdict.code, reason: verdict.reason };
    const run = exec[request.kind];
    if (!run) return { ok: false, code: "UNKNOWN_STEP" };
    try {
      await run({ ...request, text: input?.text === undefined ? undefined : String(input.text).slice(0, 2000), x: Number(input?.x), y: Number(input?.y), x2: Number(input?.x2), y2: Number(input?.y2) });
      return { ok: true };
    } catch (error) {
      // An exception message can hold paths and contents; it never leaves the PC. Only a program that is not on
      // the list is named, as a fixed code, so she can say so instead of "that did not work".
      return { ok: false, code: error?.code === "APP_NOT_ALLOWED" ? "APP_NOT_ALLOWED" : "STEP_FAILED" };
    }
  }

  function readBody(req) {
    return new Promise((resolve, reject) => {
      let size = 0;
      const chunks = [];
      req.on("data", (chunk) => {
        size += chunk.length;
        if (size > MAX_BODY) {
          reject(new Error("too large"));
          req.destroy();
        } else chunks.push(chunk);
      });
      req.on("end", () => {
        try {
          resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {});
        } catch {
          reject(new Error("bad json"));
        }
      });
      req.on("error", reject);
    });
  }

  const send = (res, status, body) => {
    res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
    res.end(JSON.stringify(body));
  };

  const handler = async (req, res) => {
    if (req.method === "GET" && req.url === "/health") return send(res, 200, { ok: true, active: active() });
    if (req.method !== "POST") return send(res, 404, { ok: false, code: "NOT_FOUND" });
    if (!sameToken(req.headers["x-spectra-pc-token"], token)) return send(res, 401, { ok: false, code: "UNAUTHORIZED" });
    let body;
    try {
      body = await readBody(req);
    } catch {
      return send(res, 400, { ok: false, code: "BAD_REQUEST" });
    }
    if (req.url === "/session") {
      if (body.action === "start") return send(res, 200, start());
      if (body.action === "stop") return send(res, 200, stop("asked"));
      return send(res, 400, { ok: false, code: "BAD_REQUEST" });
    }
    if (req.url === "/step") return send(res, 200, await step(body));
    return send(res, 404, { ok: false, code: "NOT_FOUND" });
  };

  return {
    start,
    stop,
    sweep,
    touch,
    step,
    active,
    sessions,
    audit: () => sessions.audit(),
    async listen(port = 3997, host = "127.0.0.1") {
      server = http.createServer((req, res) => void handler(req, res));
      await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(port, host, resolve);
      });
      sweeper = setInterval(sweep, 30_000);
      sweeper.unref?.();
      return server;
    },
    async close() {
      if (sweeper) clearInterval(sweeper);
      if (active()) stop("closing");
      if (server) await new Promise((resolve) => server.close(resolve));
      server = null;
    },
  };
}
