// 401 and 403 are the codes WhatsApp sends for a device it has actually removed, and
// only those justify asking the owner to link again. 500 must not be here: Baileys
// reports it for any stream error whose reason it does not recognise (see
// getErrorCodeFromStreamError), so it is a guess, not proof of a dead link. Treating it
// as final left the bot dark for five hours with credentials that still connected on the
// next restart — a transient hiccup promoted to a manual re-link.
const MANUAL_RELINK_CODES = new Set([401, 403]);

export function requiresManualWhatsAppRelink(statusCode) {
  return MANUAL_RELINK_CODES.has(Number(statusCode));
}

/**
 * A socket that never reaches "open" leaves the reconnect loop idle: nothing throws,
 * nothing closes, and the line stays dark until the next restart. This is the timer that
 * turns that silence into a rebuild, once, with the same backoff the close path uses.
 */
export function createOpenWatchdog({
  timeoutMs = 120_000,
  onTimeout = () => {},
  setTimer = setTimeout,
  clearTimer = clearTimeout,
} = {}) {
  let timer = null;
  return {
    arm() {
      if (timer) clearTimer(timer);
      timer = setTimer(() => {
        timer = null;
        try {
          onTimeout();
        } catch {
          // A watchdog that throws must not become the outage.
        }
      }, timeoutMs);
      timer?.unref?.();
    },
    disarm() {
      if (timer) clearTimer(timer);
      timer = null;
    },
    get armed() {
      return timer !== null;
    },
  };
}

export function createReconnectBackoff({ baseMs = 1000, maxMs = 60_000 } = {}) {
  let attempts = 0;
  return {
    nextDelay() {
      const delay = Math.min(baseMs * 2 ** attempts, maxMs);
      attempts += 1;
      return delay;
    },
    reset() {
      attempts = 0;
    },
    get attempts() {
      return attempts;
    },
  };
}
