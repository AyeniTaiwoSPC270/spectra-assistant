import { spawn } from "node:child_process";
import { randomInt } from "node:crypto";
import { existsSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import express from "express";

// No 0, O, 1, I or L, so it can be read off a screen and typed. A VNC password holds eight characters at most.
const PASSWORD_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
function makePassword() {
  return Array.from({ length: 8 }, () => PASSWORD_ALPHABET[randomInt(PASSWORD_ALPHABET.length)]).join("");
}

/**
 * The visible half of computer use. A virtual screen, a viewer for it, and nothing else:
 * when he needs to sign in somewhere, this is the window he types into, and when he is
 * done it stops. Her invisible browser lane is untouched while this is off, because one
 * core is not enough for a screen nobody is looking at.
 */

const DISPLAY = process.env.SPECTRA_DESKTOP_DISPLAY || ":99";
const SCREEN = process.env.SPECTRA_DESKTOP_SCREEN || "1280x900x24";
const IDLE_MS = Number(process.env.SPECTRA_DESKTOP_IDLE_MS) || 20 * 60_000;

export function createDesktopService({
  token,
  log = () => {},
  display = DISPLAY,
  screen = SCREEN,
  idleMs = IDLE_MS,
  spawnProcess = spawn,
  browserUrl = process.env.SPECTRA_BROWSER_URL || "http://127.0.0.1:3999",
  browserToken = process.env.SPECTRA_BROWSER_TOKEN || "",
  exists = existsSync,
  // Where the session password is kept while the viewer is open: a file only this user can read.
  writeSecret = (file, text) => writeFileSync(file, text, { mode: 0o600 }),
  removeSecret = (file) => rmSync(file, { force: true }),
  passwordFile = path.join(os.tmpdir(), `spectra-vnc-${process.pid}.pw`),
} = {}) {
  const app = express();
  app.use(express.json({ limit: "32kb" }));

  const children = [];
  let startedAt = null;
  let idleTimer = null;
  let starting = null;
  // The viewer's password for this session. It exists only while the screen is open.
  let password = null;

  function run(command, args) {
    const child = spawnProcess(command, args, { stdio: ["ignore", "ignore", "pipe"] });
    child.on("error", (error) => log(`${command} failed: ${error.message}`));
    child.stderr?.on("data", (chunk) => log(`${command}: ${String(chunk).trim().slice(0, 300)}`));
    children.push(child);
    return child;
  }

  async function waitFor(predicate, ms = 8000) {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
      if (predicate()) return true;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    return false;
  }

  function running() {
    return children.length > 0 && children.every((child) => child.exitCode === null);
  }

  function touchIdle() {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      log("desktop idle, closing it");
      void stop("idle");
    }, idleMs);
    idleTimer.unref?.();
  }

  async function askBrowser(show) {
    if (!browserToken) return { ok: false, code: "NO_BROWSER_TOKEN" };
    try {
      const response = await fetch(`${browserUrl}/desktop`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-spectra-browser-token": browserToken },
        body: JSON.stringify({ show }),
      });
      return await response.json();
    } catch (error) {
      return { ok: false, code: "BROWSER_UNREACHABLE", message: error.message };
    }
  }

  async function start() {
    if (running()) {
      touchIdle();
      return { ok: true, alreadyRunning: true, url: viewerUrl(), display, password };
    }
    if (starting) return starting;
    starting = (async () => {
      // Xvfb first: a viewer of a screen that does not exist is a black rectangle.
      run("Xvfb", [display, "-screen", "0", screen, "-nolisten", "tcp"]);
      const socket = `/tmp/.X11-unix/X${display.replace(":", "")}`;
      const up = await waitFor(() => exists(socket), 8000);
      if (!up) {
        await stop("xvfb never came up");
        return { ok: false, code: "XVFB_FAILED", message: "The virtual screen did not start." };
      }
      // A new password every time the screen opens. It goes in a file only this user can read, never on the
      // command line, where any process on the machine could see it.
      password = makePassword();
      writeSecret(passwordFile, `${password}\n`);
      run("x11vnc", ["-display", display, "-localhost", "-passwdfile", passwordFile, "-forever", "-shared", "-rfbport", "5900"]);
      // The web viewer still listens on loopback only, so the password is a second lock behind the private
      // network, not a replacement for it. A bare port on every interface would hand the desktop to anyone.
      run("websockify", ["--web=/usr/share/novnc", "127.0.0.1:6080", "127.0.0.1:5900"]);
      startedAt = Date.now();
      touchIdle();
      // The window she is already using becomes the window he can see, on the same profile.
      const shown = await askBrowser(true);
      log(`desktop started on ${display}${shown?.ok ? " with her browser visible" : " without her browser"}`);
      return { ok: true, url: viewerUrl(), display, password, browserShown: Boolean(shown?.ok) };
    })();
    try {
      return await starting;
    } finally {
      starting = null;
    }
  }

  async function stop(reason = "asked") {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = null;
    await askBrowser(false);
    for (const child of children.splice(0)) {
      try {
        child.kill("SIGTERM");
      } catch {
        // Already gone.
      }
    }
    startedAt = null;
    // The password dies with the session.
    password = null;
    try {
      removeSecret(passwordFile);
    } catch {
      // A leftover file is overwritten on the next start; nothing else reads it.
    }
    log(`desktop stopped (${reason})`);
    return { ok: true };
  }

  function viewerUrl() {
    // autoconnect and scale: he opens one link and sees the screen, no buttons in the way.
    const viewer = "vnc.html?autoconnect=1&resize=scale&reconnect=1";
    // A tunnelled or proxied address, when one exists, is the only kind he can open from
    // a phone; the loopback default is for the host itself and for SSH port forwards.
    const publicBase = String(process.env.SPECTRA_DESKTOP_PUBLIC_URL || "").trim();
    if (publicBase) {
      const trimmed = publicBase.replace(/\/$/, "");
      return trimmed.includes("vnc.html") ? trimmed : `${trimmed}/${viewer}`;
    }
    return `http://127.0.0.1:6080/${viewer}`;
  }

  app.use((req, res, next) => {
    if (req.path === "/health") return next();
    if (String(req.get("x-spectra-desktop-token") || "") !== String(token || ""))
      return res.status(401).json({ ok: false, code: "UNAUTHORIZED", message: "That token is not mine." });
    return next();
  });

  app.get("/health", (_req, res) => {
    res.json({ ok: true, running: running(), display, startedAt, url: running() ? viewerUrl() : null });
  });

  app.post("/start", async (_req, res) => {
    res.json(await start());
  });

  app.post("/stop", async (_req, res) => {
    res.json(await stop("asked"));
  });

  app.get("/url", (_req, res) => {
    // Behind the service token, unlike /health: only the caller who may open the screen is told its password.
    res.json({ ok: true, running: running(), url: running() ? viewerUrl() : null, display, password: running() ? password : null });
  });

  let server = null;

  return {
    app,
    start,
    stop,
    running,
    viewerUrl,
    async listen(port = 3998, host = "127.0.0.1") {
      await new Promise((resolve, reject) => {
        server = app.listen(port, host, resolve);
        server.on("error", reject);
      });
      log(`desktop service listening on ${host}:${port}`);
      return server;
    },
    async close() {
      await stop("closing");
      if (server) await new Promise((resolve) => server.close(resolve));
      server = null;
    },
  };
}
