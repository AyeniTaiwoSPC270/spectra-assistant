import { MAX_MESSAGE_CHARS, clipText, createChannelStore } from "./channels.js";
import { MAX_PICTURES } from "./imageDelivery.js";
import { fileLine } from "./appFiles.js";
import { createAgentStore } from "./agentTeam.js";
import { ownerStopIntent } from "./stopIntent.js";

/**
 * The phone app's chat. Sending is acknowledged at once and the reply arrives as an event and a
 * saved row, so a sleeping phone loses nothing. A stop or continue word is handled before the
 * model, exactly as on Telegram and WhatsApp, and a stop also drops turns that were queued and
 * had not started. Turns run one at a time.
 */

export const GENERAL = "general";
export const APOLOGY = "I could not finish that one. Please try again in a moment.";
const GENERAL_READ_KEY = "app:general:read";

export function normaliseChannelId(value) {
  const text = String(value ?? "").trim().toLowerCase();
  if (text === GENERAL) return GENERAL;
  return /^[1-9]\d{0,9}$/.test(text) ? Number(text) : null;
}

const cap = (limit) => Math.min(Math.max(Number(limit) || 50, 1), 200);

/** The reading side needs no model and no runtime, so the API and Home use it directly. */
export function createAppReads(db) {
  const channels = createChannelStore(db);
  const readMark = () => {
    try {
      const row = db.prepare("SELECT value FROM state WHERE key = ?").get(GENERAL_READ_KEY);
      return row ? Number(JSON.parse(row.value)) : null;
    } catch {
      return null;
    }
  };
  const setReadMark = (id) => db.prepare("INSERT OR REPLACE INTO state(key, value) VALUES (?, ?)").run(GENERAL_READ_KEY, JSON.stringify(id));
  const newestConversation = () => db.prepare("SELECT MAX(id) AS id FROM conversations WHERE role IN ('user', 'assistant')").get().id || 0;

  /** Each message carries the goal it started, if any, so the app can show it as a card under the reply. */
  const withRuns = (channelKey, page) => {
    if (!page?.items?.length) return page;
    let byMessage = new Map();
    try {
      const ids = page.items.map((item) => item.id);
      const rows = db
        .prepare(
          `SELECT message_id, MIN(run_id) AS run_id FROM message_runs WHERE channel_id = ? AND message_id IN (${ids.map(() => "?").join(",")}) GROUP BY message_id`,
        )
        .all(channelKey, ...ids);
      byMessage = new Map(rows.map((row) => [row.message_id, row.run_id]));
    } catch {
      // An older database has no links, so no message started a goal.
    }
    return { ...page, items: page.items.map((item) => ({ ...item, runId: byMessage.get(item.id) ?? null })) };
  };

  return {
    exists: (id) => id === GENERAL || Boolean(channels.get(id)),

    messages(id, { beforeId = null, afterId = null, limit = 50 } = {}) {
      if (id !== GENERAL) return channels.get(id) ? withRuns(String(id), channels.messages(id, { beforeId, afterId, limit })) : null;
      const size = cap(limit);
      const rows =
        afterId !== null && afterId !== undefined
          ? db
              .prepare("SELECT id, role, text, ts FROM conversations WHERE role IN ('user', 'assistant') AND id > ? ORDER BY id ASC LIMIT ?")
              .all(Number(afterId), size)
          : db
              .prepare("SELECT id, role, text, ts FROM conversations WHERE role IN ('user', 'assistant') AND id < ? ORDER BY id DESC LIMIT ?")
              .all(beforeId === null || beforeId === undefined ? Number.MAX_SAFE_INTEGER : Number(beforeId), size)
              .reverse();
      return withRuns(GENERAL, { items: rows.map((row) => ({ id: row.id, role: row.role, agent: null, text: row.text, ts: row.ts })), hasMore: rows.length === size });
    },

    unread(id) {
      if (id !== GENERAL) return channels.get(id) ? channels.unread(id) : 0;
      const mark = readMark();
      if (mark === null) {
        // The first look: everything said so far counts as seen, so a new phone is not buried.
        setReadMark(newestConversation());
        return 0;
      }
      return db.prepare("SELECT COUNT(*) n FROM conversations WHERE role = 'assistant' AND id > ?").get(mark).n;
    },

    markRead(id, through) {
      if (id === GENERAL) {
        setReadMark(Math.max(readMark() ?? 0, Number(through) || 0));
        return true;
      }
      if (!channels.get(id)) return false;
      channels.markRead(id, through);
      return true;
    },
  };
}

const PICTURE_TOOLS = new Set(["search_images", "generate_image"]);

