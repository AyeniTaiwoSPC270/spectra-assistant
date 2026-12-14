import { z } from "zod";
import { addInstruction, clearInstructions, hasVoiceInstruction } from "./instructions.js";
import { ROUTE_ENV } from "./providers/index.js";

/**
 * What he may change about her from a conversation.
 *
 * Two rules hold this together. A setting only takes effect after he approves it, and
 * every setting here is backed by something the running process actually reads — a
 * provider route, a scheduler slot, a budget, a chat-access row. A key that could not
 * change behaviour would be a lie told in a settings list.
 */

const STATE_PREFIX = "setting.";
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]*\/[A-Za-z0-9][A-Za-z0-9._:/:-]*$/;
const JID = /^(?:[0-9]{5,25}@(?:s[.]whatsapp[.]net|lid)|[0-9]{5,25}(?:-[0-9]{5,25})?@g[.]us)$/i;
const NEWS_TOPICS = ["top", "world", "nation", "business", "technology", "entertainment", "sports", "science", "health"];

// Fish Audio voices she can be switched to by name. Any other voice from fish.audio works
// by pasting its 32-character model id; "default" goes back to Fish's own default (male) voice.
const FISH_VOICES = {
  sarah: "933563129e564b19a115bedd57b7406a",
  hannah: "9a9cf47702da476aa4629e2506d4a857",
  paula: "c2623f0c075b4492ac367989aee1576f",
  laura: "e3cd384158934cc9a01029cd7d278634",
  selene: "b347db033a6549378b48d00acb0d06cd",
  natasha: "f80f728df4c243bca79cd8dd0b57cac4",
  friendly: "b545c585f631496c914815291da4e893",
};

function readState(db, key) {
  try {
    return db.prepare("SELECT value FROM state WHERE key = ?").get(`${STATE_PREFIX}${key}`)?.value ?? null;
  } catch {
    return null;
  }
}

function writeState(db, key, value) {
  db.prepare("INSERT INTO state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(
    `${STATE_PREFIX}${key}`,
    String(value),
  );
}

