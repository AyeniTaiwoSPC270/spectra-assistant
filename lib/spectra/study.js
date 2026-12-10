/**
 * The study buddy's rules as pure functions: spaced review, how often she may nudge, a weekly plan
 * around lectures and exams, and reading the owner's chat intake. Nothing here stores or sends.
 */

const DAY = 86_400_000;
const HOUR = 3_600_000;
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

/** A simple spaced-review step: right answers push the card out further each time, a miss brings it back tomorrow. */
export function nextReview(card, quality, now) {
  const ease = Number(card.ease) || 2.5;
  if (quality === "wrong") return { interval: 1, ease: Math.max(1.3, ease - 0.2), reps: 0, dueAt: now + DAY };
  const reps = (Number(card.reps) || 0) + 1;
  const interval = reps === 1 ? 1 : reps === 2 ? 3 : Math.round((Number(card.interval) || 3) * ease);
  return { interval, ease, reps, dueAt: now + interval * DAY };
}

/** Firm but friendly: two nudges a day at most, a follow-up only after one is ignored, quiet on days off and at night. */
export function nudgeDecision({ hour, nudgesToday, ignoredLast, quietDays = [], weekday, streakSlipping }) {
  if (hour < 7 || hour >= 22) return { send: false };
  if (quietDays.includes(weekday)) return { send: false };
  if (nudgesToday >= 2) return { send: false };
  if (nudgesToday === 1) return ignoredLast ? { send: true, kind: "follow_up" } : { send: false };
  return { send: true, kind: streakSlipping ? "streak_plain_words" : "check_in" };
}

/**
 * A week of study sessions starting at `now` (local midnight, supplied by the caller). Lectures block
 * slots, nearer exams get more sessions, and a missed slot is never reused.
 */
export function planWeek({ now, exams, busy = [], studyHours, sessionHours = 1, missed = [], maxPerDay = 2 }) {
  const upcoming = exams
    .filter((exam) => exam.at > now)
    .map((exam) => ({ course: exam.course, at: exam.at, weight: 1 / Math.max(1, (exam.at - now) / DAY) }))
    .sort((a, b) => a.at - b.at);
  if (!upcoming.length) return [];
  const taken = new Set(missed.map((session) => session.start));
  const counts = new Map(upcoming.map((exam) => [exam.course, 0]));
  const plan = [];
  for (let day = 0; day < 7; day += 1) {
    let today = 0;
    for (let hour = studyHours.startHour; hour + sessionHours <= studyHours.endHour && today < maxPerDay; hour += sessionHours) {
      const start = now + day * DAY + hour * HOUR;
      if (taken.has(start)) continue;
      if (busy.some((slot) => slot.day === day && hour < slot.endHour && hour + sessionHours > slot.startHour)) continue;
      const pick = upcoming
        .filter((exam) => exam.at > start)
        .map((exam) => ({ exam, score: exam.weight / (counts.get(exam.course) + 1) }))
        .sort((a, b) => b.score - a.score || a.exam.at - b.exam.at)[0]?.exam;
      if (!pick) continue;
      counts.set(pick.course, counts.get(pick.course) + 1);
      plan.push({ course: pick.course, start, end: start + sessionHours * HOUR });
      today += 1;
    }
  }
  return plan;
}

/**
 * Read what the owner tells her ("My courses are ...; MTH 301 exam is on 14 January") into courses, exams
 * and lecture slots, with a question for anything unclear. She shows this back before saving.
 */
export function parseStudyIntake(text, { year = new Date().getFullYear() } = {}) {
  const body = String(text || "");
  const courses = [...new Set([...body.matchAll(/\b([A-Za-z]{3})\s?(\d{3})\b/g)].map((m) => `${m[1].toUpperCase()} ${m[2]}`))];
  const exams = [];
  const questions = [];
  const examPattern = /\b([A-Za-z]{3}\s?\d{3})\s+exam\s+(?:is\s+)?(?:on\s+)?(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]+)/gi;
  for (const match of body.matchAll(examPattern)) {
    const month = MONTHS.indexOf(match[3].toLowerCase());
    if (month < 0) continue;
    const course = match[1].replace(/\s?(\d{3})/, " $1").toUpperCase();
    exams.push({ course, date: `${year}-${String(month + 1).padStart(2, "0")}-${String(Number(match[2])).padStart(2, "0")}` });
  }
  if (/\bexam\b/i.test(body) && !exams.length) questions.push("When is the exam? Give me the course and a date like 14 January.");

  const timetable = [];
  const lecturePattern = /\blectures?\s+(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\s+(\d{1,2})\s*(?:to|-)\s*(\d{1,2})/gi;
  for (const match of body.matchAll(lecturePattern)) {
    timetable.push({ day: WEEKDAYS.indexOf(match[1].toLowerCase()), startHour: Number(match[2]), endHour: Number(match[3]) });
    if (!courses.length) questions.push(`Which course is the lecture on ${match[1]} ${match[2]} to ${match[3]} for?`);
  }
  return { courses, exams, timetable, questions };
}
