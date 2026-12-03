import { isVolatileFact, listProfile, memoryAgeLabel } from "../memory.js";
import { readLessons } from "../lessons.js";

/**
 * What she remembers, as the phone shows it. The point is that nothing she keeps is hidden from
 * him: every fact says where it came from (what he told her, or what she picked up on her own),
 * and the facts she picked up can be removed in one call. Editing and deleting a single memory use
 * the existing /api/memories routes.
 */
export function buildMemory(db, { now = Date.now() } = {}) {
  const rows = db
    .prepare(
      "SELECT id, content, tags, created_at, updated_at, source, kind, expires_at FROM memories " +
        "WHERE kind != 'profile' AND (expires_at IS NULL OR expires_at > ?) ORDER BY updated_at DESC, id DESC",
    )
    .all(Number(now));
  const items = rows.map((row) => ({
    id: row.id,
    content: row.content,
    tags: row.tags ? String(row.tags).split(",").map((tag) => tag.trim()).filter(Boolean) : [],
    source: row.source === "auto" ? "auto" : "owner_told",
    kind: "fact",
    age: memoryAgeLabel(row, now) ?? "",
    volatile: isVolatileFact(row.content),
    expiresAt: row.expires_at ?? null,
  }));
  return {
    profile: listProfile(db).map((line) => ({ id: line.id, content: line.content })),
    items,
    lessons: readLessons(db, { limit: 40 }).map((lesson) => ({ id: lesson.id, kind: lesson.kind, text: lesson.text })),
    counts: {
      told: items.filter((item) => item.source === "owner_told").length,
      auto: items.filter((item) => item.source === "auto").length,
    },
  };
}