/**
 * The pictures a turn brought back, as one markdown image line each. The Telegram path sends these as
 * photos; the app has no photo channel, so they travel inside the reply text and the phone draws them.
 * Only plain http(s) links are kept, and no more than the ceiling the other transports use.
 */
export function pictureLines(reply) {
  const lines = [];
  for (const action of reply?.actions || []) {
    if (!PICTURE_TOOLS.has(action?.name) || !action.result?.ok) continue;
    for (const image of action.result.images || []) {
      const url = String(image?.imageUrl || "");
      if (!/^https?:\/\/\S+$/i.test(url) || /[()]/.test(url)) continue;
      const title = String(image?.title || "picture").replace(/[[\]\r\n]+/g, " ").trim().slice(0, 80) || "picture";
      lines.push("![" + title + "](" + url + ")");
      if (lines.length >= MAX_PICTURES) return lines;
    }
  }
  return lines;
}

/** What she says she is doing, by tool. Only the kind of work, never what is in it. */
const PROGRESS_WORDS = [
  [/image|picture|photo/, "Making a picture"],
  [/search|browse|web|fetch|research|news/, "Looking things up"],
  [/mail|email|draft|message|whatsapp|telegram|send/, "Preparing a message"],
  [/calendar|remind|schedule|task|goal|run/, "Checking your plans"],
  [/memory|remember|lesson|recall|note|knowledge/, "Checking what I remember"],
  [/document|file|write|revise|read/, "Working on a document"],
  [/delegate|worker/, "Handing parts to the team"],
  [/shell|git|code|desktop|screen/, "Working on the computer"],
];

export function progressLabel(toolName) {
  const name = String(toolName || "").toLowerCase();
  for (const [pattern, words] of PROGRESS_WORDS) if (pattern.test(name)) return words;
  return "Working on it";
}