function modelChain(db, env, task) {
  try {
    const row = db.prepare("SELECT models FROM provider_routes WHERE task = ?").get(task);
    if (row) {
      const parsed = JSON.parse(row.models);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // A missing or unreadable row falls back to the configured chain.
  }
  return String(env[ROUTE_ENV[task]] || "")
    .split(",")
    .map((model) => model.trim())
    .filter(Boolean);
}

function parseModels(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return { ok: false, message: "Give at least one model id, or 'reset'." };
  if (raw.toLowerCase() === "reset") return { ok: true, value: [] };
  const models = [...new Set(raw.split(/[,\s]+/).map((model) => model.trim()).filter(Boolean))];
  if (!models.length || models.length > 5 || models.some((model) => !MODEL_ID.test(model)))
    return { ok: false, message: "Use model ids like anthropic/claude-haiku-5.5, up to five in order." };
  return { ok: true, value: models };
}

function parseSlot(value, { allowOff = false } = {}) {
  const raw = String(value ?? "").trim().toLowerCase();
  if (allowOff && (raw === "off" || raw === "none" || raw === "no")) return { ok: true, value: "off" };
  if (!HHMM.test(raw)) return { ok: false, message: "Use a 24-hour time like 07:30, or 'off'." };
  return { ok: true, value: raw };
}

function parseInteger(min, max) {
  return (value) => {
    const number = Number(String(value ?? "").trim());
    if (!Number.isInteger(number) || number < min || number > max)
      return { ok: false, message: `Use a whole number from ${min} to ${max}.` };
    return { ok: true, value: String(number) };
  };
}

function envNumber(env, key, fallback) {
  const value = Number(env[key]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

const TASK_LABELS = {
  chat: "chat replies",
  checkin: "check-ins",
  summarize: "conversation summaries",
  initiative: "unprompted messages",
  plan: "goal planning",
  step: "goal steps",
  router: "tool routing",
};

/** One entry per changeable setting. */
export const SETTINGS = {
  ...Object.fromEntries(
    Object.entries(TASK_LABELS).map(([task, label]) => [
      `model.${task}`,
      {
        label: `Model for ${label}`,
        help: "Models tried in order for this task. 'reset' returns to the configured chain.",
        read: ({ db, env }) => modelChain(db, env, task).join(", ") || "(not configured)",
        parse: parseModels,
        apply: ({ db, parsed }) => {
          if (!parsed.length) db.prepare("DELETE FROM provider_routes WHERE task = ?").run(task);
          else
            db.prepare(
              "INSERT INTO provider_routes(task, models, updated_at) VALUES (?, ?, ?) ON CONFLICT(task) DO UPDATE SET models = excluded.models, updated_at = excluded.updated_at",
            ).run(task, JSON.stringify(parsed), Date.now());
        },
      },
    ]),
  ),
  "schedule.checkin_morning": {
    label: "Morning check-in time",
    help: "24-hour local time, or 'off'. Read by the scheduler on every tick.",
    read: ({ db, env }) => readState(db, "schedule.checkin_morning") || env.SPECTRA_MORNING || "07:30",
    parse: (value) => parseSlot(value, { allowOff: true }),
    apply: ({ db, parsed }) => writeState(db, "schedule.checkin_morning", parsed),
  },
  "schedule.checkin_evening": {
    label: "Evening check-in time",
    help: "24-hour local time, or 'off'.",
    read: ({ db, env }) => readState(db, "schedule.checkin_evening") || env.SPECTRA_EVENING || "21:00",
    parse: (value) => parseSlot(value, { allowOff: true }),
    apply: ({ db, parsed }) => writeState(db, "schedule.checkin_evening", parsed),
  },
  "schedule.news_briefing": {
    label: "News briefing time",
    help: "24-hour local time, or 'off'. She sends a short headline list once a day.",
    read: ({ db, env }) => readState(db, "schedule.news_briefing") || env.SPECTRA_NEWS_BRIEFING_AT || "off",
    parse: (value) => parseSlot(value, { allowOff: true }),
    apply: ({ db, parsed }) => writeState(db, "schedule.news_briefing", parsed),
  },
  "schedule.news_topic": {
    label: "News briefing topic",
    help: NEWS_TOPICS.join(", "),
    read: ({ db }) => readState(db, "schedule.news_topic") || "top",
    parse: (value) => {
      const topic = String(value ?? "").trim().toLowerCase();
      if (!NEWS_TOPICS.includes(topic)) return { ok: false, message: `Choose one of: ${NEWS_TOPICS.join(", ")}.` };
      return { ok: true, value: topic };
    },
    apply: ({ db, parsed }) => writeState(db, "schedule.news_topic", parsed),
  },
  "schedule.news_country": {
    label: "News briefing country",
    help: "Two-letter code such as NG, US or GB.",
    read: ({ db, env }) => (readState(db, "schedule.news_country") || env.NEWS_COUNTRY || "NG").toUpperCase(),
    parse: (value) => {
      const code = String(value ?? "").trim().toUpperCase();
      if (!/^[A-Z]{2}$/.test(code)) return { ok: false, message: "Use a two-letter country code, e.g. NG." };
      return { ok: true, value: code };
    },
    apply: ({ db, parsed }) => writeState(db, "schedule.news_country", parsed),
  },
  "budget.images": {
    label: "Pictures per month",
    help: "Hard monthly cap on generated images.",
    read: ({ db, env }) => String(readState(db, "budget.images") || envNumber(env, "IMAGE_MONTHLY_CAP", 60)),
    parse: parseInteger(1, 10_000),
    apply: ({ db, env, parsed }) => {
      writeState(db, "budget.images", parsed);
      env.IMAGE_MONTHLY_CAP = parsed;
    },
  },
  "budget.apify": {
    label: "Scrape runs per month",
    help: "Hard monthly cap on Apify runs.",
    read: ({ db, env }) => String(readState(db, "budget.apify") || envNumber(env, "APIFY_MONTHLY_RUN_CAP", 200)),
    parse: parseInteger(1, 100_000),
    apply: ({ db, env, parsed }) => {
      writeState(db, "budget.apify", parsed);
      env.APIFY_MONTHLY_RUN_CAP = parsed;
    },
  },
  "budget.football": {
    label: "Football calls per day",
    help: "Daily cap on football API calls (minimum 10).",
    read: ({ db, env }) => String(readState(db, "budget.football") || envNumber(env, "BETTING_DAILY_CALLS", 100)),
    parse: parseInteger(10, 10_000),
    apply: ({ db, env, parsed }) => {
      writeState(db, "budget.football", parsed);
      env.BETTING_DAILY_CALLS = parsed;
    },
  },
  "reply.voice": {
    label: "Voice-note replies",
    help: "on: every reply is spoken until this is turned off. off: text only.",
    read: ({ db }) => (hasVoiceInstruction(db) ? "on" : "off"),
    parse: (value) => {
      const raw = String(value ?? "").trim().toLowerCase();
      if (["on", "yes", "true", "enable"].includes(raw)) return { ok: true, value: "on" };
      if (["off", "no", "false", "disable"].includes(raw)) return { ok: true, value: "off" };
      return { ok: false, message: "Say on or off." };
    },
    apply: ({ db, parsed }) => {
      if (parsed === "on") {
        if (!hasVoiceInstruction(db)) addInstruction(db, { text: "Reply with voice notes until I tell you to stop.", voice: true });
      } else clearInstructions(db);
    },
  },
  "voice.fish": {
    label: "Her speaking voice (Fish Audio)",
    help: `One of ${Object.keys(FISH_VOICES).join(", ")}, 'default', or a 32-character Fish Audio voice id from fish.audio. Takes effect on the next voice note.`,
    read: ({ db, env }) => {
      const id = readState(db, "voice.fish") ?? String(env.FISH_TTS_VOICE || "").trim();
      if (!id) return "default";
      return Object.entries(FISH_VOICES).find(([, value]) => value === id)?.[0] || id;
    },
    parse: (value) => {
      const raw = String(value ?? "").trim().toLowerCase();
      if (raw === "default") return { ok: true, value: "default" };
      if (FISH_VOICES[raw]) return { ok: true, value: FISH_VOICES[raw] };
      if (/^[0-9a-f]{32}$/.test(raw)) return { ok: true, value: raw };
      return { ok: false, message: `Pick ${Object.keys(FISH_VOICES).join(", ")} or default, or give a 32-character Fish voice id.` };
    },
    apply: ({ db, env, parsed }) => {
      writeState(db, "voice.fish", parsed === "default" ? "" : parsed);
      env.FISH_TTS_VOICE = parsed === "default" ? "" : parsed;
    },
  },
  "access.group": {
    label: "A group's access",
    help: "value is '<jid> <read|send|both|off>'. The chat must already be known.",
    read: ({ db }) =>
      db
        .prepare("SELECT jid, can_read, can_send FROM chat_access ORDER BY updated_at DESC LIMIT 20")
        .all()
        .map((row) => `${row.jid}: ${row.can_send ? "both" : row.can_read ? "read" : "off"}`)
        .join("; ") || "(no chats configured)",
    parse: (value) => {
      const [jid, mode] = String(value ?? "").trim().split(/\s+/);
      if (!JID.test(jid || "")) return { ok: false, message: "Give a chat JID, then read, send, both or off." };
      const wanted = String(mode || "").toLowerCase();
      if (!["read", "send", "both", "off"].includes(wanted))
        return { ok: false, message: "Choose read, send, both or off." };
      return { ok: true, value: `${jid} ${wanted}` };
    },
    apply: ({ db, parsed }) => {
      const [jid, mode] = parsed.split(" ");
      const result = db
        .prepare(
          "UPDATE chat_access SET can_read = ?, can_send = ?, updated_at = ? WHERE jid = ?",
        )
        .run(mode === "read" || mode === "both" ? 1 : 0, mode === "send" || mode === "both" ? 1 : 0, Date.now(), jid);
      if (!result.changes) throw Object.assign(new Error(`There is no known chat ${jid}.`), { code: "NOT_FOUND" });
    },
  },
  "autonomy.enabled": {
    label: "Autonomous work",
    help: "on or off. Off stops goals and routines from starting; chat keeps working.",
    read: ({ env }) =>
      env.SPECTRA_AUTONOMY_KILL === "1" || env.SPECTRA_AUTONOMY_KILL === "true" ? "off" : "on",
    parse: (value) => {
      const raw = String(value ?? "").trim().toLowerCase();
      if (["on", "yes", "true", "enable"].includes(raw)) return { ok: true, value: "on" };
      if (["off", "no", "false", "disable"].includes(raw)) return { ok: true, value: "off" };
      return { ok: false, message: "Say on or off." };
    },
    apply: ({ db, env, parsed }) => {
      writeState(db, "autonomy.enabled", parsed);
      if (parsed === "on") delete env.SPECTRA_AUTONOMY_KILL;
      else env.SPECTRA_AUTONOMY_KILL = "1";
    },
  },
};

/** Apply the stored overrides at boot, so a restart does not undo his changes. */
export function loadSettingOverrides(db, env = process.env) {
  for (const [key, spec] of Object.entries(SETTINGS)) {
    const stored = readState(db, key);
    if (stored === null) continue;
    try {
      if (key.startsWith("budget.")) spec.apply({ db, env, parsed: stored });
      else if (key === "voice.fish") env.FISH_TTS_VOICE = stored;
      else if (key === "autonomy.enabled") {
        if (stored === "off") env.SPECTRA_AUTONOMY_KILL = "1";
        else delete env.SPECTRA_AUTONOMY_KILL;
      }
    } catch {
      // A stale override must not stop the process from starting.
    }
  }
}

/** The value a scheduler or tool should use right now. */
export function settingValue(db, env, key) {
  const spec = SETTINGS[key];
  if (!spec) return null;
  try {
    return spec.read({ db, env });
  } catch {
    return null;
  }
}

export function listSettings({ db, env = process.env } = {}) {
  return Object.entries(SETTINGS).map(([key, spec]) => ({
    key,
    label: spec.label,
    help: spec.help,
    value: spec.read({ db, env }),
  }));
}

export function getSetting({ db, env = process.env, key } = {}) {
  const spec = SETTINGS[key];
  if (!spec) return { ok: false, code: "UNKNOWN_SETTING", message: `There is no setting called ${key}.` };
  return { ok: true, key, label: spec.label, help: spec.help, value: spec.read({ db, env }) };
}

export function proposeSetting({ db, env = process.env, key, value, now = null } = {}) {
  const at = Number(now ?? Date.now());
  const spec = SETTINGS[key];
  if (!spec) return { ok: false, code: "UNKNOWN_SETTING", message: `There is no setting called ${key}.` };
  const parsed = spec.parse(value);
  if (!parsed.ok) return { ok: false, code: "BAD_VALUE", message: parsed.message };
  const current = spec.read({ db, env });
  const stored = Array.isArray(parsed.value)
    ? parsed.value.length
      ? parsed.value.join(", ")
      : "reset"
    : parsed.value;
  // A newer proposal for the same setting replaces the older one. Without this, trying
  // three voices left two proposals waiting, and a later "yes" applied a stale one.
  db.prepare("UPDATE settings_proposals SET status = 'rejected', decided_at = ?, decided_via = 'replaced' WHERE key = ? AND status = 'pending'").run(
    at,
    key,
  );
  const result = db
    .prepare("INSERT INTO settings_proposals(key, value, proposed_at) VALUES (?, ?, ?)")
    .run(key, stored, at);
  return {
    ok: true,
    id: Number(result.lastInsertRowid),
    key,
    label: spec.label,
    from: current,
    to: stored,
    message: `Setting ${spec.label}: ${current} → ${stored}. Nothing has changed yet — say yes to apply it, or no to leave it as it is.`,
  };
}

// A "yes" that arrives long after the question is not an answer to it.
const PROPOSAL_LIFETIME_MS = 30 * 60_000;

function proposalRow(db, id, at = Date.now()) {
  if (id) return db.prepare("SELECT * FROM settings_proposals WHERE id = ?").get(Number(id)) || null;
  return (
    db
      .prepare("SELECT * FROM settings_proposals WHERE status = 'pending' AND proposed_at > ? ORDER BY proposed_at DESC, id DESC LIMIT 1")
      .get(at - PROPOSAL_LIFETIME_MS) || null
  );
}

export function pendingSettingProposal(db, now = Date.now()) {
  return proposalRow(db, null, now);
}

export function decideSettingProposal({ db, env = process.env, id = null, approve, via = "chat", now = null } = {}) {
  const at = Number(now ?? Date.now());
  const row = proposalRow(db, id, at);
  if (!row) return { ok: false, code: "NOT_FOUND", message: "There is no pending setting change with that number." };
  if (row.status !== "pending")
    return { ok: false, code: "ALREADY_DECIDED", message: "That setting change was already decided." };
  const spec = SETTINGS[row.key];
  if (!spec) {
    db.prepare("UPDATE settings_proposals SET status = 'rejected', decided_at = ?, decided_via = ? WHERE id = ?").run(
      at,
      via,
      row.id,
    );
    return { ok: false, code: "UNKNOWN_SETTING", message: "That setting no longer exists, so nothing was changed." };
  }
  const before = spec.read({ db, env });
  if (!approve) {
    db.prepare("UPDATE settings_proposals SET status = 'rejected', decided_at = ?, decided_via = ? WHERE id = ?").run(
      at,
      via,
      row.id,
    );
    return { ok: true, rejected: true, id: row.id, key: row.key, message: `Left ${spec.label} as it is.` };
  }
  const parsed = spec.parse(row.value);
  if (!parsed.ok) {
    db.prepare("UPDATE settings_proposals SET status = 'rejected', decided_at = ?, decided_via = ? WHERE id = ?").run(
      at,
      via,
      row.id,
    );
    return { ok: false, code: "BAD_VALUE", message: parsed.message };
  }
  try {
    spec.apply({ db, env, parsed: parsed.value });
  } catch (error) {
    return { ok: false, code: error?.code || "APPLY_FAILED", message: String(error?.message || error).slice(0, 200) };
  }
  db.prepare("UPDATE settings_proposals SET status = 'approved', decided_at = ?, decided_via = ? WHERE id = ?").run(
    at,
    via,
    row.id,
  );
  const after = spec.read({ db, env });
  try {
    db.prepare("INSERT INTO audit_log(ts, actor, event, detail) VALUES (?, 'owner', 'setting_changed', ?)").run(
      at,
      JSON.stringify({ key: row.key, from: before, to: after, via }),
    );
  } catch {
    // The change is done whether or not the audit write lands.
  }
  return { ok: true, id: row.id, key: row.key, label: spec.label, value: after, message: `${spec.label} is now ${after}.` };
}

const fn = (name, description, properties = {}, required = []) => ({
  type: "function",
  function: {
    name,
    description,
    parameters: { type: "object", properties, required, additionalProperties: false },
  },
});

export const settingsToolDefinitions = [
  fn(
    "settings_list",
    "Read every setting she can change, with its current value: models per task, check-in and news-briefing times, monthly budgets, voice replies, her speaking voice (voice.fish: sarah, hannah, paula, laura, selene, natasha, friendly or default), group access and autonomous work. Use when he asks what can be configured, what a setting is now, or what is left in a budget. Read-only, so it runs without asking.",
  ),
  fn(
    "settings_get",
    "Read one setting by key. Use settings_list first when the key is unknown. Read-only.",
    { key: { type: "string", description: "e.g. model.chat or budget.images" } },
    ["key"],
  ),
  fn(
    "settings_propose",
    "Propose a change to one setting. Nothing takes effect: this records the change and returns a sentence describing what would change and the id he is approving. Tell him that sentence and wait for his yes; if he says no, nothing changes. Use settings_list or settings_get first so the current value is real.",
    {
      key: { type: "string", description: "A key from settings_list, e.g. model.chat" },
      value: { type: "string", description: "The new value, e.g. anthropic/claude-haiku-5.5, 07:30, or sarah for key voice.fish" },
    },
    ["key", "value"],
  ),
];

const settingsSchema = z.object({ key: z.string().trim().min(1).max(60) }).strict();
const proposeSchema = z
  .object({ key: z.string().trim().min(1).max(60), value: z.string().trim().min(1).max(300) })
  .strict();

export function createSettingsTools({ db, env = process.env, now = Date.now } = {}) {
  const handlers = {
    settings_list: () => ({ ok: true, settings: listSettings({ db, env }) }),
    settings_get: (args) => getSetting({ db, env, key: settingsSchema.parse(args).key }),
    settings_propose: (args) => {
      const input = proposeSchema.parse(args);
      return proposeSetting({ db, env, key: input.key, value: input.value, now: now() });
    },
  };
  return {
    toolDefinitions: settingsToolDefinitions,
    handles: (name) => Object.hasOwn(handlers, name),
    async execute(name, args) {
      const handler = handlers[name];
      if (!handler) return { ok: false, code: "UNKNOWN_TOOL", message: `There is no tool named ${name}.` };
      try {
        return handler(args || {});
      } catch (error) {
        if (error instanceof z.ZodError)
          return { ok: false, code: "INVALID_TOOL_ARGS", message: "Those arguments were not valid." };
        return { ok: false, code: "SETTINGS_FAILED", message: "That setting could not be read safely." };
      }
    },
  };
}
