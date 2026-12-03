import dayjs from "dayjs";
import customParseFormat from "dayjs/plugin/customParseFormat.js";
import utc from "dayjs/plugin/utc.js";
import timezonePlugin from "dayjs/plugin/timezone.js";
import { z } from "zod";
import { generate as generateWithDefaultProvider } from "./providers/index.js";
import { warnNearLimits } from "./usage.js";
import { currentMood, describeMood } from "./mood.js";
import { stripMarkdown } from "./textStyle.js";
import { localAt, relativeWhen } from "./timeWords.js";
import { createMemoryConsolidator } from "./memoryConsolidate.js";
import { groupSummaryConfigured, maybeSummarizeGroups } from "./groupContext.js";

dayjs.extend(customParseFormat);
dayjs.extend(utc);
dayjs.extend(timezonePlugin);

function localDateTime(now, timezone) {
  return dayjs(now).tz(timezone);
}

function parseSlot(date, value, timezone) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) throw new Error(`Invalid check-in time: ${value}`);
  const result = dayjs.tz(`${date} ${value}`, "YYYY-MM-DD HH:mm", timezone);
  if (!result.isValid()) throw new Error(`Invalid check-in time: ${value}`);
  return result;
}

function logSystemEvent(db, timestamp, event, detail) {
  db.prepare("INSERT INTO audit_log(ts, actor, event, detail) VALUES (?, 'system', ?, ?)").run(
    timestamp,
    event,
    JSON.stringify(detail),
  );
}

function checkinContext(db, now, timezone, slot) {
  const local = localDateTime(now, timezone);
  const start = local.startOf("day").valueOf();
  const end = local.endOf("day").valueOf();
  const clock = (ms) => localDateTime(ms, timezone).format("HH:mm");
  const goals = db.prepare("SELECT id, title FROM goals WHERE status = 'open' ORDER BY created_at DESC LIMIT 20").all();
  const reminders = db
    .prepare("SELECT text, due_at FROM reminders WHERE sent_at IS NULL AND due_at BETWEEN ? AND ? ORDER BY due_at")
    .all(start, end)
    .map((row) => ({ text: row.text, at: clock(row.due_at), when: relativeWhen(now, row.due_at) }));
  const events = db
    .prepare("SELECT title, starts_at, ends_at, notes FROM events WHERE starts_at BETWEEN ? AND ? ORDER BY starts_at")
    .all(start, end)
    .map((row) => ({
      title: row.title,
      at: clock(row.starts_at),
      ...(row.ends_at ? { until: clock(row.ends_at) } : {}),
      when: relativeWhen(now, row.starts_at),
      ...(row.notes ? { notes: row.notes } : {}),
    }));
  const wins = db
    .prepare("SELECT text FROM wins WHERE created_at BETWEEN ? AND ? ORDER BY created_at DESC LIMIT 5")
    .all(start, end);
  return {
    date: local.format("dddd, YYYY-MM-DD"),
    now: local.format("HH:mm"),
    slot,
    goals,
    reminders,
    events,
    wins,
  };
}

function checkinStateKey(slot, date) {
  return `checkin:${slot}:${date}`;
}

const ROUTE_ENV = {
  chat: "SPECTRA_ROUTE_CHAT",
  checkin: "SPECTRA_ROUTE_CHECKIN",
  initiative: "SPECTRA_ROUTE_INITIATIVE",
};

function hasRoute(db, env, task) {
  const row = db.prepare("SELECT models FROM provider_routes WHERE task = ?").get(task);
  if (row) {
    try {
      return JSON.parse(row.models).length > 0;
    } catch {
      return false;
    }
  }
  return Boolean(
    String(env[ROUTE_ENV[task]] || "")
      .split(",")
      .some((model) => model.trim()),
  );
}

/** Initiative follows the chat models when it has no route of its own. */
function routeConfigured(db, env, task) {
  if (hasRoute(db, env, task)) return true;
  return task === "initiative" && hasRoute(db, env, "chat");
}

