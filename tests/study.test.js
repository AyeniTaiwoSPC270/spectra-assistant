import test from "node:test";
import assert from "node:assert/strict";
import { nextReview, nudgeDecision, parseStudyIntake, planWeek } from "../lib/spectra/study.js";

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 11, 14, 0, 0); // Monday 14 December 2026

test("a card answered right comes back later each time, and a wrong answer brings it back tomorrow", () => {
  let card = { interval: 0, ease: 2.5, reps: 0 };
  const first = nextReview(card, "right", T0);
  assert.equal(first.dueAt, T0 + DAY);
  const second = nextReview(first, "right", first.dueAt);
  assert.ok(second.dueAt - first.dueAt >= 3 * DAY, "the second gap is longer");
  const third = nextReview(second, "right", second.dueAt);
  assert.ok(third.dueAt - second.dueAt > second.dueAt - first.dueAt, "gaps keep growing");
  const wrong = nextReview(third, "wrong", third.dueAt);
  assert.equal(wrong.dueAt, third.dueAt + DAY);
  assert.equal(wrong.reps, 0);
  assert.ok(wrong.ease < third.ease, "a miss makes the card harder");
  assert.ok(wrong.ease >= 1.3, "ease never drops below its floor");
});

test("at most two nudges a day, a follow-up only after one is ignored, nothing on days off", () => {
  const base = { hour: 10, nudgesToday: 0, ignoredLast: false, quietDays: [], weekday: 1, streakSlipping: false };
  assert.deepEqual(nudgeDecision(base), { send: true, kind: "check_in" });
  assert.equal(nudgeDecision({ ...base, nudgesToday: 2 }).send, false, "two is the daily limit");
  assert.equal(nudgeDecision({ ...base, nudgesToday: 1 }).send, false, "no second nudge unless the first was ignored");
  assert.deepEqual(nudgeDecision({ ...base, nudgesToday: 1, ignoredLast: true }), { send: true, kind: "follow_up" });
  assert.equal(nudgeDecision({ ...base, quietDays: [1] }).send, false, "a day off is quiet");
  assert.equal(nudgeDecision({ ...base, hour: 2 }).send, false, "never in the small hours");
  assert.equal(nudgeDecision({ ...base, streakSlipping: true }).kind, "streak_plain_words");
});

test("the week is planned around the timetable, puts more time on the nearer exam, and moves a missed session", () => {
  const input = {
    now: T0,
    exams: [
      { course: "MTH 301", at: T0 + 5 * DAY },
      { course: "STA 312", at: T0 + 20 * DAY },
    ],
    // Lectures block Monday 8-10 and Tuesday 8-10 (hours since midnight, UTC+0 for the test)
    busy: [
      { day: 0, startHour: 8, endHour: 10 },
      { day: 1, startHour: 8, endHour: 10 },
    ],
    studyHours: { startHour: 8, endHour: 12 },
    sessionHours: 1,
    missed: [],
  };
  const plan = planWeek(input);
  assert.ok(plan.length > 0);
  for (const session of plan) {
    const day = Math.floor((session.start - T0) / DAY);
    const hour = (session.start - T0 - day * DAY) / 3_600_000;
    const clash = input.busy.some((slot) => slot.day === day && hour >= slot.startHour && hour < slot.endHour);
    assert.equal(clash, false, `a session never overlaps a lecture (${session.course} day ${day} hour ${hour})`);
  }
  const mth = plan.filter((session) => session.course === "MTH 301").length;
  const sta = plan.filter((session) => session.course === "STA 312").length;
  assert.ok(mth > sta, "the nearer exam gets more sessions");

  const missed = plan[0];
  const replanned = planWeek({ ...input, missed: [missed] });
  assert.ok(!replanned.some((session) => session.start === missed.start && session.course === missed.course), "the missed slot is not reused");
  assert.ok(replanned.filter((session) => session.course === missed.course).length >= plan.filter((s) => s.course === missed.course).length - 1);
});

test("what the owner tells her in chat is read back as courses and exam dates, and anything unclear is asked about", () => {
  const read = parseStudyIntake("My courses are MTH 301, STA 312 and CSC 305; MTH 301 exam is on 14 January", { year: 2027 });
  assert.deepEqual(read.courses, ["MTH 301", "STA 312", "CSC 305"]);
  assert.deepEqual(read.exams, [{ course: "MTH 301", date: "2027-01-14" }]);
  assert.deepEqual(read.questions, [], "nothing unclear");

  const lectures = parseStudyIntake("I have lectures Monday 8 to 10", { year: 2027 });
  assert.deepEqual(lectures.timetable, [{ day: 1, startHour: 8, endHour: 10 }]);
  assert.ok(lectures.questions.some((question) => /course/i.test(question)), "she asks which course the lecture is for");

  const vague = parseStudyIntake("exam is sometime next month", { year: 2027 });
  assert.ok(vague.questions.length > 0);
  assert.deepEqual(vague.exams, []);
});
