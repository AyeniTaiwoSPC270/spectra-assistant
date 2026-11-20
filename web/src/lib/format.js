const fallbackZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

export const timeZone = import.meta.env.VITE_TIMEZONE || fallbackZone;

export function localDate(value, withTime = false) {
  if (!value) return "—";
  return new Intl.DateTimeFormat("en", {
    timeZone,
    dateStyle: "medium",
    ...(withTime ? { timeStyle: "short" } : {}),
  }).format(new Date(Number(value)));
}

/** Value for a datetime-local input, in the configured zone rather than the browser's. */
export function toDateTimeInput(value) {
  if (!value) return "";
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    })
      .formatToParts(new Date(Number(value)))
      .map((part) => [part.type, part.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

/** A datetime-local value typed by the owner, back to an epoch in the configured zone. */
export function fromDateTimeInput(value) {
  if (!value) return NaN;
  const [date, time = "00:00"] = value.split("T");
  const [year, month, day] = date.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  // The input is wall-clock time in `timeZone`; resolve it by asking how far that zone
  // is from UTC at this instant, then correcting once for DST boundaries.
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  const offsetAt = (instant) => {
    const formatted = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    }).formatToParts(new Date(instant));
    const values = Object.fromEntries(formatted.map((part) => [part.type, part.value]));
    return (
      Date.UTC(
        Number(values.year),
        Number(values.month) - 1,
        Number(values.day),
        Number(values.hour) % 24,
        Number(values.minute),
        Number(values.second),
      ) - instant
    );
  };
  const firstOffset = offsetAt(guess);
  const resolved = guess - firstOffset;
  const secondOffset = offsetAt(resolved);
  return secondOffset === firstOffset ? resolved : guess - secondOffset;
}
