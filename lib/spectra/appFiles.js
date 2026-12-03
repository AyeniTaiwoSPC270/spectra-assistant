import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

export const MAX_FILE_BYTES = 25 * 1024 * 1024;
const KEEP_MS = 14 * 24 * 60 * 60 * 1000;
const KEEP_FILES = 200;
const ID = /^[0-9a-f]{32}$/;

/** A name that is safe to show and to put in a header: no path, no control characters, bounded. */
export function safeFileName(name) {
  const last = String(name ?? "").split(/[\\/]/).pop();
  // Control characters are dropped by code, then the characters a file system or a header would choke on.
  const printable = [...last].filter((ch) => ch.charCodeAt(0) > 31 && ch.charCodeAt(0) !== 127).join("");
  const base = printable.replace(/["<>:|?*]+/g, "").trim();
  return (base || "file").slice(0, 120);
}

/**
 * The files she makes for the phone: kept on disk under an unguessable id, for two weeks or the last
 * two hundred, and only ever handed out as an attachment. The bytes are the same ones the other
 * transports get; nothing is made up or rewritten here.
 */
export function createAppFiles({ root, now = Date.now, keep = () => false } = {}) {
  if (!root) throw new TypeError("appFiles needs a folder");
  mkdirSync(root, { recursive: true });

  function prune() {
    try {
      const metas = readdirSync(root)
        .filter((name) => name.endsWith(".json"))
        .map((name) => {
          try {
            return { id: name.slice(0, -5), ...JSON.parse(readFileSync(path.join(root, name), "utf8")) };
          } catch {
            return { id: name.slice(0, -5), ts: 0 };
          }
        })
        .sort((a, b) => b.ts - a.ts);
      metas.forEach((meta, index) => {
        // Something the library holds is wanted until the owner deletes it, however old it is.
        if (keep(meta.id)) return;
        if (index >= KEEP_FILES || Number(now()) - Number(meta.ts || 0) > KEEP_MS) {
          rmSync(path.join(root, meta.id), { force: true });
          rmSync(path.join(root, `${meta.id}.json`), { force: true });
        }
      });
    } catch {
      // Tidying up must never lose a file that was just made.
    }
  }

  return {
    /** Keeps one file and returns what the chat line needs, or null when it is empty or too big. */
    save({ name, mime, buffer }) {
      if (!Buffer.isBuffer(buffer) || buffer.length === 0 || buffer.length > MAX_FILE_BYTES) return null;
      const id = randomBytes(16).toString("hex");
      const meta = { name: safeFileName(name), mime: String(mime || "application/octet-stream").slice(0, 100), size: buffer.length, ts: Number(now()) };
      writeFileSync(path.join(root, id), buffer);
      writeFileSync(path.join(root, `${id}.json`), JSON.stringify(meta));
      prune();
      return { id, ...meta };
    },

    /** Delete one stored file. False for an unknown or malformed id. */
    remove(id) {
      if (!ID.test(String(id))) return false;
      const existed = existsSync(path.join(root, id));
      rmSync(path.join(root, id), { force: true });
      rmSync(path.join(root, `${id}.json`), { force: true });
      return existed;
    },

    /** The stored file's details and where its bytes are, or null for an unknown or malformed id. */
    get(id) {
      if (!ID.test(String(id))) return null;
      try {
        const meta = JSON.parse(readFileSync(path.join(root, `${id}.json`), "utf8"));
        const file = path.join(root, id);
        if (!statSync(file).isFile()) return null;
        return { id, ...meta, file };
      } catch {
        return null;
      }
    },
  };
}

/** The chat line that carries a file: [[file:ID|name|mime|size]]. The name cannot contain the separators. */
export function fileLine(saved) {
  const clean = (text) => String(text).replace(/[|[\]\r\n]+/g, " ").trim();
  return `[[file:${saved.id}|${clean(saved.name)}|${clean(saved.mime)}|${saved.size}]]`;
}
