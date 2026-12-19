// lib/spectra/pcAgent/approvals.js
/** Tasks that are waiting for his yes. They live in memory and expire, so an old yes can never start something. */
export function createApprovals({ now = Date.now, ttlMs = 10 * 60_000 } = {}) {
  const held = new Map();
  let counter = 0;
  return {
    add(entry) {
      counter += 1;
      const id = `pc${counter}`;
      held.set(id, { ...entry, expiresAt: now() + ttlMs });
      return id;
    },
    take(id) {
      const entry = held.get(String(id));
      held.delete(String(id));
      return entry && entry.expiresAt > now() ? entry : null;
    },
    /** The entries still waiting for his answer, without taking them. */
    pending() {
      const live = [];
      for (const [id, entry] of held) {
        if (entry.expiresAt > now()) live.push({ id, ...entry });
        else held.delete(id);
      }
      return live;
    },
    clear() {
      held.clear();
    },
    size: () => held.size,
  };
}