function runDailyRetention(db, timestamp, timezone) {
  const date = localDateTime(timestamp, timezone).format("YYYY-MM-DD");
  const row = db.prepare("SELECT value FROM state WHERE key = 'retention:last_run'").get();
  try {
    if (row && JSON.parse(row.value).date === date) return { skipped: true };
  } catch {
    // A malformed retention marker is treated as not yet run; the cleanup is idempotent.
  }

  const conversationDays = Math.max(1, Number.parseInt(process.env.CONVERSATION_RETENTION_DAYS || "90", 10) || 90);
  const conversationCutoff = timestamp - conversationDays * 86_400_000;
  const result = db.transaction(() => {
    let chatRowsDeleted = 0;
    let guestTurnsDeleted = 0;
    let groupSignalsDeleted = 0;
    let groupOutboundDeleted = 0;
    let groupNotesDeleted = 0;
    let groupSummariesDeleted = 0;
    for (const chat of db.prepare("SELECT jid, retention_days FROM chat_access").all()) {
      const cutoff = timestamp - Math.max(0, chat.retention_days) * 86_400_000;
      chatRowsDeleted += db.prepare("DELETE FROM chat_log WHERE jid = ? AND ts < ?").run(chat.jid, cutoff).changes;
      // A member's guest turns and the group's signals follow the group's own clock,
      // so switching a group to a shorter retention also forgets the conversations
      // that happened there, not just the archived lines.
      guestTurnsDeleted += db.prepare("DELETE FROM guest_log WHERE chat_jid = ? AND ts < ?").run(chat.jid, cutoff).changes;
      groupSignalsDeleted += db
        .prepare("DELETE FROM group_signals WHERE chat_jid = ? AND ts < ?")
        .run(chat.jid, cutoff).changes;
      groupOutboundDeleted += db
        .prepare("DELETE FROM group_outbound WHERE chat_jid = ? AND ts < ?")
        .run(chat.jid, cutoff).changes;
      // Notes and summaries are about the room's messages, so they expire with them.
      groupNotesDeleted += db
        .prepare("DELETE FROM group_notes WHERE chat_jid = ? AND created_at < ?")
        .run(chat.jid, cutoff).changes;
      groupSummariesDeleted += db
        .prepare("DELETE FROM group_summaries WHERE chat_jid = ? AND ts < ?")
        .run(chat.jid, cutoff).changes;
    }
    const conversationsDeleted = db.prepare("DELETE FROM conversations WHERE ts < ?").run(conversationCutoff).changes;
    db.prepare("INSERT OR REPLACE INTO state(key, value) VALUES ('retention:last_run', ?)").run(
      JSON.stringify({ date, ts: timestamp }),
    );
    return {
      chatRowsDeleted,
      guestTurnsDeleted,
      groupSignalsDeleted,
      groupOutboundDeleted,
      groupNotesDeleted,
      groupSummariesDeleted,
      conversationsDeleted,
    };
  })();
  return { skipped: false, ...result };
}

function hasCheckinState(db, key) {
  return Boolean(db.prepare("SELECT key FROM state WHERE key = ?").get(key));
}

function saveCheckinState(db, key, status, now) {
  db.prepare("INSERT OR REPLACE INTO state(key, value) VALUES (?, ?)").run(key, JSON.stringify({ status, ts: now }));
}

function intSetting(value, fallback) {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isFinite(parsed) ? Math.max(0, parsed) : fallback;
}

/** Her own decision to speak, with the day's limits read from the environment. */
function initiativeSettings(env) {
  return {
    checks: Math.min(12, intSetting(env.INITIATIVE_CHECKS_PER_DAY, 3)),
    cap: Math.min(12, intSetting(env.INITIATIVE_PER_DAY, 2)),
    start: env.INITIATIVE_START || "10:00",
    end: env.INITIATIVE_END || "21:00",
    minGapMin: intSetting(env.INITIATIVE_MIN_GAP_MIN, 120),
  };
}

