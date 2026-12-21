import os from "node:os";
import { readForeground, windowBlocked } from "./helper.js";

/**
 * The PC helper's line out to the server. It dials the server, so the PC opens no port for this. It
 * answers numbered jobs: turn the session on or off, send a screenshot, run one step through the helper's
 * own gate. Before each step it checks whether the owner used the PC since the last one and, if so, refuses
 * with USER_INPUT so she pauses instead of fighting over the mouse.
 */
export function createPcLinkClient({ url, token, helper, exec = {}, host = os.hostname(), now = Date.now, WebSocketImpl = globalThis.WebSocket, minMs = 1000, maxMs = 30_000, touchMs = 1500, inputSettleMs = 150, ocr = null, log = () => {} }) {
  let socket = null;
  let timer = null;
  let stopped = false;
  let delay = minMs;
  let baseline = null;

  // The first PowerShell calls on a cold PC take 7-14 s. Doing the three kinds once, right after the link
  // is up, means her first real look is not the slow one. Nothing here is sent or kept; every result and
  // error is ignored, and it runs one call at a time without holding up any job.
  let warmedUp = false;
  const warmUp = () => {
    if (warmedUp) return;
    warmedUp = true;
    (async () => {
      // A blocked or unreadable front window gets no warm-up picture, the same rule as a look.
      let pictureOk = true;
      for (const name of ["foreground", "screenshot", "idleMs"]) {
        if (name === "screenshot" && !pictureOk) continue;
        try {
          const result = await exec[name]?.();
          if (name === "foreground" && windowBlocked(String(result ?? "").slice(0, 200))) pictureOk = false;
        } catch {
          if (name === "foreground") pictureOk = false;
        }
      }
    })().catch(() => {});
  };

  const inputAt = async () => {
    if (typeof exec.idleMs !== "function") return null;
    try {
      // Read the idle time FIRST and the clock after: the PowerShell call takes anywhere from 1 to 14 s, and the idle
      // value it returns is measured when it finishes, so the clock must be read then too, not before the call.
      const idle = Number(await exec.idleMs());
      return now() - idle;
    } catch {
      return null;
    }
  };
  // A result goes back only on the line its job arrived on; if that line dropped, the server has given up on it.
  const reply = (ws, id, body) => {
    if (ws !== socket || ws.readyState !== 1) return;
    try {
      ws.send(JSON.stringify({ id, ...body }));
    } catch {
      // The server times the job out.
    }
  };

  async function handle(ws, message) {
    const { id, type } = message;
    if (type === "welcome") {
      delay = minMs;
      log("linked to the server");
      warmUp();
      return;
    }
    if (type === "session") {
      if (message.action === "start") {
        helper.start();
        baseline = await inputAt();
      } else helper.stop("asked");
      return reply(ws, id, { ok: true });
    }
    if (type === "abort") {
      helper.stop("abort");
      return reply(ws, id, { ok: true });
    }
    if (!helper.active()) return reply(ws, id, { ok: false, code: "SESSION_OFF" });
    helper.touch();
    if (type === "look") {
      // Read the window first: a shell, a password manager or a bank in front means no picture is taken at all.
      const front = await readForeground(exec);
      if (front.why) return reply(ws, id, { ok: false, code: "FOREGROUND_UNKNOWN", why: front.why });
      const window = front.title.slice(0, 200);
      if (windowBlocked(window)) return reply(ws, id, { ok: false, code: "FOREGROUND_BLOCKED" });
      // The server always looks before it acts, so his input up to now is forgiven (he may have typed his yes
      // on this PC). Input between this look and the act, while the model thinks, is still caught.
      baseline = await inputAt();
      try {
        const shot = await exec.screenshot();
        return reply(ws, id, { ok: true, ...shot, window });
      } catch (error) {
        // A coarse, fixed reason only: the exception text can hold paths and contents and stays on the PC.
        return reply(ws, id, { ok: false, code: "STEP_FAILED", why: /timed out/i.test(String(error?.message)) ? "timed_out" : "capture_failed" });
      }
    }
    if (type === "find_text") {
      // The same rule as a look: a blocked or unreadable front window means the screen is not read at all.
      const front = await readForeground(exec);
      if (front.why) return reply(ws, id, { ok: false, code: "FOREGROUND_UNKNOWN", why: front.why });
      if (windowBlocked(front.title.slice(0, 200))) return reply(ws, id, { ok: false, code: "FOREGROUND_BLOCKED" });
      if (typeof ocr?.findText !== "function") return reply(ws, id, { ok: false, code: "OCR_UNAVAILABLE" });
      const phrase = String(message.text ?? "").slice(0, 80);
      if (!phrase.trim()) return reply(ws, id, { ok: false, code: "STEP_FAILED" });
      try {
        const shot = await exec.screenshot();
        const matches = await ocr.findText(shot, phrase);
        // Only where the phrase is, and the screen's size to place it on: never the text that was read.
        return reply(ws, id, { ok: true, matches, screen: shot.screen });
      } catch {
        return reply(ws, id, { ok: false, code: "OCR_UNAVAILABLE" });
      }
    }
    if (type === "act") {
      const current = await inputAt();
      if (current !== null && baseline !== null && current - baseline > touchMs) {
        const gapMs = Math.round(current - baseline);
        baseline = current;
        return reply(ws, id, { ok: false, code: "USER_INPUT", gapMs });
      }
      const result = await helper.step({ kind: message.kind, app: message.app, field: message.field, text: message.text, x: message.x, y: message.y, x2: message.x2, y2: message.y2, approved: message.approved === true, risk: message.risk });
      reply(ws, id, result);
      // Windows records this step's own synthetic input a moment late. With a fast native layer an immediate read
      // would still see the old value, and the late bump would then look like the owner touching the PC. So the
      // reference is retaken after a short settle (and the next look retakes it anyway).
      const settle = setTimeout(() => {
        inputAt().then((value) => {
          if (value !== null) baseline = value;
        }, () => {});
      }, inputSettleMs);
      settle.unref?.();
      return;
    }
    return reply(ws, id, { ok: false, code: "UNKNOWN_STEP" });
  }

  function connect() {
    if (stopped) return;
    let ws;
    try {
      ws = new WebSocketImpl(url);
    } catch {
      // A bad address will not get better by dialling it again.
      stopped = true;
      log(`could not dial ${url}: check SPECTRA_PC_LINK_URL (for example ws://100.x.y.z:3996)`);
      return;
    }
    socket = ws;
    ws.addEventListener("open", () => ws.send(JSON.stringify({ type: "hello", token, host })));
    ws.addEventListener("message", (event) => {
      let message;
      try {
        message = JSON.parse(String(event.data));
      } catch {
        return;
      }
      handle(ws, message).catch(() => reply(ws, message.id, { ok: false, code: "STEP_FAILED" }));
    });
    ws.addEventListener("close", () => {
      if (socket === ws) socket = null;
      if (stopped) return;
      timer = setTimeout(connect, delay);
      timer.unref?.();
      delay = Math.min(maxMs, delay * 2);
    });
    ws.addEventListener("error", () => {});
  }

  return {
    start() {
      stopped = false;
      connect();
    },
    stop() {
      stopped = true;
      clearTimeout(timer);
      try {
        socket?.close();
      } catch {
        // Already closed.
      }
    },
  };
}
