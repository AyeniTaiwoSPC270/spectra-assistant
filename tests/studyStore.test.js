import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createStudyStore } from "../lib/spectra/studyStore.js";

const DAY = 86_400_000;

function withStore(body) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-study-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  let now = Date.UTC(2027, 0, 4, 9, 0);
  const store = createStudyStore(db, { now: () => now });
  return Promise.resolve(body({ store, db, advance: (ms) => (now += ms), clock: () => now })).finally(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
}

test("what the owner says in chat is shown back, and only saved once they confirm", () =>
  withStore(({ store }) => {
    const proposal = store.propose("My courses are MTH 301 and STA 312; MTH 301 exam is on 14 January");
    assert.deepEqual(proposal.courses, ["MTH 301", "STA 312"]);
    assert.deepEqual(proposal.exams, [{ course: "MTH 301", date: "2027-01-14" }]);
    assert.equal(store.overview().courses.length, 0, "proposing saves nothing");
    store.confirm(proposal);
    const overview = store.overview();
    assert.deepEqual(overview.courses.map((course) => course.code), ["MTH 301", "STA 312"]);
    assert.deepEqual(overview.exams.map((exam) => [exam.course, exam.date]), [["MTH 301", "2027-01-14"]]);
    store.confirm(proposal);
    assert.equal(store.overview().courses.length, 2, "confirming twice does not duplicate");
  }));

test("hand entry works the same way and everything can be edited and forgotten", () =>
  withStore(({ store }) => {
    store.addCourse({ code: "csc 305", title: "Operating systems" });
    assert.equal(store.overview().courses[0].code, "CSC 305");
    store.addExam({ course: "CSC 305", date: "2027-02-01" });
    store.addSlot({ course: "CSC 305", weekday: 2, startHour: 10, endHour: 12 });
    assert.equal(store.overview().slots.length, 1);
    assert.equal(store.addExam({ course: "NOPE 100", date: "2027-02-01" }).ok, false);
    assert.equal(store.addExam({ course: "CSC 305", date: "next month" }).ok, false);
    assert.equal(store.forgetCourse("CSC 305").ok, true);
    const gone = store.overview();
    assert.equal(gone.courses.length + gone.exams.length + gone.slots.length, 0, "forgetting a course takes its exams and slots with it");
  }));

test("cards come back when due, a right answer pushes them out and a wrong one brings them back tomorrow", () =>
  withStore(({ store, advance }) => {
    store.addCourse({ code: "MTH 301" });
    const card = store.addCard({ course: "MTH 301", front: "Derivative of x^2?", back: "2x" });
    assert.equal(store.dueCards().length, 1);
    store.answer(card.id, "right");
    assert.equal(store.dueCards().length, 0, "not due again today");
    advance(DAY);
    assert.equal(store.dueCards().length, 1);
    store.answer(card.id, "wrong");
    advance(DAY);
    assert.equal(store.dueCards().length, 1, "a miss is back the next day");
  }));

test("the plan is built from what is stored, around the stored lectures", () =>
  withStore(({ store, clock }) => {
    store.addCourse({ code: "MTH 301" });
    store.addExam({ course: "MTH 301", date: "2027-01-14" });
    store.addSlot({ course: "MTH 301", weekday: 1, startHour: 8, endHour: 10 });
    const plan = store.plan({ studyHours: { startHour: 8, endHour: 12 } });
    assert.ok(plan.length > 0);
    assert.ok(plan.every((session) => session.course === "MTH 301"));
    assert.ok(plan.every((session) => session.start >= Date.UTC(2027, 0, 4)), "from the start of today");
    assert.ok(clock() > 0);
  }));