// A yes with nothing in it would be an invented reason to speak, so the shape is enforced.
const initiativeReplySchema = z
  .object({ speak: z.boolean(), text: z.string().trim().max(800).optional().default("") })
  .strict();

const INITIATIVE_PROMPT = [
  "Decide whether you want to message him right now, unprompted, as yourself.",
  "Speak only when there is something real: something he told you that is coming up, a goal he is stuck on, or a thought that genuinely follows from your last exchange.",
  "Never invent an event, a memory, a feeling, or a reason to speak, and never mention that you were deciding whether to.",
  "If nothing real is there, stay quiet.",
  'Reply with JSON only: {"speak": true, "text": "<the message>"} or {"speak": false}.',
].join("\n");

function initiativeContext(db, now, timezone) {
  const local = localDateTime(now, timezone);
  const turns = db.prepare("SELECT role, text FROM conversations ORDER BY ts DESC, id DESC LIMIT 8").all().reverse();
  const goals = db.prepare("SELECT id, title FROM goals WHERE status = 'open' ORDER BY created_at DESC LIMIT 5").all();
  const reminders = db
    .prepare(
      "SELECT text, due_at FROM reminders WHERE sent_at IS NULL AND due_at BETWEEN ? AND ? ORDER BY due_at LIMIT 5",
    )
    .all(now, now + 86_400_000)
    .map((row) => ({ text: row.text, at: localAt(row.due_at, timezone, now), when: relativeWhen(now, row.due_at) }));
  const lastOwner = db
    .prepare("SELECT text, ts FROM conversations WHERE role = 'user' ORDER BY ts DESC, id DESC LIMIT 1")
    .get();
  return {
    localTime: local.format("dddd, YYYY-MM-DD HH:mm"),
    mood: describeMood(currentMood(db)),
    recentTurns: turns,
    openGoals: goals,
    remindersComingUp: reminders,
    lastOwnerMessage: lastOwner
      ? { when: localDateTime(lastOwner.ts, timezone).format("YYYY-MM-DD HH:mm"), text: lastOwner.text }
      : null,
  };
}

