import { nextReview, parseStudyIntake, planWeek } from "./study.js";

const DAY = 86_400_000;

function normaliseCode(value) {
  const match = /^([a-z]{3})\s?(\d{3})$/i.exec(String(value || "").trim());
  return match ? `${match[1].toUpperCase()} ${match[2]}` : null;
}

function validDate(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(value)) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
}

/**
 * The owner's study data. Chat intake is proposed first and saved only on confirmation; hand entry
 * and chat go through the same functions; forgetting a course removes everything that hangs off it.
 */
export function createStudyStore(db, { now = Date.now } = {}) {
  const courseId = (code) => db.prepare("SELECT id FROM study_courses WHERE code = ?").get(normaliseCode(code))?.id ?? null;

  function addCourse({ code, title = null }) {
    const clean = normaliseCode(code);
    if (!clean) return { ok: false, code: "COURSE_INVALID", message: "A course code looks like MTH 301." };
    db.prepare("INSERT OR IGNORE INTO study_courses(code, title, created_at) VALUES (?, ?, ?)").run(clean, title, now());
    if (title) db.prepare("UPDATE study_courses SET title = ? WHERE code = ?").run(title, clean);
    return { ok: true, code: clean };
  }

  function addExam({ course, date }) {
    const id = courseId(course);
    if (!id) return { ok: false, code: "COURSE_UNKNOWN", message: "Add the course first." };
    if (!validDate(date)) return { ok: false, code: "DATE_INVALID", message: "Give the exam date as YYYY-MM-DD." };
    db.prepare("INSERT OR IGNORE INTO study_exams(course_id, exam_date, created_at) VALUES (?, ?, ?)").run(id, date, now());
    return { ok: true };
  }

  function addSlot({ course = null, weekday, startHour, endHour }) {
    const id = course ? courseId(course) : null;
    if (course && !id) return { ok: false, code: "COURSE_UNKNOWN", message: "Add the course first." };
    if (!(weekday >= 0 && weekday <= 6) || !(startHour >= 0 && endHour <= 24 && startHour < endHour))
      return { ok: false, code: "SLOT_INVALID", message: "That lecture time does not make sense." };
    const same = db
      .prepare("SELECT 1 FROM study_slots WHERE weekday = ? AND start_hour = ? AND end_hour = ? AND COALESCE(course_id, 0) = ?")
      .get(weekday, startHour, endHour, id ?? 0);
    if (!same) db.prepare("INSERT INTO study_slots(course_id, weekday, start_hour, end_hour, created_at) VALUES (?, ?, ?, ?, ?)").run(id, weekday, startHour, endHour, now());
    return { ok: true };
  }

  function overview() {
    return {
      courses: db.prepare("SELECT code, title FROM study_courses ORDER BY id").all(),
      exams: db
        .prepare("SELECT c.code AS course, e.exam_date AS date FROM study_exams e JOIN study_courses c ON c.id = e.course_id ORDER BY e.exam_date")
        .all(),
      slots: db
        .prepare("SELECT c.code AS course, s.weekday, s.start_hour AS startHour, s.end_hour AS endHour FROM study_slots s LEFT JOIN study_courses c ON c.id = s.course_id ORDER BY s.weekday, s.start_hour")
        .all(),
    };
  }

  return {
    addCourse,
    addExam,
    addSlot,
    overview,

    /** Read what the owner said; nothing is saved until `confirm`. */
    propose(text) {
      return parseStudyIntake(text, { year: new Date(now()).getUTCFullYear() });
    },

    confirm(proposal) {
      db.transaction(() => {
        for (const code of proposal.courses) addCourse({ code });
        for (const exam of proposal.exams) {
          addCourse({ code: exam.course });
          addExam(exam);
        }
        for (const slot of proposal.timetable) addSlot({ course: proposal.courses.length === 1 ? proposal.courses[0] : null, ...slot });
      })();
      return { ok: true };
    },

    forgetCourse(code) {
      const id = courseId(code);
      if (!id) return { ok: false, code: "COURSE_UNKNOWN" };
      db.transaction(() => {
        for (const table of ["study_cards", "study_slots", "study_exams"]) db.prepare(`DELETE FROM ${table} WHERE course_id = ?`).run(id);
        db.prepare("DELETE FROM study_courses WHERE id = ?").run(id);
      })();
      return { ok: true };
    },

    addCard({ course, front, back }) {
      const id = courseId(course);
      if (!id) return { ok: false, code: "COURSE_UNKNOWN" };
      const result = db
        .prepare("INSERT INTO study_cards(course_id, front, back, due_at, created_at) VALUES (?, ?, ?, ?, ?)")
        .run(id, String(front).slice(0, 500), String(back).slice(0, 1000), now(), now());
      return { ok: true, id: Number(result.lastInsertRowid) };
    },

    dueCards(limit = 20) {
      return db
        .prepare("SELECT c.id, k.code AS course, c.front, c.back FROM study_cards c JOIN study_courses k ON k.id = c.course_id WHERE c.due_at <= ? ORDER BY c.due_at LIMIT ?")
        .all(now(), limit);
    },

    answer(cardId, quality) {
      const row = db.prepare("SELECT interval_days, ease, reps FROM study_cards WHERE id = ?").get(cardId);
      if (!row) return { ok: false, code: "CARD_UNKNOWN" };
      const next = nextReview({ interval: row.interval_days, ease: row.ease, reps: row.reps }, quality, now());
      db.prepare("UPDATE study_cards SET interval_days = ?, ease = ?, reps = ?, due_at = ? WHERE id = ?").run(next.interval, next.ease, next.reps, next.dueAt, cardId);
      return { ok: true, dueAt: next.dueAt };
    },

    /** A week from the start of today (UTC), around the stored lectures and exams. */
    plan({ studyHours = { startHour: 8, endHour: 20 }, sessionHours = 1 } = {}) {
      const start = Math.floor(now() / DAY) * DAY;
      const today = new Date(start).getUTCDay();
      const { exams, slots } = overview();
      return planWeek({
        now: start,
        exams: exams.map((exam) => ({ course: exam.course, at: Date.parse(`${exam.date}T00:00:00Z`) })),
        busy: slots.map((slot) => ({ day: (slot.weekday - today + 7) % 7, startHour: slot.startHour, endHour: slot.endHour })),
        studyHours,
        sessionHours,
      });
    },
  };
}
