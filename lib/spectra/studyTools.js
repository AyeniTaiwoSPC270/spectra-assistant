import { z } from "zod";
import { runHandler } from "./invalidArgs.js";
import { createStudyStore } from "./studyStore.js";

/**
 * The study buddy's chat tools. Owner tools only. What the owner says is read and shown back first;
 * nothing is saved until study_confirm, and the pending reading is kept in the state table so a
 * restart between the two does not lose it.
 */

const PENDING_KEY = "study:pending";
const WEEKDAY = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const tellSchema = z.object({ text: z.string().trim().min(1).max(2000) }).strict();
const emptySchema = z.object({}).strict();
const forgetSchema = z.object({ code: z.string().trim().min(1).max(20) }).strict();
const cardSchema = z
  .object({ course: z.string().trim().min(1).max(20), front: z.string().trim().min(1).max(500), back: z.string().trim().min(1).max(1000) })
  .strict();
const answerSchema = z.object({ card_id: z.number().int().positive(), result: z.enum(["right", "wrong"]) }).strict();

const fn = (name, description, properties = {}, required = []) => ({
  type: "function",
  function: { name, description, parameters: { type: "object", properties, required, additionalProperties: false } },
});

const definitions = [
  fn(
    "study_tell",
    "He is telling you about his studies: courses, exam dates, lecture times (for example 'MTH 301 exam is on 14 January'). Read it into courses, exams and lectures and show him exactly what you understood. Nothing is saved until he says yes and you call study_confirm. If something is unclear, ask him.",
    { text: { type: "string", description: "What he said, in his words." } },
    ["text"],
  ),
  fn("study_confirm", "He said yes to what study_tell showed back. Saves it."),
  fn("study_overview", "His stored courses, exam dates and lecture slots. Use it when he asks what you know about his studies."),
  fn("study_forget_course", "Remove a course and everything stored under it (exams, lectures, cards). Only when he asks.", { code: { type: "string" } }, ["code"]),
  fn(
    "study_add_card",
    "Add a flashcard to a course.",
    { course: { type: "string" }, front: { type: "string" }, back: { type: "string" } },
    ["course", "front", "back"],
  ),
  fn("study_due_cards", "The flashcards due for review now."),
  fn(
    "study_answer",
    "Record whether he got a flashcard right or wrong; right ones come back later, wrong ones tomorrow.",
    { card_id: { type: "number" }, result: { type: "string", enum: ["right", "wrong"] } },
    ["card_id", "result"],
  ),
  fn("study_plan", "A week of study sessions built from his stored exams and lectures. Nearer exams get more time."),
];

function describe(proposal) {
  const lines = [];
  if (proposal.courses.length) lines.push(`Courses: ${proposal.courses.join(", ")}`);
  for (const exam of proposal.exams) lines.push(`Exam: ${exam.course} on ${exam.date}`);
  for (const slot of proposal.timetable) lines.push(`Lectures: ${WEEKDAY[slot.day]} ${slot.startHour} to ${slot.endHour}`);
  for (const question of proposal.questions) lines.push(question);
  return lines.join("\n");
}

export function createStudyTools({ db, now = Date.now } = {}) {
  const store = createStudyStore(db, { now });
  const setPending = (value) => {
    if (value === null) db.prepare("DELETE FROM state WHERE key = ?").run(PENDING_KEY);
    else db.prepare("INSERT INTO state(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(PENDING_KEY, JSON.stringify(value));
  };
  const getPending = () => {
    try {
      return JSON.parse(db.prepare("SELECT value FROM state WHERE key = ?").get(PENDING_KEY)?.value || "null");
    } catch {
      return null;
    }
  };

  const handlers = {
    study_tell(args) {
      const { text } = tellSchema.parse(args);
      const proposal = store.propose(text);
      const understood = proposal.courses.length || proposal.exams.length || proposal.timetable.length;
      setPending(understood ? proposal : null);
      return {
        ok: true,
        saved: false,
        questions: proposal.questions,
        proposal,
        text: `${describe(proposal) || "I did not find a course, an exam date or a lecture time in that."}${understood ? "\nSay yes and I will save this." : ""}`,
      };
    },
    study_confirm(args) {
      emptySchema.parse(args);
      const pending = getPending();
      if (!pending) return { ok: false, code: "NOTHING_PENDING", message: "There is nothing waiting for a yes." };
      store.confirm(pending);
      setPending(null);
      return { ok: true, saved: true, text: "Saved." };
    },
    study_overview(args) {
      emptySchema.parse(args);
      return { ok: true, ...store.overview() };
    },
    study_forget_course(args) {
      return store.forgetCourse(forgetSchema.parse(args).code);
    },
    study_add_card(args) {
      return store.addCard(cardSchema.parse(args));
    },
    study_due_cards(args) {
      emptySchema.parse(args);
      return { ok: true, cards: store.dueCards() };
    },
    study_answer(args) {
      const input = answerSchema.parse(args);
      return store.answer(input.card_id, input.result);
    },
    study_plan(args) {
      emptySchema.parse(args);
      return { ok: true, sessions: store.plan() };
    },
  };

  return {
    toolDefinitions: definitions,
    handles: (name) => Object.hasOwn(handlers, name),
    execute: (name, args) => runHandler(handlers, name, args),
  };
}
