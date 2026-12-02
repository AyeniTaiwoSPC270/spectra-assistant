import { createAppReads } from "../appChat.js";
import { createChannelStore } from "../channels.js";
import { inQuietHours, startOfLocalDay } from "../proactivity.js";

/**
 * What the phone's Home screen needs, in one read-only summary: how many things wait for
 * a yes, how much is running or finished today, which mood she is in, and a channel per
 * conversation. Channels are derived for now (#general, then one per teammate); a later
 * plan replaces the derivation with stored channels without changing this shape.
 */

const LOOKS = 5;
const DAY_MS = 24 * 60 * 60 * 1000;
const PREVIEW_MAX = 80;

function clip(text, max = PREVIEW_MAX) {
  const flat = String(text || "").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
}

/** A teammate's blob shape and hue, stable for a name so dropping one never shifts the others. */
export function defaultLook(name) {
  let hash = 0;
  for (const char of String(name)) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return { shape: hash % LOOKS, hue: Math.floor(hash / LOOKS) % LOOKS };
}

export function buildHome(db, { now = Date.now(), timezone = "Africa/Lagos", env = process.env, working = new Set() } = {}) {
  const ts = Number(now);
  const count = (sql, ...params) => {
    try {
      return db.prepare(sql).get(...params).n;
    } catch {
      // An older database without the table simply has none of that yet.
      return 0;
    }
  };

  const needsYou =
    count("SELECT COUNT(*) n FROM run_actions WHERE status = 'pending'") +
    count("SELECT COUNT(*) n FROM pending_actions WHERE status = 'pending' AND expires_at > ?", ts);
  const running = count("SELECT COUNT(*) n FROM runs WHERE state IN ('queued', 'running')");
  const done = count("SELECT COUNT(*) n FROM runs WHERE state = 'done' AND finished_at >= ?", startOfLocalDay(ts, timezone));

  let state = "idle";
  if (needsYou > 0) state = "needs";
  else if (running > 0) state = "working";
  else if (inQuietHours(ts, timezone, env)) state = "asleep";

  let lastReply = null;
  try {
    lastReply = db.prepare("SELECT text FROM conversations WHERE role = 'assistant' ORDER BY ts DESC, id DESC LIMIT 1").get();
  } catch {
    // Nothing said yet.
  }

  const reads = createAppReads(db);
  const generalUnread = reads.unread("general");
  const channels = [
    {
      id: "general",
      name: "#general",
      agent: null,
      preview: clip(lastReply?.text || "Say hello whenever you like."),
      badge: needsYou > 0 ? { kind: "needs", text: "Needs you" } : generalUnread > 0 ? { kind: "count", text: String(generalUnread) } : null,
      state: needsYou > 0 ? "needs" : running > 0 || working.has("general") ? "working" : "idle",
    },
  ];

  const store = createChannelStore(db);
  for (const channel of store.list()) {
    const last = store.lastMessage(channel.id);
    const unread = reads.unread(channel.id);
    const key = String(channel.id);
    channels.push({
      id: key,
      name: `#${channel.name}`,
      agent: channel.agent ? { name: channel.agent, look: defaultLook(channel.agent) } : null,
      preview: clip(last?.text || (channel.agent ? `${channel.agent} is on this one.` : "Nothing here yet.")),
      badge: unread > 0 ? { kind: "count", text: String(unread) } : null,
      state: working.has(key) ? "working" : last?.role === "agent" && ts - last.ts < DAY_MS ? "done" : "idle",
    });
  }

  return { generatedAt: ts, spectra: { state }, today: { needsYou, running, done }, channels };
}
