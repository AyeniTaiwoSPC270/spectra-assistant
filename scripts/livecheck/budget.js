/** Counts every fetch by host and refuses past a ceiling. axios-based tools are not counted. */
export function installFetchBudget({ maxPerHost = 40, target = globalThis } = {}) {
  const real = target.fetch;
  const counts = {};
  target.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : (input?.url ?? String(input));
    let host = "unknown";
    try {
      host = new URL(url).host;
    } catch {
      // Keep "unknown".
    }
    counts[host] = (counts[host] || 0) + 1;
    if (counts[host] > maxPerHost) throw new Error(`livecheck ceiling: more than ${maxPerHost} calls to ${host}`);
    return real(input, init);
  };
  return {
    counts,
    restore() {
      target.fetch = real;
    },
  };
}
