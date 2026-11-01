export function createLoopGuard({ ttlMs = 10 * 60_000, maxEntries = 10_000, now = Date.now } = {}) {
  const sentIds = new Map();

  function prune(timestamp = Number(now())) {
    for (const [id, expiresAt] of sentIds) {
      if (expiresAt <= timestamp) sentIds.delete(id);
    }
    while (sentIds.size > maxEntries) sentIds.delete(sentIds.keys().next().value);
  }

  function track(messageId) {
    if (!messageId || typeof messageId !== "string") return false;
    const timestamp = Number(now());
    prune(timestamp);
    sentIds.delete(messageId);
    sentIds.set(messageId, timestamp + ttlMs);
    prune(timestamp);
    return true;
  }

  function consume(messageId) {
    if (!messageId || typeof messageId !== "string") return false;
    prune();
    const expiresAt = sentIds.get(messageId);
    if (!expiresAt) return false;
    sentIds.delete(messageId);
    return true;
  }

  function clear() {
    sentIds.clear();
  }

  return {
    track,
    consume,
    clear,
    get size() {
      return sentIds.size;
    },
  };
}