export function createScheduler({
  db,
  sendText,
  provider = { generate: generateWithDefaultProvider },
  timezone = process.env.TIMEZONE || "Africa/Lagos",
  env = process.env,
  morning = env.SPECTRA_MORNING || "07:30",
  evening = env.SPECTRA_EVENING || "21:00",
  checkinCatchupWindowMin = Number(env.CHECKIN_CATCHUP_WINDOW_MIN) || 120,
  // The football card, on a clock rather than on a question. Null without a key,
  // which is the same rule every other integration follows.
  betting = null,
  bettingPreviewAt = env.SPECTRA_BETTING_PREVIEW_AT || "08:00",
  bettingCatchupWindowMin = Number(env.BETTING_CATCHUP_WINDOW_MIN) || 180,
  // The daily headlines. Null when no news source is wired, which keeps the slot
  // inactive rather than sending an apology on a schedule.
  newsSource = null,
  newsBriefingAt = env.SPECTRA_NEWS_BRIEFING_AT || "off",
  newsBriefingCatchupWindowMin = Number(env.NEWS_BRIEFING_CATCHUP_WINDOW_MIN) || 180,
  now = Date.now,
  intervalMs = 30_000,
  // Nightly memory upkeep, at most once per local day. Injectable so a test can watch
  // the exact moment it runs.
  memoryConsolidator = createMemoryConsolidator({ db, provider, env, timezone, now }),
  // Watchers, brief, follow-through and the nightly look back. Null in tests that do
  // not exercise proactivity, so an absent feature costs nothing.
  proactivity = null,
  routines = null,
  // The daily list of ideas. Null in tests that do not exercise it.
  feed = null,
}) {
  if (!db) throw new TypeError("Scheduler requires a database");
  if (typeof sendText !== "function") throw new TypeError("Scheduler requires sendText(text, metadata)");
  let timer = null;
  let ticking = false;
  let activeTick = null;

  async function fireReminder(row, timestamp) {
    const late = timestamp - row.due_at > 120_000;
    const text = late ? `This reminder is late: ${row.text}` : `Reminder: ${row.text}`;
    await sendText(text, { kind: "reminder", id: row.id });
    const result = db
      .prepare("UPDATE reminders SET sent_at = ?, was_late = ? WHERE id = ? AND sent_at IS NULL")
      .run(timestamp, late ? 1 : 0, row.id);
    if (result.changes) logSystemEvent(db, timestamp, "reminder_sent", { id: row.id, was_late: late });
    return result.changes === 1;
  }

  /** A value he changed from a conversation wins over the one baked in at startup. */
  function settingOverride(key) {
    try {
      return db.prepare("SELECT value FROM state WHERE key = ?").get(`setting.${key}`)?.value ?? null;
    } catch {
      return null;
    }
  }

  async function fireCheckin(slot, local, dueAt, timestamp) {
    const key = checkinStateKey(slot, local.format("YYYY-MM-DD"));
    if (hasCheckinState(db, key)) return false;
    const age = timestamp - dueAt.valueOf();
    if (age < 0 || age > checkinCatchupWindowMin * 60_000) return false;
    if (!routeConfigured(db, env, "checkin")) return false;

    const context = checkinContext(db, timestamp, timezone, slot);
    const result = await provider.generate({
      task: "checkin",
      lane: "owner",
      messages: [
        {
          role: "system",
          content:
            "Write a concise, supportive daily check-in for the owner. Use only the supplied goals, wins, reminders, and schedule; do not invent facts or create actions. Times are already worked out: use the `when` and `at` values exactly as given, and never calculate or round a time yourself.",
        },
        { role: "user", content: JSON.stringify(context) },
      ],
      tools: [],
      maxTokens: 500,
      temperature: 0.6,
    });
    const message = stripMarkdown(String(result.text || "")).trim();
    if (!message) throw new Error("Check-in provider returned empty text");
    await sendText(message, { kind: "checkin", slot });
    const keyValue = checkinStateKey(slot, local.format("YYYY-MM-DD"));
    db.transaction(() => {
      saveCheckinState(db, keyValue, "sent", timestamp);
      logSystemEvent(db, timestamp, "checkin_sent", { slot, date: local.format("YYYY-MM-DD") });
    })();
    return true;
  }

  /**
   * One bounded check per slot inside her waking window, never more than the
   * day's cap. Every decision is audited as metadata; the message body never is.
   */
  /**
   * One short headline list a day, at the time he chose. The headlines are fetched,
   * never written: no model stands between the source and his phone, so no story can
   * be invented by a paraphrase.
   */
  async function maybeSendNewsBriefing(timestamp) {
    if (typeof newsSource !== "function") return { sent: false };
    const at = settingOverride("schedule.news_briefing") || newsBriefingAt || "off";
    if (at === "off" || at === "none") return { sent: false };
    const local = localDateTime(timestamp, timezone);
    const date = local.format("YYYY-MM-DD");
    const key = `news_briefing:${date}`;
    if (hasCheckinState(db, key)) return { sent: false };
    let dueAt;
    try {
      dueAt = parseSlot(date, at, timezone);
    } catch {
      return { sent: false };
    }
    const age = timestamp - dueAt.valueOf();
    if (age < 0 || age > newsBriefingCatchupWindowMin * 60_000) return { sent: false };
    const result = await newsSource().catch((error) => ({ ok: false, code: error?.code || "NEWS_FAILED" }));
    if (!result?.ok || !Array.isArray(result.headlines) || !result.headlines.length) {
      logSystemEvent(db, timestamp, "news_briefing_skipped", {
        reason: String(result?.code || "empty").slice(0, 60),
      });
      return { sent: false };
    }
    const lines = result.headlines
      .slice(0, 6)
      .map((headline, index) => `${index + 1}. ${headline.title}${headline.source ? ` — ${headline.source}` : ""}`);
    const text = stripMarkdown(`${result.label || "Today's headlines"}\n\n${lines.join("\n")}`);
    await sendText(text, { kind: "news", slot: "briefing" });
    db.transaction(() => {
      saveCheckinState(db, key, "sent", timestamp);
      logSystemEvent(db, timestamp, "news_briefing_sent", { headlines: result.headlines.length });
    })();
    return { sent: true };
  }

  async function maybeSendInitiative(timestamp) {
    const settings = initiativeSettings(env);
    if (!settings.checks || !settings.cap) return { checked: false };
    const local = localDateTime(timestamp, timezone);
    const date = local.format("YYYY-MM-DD");
    let windowStart;
    let windowEnd;
    try {
      windowStart = parseSlot(date, settings.start, timezone);
      windowEnd = parseSlot(date, settings.end, timezone);
    } catch {
      logSystemEvent(db, timestamp, "initiative_skipped", { reason: "bad_window" });
      return { checked: false, skipped: "bad_window" };
    }
    const nowMs = local.valueOf();
    // Outside the window he is asleep: stay quiet without a model call or a log line.
    if (windowEnd <= windowStart || nowMs < windowStart.valueOf() || nowMs >= windowEnd.valueOf())
      return { checked: false };

    // No model route means she cannot choose anything, so this is not a decision
    // and is not logged: the same rule the check-in scheduler already follows.
    if (!routeConfigured(db, env, "initiative")) return { checked: false, skipped: "no_route" };

    const span = windowEnd.valueOf() - windowStart.valueOf();
    const slot = Math.min(settings.checks - 1, Math.floor(((nowMs - windowStart.valueOf()) / span) * settings.checks));
    const key = `initiative:check:${date}:${slot}`;
    if (hasCheckinState(db, key)) return { checked: false };
    // Marked before the call so a crash cannot buy a second check in this slot.
    saveCheckinState(db, key, "attempted", timestamp);

    const dayStart = local.startOf("day").valueOf();
    const sentToday = db
      .prepare("SELECT COUNT(*) AS c FROM audit_log WHERE event = 'initiative_sent' AND ts >= ? AND ts < ?")
      .get(dayStart, dayStart + 86_400_000).c;
    if (sentToday >= settings.cap) {
      logSystemEvent(db, timestamp, "initiative_skipped", { reason: "daily_cap", slot });
      return { checked: true, skipped: "daily_cap" };
    }
    const lastSent = db
      .prepare("SELECT ts FROM audit_log WHERE event = 'initiative_sent' ORDER BY ts DESC LIMIT 1")
      .get();
    if (lastSent && settings.minGapMin > 0 && timestamp - lastSent.ts < settings.minGapMin * 60_000) {
      logSystemEvent(db, timestamp, "initiative_skipped", { reason: "min_gap", slot });
      return { checked: true, skipped: "min_gap" };
    }

    logSystemEvent(db, timestamp, "initiative_tick", { slot, date });
    const result = await provider.generate({
      task: "initiative",
      lane: "owner",
      messages: [
        { role: "system", content: INITIATIVE_PROMPT },
        { role: "user", content: JSON.stringify(initiativeContext(db, timestamp, timezone)) },
      ],
      tools: [],
      responseSchema: initiativeReplySchema,
      maxTokens: 500,
      temperature: 0.9,
    });
    let decision;
    try {
      decision = JSON.parse(String(result.text || ""));
    } catch {
      logSystemEvent(db, timestamp, "initiative_skipped", { reason: "invalid_output", slot });
      return { checked: true, skipped: "invalid_output" };
    }
    if (!decision?.speak) {
      logSystemEvent(db, timestamp, "initiative_skipped", { reason: "chose_silence", slot });
      return { checked: true, skipped: "chose_silence" };
    }
    const text = stripMarkdown(decision.text || "").trim();
    if (!text) {
      logSystemEvent(db, timestamp, "initiative_skipped", { reason: "empty", slot });
      return { checked: true, skipped: "empty" };
    }
    await sendText(text, { kind: "initiative" });
    logSystemEvent(db, timestamp, "initiative_sent", { slot, chars: text.length });
    return { checked: true, sent: true };
  }

  /**
   * One card a day, before the first kick-off. It is sent once: the state key is the
   * date, so a restart at nine in the morning does not send it a second time.
   */
  async function maybeSendBettingPreview(timestamp) {
    if (!betting?.enabled) return { sent: false, skipped: "no_key" };
    let dueAt;
    try {
      dueAt = parseSlot(localDateTime(timestamp, timezone).format("YYYY-MM-DD"), bettingPreviewAt, timezone);
    } catch {
      return { sent: false, skipped: "bad_time" };
    }
    const age = timestamp - dueAt.valueOf();
    if (age < 0 || age > bettingCatchupWindowMin * 60_000) return { sent: false, skipped: "outside_window" };
    const key = `betting:morning:${dueAt.format("YYYY-MM-DD")}`;
    if (hasCheckinState(db, key)) return { sent: false, skipped: "already_sent" };
    saveCheckinState(db, key, "attempted", timestamp);
    const card = await betting.morningPreview();
    if (!card.ok || !card.text) {
      logSystemEvent(db, timestamp, "betting_preview_skipped", { code: card.code || "empty" });
      return { sent: false, skipped: card.code || "empty" };
    }
    if (!card.card?.fixtures?.length) {
      logSystemEvent(db, timestamp, "betting_preview_skipped", { reason: "no_fixtures" });
      return { sent: false, skipped: "no_fixtures" };
    }
    await sendText(card.text, { kind: "betting_preview" });
    saveCheckinState(db, key, "sent", timestamp);
    logSystemEvent(db, timestamp, "betting_preview_sent", { fixtures: card.card.fixtures.length });
    return { sent: true, fixtures: card.card.fixtures.length };
  }

  async function tick() {
    if (ticking) return { skipped: true };
    ticking = true;
    const timestamp = Number(now());
    const sentReminders = [];
    const failedReminders = [];
    const sentCheckins = [];
    const failedCheckins = [];
    try {
      const retention = runDailyRetention(db, timestamp, timezone);
      const due = db
        .prepare("SELECT id, text, due_at FROM reminders WHERE sent_at IS NULL AND due_at <= ? ORDER BY due_at, id")
        .all(timestamp);
      for (const reminder of due) {
        try {
          if (await fireReminder(reminder, timestamp)) sentReminders.push(reminder.id);
        } catch (error) {
          failedReminders.push(reminder.id);
          // The reason was dropped, so a failed reminder said only that it failed.
          logSystemEvent(db, timestamp, "reminder_send_failed", {
            id: reminder.id,
            reason: String(error?.message || error).slice(0, 200),
          });
        }
      }

      const local = localDateTime(timestamp, timezone);
      const date = local.format("YYYY-MM-DD");
      for (const [slot, fallbackAt] of [
        ["morning", morning],
        ["evening", evening],
      ]) {
        const value = settingOverride(`schedule.checkin_${slot}`) || fallbackAt;
        if (value === "off" || value === "none") continue;
        const key = checkinStateKey(slot, date);
        if (hasCheckinState(db, key)) continue;
        let dueAt;
        try {
          dueAt = parseSlot(date, value, timezone);
        } catch {
          continue;
        }
        try {
          if (await fireCheckin(slot, local, dueAt, timestamp)) sentCheckins.push(slot);
        } catch (error) {
          failedCheckins.push(slot);
          logSystemEvent(db, timestamp, "checkin_send_failed", {
            slot,
            date,
            reason: String(error?.message || error).slice(0, 200),
          });
        }
      }
      let initiative = { checked: false };
      try {
        initiative = await maybeSendInitiative(timestamp);
      } catch (error) {
        logSystemEvent(db, timestamp, "initiative_skipped", {
          reason: "failed",
          error: String(error?.message || error).slice(0, 200),
        });
      }
      let bettingPreview = { sent: false };
      try {
        bettingPreview = await maybeSendBettingPreview(timestamp);
      } catch {
        logSystemEvent(db, timestamp, "betting_preview_skipped", { reason: "failed" });
      }
      let newsBriefing = { sent: false };
      try {
        newsBriefing = await maybeSendNewsBriefing(timestamp);
      } catch {
        logSystemEvent(db, timestamp, "news_briefing_skipped", { reason: "failed" });
      }
      // Nightly memory upkeep: merge restatements, expire dated facts, flag
      // contradictions. One pass a day, and a failure is logged, never thrown.
      let memoryDigest = null;
      try {
        memoryDigest = await memoryConsolidator.maybeRun(timestamp);
      } catch (error) {
        logSystemEvent(db, timestamp, "memory_consolidate_failed", {
          step: "nightly",
          reason: String(error?.message || error).slice(0, 120),
        });
      }
      // Budget warnings ride the existing tick. They are one-per-limit-per-month,
      // so the extra state reads are the whole cost.
      let usageWarnings = [];
      try {
        usageWarnings = await warnNearLimits({ db, env, now: timestamp, timezone, sendText });
      } catch {
        logSystemEvent(db, timestamp, "usage_warning_failed", {});
      }
      let scheduledRoutines = null;
      if (routines?.tick) {
        try {
          scheduledRoutines = await routines.tick();
        } catch (error) {
          logSystemEvent(db, timestamp, "routine_tick_failed", {
            reason: String(error?.message || error).slice(0, 160),
          });
        }
      }
      // Group summaries share the summarize route. Without one there is no group
      // summary at all: the raw lines stay as they are and nothing is invented.
      let groupContext = null;
      if (groupSummaryConfigured(db, env)) {
        try {
          groupContext = await maybeSummarizeGroups({ db, provider, now: () => timestamp });
        } catch (error) {
          logSystemEvent(db, timestamp, "group_summary_failed", {
            reason: String(error?.message || error).slice(0, 160),
          });
        }
      }
      let proactive = null;
      if (proactivity?.tick) {
        try {
          proactive = await proactivity.tick();
        } catch (error) {
          logSystemEvent(db, timestamp, "proactive_tick_failed", {
            reason: String(error?.message || error).slice(0, 160),
          });
        }
      }
      let ideas = null;
      if (feed?.tick) {
        try {
          ideas = await feed.tick();
        } catch (error) {
          logSystemEvent(db, timestamp, "feed_tick_failed", {
            reason: String(error?.message || error).slice(0, 160),
          });
        }
      }
      return {
        retention,
        sentReminders,
        failedReminders,
        sentCheckins,
        failedCheckins,
        initiative,
        bettingPreview,
        newsBriefing,
        usageWarnings,
        memoryDigest,
        groupContext,
        proactive,
        ideas,
        scheduledRoutines,
      };
    } finally {
      ticking = false;
    }
  }

  function start() {
    if (timer) return;
    const run = () => {
      if (activeTick) return;
      activeTick = tick()
        // A tick that throws used to disappear. Whatever it broke — reminders, the
        // check-in, initiative — then stayed broken with no line anywhere.
        .catch((error) =>
          logSystemEvent(db, Number(now()), "scheduler_tick_failed", {
            reason: String(error?.message || error).slice(0, 200),
          }),
        )
        .finally(() => {
          activeTick = null;
        });
    };
    run();
    timer = setInterval(run, intervalMs);
  }

  async function stop() {
    if (timer) clearInterval(timer);
    timer = null;
    if (activeTick) await activeTick;
  }

  return { tick, start, stop, maybeSendBettingPreview };
}
