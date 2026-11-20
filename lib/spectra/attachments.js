import path from "node:path";

/**
 * The last few pictures and files he sent her, kept in memory so a request that points
 * at "this picture" or "that file" resolves without her having to know a path. WhatsApp
 * hands over bytes once; the tools that want them afterwards are a different turn, and
 * a different module, so the bytes are remembered here instead of being threaded through
 * every call.
 */

const DEFAULT_TTL_MS = 6 * 60 * 60 * 1000;
const DEFAULT_MAX = 12;

export function createAttachments({ ttlMs = DEFAULT_TTL_MS, max = DEFAULT_MAX, now = Date.now } = {}) {
  /** Newest last, so `latest` is one pass from the end. */
  const kept = [];

  function prune() {
    const at = Number(now());
    while (kept.length && at - kept[0].at > ttlMs) kept.shift();
    while (kept.length > max) kept.shift();
  }

  return {
    /** `kind` is picture, sticker, document or video — what he actually sent. */
    remember({ path: filePath, kind, mimetype = null, name = null, bytes = null } = {}) {
      if (!filePath || !kind) return null;
      prune();
      const entry = {
        path: path.resolve(String(filePath)),
        kind: String(kind),
        mimetype,
        name,
        bytes,
        at: Number(now()),
      };
      kept.push(entry);
      while (kept.length > max) kept.shift();
      return entry;
    },

    /**
     * The newest attachment of one of `kinds`. A picture and a sticker are both a
     * picture as far as the tools that draw with them are concerned, so asking for
     * "picture" also finds the last sticker.
     */
    latest(kinds = ["picture"]) {
      prune();
      const wanted = new Set(Array.isArray(kinds) ? kinds : [kinds]);
      if (wanted.has("picture")) wanted.add("sticker");
      for (let index = kept.length - 1; index >= 0; index -= 1) {
        if (wanted.has(kept[index].kind)) return { ...kept[index] };
      }
      return null;
    },

    all() {
      prune();
      return kept.map((entry) => ({ ...entry }));
    },

    clear() {
      kept.length = 0;
    },
  };
}
