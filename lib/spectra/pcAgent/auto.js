/** A timed window in which ordinary steps need no yes. It ends by itself and never outlives its time. */
export function createAutoMode({ now = Date.now } = {}) {
  let endsAt = null;
  const active = () => endsAt !== null && now() < endsAt;
  return {
    start(minutes) {
      if (!Number.isInteger(minutes) || minutes < 5 || minutes > 120) return { ok: false, code: "BAD_DURATION" };
      endsAt = now() + minutes * 60_000;
      return { ok: true, minutes, until: endsAt };
    },
    stop() {
      endsAt = null;
    },
    active,
    until: () => (active() ? endsAt : null),
  };
}
