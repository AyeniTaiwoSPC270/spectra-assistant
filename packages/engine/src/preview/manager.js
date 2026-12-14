import { spawn, spawnSync } from "node:child_process";
import http from "node:http";
import net from "node:net";
import { childEnvironment } from "../shell.js";
import { detectPreview } from "./detect.js";
import { startStaticServer } from "./staticServer.js";

const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;?]*[A-Za-z]`, "g");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The last `maxLines` lines of output, colour codes removed, long lines cut. Each stream gets its own writer so half lines join. */
export function createLog({ maxLines = 200, maxLineChars = 500 } = {}) {
  let lines = [];
  const add = (line) => {
    lines.push(line.replace(ANSI, "").slice(0, maxLineChars));
    if (lines.length > maxLines) lines = lines.slice(-maxLines);
  };
  return {
    writer() {
      let pending = "";
      return (chunk) => {
        pending += String(chunk);
        const parts = pending.split(/\r?\n/);
        pending = parts.pop();
        parts.forEach(add);
        if (pending.length > maxLineChars) {
          add(pending);
          pending = "";
        }
      };
    },
    tail: (count = maxLines) => lines.slice(-count),
    clear() {
      lines = [];
    },
  };
}

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

/** Any HTTP answer counts as the page being up; no answer in time is null. */
function httpProbe(port, timeoutMs = 1500) {
  return new Promise((resolve) => {
    const req = http.get({ host: "127.0.0.1", port, path: "/", timeout: timeoutMs }, (res) => {
      res.resume();
      resolve(res.statusCode);
    });
    req.on("timeout", () => {
      req.destroy();
      resolve(null);
    });
    req.on("error", () => resolve(null));
  });
}

/** Kill the process and everything it started. Synchronous, so it also works inside an exit handler. */
function killTree(child, platform = process.platform) {
  if (!child?.pid) return;
  try {
    if (platform === "win32") spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
    else process.kill(-child.pid, "SIGKILL");
  } catch {
    try {
      child.kill("SIGKILL");
    } catch {
      // Already gone.
    }
  }
}

export function createPreviewManager({
  root, onState = () => {}, spawnImpl = spawn, probe = httpProbe, pickPort = freePort, startStatic = startStaticServer,
  kill = (child) => killTree(child, process.platform), platform = process.platform, readyTimeoutMs = 30_000, graceMs = 10_000, pollMs = 250,
}) {
  const log = createLog();
  let current = null;
  let snap = { state: "idle", url: null, kind: null, reason: "" };

  const set = (state, patch = {}) => {
    snap = { ...snap, ...patch, state };
    onState({ ...snap });
  };

  // A preview left running when this process ends would hold its port until reboot.
  const onExit = () => teardown();

  function teardown() {
    const mine = current;
    current = null;
    process.removeListener("exit", onExit);
    if (!mine) return;
    clearTimeout(mine.graceTimer);
    if (mine.child) kill(mine.child);
    mine.staticServer?.close();
  }

  function stop() {
    if (!current) return { ok: true };
    teardown();
    set("stopped", { url: null, reason: "" });
    return { ok: true };
  }

  function fail(code, message, extra = {}) {
    set("failed", { reason: message, url: extra.url ?? null });
    return { ok: false, code, message, ...extra };
  }

  async function start() {
    teardown(); // a second start is a restart; no "stopped" event, the next state replaces it
    log.clear();
    const port = await pickPort();
    const plan = detectPreview(root, port);
    if (!plan.ok) return fail(plan.code, plan.message);
    if (plan.needsInstall)
      return fail("DEPS_MISSING", "The project's dependencies are not installed. Run the install command (for example `npm install`) first, then start the preview again.");

    const url = `http://127.0.0.1:${port}`;
    const mine = { kind: plan.kind, port, url, child: null, staticServer: null, exited: false, exitInfo: "", graceTimer: null };
    current = mine;
    process.once("exit", onExit);
    set("starting", { url, kind: plan.kind, reason: "" });

    try {
      if (plan.kind === "static") {
        mine.staticServer = await startStatic({ root, port });
      } else {
        const env = { ...childEnvironment(process.env), ...plan.env };
        const win = platform === "win32";
        // On Windows npm is a .cmd file and needs the shell; every token here is a constant or a number, so one fixed string is safe.
        const child = win
          ? spawnImpl(["npm", ...plan.args].join(" "), { cwd: root, env, shell: true, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] })
          : spawnImpl("npm", plan.args, { cwd: root, env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
        mine.child = child;
        child.stdout?.on("data", log.writer());
        child.stderr?.on("data", log.writer());
        child.on("error", (error) => {
          mine.exited = true;
          mine.exitInfo = `could not start (${error.message})`;
        });
        child.on("exit", (code, signal) => {
          mine.exited = true;
          mine.exitInfo = `exited with ${code === null || code === undefined ? `signal ${signal}` : `code ${code}`}`;
          if (current === mine) {
            kill(child); // anything it left behind
            if (snap.state === "ready") set("failed", { reason: `The preview process ${mine.exitInfo}.` });
          }
        });
      }
    } catch (error) {
      teardown();
      return fail("START_FAILED", `Could not start the preview: ${error?.message ?? error}`, { url, kind: plan.kind, ready: false, log: log.tail(40) });
    }

    const cancelled = () => ({ ok: false, code: "CANCELLED", message: "The preview was stopped or restarted while it was starting.", ready: false, log: log.tail(40) });
    const deadline = Date.now() + readyTimeoutMs;
    while (Date.now() < deadline) {
      if (current !== mine) return cancelled();
      if (mine.exited) break;
      if ((await probe(port)) !== null) {
        if (current !== mine) return cancelled();
        set("ready", { reason: "" });
        return { ok: true, url, kind: plan.kind, ready: true, log: log.tail(40) };
      }
      await sleep(pollMs);
    }
    if (current !== mine) return cancelled();

    const message = mine.exited
      ? `The preview process ${mine.exitInfo} before anything answered. Read the log.`
      : `Nothing answered at ${url} within ${Math.round(readyTimeoutMs / 1000)} seconds. Read the log.`;
    const result = fail("NOT_READY", message, { url, kind: plan.kind, ready: false, log: log.tail(40) });
    if (mine.exited) teardown();
    else {
      // Left up a little longer in case it was only slow, then stopped so a failed start leaves nothing running.
      mine.graceTimer = setTimeout(() => {
        if (current === mine) stop();
      }, graceMs);
      mine.graceTimer.unref?.();
    }
    return result;
  }

  async function status() {
    const mine = current;
    const running = Boolean(mine && !mine.exited);
    return {
      // Looking worked even when nothing is running; the loop logs a result without ok:true as a failure.
      ok: true,
      running,
      ready: snap.state === "ready" && running,
      url: mine?.url ?? null,
      httpStatus: running ? await probe(mine.port) : null,
      state: snap.state,
      reason: snap.reason,
      log: log.tail(40),
    };
  }

  return { start, status, stop, snapshot: () => ({ ...snap }), logTail: (count = 200) => log.tail(count) };
}