export function createAppChat({ db, runTurn, applyStop, emit = () => {}, now = Date.now, appFiles = null, collectFiles = null, library = null }) {
  const reads = createAppReads(db);
  const channels = createChannelStore(db);
  const agents = createAgentStore(db);
  const busy = new Map();
  let queue = Promise.resolve();
  let epoch = 0;

  const begin = (key) => busy.set(key, (busy.get(key) || 0) + 1);
  const end = (key) => {
    if (busy.get(key) > 1) busy.set(key, busy.get(key) - 1);
    else {
      busy.delete(key);
      progress(key, null);
    }
  };
  // Tells the phone what she is doing right now. Only a changed label is sent, and null means done.
  const lastProgress = new Map();
  const progress = (key, label) => {
    if (lastProgress.get(key) === label || (label === null && !lastProgress.has(key))) return;
    if (label === null) lastProgress.delete(key);
    else lastProgress.set(key, label);
    emit({ type: "channel_progress", ts: Number(now()), channelId: String(key), label });
  };
  const say = (key, event) => emit({ type: "channel_message", ts: Number(now()), channelId: String(key), ...event });
  const saveGeneral = (role, text) =>
    Number(db.prepare("INSERT INTO conversations(role, text, transport, ts) VALUES (?, ?, 'web', ?)").run(role, text, Number(now())).lastInsertRowid);
  const newestConversation = () => db.prepare("SELECT MAX(id) AS id FROM conversations").get().id;
  const newestRun = () => db.prepare("SELECT COALESCE(MAX(id), 0) AS id FROM runs").get().id;
  // In #general the brain has already saved her reply; the pictures are added to that same message.
  // Pictures and files a turn made, as the lines the phone draws. A file that cannot be kept is simply left out.
  const attachmentLines = async (reply, channel = GENERAL) => {
    const lines = pictureLines(reply);
    if (appFiles && collectFiles) {
      try {
        for (const file of await collectFiles(reply?.actions || [])) {
          // A file sent again from the Library is already stored and listed.
          if (file.existing) {
            lines.push(fileLine(file.existing));
            continue;
          }
          const saved = appFiles.save(file);
          if (!saved) continue;
          lines.push(fileLine(saved));
          // What she made is kept in the Library until he deletes it, with where it came from.
          try {
            library?.register({ fileId: saved.id, name: saved.name, mime: saved.mime, size: saved.size, source: "made", channel: String(channel) });
          } catch {
            // The file still reaches the chat; only its place in the Library is lost.
          }
        }
      } catch {
        // A file that could not be gathered is a missing nicety, never a lost reply.
      }
    }
    return lines;
  };
  const attachPictures = async (conversationId, reply) => {
    const pictures = await attachmentLines(reply);
    if (!pictures.length || !conversationId) return;
    try {
      db.prepare("UPDATE conversations SET text = text || ? WHERE id = ? AND role = 'assistant'").run("\n\n" + pictures.join("\n"), conversationId);
    } catch {
      // A picture that could not be attached is a missing nicety, never a lost reply.
    }
  };
  // A goal started during a turn is linked to the reply that told him about it.
  const attachRuns = (channelKey, messageId, before) => {
    try {
      for (const run of db.prepare("SELECT id FROM runs WHERE id > ? AND origin = 'goal' ORDER BY id").all(before))
        db.prepare("INSERT OR IGNORE INTO message_runs(channel_id, message_id, run_id) VALUES (?, ?, ?)").run(channelKey, messageId, run.id);
    } catch {
      // A card that could not be linked is a missing nicety, never a lost reply.
    }
  };

  async function runGeneral(text) {
    try {
      const before = newestRun();
      const reply = await runTurn(text, null, (tool) => progress(GENERAL, progressLabel(tool)));
      const id = newestConversation();
      await attachPictures(id, reply);
      attachRuns(GENERAL, id, before);
      say(GENERAL, { id, role: "assistant" });
    } catch {
      say(GENERAL, { id: saveGeneral("assistant", APOLOGY), role: "assistant" });
    } finally {
      end(GENERAL);
    }
  }

  async function runTopic(channel, text) {
    const key = String(channel.id);
    try {
      const teammate = channel.agent ? agents.get(channel.agent) : null;
      const thread = { id: channel.id, name: channel.name, agent: teammate ? { name: teammate.name, role: teammate.role } : null };
      const before = newestRun();
      const reply = await runTurn(text, thread, (tool) => progress(key, progressLabel(tool)));
      if (teammate) {
        for (const action of reply?.actions || []) {
          if (action.name !== "delegate_tasks") continue;
          for (const report of action.result?.reports || []) {
            const body = String(report?.text || "").trim();
            if (!body) continue;
            const id = channels.addMessage(channel.id, { role: "agent", agent: teammate.name, text: report.title ? `${report.title}: ${body}` : body }, now());
            if (id) say(key, { id, role: "agent", agent: teammate.name });
          }
        }
      }
      const pictures = await attachmentLines(reply, key);
      const body = reply?.text || APOLOGY;
      const id = channels.addMessage(channel.id, { role: "assistant", text: pictures.length ? body + "\n\n" + pictures.join("\n") : body }, now());
      attachRuns(key, id, before);
      say(key, { id, role: "assistant" });
    } catch {
      say(key, { id: channels.addMessage(channel.id, { role: "assistant", text: APOLOGY }, now()), role: "assistant" });
    } finally {
      end(key);
    }
  }

  return {
    working: () => new Set(busy.keys()),
    idle: () => queue,
    messages: reads.messages,
    unread: reads.unread,
    markRead: reads.markRead,

    async send(rawChannelId, rawText) {
      const text = clipText(rawText);
      if (!text) return { ok: false, status: 400, code: "EMPTY", message: "There is nothing to send." };
      if (String(rawText).trim().length > MAX_MESSAGE_CHARS)
        return { ok: false, status: 400, code: "TOO_LONG", message: `Keep a message under ${MAX_MESSAGE_CHARS} characters.` };
      const id = normaliseChannelId(rawChannelId);
      if (id === null || !reads.exists(id)) return { ok: false, status: 404, code: "NO_CHANNEL", message: "That channel does not exist." };
      const general = id === GENERAL;
      const key = String(id);

      // Stop and continue come before the model: a model turn would be a request she could
      // refuse, and would not run at all if every provider were down.
      const intent = ownerStopIntent(text);
      if (intent) {
        const answer = await applyStop(intent);
        if (answer) {
          if (intent === "stop") epoch += 1;
          const mine = general ? saveGeneral("user", text) : channels.addMessage(id, { role: "user", text }, now());
          const reply = general ? saveGeneral("assistant", answer) : channels.addMessage(id, { role: "assistant", text: answer }, now());
          say(key, { id: mine, role: "user" });
          say(key, { id: reply, role: "assistant" });
          return { ok: true, status: 202, messageId: mine };
        }
      }

      const generation = epoch;
      if (general) {
        begin(key);
        queue = queue.then(() => (generation === epoch ? runGeneral(text) : end(key))).catch(() => {});
        return { ok: true, status: 202, messageId: null };
      }
      const channel = channels.get(id);
      const messageId = channels.addMessage(id, { role: "user", text }, now());
      say(key, { id: messageId, role: "user" });
      begin(key);
      queue = queue.then(() => (generation === epoch ? runTopic(channel, text) : end(key))).catch(() => {});
      return { ok: true, status: 202, messageId };
    },
  };
}
