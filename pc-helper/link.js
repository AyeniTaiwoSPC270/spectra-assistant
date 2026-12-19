import os from "node:os";

/**
 * The PC helper's line out to the server. It dials the server, so the PC opens no port for this. It
 * answers numbered jobs: turn the session on or off, send a screenshot, run one step through the helper's
 * own gate. Before each step it checks whether the owner used the PC since the last one and, if so, refuses
 * with USER_INPUT so she pauses instead of fighting over the mouse.
 */
export function createPcLinkClient({ url, token, helper, exec = {}, host = os.hostname(), now = Date.now, WebSocketImpl = globalThis.WebSocket, minMs = 1000, maxMs = 30_000, touchMs = 1500, log = () => {} }) {
  let socket = null;
  let timer = null;
  let stopped = false;
  let delay = minMs;
  let baseline = null;

  const inputAt = async () => {
    if (typeof exec.idleMs !== "function") return null;
    try {
      return now() - Number(await exec.idleMs());
    } catch {
      return null;
    }
  };
  const reply = (id, body) => {
    try {
      socket?.send(JSON.stringify({ id, ...body }));
    } catch {
      // The server times the job out.
    }
  };

  async function handle(message) {
    const { id, type } = message;
    if (type === "welcome") {
      delay = minMs;
      log("linked to the server");
      return;
    }
    if (type === "session") {
      if (message.action === "start") {
        helper.start();
        baseline = await inputAt();
      } else helper.stop("asked");
      return reply(id, { ok: true });
    }
    if (type === "abort") {
      helper.stop("abort");
      return reply(id, { ok: true });
    }
    if (!helper.active()) return reply(id, { ok: false, code: "SESSION_OFF" });
    helper.touch();
    if (type === "look") {
      try {
        const shot = await exec.screenshot();
        let window = "";
        try {
          window = String(await exec.foreground()).slice(0, 200);
        } catch {
          // An unknown window is reported as empty; the server's rules treat that as nothing special.
        }
        return reply(id, { ok: true, ...shot, window });
      } catch {
        return reply(id, { ok: false, code: "STEP_FAILED" });
      }
    }
    if (type === "act") {
      const current = await inputAt();
      if (current !== null && baseline !== null && current - baseline > touchMs) {
        baseline = current;
        return reply(id, { ok: false, code: "USER_INPUT" });
      }
      const result = await helper.step({ kind: message.kind, app: message.app, field: message.field, text: message.text, x: message.x, y: message.y, approved: message.approved === true, risk: message.risk });
      baseline = await inputAt();
      return reply(id, result);
    }
    return reply(id, { ok: false, code: "UNKNOWN_STEP" });
  }

  function connect() {
    if (stopped) return;
    const ws = new WebSocketImpl(url);
    socket = ws;
    ws.addEventListener("open", () => ws.send(JSON.stringify({ type: "hello", token, host })));
    ws.addEventListener("message", (event) => {
      let message;
      try {
        message = JSON.parse(String(event.data));
      } catch {
        return;
      }
      handle(message).catch(() => reply(message.id, { ok: false, code: "STEP_FAILED" }));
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
