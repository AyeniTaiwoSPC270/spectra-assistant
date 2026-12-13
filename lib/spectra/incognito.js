import { randomBytes } from "node:crypto";

/**
 * Incognito chats for the phone app. They live in this process's memory and nowhere else: not in
 * channels, not in conversations, not in the library, not in memory. A restart, a delete or two idle
 * hours ends one. Counts of tokens and spend are still recorded elsewhere because they hold no words.
 */

export const INCOGNITO_TTL_MS = 2 * 60 * 60 * 1000;
export const MAX_INCOGNITO = 20;
export const MAX_INCOGNITO_MESSAGES = 400;
export const INCOGNITO_ID = /^i-[a-z0-9]{6,20}$/;

export function createIncognitoStore({ now = Date.now, ttlMs = INCOGNITO_TTL_MS, onDrop = () => {} } = {}) {
  const chats = new Map();
  let dropHandler = onDrop;

  /** However a chat ends, the files made in it are handed back so they can be removed too. */
  const forget = (id) => {
    const chat = chats.get(id);
    if (!chat) return;
    chats.delete(id);
    if (chat.files.length) dropHandler(chat.files);
  };
  const sweep = () => {
    const cutoff = Number(now()) - ttlMs;
    for (const [id, chat] of [...chats]) if (chat.touched < cutoff) forget(id);
  };
  const live = (id) => {
    sweep();
    return chats.get(id) || null;
  };

  return {
    /** Where the files of an ended chat go. The runtime sets it once its file store exists. */
    onDrop(handler) {
      dropHandler = typeof handler === "function" ? handler : () => {};
    },

    /** A new, empty incognito chat. The oldest one makes room when there are too many. */
    create() {
      sweep();
      while (chats.size >= MAX_INCOGNITO) forget(chats.keys().next().value);
      const id = `i-${randomBytes(5).toString("hex")}`;
      chats.set(id, { messages: [], next: 1, touched: Number(now()), files: [] });
      return id;
    },

    has: (id) => Boolean(live(id)),

    add(id, { role, text }) {
      const chat = live(id);
      const body = String(text ?? "").trim();
      if (!chat || !body) return null;
      const message = { id: chat.next, role, agent: null, text: body, ts: Number(now()) };
      chat.next += 1;
      chat.messages.push(message);
      if (chat.messages.length > MAX_INCOGNITO_MESSAGES) chat.messages.shift();
      chat.touched = message.ts;
      return message.id;
    },

    /** Same shape as the saved chats' pages: oldest first, `afterId` pages forward, otherwise the newest page or the one before `beforeId`. */
    messages(id, { beforeId = null, afterId = null, limit = 50 } = {}) {
      const chat = live(id);
      if (!chat) return null;
      const cap = Math.min(Math.max(Number(limit) || 50, 1), 200);
      let rows;
      if (afterId !== null && afterId !== undefined) rows = chat.messages.filter((m) => m.id > Number(afterId)).slice(0, cap);
      else {
        const before = beforeId === null || beforeId === undefined ? Infinity : Number(beforeId);
        rows = chat.messages.filter((m) => m.id < before).slice(-cap);
      }
      return { items: rows.map((m) => ({ ...m })), hasMore: rows.length === cap };
    },

    /** What the brain reads as history. */
    turns(id, limit = 30) {
      const chat = live(id);
      return chat ? chat.messages.slice(-limit).map(({ role, text, ts }) => ({ role, text, ts })) : [];
    },

    /** A file she made in this chat, so it can be deleted with the chat. */
    keepFile(id, fileId) {
      chats.get(id)?.files.push(fileId);
    },

    /** Ends the chat; `onDrop` receives the files made in it. */
    drop(id) {
      const had = chats.has(id);
      forget(id);
      return had;
    },

    get size() {
      sweep();
      return chats.size;
    },
  };
}

/** One store for the process, so the runtime's chat pipeline and the API read the same chats. */
export const sharedIncognito = createIncognitoStore();

/** Wires the shared store to the file store, so a dropped chat takes its files with it. */
export function removeIncognitoFilesWith(appFiles) {
  return (ids) => {
    for (const id of ids) {
      try {
        appFiles.remove(id);
      } catch {
        // A file that is already gone is what was wanted.
      }
    }
  };
}
