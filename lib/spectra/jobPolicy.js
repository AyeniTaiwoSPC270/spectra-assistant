/**
 * The rules for long jobs, kept as pure functions so they can be tested with a fake clock
 * and used by the runner without it knowing the numbers.
 */

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export const JOB_LIMITS = {
  workMinutes: 48 * 60,
  watchMinutes: 14 * 24 * 60,
  defaultMinutes: 30,
};

export const SPEND_WARN_AT = 0.8;
export const APPROVAL_REMIND_FIRST_MS = HOUR;
export const APPROVAL_REMIND_REPEAT_MS = DAY;
export const APPROVAL_PARK_MS = DAY;

/** A job's time window in minutes: work jobs up to 48 hours, watches up to 14 days. */
export function clampJobMinutes(value, kind = "work") {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return JOB_LIMITS.defaultMinutes;
  const max = kind === "watch" ? JOB_LIMITS.watchMinutes : JOB_LIMITS.workMinutes;
  return Math.min(max, Math.max(1, Math.round(parsed)));
}

/** `ok` below 80 percent of the ceiling, `warn` from 80, `pause` at 100. */
export function spendLevel(spentUsd, ceilingUsd) {
  const spent = Number(spentUsd);
  const ceiling = Number(ceilingUsd);
  if (!Number.isFinite(spent) || !Number.isFinite(ceiling) || ceiling <= 0) return "ok";
  if (spent >= ceiling) return "pause";
  if (spent >= ceiling * SPEND_WARN_AT) return "warn";
  return "ok";
}

/**
 * What to do about a job that has been waiting on the owner's yes: nothing for the first hour,
 * a reminder then, and the job parked once after 24 hours. A parked job is still reminded each day. Never an approval.
 */
export function approvalNag({ waitingSince, lastReminderAt = null, parked = false, now }) {
  const waited = Number(now) - Number(waitingSince);
  if (!Number.isFinite(waited) || waited < APPROVAL_REMIND_FIRST_MS) return null;
  if (waited >= APPROVAL_PARK_MS && !parked) return "park";
  if (lastReminderAt === null || lastReminderAt === undefined) return "remind";
  return Number(now) - Number(lastReminderAt) >= APPROVAL_REMIND_REPEAT_MS ? "remind" : null;
}

/** A failed step is retried once with a changed approach; the same step failing again pauses and asks. */
export function stepFailureAction({ attempts }) {
  return Number(attempts) >= 2 ? { action: "pause_and_ask" } : { action: "retry", changeApproach: true };
}
