/**
 * The Library: what she made and what the owner sent, kept until he deletes it.
 *
 * The bytes are held by `appFiles` (which tidies loose files after two weeks); a library row says the
 * file is wanted, so `appFiles` leaves it alone, and deleting the row deletes the bytes. Audio never
 * comes here: a voice message is turned into words and dropped.
 */

const SUMMARY_MAX = 600;
const SOURCES = new Set(["upload", "made"]);
const DOCUMENT_KINDS = ["document", "sheet", "deck"];
const GROUP_KINDS = { image: ["image"], document: DOCUMENT_KINDS, other: ["audio", "file", "other"] };

/** Which kind of thing a file is, from its type first and its name second. */
export function kindOf(mime, name) {
  const type = String(mime || "").toLowerCase();
  const ext = (String(name || "").split(".").pop() || "").toLowerCase();
  if (type.startsWith("image/")) return "image";
  if (type.startsWith("audio/")) return "audio";
  if (type === "application/pdf" || ["pdf", "doc", "docx", "md", "txt", "rtf", "odt"].includes(ext) || type.startsWith("text/markdown") || type === "text/plain")
    return "document";
  if (["xls", "xlsx", "csv", "ods"].includes(ext) || type === "text/csv" || type.includes("spreadsheet")) return "sheet";
  if (["ppt", "pptx", "odp"].includes(ext) || type.includes("presentation")) return "deck";
  return "other";
}

const clip = (text) => String(text ?? "").replace(/\s+/g, " ").trim().slice(0, SUMMARY_MAX);

function shape(row) {
  return row
    ? {
        id: row.id,
        kind: row.kind,
        name: row.name,
        mime: row.mime,
        size: row.size,
        source: row.source,
        channel: row.channel,
        summary: row.summary,
        fileId: row.file_id,
        createdAt: row.created_at,
      }
    : null;
}

export function createLibrary({ db, appFiles, now = Date.now } = {}) {
  if (!db || !appFiles) throw new TypeError("The library needs a database and a file store");

  function insert({ fileId, name, mime, size, source, channel = "general", summary = "" }) {
    if (!SOURCES.has(source)) return null;
    db.prepare(
      `INSERT OR IGNORE INTO library_items(file_id, kind, name, mime, size, source, channel, summary, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(fileId, kindOf(mime, name), name, mime, Number(size), source, String(channel || "general").slice(0, 12), clip(summary), Number(now()));
    return shape(db.prepare("SELECT * FROM library_items WHERE file_id = ?").get(fileId));
  }

  return {
    /** Store new bytes and list them. Null when the file is empty, too big or the source is unknown. */
    add({ buffer, name, mime, source, channel, summary } = {}) {
      if (!SOURCES.has(source)) return null;
      const saved = appFiles.save({ name, mime, buffer });
      if (!saved) return null;
      return insert({ fileId: saved.id, name: saved.name, mime: saved.mime, size: saved.size, source, channel, summary });
    },

    /** List a file `appFiles` already holds (something she made this turn) without copying it. */
    register({ fileId, name, mime, size, source, channel, summary } = {}) {
      return insert({ fileId, name, mime, size, source, channel, summary });
    },

    list({ kind = null, before = null, limit = 30 } = {}) {
      const size = Math.min(Math.max(Number(limit) || 30, 1), 100);
      const kinds = GROUP_KINDS[kind] ?? null;
      const marks = kinds ? kinds.map(() => "?").join(",") : "";
      const rows = db
        .prepare(
          `SELECT * FROM library_items WHERE id < ? ${kinds ? `AND kind IN (${marks})` : ""} ORDER BY id DESC LIMIT ?`,
        )
        .all(before === null || before === undefined ? Number.MAX_SAFE_INTEGER : Number(before), ...(kinds ?? []), size + 1);
      const total = (group) =>
        db
          .prepare(`SELECT COUNT(*) n FROM library_items ${group ? `WHERE kind IN (${group.map(() => "?").join(",")})` : ""}`)
          .get(...(group ?? [])).n;
      return {
        items: rows.slice(0, size).map(shape),
        hasMore: rows.length > size,
        counts: { all: total(null), image: total(GROUP_KINDS.image), document: total(GROUP_KINDS.document), other: total(GROUP_KINDS.other) },
      };
    },

    get(id) {
      return shape(db.prepare("SELECT * FROM library_items WHERE id = ?").get(Number(id)));
    },

    /** Delete the row and the bytes. False when there was nothing to delete. */
    remove(id) {
      const row = db.prepare("SELECT * FROM library_items WHERE id = ?").get(Number(id));
      if (!row) return false;
      appFiles.remove(row.file_id);
      db.prepare("DELETE FROM library_items WHERE id = ?").run(row.id);
      return true;
    },

    /** Whether the library wants this stored file, so tidying leaves it alone. */
    holds(fileId) {
      try {
        return Boolean(db.prepare("SELECT 1 FROM library_items WHERE file_id = ?").get(String(fileId)));
      } catch {
        return false;
      }
    },
  };
}
