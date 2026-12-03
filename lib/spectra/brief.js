import { startOfLocalDay } from "./proactivity.js";

const HOUR = 3_600_000;
const MUTED_KEY = "brief:muted";
const LAST_KEY = "brief:last";
const MAX_PER_SECTION = 6;
const MAX_TEXT = 1900;
const ASKS = /\?|invoice|payment|overdue|urgent|deadline|due |action required|reminder|confirm/i;

const clean = (value, max = 140) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);

/** A mute key is a source: "from:ada@x.com" or "event:standup". Anything else is refused. */
export function normaliseMuteKey(value) {
  const key = String(value ?? "").trim().toLowerCase().slice(0, 120);
  return /^(from|event|task):[^\s].*$/.test(key) ? key : null;
}

/**
 * The morning brief: what ran while he slept, what is on today, what the mailbox holds, and what
 * is waiting on him. Everything is read-only and deterministic: nothing is sent, nothing is made
 * up, and every item says why it is there and what source it came from so he can mute that source.
 */
export function createBrief({ db, now = Date.now, timezone = "Africa/Lagos", readInbox = null, readCalendar = null } = {}) {
  if (!db) throw new TypeError("The brief needs a database");

  function muted() {
    try {
      const row = db.prepare("SELECT value FROM state WHERE key = ?").get(MUTED_KEY);
      const list = row ? JSON.parse(row.value) : [];
      return Array.isArray(list) ? list.filter((key) => typeof key === "string") : [];
    } catch {
      return [];
    }
  }

  function saveMuted(list) {
    db.prepare("INSERT OR REPLACE INTO state(key, value) VALUES (?, ?)").run(MUTED_KEY, JSON.stringify([...new Set(list)].slice(0, 200)));
  }

  const clock = (value) =>
    new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(Number(value)));

  function overnight(ts) {
    const rows = db
      .prepare("SELECT id, goal, state, failure_reason, updated_at FROM runs WHERE updated_at >= ? AND state IN ('done', 'failed', 'cancelled') ORDER BY id DESC LIMIT 12")
      .all(ts - 16 * HOUR);
    return rows.map((run) => ({
      id: `task:${run.id}`,
      text: `Task #${run.id} ${run.state === "done" ? "finished" : run.state}: ${clean(run.goal, 90)}`,
      why: run.state === "done" ? `it finished at ${clock(run.updated_at)}` : `it stopped at ${clock(run.updated_at)}${run.failure_reason ? ` (${clean(run.failure_reason, 40)})` : ""}`,
      mute: `task:${run.id}`,
    }));
  }

  async function calendarItems(ts, notes) {
    let events = null;
    let source = "your calendar";
    if (readCalendar) {
      try {
        const result = await readCalendar();
        if (result?.ok && Array.isArray(result.events)) {
          source = "your Google Calendar";
          const dayStart = startOfLocalDay(ts, timezone);
          events = result.events
            .map((event) => ({ title: event.title, at: Date.parse(event.start), location: event.location }))
            .filter((event) => Number.isFinite(event.at) && event.at >= dayStart && event.at < dayStart + 86_400_000);
        }
      } catch {
        // Falls back to the calendar she keeps herself.
      }
    }
    if (!events) {
      if (readCalendar) notes.push("Google Calendar is not connected, so this is the calendar I keep myself.");
      const dayStart = startOfLocalDay(ts, timezone);
      events = db
        .prepare("SELECT title, starts_at AS at FROM events WHERE starts_at >= ? AND starts_at < ? ORDER BY starts_at")
        .all(dayStart, dayStart + 86_400_000);
    }
    return events.map((event, index) => ({
      id: `event:${index}`,
      text: `${clock(event.at)} ${clean(event.title, 90)}${event.location ? ` at ${clean(event.location, 50)}` : ""}`,
      why: `it is on ${source} today`,
      mute: `event:${clean(event.title, 80).toLowerCase()}`,
    }));
  }

  async function inboxItems(ts, notes) {
    if (!readInbox) return [];
    let result;
    try {
      result = await readInbox();
    } catch {
      result = null;
    }
    if (!result?.ok || !Array.isArray(result.messages)) {
      notes.push("I could not read the mailbox just now.");
      return [];
    }
    return result.messages
      .filter((message) => message.date && Date.parse(message.date) >= ts - 24 * HOUR)
      .map((message) => {
        const asks = ASKS.test(String(message.subject || ""));
        return {
          id: `mail:${message.id}`,
          text: `${clean(message.from, 40)}: ${clean(message.subject, 90)}`,
          why: `it arrived at ${clock(Date.parse(message.date))}${asks ? " and the subject looks like it needs an answer" : ""}`,
          mute: message.address ? `from:${String(message.address).toLowerCase()}` : null,
        };
      });
  }

  function followUps(ts) {
    const dayStart = startOfLocalDay(ts, timezone);
    const items = [];
    for (const run of db.prepare("SELECT id, goal, state FROM runs WHERE state IN ('waiting_approval', 'paused') ORDER BY id DESC LIMIT 6").all())
      items.push({
        id: `task:wait:${run.id}`,
        text: `Task #${run.id} is ${run.state === "paused" ? "paused" : "waiting for your go-ahead"}: ${clean(run.goal, 80)}`,
        why: run.state === "paused" ? "you or the clock paused it, and it will not move until you resume it" : "she will not start until you say go ahead",
        mute: `task:${run.id}`,
      });
    for (const reminder of db
      .prepare("SELECT text, due_at FROM reminders WHERE sent_at IS NULL AND due_at >= ? AND due_at < ? ORDER BY due_at")
      .all(dayStart, dayStart + 86_400_000))
      items.push({ id: `reminder:${reminder.due_at}`, text: `${clock(reminder.due_at)} ${clean(reminder.text, 90)}`, why: "you set this reminder", mute: null });
    for (const goal of db.prepare("SELECT title FROM goals WHERE status = 'open' ORDER BY created_at DESC LIMIT 4").all())
      items.push({ id: `goal:${clean(goal.title, 30)}`, text: `Open goal: ${clean(goal.title, 90)}`, why: "it is still open", mute: null });
    return items;
  }

  /** The structured brief. Pure reading: calling it twice changes nothing. */
  async function compose() {
    const ts = Number(now());
    const hidden = new Set(muted());
    const notes = [];
    const allowed = (item) => !item.mute || !hidden.has(item.mute);
    const sections = [
      { id: "overnight", title: "While you slept", items: overnight(ts).filter(allowed) },
      { id: "calendar", title: "Today", items: (await calendarItems(ts, notes)).filter(allowed) },
      { id: "inbox", title: "Inbox (read only, nothing sent)", items: (await inboxItems(ts, notes)).filter(allowed) },
      { id: "followup", title: "Waiting on you", items: followUps(ts).filter(allowed) },
    ].filter((section) => section.items.length);
    return { generatedAt: ts, sections, notes, muted: [...hidden], text: render(sections, notes) };
  }

  function render(sections, notes) {
    if (!sections.length) return ["Good morning. Nothing needs you and nothing ran overnight. A clear day.", ...notes].join("\n");
    const lines = ["Good morning."];
    for (const section of sections) {
      lines.push("", section.title);
      for (const item of section.items.slice(0, MAX_PER_SECTION)) lines.push(`· ${item.text} (${item.why})`);
      if (section.items.length > MAX_PER_SECTION) lines.push(`· and ${section.items.length - MAX_PER_SECTION} more`);
    }
    if (notes.length) lines.push("", ...notes);
    lines.push("", "Open Me, Morning brief, to mute a sender or an event.");
    const text = lines.join("\n");
    return text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT - 1).trimEnd()}…` : text;
  }

  return {
    compose,
    muted,
    mute(value) {
      const key = normaliseMuteKey(value);
      if (!key) return null;
      saveMuted([...muted(), key]);
      return key;
    },
    unmute(value) {
      const key = normaliseMuteKey(value);
      if (!key) return null;
      saveMuted(muted().filter((existing) => existing !== key));
      return key;
    },
    /** Remembers the brief that was sent, so the app can show exactly what he was told. */
    remember(brief) {
      db.prepare("INSERT OR REPLACE INTO state(key, value) VALUES (?, ?)").run(LAST_KEY, JSON.stringify({ generatedAt: brief.generatedAt, sections: brief.sections, notes: brief.notes }));
    },
  };
}
