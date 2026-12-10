import { readFile, readdir, rm } from "node:fs/promises";
import path from "node:path";
import { createRoutine } from "../routines.js";
import { eventsToSteps } from "../teach.js";

/**
 * The phone's window on her computer: a still of her browser, a way to take the screen over to sign
 * in somewhere, and a way to hand it back. Signing in happens in her real browser through the
 * desktop viewer, so she never sees a password and the app never collects one.
 *
 * A still is only taken when her browser is already running, so looking can never start the most
 * expensive guest on the machine. Each fresh still is read into memory and its file removed, so a
 * phone watching every few seconds leaves nothing behind.
 */

const FRESH_MS = 2000;
const SHOT = /^shot-(\d+)\.jpg$/;
const LOOPBACK = new Set(["127.0.0.1", "localhost", "::1", "[::1]", "0.0.0.0"]);

/** Whether a viewer address can be opened from a phone: a loopback address only works on the server. */
export function reachable(url) {
  try {
    return !LOOPBACK.has(new URL(String(url)).hostname.toLowerCase());
  } catch {
    return false;
  }
}

const insideFolder = (folder, file) => {
  const inside = path.relative(folder, path.resolve(String(file)));
  return Boolean(inside) && !inside.startsWith("..") && !path.isAbsolute(inside);
};

/**
 * Teaching her a routine: the browser service records what the owner does, and stopping turns it into a
 * routine that is only ever *pending*. He approves it from Routines; the recording never schedules or
 * runs anything, and nothing he kept to himself (passwords, codes, card details) is in it.
 */
export function createTeacher({ browser, db, now = Date.now } = {}) {
  return {
    async start() {
      await browser.teachStart();
      return { ok: true };
    },
    async stop({ name } = {}) {
      const recorded = await browser.teachStop();
      const { steps, truncated } = eventsToSteps(recorded?.events ?? []);
      if (!steps.length) return { ok: false, code: "NOTHING_RECORDED", message: "I did not see anything I could write down. Try again and tap or type on the page." };
      const made = createRoutine(db, { name, steps, autonomy: "act_with_approval" }, Number(now()));
      if (!made.ok) return { ok: false, code: made.code, message: made.message };
      try {
        db.prepare("INSERT INTO audit_log(ts, actor, event, detail) VALUES (?, 'owner', 'teach_saved', ?)").run(Number(now()), JSON.stringify({ steps: steps.length }));
      } catch {
        // The routine row is the record that matters.
      }
      return { ok: true, routineId: made.id, steps: steps.length, truncated };
    },
    async state() {
      try {
        const state = await browser.teachState();
        return { active: Boolean(state?.active), steps: Number(state?.steps) || 0 };
      } catch {
        return { active: false, steps: 0 };
      }
    },
  };
}

export function createComputer({ browser, desktop, shotsDir, now = Date.now, teach = null } = {}) {
  let recent = null;

  async function newestStored() {
    try {
      const names = (await readdir(shotsDir)).map((name) => SHOT.exec(name)).filter(Boolean);
      if (!names.length) return null;
      const newest = names.reduce((best, match) => (Number(match[1]) > Number(best[1]) ? match : best));
      return { bytes: await readFile(path.join(shotsDir, newest[0])), at: Number(newest[1]) };
    } catch {
      return null;
    }
  }

  async function state() {
    const [running, status] = await Promise.all([
      Promise.resolve(browser?.running?.()).catch(() => false),
      Promise.resolve(desktop?.status?.()).catch(() => null),
    ]);
    const url = status?.running && status.url ? String(status.url) : null;
    return {
      browser: { running: Boolean(running) },
      desktop: { running: Boolean(status?.running), url, reachable: url ? reachable(url) : false },
      teaching: (await Promise.resolve(teach?.state?.()).catch(() => null)) ?? { active: false, steps: 0 },
    };
  }

  /** A still of her browser and how old it is, or null when there has never been one. */
  async function shot() {
    if (recent && Number(now()) - recent.at < FRESH_MS) return { bytes: recent.bytes, ageSeconds: 0 };
    const running = await Promise.resolve(browser?.running?.()).catch(() => false);
    if (running) {
      try {
        const taken = await browser.screenshot();
        if (taken?.path && insideFolder(shotsDir, taken.path)) {
          const bytes = await readFile(taken.path);
          await rm(taken.path, { force: true });
          recent = { bytes, at: Number(now()) };
          return { bytes, ageSeconds: 0 };
        }
      } catch {
        // Fall through to the last still on disk; a failed look is not a missing picture.
      }
    }
    const stored = await newestStored();
    return stored ? { bytes: stored.bytes, ageSeconds: Math.max(0, Math.round((Number(now()) - stored.at) / 1000)) } : null;
  }

  async function control() {
    if (!desktop?.enabled) return { ok: false, code: "DESKTOP_NOT_CONFIGURED", message: "I have no virtual desktop set up on this server." };
    const result = await desktop.execute("show_desktop", { reason: "signing in" });
    if (!result?.ok) return { ok: false, code: result?.code || "DESKTOP_FAILED", message: result?.message || "The screen did not open." };
    const plain = String(result.url || "");
    const open = reachable(plain);
    // The viewer is password-protected. The app's own viewer is the one place the password goes, in the
    // link it opens (noVNC reads it from the address); the polled state and the audit never carry it.
    const url = result.password ? `${plain}${plain.includes("?") ? "&" : "?"}password=${encodeURIComponent(result.password)}` : plain;
    return {
      ok: true,
      url,
      reachable: open,
      note: open
        ? "She can't see what you type here."
        : "Her screen is running on the server, but its address only works on the server itself. Set SPECTRA_DESKTOP_PUBLIC_URL to an address your phone can open (for example through Tailscale), then try again.",
    };
  }

  async function release() {
    if (!desktop?.enabled) return { ok: false, code: "DESKTOP_NOT_CONFIGURED", message: "I have no virtual desktop set up on this server." };
    await desktop.execute("hide_desktop", {});
    return { ok: true };
  }

  return {
    state,
    shot,
    control,
    release,
    teachStart: () => teach.start(),
    teachStop: (args) => teach.stop(args),
    canTeach: Boolean(teach),
  };
}
