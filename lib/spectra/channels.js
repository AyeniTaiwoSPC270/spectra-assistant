import { createAgentStore } from "./agentTeam.js";

/**
 * Topic channels for the phone app: a name, an optional teammate, and a thread of messages
 * of their own. #general is not stored here; it is the one conversation she already has.
 */

export const MAX_CHANNELS = 12;
export const MAX_MESSAGE_CHARS = 8000;
const NAME = /^[a-z][a-z0-9_-]{1,23}$/;

export const clipText = (text, max = MAX_MESSAGE_CHARS) => String(text ?? "").trim().slice(0, max);

export function createChannelStore(db) {
  if (!db) throw new TypeError("Channels need a database");
  const shape = (row) =>
    row ? { id: row.id, name: row.name, agent: row.agent || null, readThrough: row.read_through, createdAt: row.created_at } : null;

  return {
    create({ name, agent } = {}, now = Date.now()) {
      const clean = String(name ?? "").trim().toLowerCase().replace(/^#/, "");
      if (!NAME.test(clean))
        return { ok: false, code: "BAD_NAME", message: "A channel name is 2 to 24 lowercase letters, numbers, dashes or underscores, starting with a letter." };
      if (clean === "general") return { ok: false, code: "RESERVED", message: "#general already exists." };
      const teammate = agent ? String(agent).trim().toLowerCase() : null;
      if (teammate && !createAgentStore(db).get(teammate))
        return { ok: false, code: "NO_SUCH_AGENT", message: `There is no teammate called ${teammate}.` };
      if (db.prepare("SELECT COUNT(*) n FROM channels WHERE archived_at IS NULL").get().n >= MAX_CHANNELS)
        return { ok: false, code: "TOO_MANY", message: `There are already ${MAX_CHANNELS} channels. Archive one first.` };
      if (db.prepare("SELECT 1 FROM channels WHERE name = ? AND archived_at IS NULL").get(clean))
        return { ok: false, code: "NAME_TAKEN", message: `#${clean} already exists.` };
      const info = db.prepare("INSERT INTO channels(name, agent, read_through, created_at) VALUES (?, ?, 0, ?)").run(clean, teammate, Number(now));
      return { ok: true, id: Number(info.lastInsertRowid), name: clean, agent: teammate };
    },

    list: () => db.prepare("SELECT * FROM channels WHERE archived_at IS NULL ORDER BY id").all().map(shape),

    get: (id) => shape(db.prepare("SELECT * FROM channels WHERE id = ? AND archived_at IS NULL").get(Number(id))),

    archive: (id, now = Date.now()) =>
      db.prepare("UPDATE channels SET archived_at = ? WHERE id = ? AND archived_at IS NULL").run(Number(now), Number(id)).changes === 1,

    addMessage(channelId, { role, agent = null, text }, now = Date.now()) {
      const body = clipText(text);
      if (!body) return null;
      const info = db
        .prepare("INSERT INTO channel_messages(channel_id, role, agent, text, ts) VALUES (?, ?, ?, ?, ?)")
        .run(Number(channelId), role, role === "agent" ? agent : null, body, Number(now));
      return Number(info.lastInsertRowid);
    },

    /** Oldest first. `afterId` pages forward (what is new); otherwise the newest page, or the page before `beforeId`. */
    messages(channelId, { beforeId = null, afterId = null, limit = 50 } = {}) {
      const cap = Math.min(Math.max(Number(limit) || 50, 1), 200);
      const id = Number(channelId);
      const rows =
        afterId !== null && afterId !== undefined
          ? db
              .prepare("SELECT id, role, agent, text, ts FROM channel_messages WHERE channel_id = ? AND id > ? ORDER BY id ASC LIMIT ?")
              .all(id, Number(afterId), cap)
          : db
              .prepare("SELECT id, role, agent, text, ts FROM channel_messages WHERE channel_id = ? AND id < ? ORDER BY id DESC LIMIT ?")
              .all(id, beforeId === null || beforeId === undefined ? Number.MAX_SAFE_INTEGER : Number(beforeId), cap)
              .reverse();
      return { items: rows, hasMore: rows.length === cap };
    },

    lastMessage: (channelId) =>
      db.prepare("SELECT role, agent, text, ts FROM channel_messages WHERE channel_id = ? ORDER BY id DESC LIMIT 1").get(Number(channelId)) || null,

    unread: (channelId) =>
      db
        .prepare(
          "SELECT COUNT(*) n FROM channel_messages m JOIN channels c ON c.id = m.channel_id WHERE m.channel_id = ? AND m.role != 'user' AND m.id > c.read_through",
        )
        .get(Number(channelId)).n,

    markRead: (channelId, throughId) =>
      db.prepare("UPDATE channels SET read_through = MAX(read_through, ?) WHERE id = ?").run(Number(throughId) || 0, Number(channelId)),

    /** What the brain reads as history: oldest first, a teammate's report as a line from the assistant side. */
    turns(channelId, limit = 30) {
      return db
        .prepare("SELECT role, agent, text, ts FROM channel_messages WHERE channel_id = ? ORDER BY id DESC LIMIT ?")
        .all(Number(channelId), Number(limit))
        .reverse()
        .map((row) =>
          row.role === "agent"
            ? { role: "assistant", text: `${row.agent || "A teammate"} (teammate) reported: ${row.text}`, ts: row.ts }
            : { role: row.role, text: row.text, ts: row.ts },
        );
    },
  };
}
