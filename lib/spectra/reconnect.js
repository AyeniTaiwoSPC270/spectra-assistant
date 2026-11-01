const MANUAL_RELINK_CODES = new Set([401, 403, 500]);

export function requiresManualWhatsAppRelink(statusCode) {
  return MANUAL_RELINK_CODES.has(Number(statusCode));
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
