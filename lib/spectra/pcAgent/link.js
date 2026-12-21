import { timingSafeEqual } from "node:crypto";
import { once } from "node:events";
import { WebSocketServer } from "ws";

/**
 * The server's end of the line to the PC helper. The helper dials in and proves it holds the token; after
 * that the server sends numbered jobs and waits for the matching reply. A request never throws: nobody
 * connected, a closed socket and a silent PC each come back as a code the loop can say in words.
 */

const MISSED_PINGS_TO_DROP = 4;
const MAX_PAYLOAD = 8 * 1024 * 1024;

function sameToken(given, expected) {
  const a = Buffer.from(String(given || ""));
  const b = Buffer.from(String(expected || ""));
  return a.length === b.length && a.length > 0 && timingSafeEqual(a, b);
}

export function createPcLink({ token, port, host = "127.0.0.1", now = Date.now, defaultTimeoutMs = 20_000, helloMs = 5_000, heartbeatMs = 15_000, log = () => {} }) {
  if (!token) throw new TypeError("The PC link needs a token");
  let wss = null;
  let conn = null;
  let lastSeenAt = null;
  let counter = 0;
  let heartbeat = null;
  const pending = new Map();
  const waiters = [];

  const settleAll = (code) => {
    for (const [id, entry] of pending) {
      clearTimeout(entry.timer);
      entry.resolve({ ok: false, code });
      pending.delete(id);
    }
  };

  function wire() {
    wss.on("connection", (socket) => {
      let authed = false;
      const timer = setTimeout(() => {
        if (!authed) socket.close(4001, "no hello");
      }, helloMs);
      socket.on("pong", () => {
        socket.isAlive = true;
      });
      socket.on("message", (data) => {
        let message;
        try {
          message = JSON.parse(String(data));
        } catch {
          return;
        }
        if (!authed) {
          if (message?.type === "hello" && sameToken(message.token, token)) {
            authed = true;
            clearTimeout(timer);
            if (conn && conn !== socket) {
              // Jobs sent on the old line will never be answered: they are offline, not slow.
              settleAll("PC_OFFLINE");
              conn.close(4000, "replaced");
            }
            conn = socket;
            socket.isAlive = true;
            socket.missed = 0;
            lastSeenAt = now();
            for (const wake of waiters.splice(0)) wake(true);
            socket.send(JSON.stringify({ type: "welcome" }));
            log("PC helper linked");
          } else socket.close(4003, "bad hello");
          return;
        }
        lastSeenAt = now();
        const entry = message?.id === undefined ? null : pending.get(String(message.id));
        if (entry) {
          clearTimeout(entry.timer);
          pending.delete(String(message.id));
          entry.resolve(message);
        }
      });
      socket.on("close", () => {
        clearTimeout(timer);
        if (conn === socket) {
          conn = null;
          lastSeenAt = now();
          settleAll("PC_OFFLINE");
          log("PC helper left");
        }
      });
      socket.on("error", () => {});
    });
  }

  return {
    async listen() {
      wss = new WebSocketServer({ port, host, maxPayload: MAX_PAYLOAD });
      wire();
      try {
        await once(wss, "listening");
      } catch (error) {
        // A port in use: leave nothing half-built behind.
        const failed = wss;
        wss = null;
        await new Promise((resolve) => failed.close(() => resolve()));
        throw error;
      }
      // A server error after listening is logged, never a crash of the whole of Spectra.
      wss.on("error", (error) => log(`PC link error (${error?.code || "error"})`));
      // A PC short of memory can leave the helper unresponsive for many seconds while Windows pages it back in, so the
      // line is only judged dead after several missed pings in a row (about a minute), not the first.
      heartbeat = setInterval(() => {
        if (!conn) return;
        if (conn.isAlive === false) {
          conn.missed = (conn.missed ?? 0) + 1;
          if (conn.missed >= MISSED_PINGS_TO_DROP) return conn.terminate();
        } else conn.missed = 0;
        conn.isAlive = false;
        conn.ping();
      }, heartbeatMs);
      heartbeat.unref?.();
      return wss.address().port;
    },

    async close() {
      if (heartbeat) clearInterval(heartbeat);
      settleAll("PC_OFFLINE");
      if (wss) {
        for (const client of wss.clients) client.terminate();
        await new Promise((resolve) => wss.close(resolve));
      }
      wss = null;
      conn = null;
    },

    request(type, payload = {}, timeoutMs = defaultTimeoutMs) {
      if (!conn) return Promise.resolve({ ok: false, code: "PC_OFFLINE" });
      counter += 1;
      const id = String(counter);
      return new Promise((resolve) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          resolve({ ok: false, code: "PC_TIMEOUT" });
        }, timeoutMs);
        pending.set(id, { resolve, timer });
        try {
          conn.send(JSON.stringify({ ...payload, id, type }));
        } catch {
          clearTimeout(timer);
          pending.delete(id);
          resolve({ ok: false, code: "PC_OFFLINE" });
        }
      });
    },

    status: () => ({ connected: Boolean(conn), lastSeenAt }),

    /** Resolves true as soon as a helper is connected, or false after ms: a dropped line usually comes back within seconds. */
    waitForConnection(ms = 15_000) {
      if (conn) return Promise.resolve(true);
      return new Promise((resolve) => {
        const timer = setTimeout(() => {
          const at = waiters.indexOf(wake);
          if (at >= 0) waiters.splice(at, 1);
          resolve(false);
        }, ms);
        const wake = (value) => (clearTimeout(timer), resolve(value));
        waiters.push(wake);
      });
    },
  };
}
