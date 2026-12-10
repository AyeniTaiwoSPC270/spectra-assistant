/**
 * Alarm scheduling rules as pure functions. The server owns the schedule and the app holds the
 * exact-alarm copy; both ask these functions when the next ring is and what escalates if it is ignored.
 */

const MINUTE = 60_000;
const WEEKDAYS = [1, 2, 3, 4, 5];
const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];

function daysFor(repeat) {
  if (repeat === "daily") return EVERY_DAY;
  if (repeat === "weekdays") return WEEKDAYS;
  if (Array.isArray(repeat)) return repeat;
  return EVERY_DAY; // "once": the next occurrence of the time, whatever the day
}

function parseTime(time) {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(time || ""));
  return match ? { hour: Number(match[1]), minute: Number(match[2]) } : null;
}

// Wall-clock parts of a timestamp in an IANA zone.
function partsIn(timezone, ts) {
  const formatted = new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(ts));
  const get = (type) => formatted.find((part) => part.type === type)?.value;
  return {
    year: Number(get("year")),
    month: Number(get("month")),
    day: Number(get("day")),
    weekday: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(get("weekday")),
  };
}

// The timestamp of a wall-clock time in a zone with a fixed offset or none that observes DST for this use.
function wallToTimestamp(timezone, year, month, day, hour, minute) {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  const shown = new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(guess));
  const get = (type) => Number(shown.find((part) => part.type === type)?.value);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"));
  return guess - (asUtc - guess);
}

/** The next time this alarm rings strictly after `now`. */
export function nextRing(alarm, now) {
  const time = parseTime(alarm.time);
  if (!time) return null;
  const timezone = alarm.timezone || "Africa/Lagos";
  const allowed = new Set(daysFor(alarm.repeat));
  const start = partsIn(timezone, now);
  for (let offset = 0; offset < 8; offset += 1) {
    const day = new Date(Date.UTC(start.year, start.month - 1, start.day + offset));
    if (!allowed.has(day.getUTCDay())) continue;
    const candidate = wallToTimestamp(timezone, day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), time.hour, time.minute);
    if (candidate > now) return candidate;
  }
  return null;
}

export function snoozeRing({ ringAt, snoozeCount = 0 }, now, minutes = 9) {
  const base = Math.max(Number(ringAt) || 0, Number(now) || 0);
  return { ringAt: base + Math.max(1, Number(minutes)) * MINUTE, snoozeCount: snoozeCount + 1 };
}

export function validateAlarm({ time, repeat, label = "" }) {
  if (!parseTime(time)) return { ok: false, code: "TIME_INVALID", message: "Give the time as HH:MM, for example 05:30." };
  const named = repeat === "once" || repeat === "daily" || repeat === "weekdays";
  const days = Array.isArray(repeat) && repeat.length > 0 && repeat.every((day) => Number.isInteger(day) && day >= 0 && day <= 6);
  if (!named && !days) return { ok: false, code: "REPEAT_INVALID", message: "Repeat must be once, daily, weekdays or a list of days." };
  if (String(label).length > 80) return { ok: false, code: "LABEL_TOO_LONG", message: "Keep the label under 80 characters." };
  return { ok: true };
}

/**
 * What happens if an alarm is not dismissed, in order. A contact is only ever included when the
 * owner pre-authorised them; the list is never improvised.
 */
export function escalationSteps(alarm, ringAt) {
  const config = alarm?.escalation || {};
  const steps = [
    { type: "ring_again", at: ringAt + (Number(config.ringAgainAfterMin) || 2) * MINUTE },
    { type: "message_owner", at: ringAt + (Number(config.messageOwnerAfterMin) || 5) * MINUTE },
  ];
  const contacts = (config.contacts || [])
    .filter((contact) => contact.authorised === true)
    .sort((a, b) => Number(a.afterMin) - Number(b.afterMin));
  for (const contact of contacts) {
    steps.push({ type: "contact", target: contact.name, action: contact.action === "call" ? "call" : "message", at: ringAt + Number(contact.afterMin) * MINUTE });
  }
  return steps;
}
