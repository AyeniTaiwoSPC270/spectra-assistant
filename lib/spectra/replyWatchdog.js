/**
 * A turn that is still running must not look like a turn that never happened.
 * If the answer has not gone out after `afterMs`, one status line is sent; the
 * real reply still follows when it is ready. `cancel()` is called as soon as the
 * reply has been sent, so the status never arrives after the answer.
 *
 * Timers are injected: tests drive them without waiting.
 */
export function createReplyWatchdog({
  afterMs = 90_000,
  onLate,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
} = {}) {
  if (typeof onLate !== "function") throw new TypeError("A reply watchdog needs an onLate handler");
  let fired = false;
  let done = false;
  const handle = setTimer(() => {
    if (done || fired) return;
    fired = true;
    try {
      const result = onLate();
      if (result && typeof result.catch === "function") result.catch(() => {});
    } catch {
      // A status line that cannot be sent must not break the reply that follows.
    }
  }, Math.max(0, Number(afterMs) || 0));
  if (typeof handle?.unref === "function") handle.unref();

  return {
    get fired() {
      return fired;
    },
    cancel() {
      if (done) return;
      done = true;
      clearTimer(handle);
    },
  };
}
