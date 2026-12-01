import dayjs from "dayjs";
import utc from "dayjs/plugin/utc.js";
import timezonePlugin from "dayjs/plugin/timezone.js";

dayjs.extend(utc);
dayjs.extend(timezonePlugin);

/**
 * "in 29 minutes", "in 1 hour 44 minutes", "40 minutes ago", worked out from the
 * timestamps. A model handed epoch milliseconds wrote "in about an hour" for things
 * that were twenty minutes away; the arithmetic is code's job, never the prompt's.
 */
export function relativeWhen(fromMs, toMs) {
  const minutes = Math.round((Number(toMs) - Number(fromMs)) / 60_000);
  if (minutes === 0) return "now";
  const span = Math.abs(minutes);
  const days = Math.floor(span / 1440);
  const hours = Math.floor((span % 1440) / 60);
  const rest = span % 60;
  const parts = [];
  if (days) parts.push(`${days} day${days === 1 ? "" : "s"}`);
  if (hours) parts.push(`${hours} hour${hours === 1 ? "" : "s"}`);
  // Past a day, minutes are noise.
  if (rest && !days) parts.push(`${rest} minute${rest === 1 ? "" : "s"}`);
  return minutes > 0 ? `in ${parts.join(" ")}` : `${parts.join(" ")} ago`;
}

/** The wall-clock form of a timestamp in his zone: "Tue 2 Jun 08:00", or "08:00" for today. */
export function localAt(ms, timezone, nowMs = null) {
  const at = dayjs(Number(ms)).tz(timezone);
  if (nowMs !== null && at.isSame(dayjs(Number(nowMs)).tz(timezone), "day")) return at.format("HH:mm");
  return at.format("ddd D MMM HH:mm");
}
