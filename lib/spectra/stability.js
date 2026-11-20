/**
 * The WhatsApp socket dies on a schedule nobody can see from outside: every fifty minutes
 * the stream is closed with status 500 "Stream Errored (ack)", which is what the server
 * says when the client has not acknowledged something in time. A blocked event loop is the
 * usual reason, and it leaves no trace in the logs — so it is measured instead of guessed at.
 *
 * A timer that fires late is proof the process was too busy to run it. Both helpers here
 * are deliberately dumb: they report, they never pretend to fix anything.
 */

export function createLagMonitor({
  intervalMs = 2000,
  thresholdMs = 1500,
  onStall = () => {},
  now = Date.now,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
} = {}) {
  let timer = null;
  let last = null;
  let running = false;

  function tick() {
    if (!running) return;
    const at = Number(now());
    if (last !== null) {
      // How much later than asked this timer actually ran.
      const late = at - last - intervalMs;
      if (late >= thresholdMs) {
        try {
          onStall({ lateMs: late, at });
        } catch {
          // A reporter must never become the problem it reports.
        }
      }
    }
    last = at;
    timer = setTimer(tick, intervalMs);
    timer?.unref?.();
  }

  return {
    start() {
      if (running) return;
      running = true;
      last = Number(now());
      timer = setTimer(tick, intervalMs);
      timer?.unref?.();
    },
    stop() {
      running = false;
      if (timer) clearTimer(timer);
      timer = null;
      last = null;
    },
    get running() {
      return running;
    },
  };
}

/** Keeps the last hour of drops, so "it keeps dropping" becomes a number. */
export function createDropLog({ windowMs = 60 * 60_000, now = Date.now } = {}) {
  const drops = [];
  return {
    record(entry = {}) {
      const at = Number(now());
      drops.push({ at, ...entry });
      while (drops.length && at - drops[0].at > windowMs) drops.shift();
      return drops.length;
    },
    get count() {
      const at = Number(now());
      while (drops.length && at - drops[0].at > windowMs) drops.shift();
      return drops.length;
    },
    last() {
      return drops[drops.length - 1] || null;
    },
  };
}

/** "3h 12m" — the only useful form of an uptime in a log line. */
export function formatUptime(ms) {
  const minutes = Math.max(0, Math.round(Number(ms) / 60_000));
  if (minutes < 1) return "under a minute";
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return hours ? `${hours}h ${rest}m` : `${rest}m`;
}
