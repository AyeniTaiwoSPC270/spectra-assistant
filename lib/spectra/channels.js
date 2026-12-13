import { createAgentStore } from "./agentTeam.js";

/**
 * Topic channels for the phone app: a name, an optional teammate, and a thread of messages
 * of their own. #general is not stored here; it is the one conversation she already has.
 */

export const MAX_CHANNELS = 12;
export const MAX_CHATS = 500;
export const MAX_TITLE_CHARS = 80;
const AUTO_TITLE_CHARS = 48;
export const MAX_MESSAGE_CHARS = 8000;
const NAME = /^[a-z][a-z0-9_-]{1,23}$/;

export const clipText = (text, max = MAX_MESSAGE_CHARS) => String(text ?? "").trim().slice(0, max);

const chatShape = (row) =>
  row
    ? { id: row.id, title: row.title || null, pinned: Boolean(row.pinned), createdAt: row.created_at, updatedAt: row.updated_at ?? row.created_at, readThrough: row.read_through }
    : null;

/** Control characters out, spaces collapsed, cut at the limit. Empty means "no title". */
export function cleanTitle(text) {
  return Array.from(String(text ?? ""), (ch) => (ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127 ? " " : ch))
    .join("")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_TITLE_CHARS)
    .trim();
}

/** The first line of the first message, cut at a word boundary. No model call, so it costs nothing and never fails. */
export function autoTitle(text) {
  const firstLine = String(text ?? "").split(/\r?\n/).find((part) => part.trim()) ?? "";
  const line = cleanTitle(firstLine);
  if (line.length <= AUTO_TITLE_CHARS) return line;
  const cut = line.slice(0, AUTO_TITLE_CHARS);
  const space = cut.lastIndexOf(" ");
  return (space > 16 ? cut.slice(0, space) : cut).replace(/[\s,.;:!?-]+$/, "") + "…";
}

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
      if (db.prepare("SELECT COUNT(*) n FROM channels WHERE archived_at IS NULL AND kind = 'channel'").get().n >= MAX_CHANNELS)
        return { ok: false, code: "TOO_MANY", message: `There are already ${MAX_CHANNELS} channels. Archive one first.` };
      if (db.prepare("SELECT 1 FROM channels WHERE name = ? AND archived_at IS NULL").get(clean))
        return { ok: false, code: "NAME_TAKEN", message: `#${clean} already exists.` };
      const info = db.prepare("INSERT INTO channels(name, agent, read_through, created_at) VALUES (?, ?, 0, ?)").run(clean, teammate, Number(now));
      return { ok: true, id: Number(info.lastInsertRowid), name: clean, agent: teammate };
    },

    /**
     * Chats: the app's separate conversations. A chat is a channel row of kind 'chat'. Its name is a generated
     * unique key that is never shown; what the owner sees is its title.
     */
    createChat(now = Date.now()) {
      if (db.prepare("SELECT COUNT(*) n FROM channels WHERE archived_at IS NULL AND kind = 'chat'").get().n >= MAX_CHATS)
        return { ok: false, code: "TOO_MANY", message: `There are already ${MAX_CHATS} chats. Delete some first.` };
      const key = `chat-${Number(now).toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      const info = db
        .prepare("INSERT INTO channels(name, agent, read_through, created_at, kind, updated_at) VALUES (?, NULL, 0, ?, 'chat', ?)")
        .run(key, Number(now), Number(now));
      return { ok: true, id: Number(info.lastInsertRowid), title: null };
    },

    getChat: (id) => chatShape(db.prepare("SELECT * FROM channels WHERE id = ? AND kind = 'chat' AND archived_at IS NULL").get(Number(id))),

    /** Pinned first, then newest. A search matches the title or any message in the chat. */
    listChats({ q = "", limit = 200 } = {}) {
      const cap = Math.min(Math.max(Number(limit) || 200, 1), MAX_CHATS);
      const term = String(q ?? "").trim().slice(0, 200);
      const like = `%${term.replace(/[\\%_]/g, (c) => "\\" + c)}%`;
      const rows = term
        ? db
            .prepare(
              `SELECT * FROM channels WHERE kind = 'chat' AND archived_at IS NULL AND (
                 title LIKE ? ESCAPE '\\' OR id IN (SELECT channel_id FROM channel_messages WHERE text LIKE ? ESCAPE '\\')
               ) ORDER BY pinned DESC, COALESCE(updated_at, created_at) DESC, id DESC LIMIT ?`,
            )
            .all(like, like, Math.min(cap, 50))
        : db
            .prepare("SELECT * FROM channels WHERE kind = 'chat' AND archived_at IS NULL ORDER BY pinned DESC, COALESCE(updated_at, created_at) DESC, id DESC LIMIT ?")
            .all(cap);
      return rows.map(chatShape);
    },

    renameChat(id, title) {
      const clean = cleanTitle(title);
      if (!clean) return { ok: false, code: "BAD_TITLE", message: "A chat needs a name." };
      const changed = db.prepare("UPDATE channels SET title = ?, updated_at = updated_at WHERE id = ? AND kind = 'chat' AND archived_at IS NULL").run(clean, Number(id)).changes;
      return changed === 1 ? { ok: true, title: clean } : { ok: false, code: "NO_CHANNEL", message: "That chat does not exist." };
    },

    pinChat(id, pinned) {
      return db.prepare("UPDATE channels SET pinned = ? WHERE id = ? AND kind = 'chat' AND archived_at IS NULL").run(pinned ? 1 : 0, Number(id)).changes === 1;
    },

    /** Names a chat from its first message, once. A chat that already has a title keeps it. */
    titleFromFirstMessage(id, text) {
      const title = autoTitle(text);
      if (!title) return null;
      const changed = db.prepare("UPDATE channels SET title = ? WHERE id = ? AND kind = 'chat' AND title IS NULL AND archived_at IS NULL").run(title, Number(id)).changes;
      return changed === 1 ? title : null;
    },

    list: () => db.prepare("SELECT * FROM channels WHERE archived_at IS NULL AND kind = 'channel' ORDER BY id").all().map(shape),

    get: (id) => shape(db.prepare("SELECT * FROM channels WHERE id = ? AND archived_at IS NULL").get(Number(id))),

    archive: (id, now = Date.now()) =>
      db.prepare("UPDATE channels SET archived_at = ? WHERE id = ? AND archived_at IS NULL").run(Number(now), Number(id)).changes === 1,

    addMessage(channelId, { role, agent = null, text }, now = Date.now()) {
      const body = clipText(text);
      if (!body) return null;
      const info = db
        .prepare("INSERT INTO channel_messages(channel_id, role, agent, text, ts) VALUES (?, ?, ?, ?, ?)")
        .run(Number(channelId), role, role === "agent" ? agent : null, body, Number(now));
      db.prepare("UPDATE channels SET updated_at = ? WHERE id = ?").run(Number(now), Number(channelId));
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
