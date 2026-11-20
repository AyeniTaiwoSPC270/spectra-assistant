import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createSelfReview, collectSignals, lastReviewAt } from "../lib/spectra/selfReview.js";

const NOW = Date.UTC(2026, 10, 20, 12, 0, 0);
const DAY = 24 * 60 * 60 * 1000;

function withTemp(run) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-review-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  return Promise.resolve(run({ db })).finally(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
}

function auditRow(db, ts, event, detail) {
  db.prepare("INSERT INTO audit_log(ts, actor, event, detail) VALUES (?, 'owner', ?, ?)").run(ts, event, JSON.stringify(detail));
}

function fakeProvider(text) {
  return {
    calls: 0,
    async generate() {
      this.calls += 1;
      return { text, toolCalls: [] };
    },
  };
}

test("failures are counted by tool and code, worst first", () => {
  return withTemp(({ db }) => {
    auditRow(db, NOW - 1000, "action_rejected", { action: "convert_document", code: "HTTP_ERROR" });
    auditRow(db, NOW - 900, "action_rejected", { action: "convert_document", code: "HTTP_ERROR" });
    auditRow(db, NOW - 800, "make_picture_failed", { code: "NEEDS_INLINE_STYLES" });
    const signals = collectSignals(db, { since: NOW - DAY });
    assert.equal(signals[0].tool, "convert_document");
    assert.equal(signals[0].count, 2);
    assert.equal(signals[1].code, "NEEDS_INLINE_STYLES");
  });
});

test("a review writes lessons from the week's failures through the lesson store", () => {
  return withTemp(async ({ db }) => {
    auditRow(db, NOW - 1000, "make_picture_failed", { code: "NEEDS_INLINE_STYLES" });
    auditRow(db, NOW - 2000, "action_rejected", { action: "convert_document", code: "NO_SOURCE" });
    const provider = fakeProvider('[{"lesson":"Put HTML inline styles in every element before drawing it."}]');
    const notes = [];
    const review = createSelfReview({ db, provider, now: () => NOW, notify: async (line) => notes.push(line) });
    const result = await review.review();
    assert.equal(result.ok, true);
    assert.equal(result.lessons.length, 1);
    const lesson = db.prepare("SELECT kind, text FROM lessons").get();
    assert.equal(lesson.kind, "mistake");
    assert.match(lesson.text, /inline styles/);
    assert.equal(notes.length, 1);
    assert.equal(lastReviewAt(db), NOW);
  });
});

test("a lesson about the machine is not written down", () => {
  return withTemp(async ({ db }) => {
    auditRow(db, NOW - 1000, "provider_call_error", { code: "TIMEOUT" });
    const provider = fakeProvider(
      '[{"lesson":"Add exponential backoff and retry when the provider times out."},{"lesson":"Inline every style before drawing a picture."}]',
    );
    const review = createSelfReview({ db, provider, now: () => NOW });
    const result = await review.review();
    assert.equal(result.lessons.length, 1);
    assert.match(db.prepare("SELECT text FROM lessons").get().text, /Inline every style/);
  });
});

test("a second review inside the week does not run again", () => {
  return withTemp(async ({ db }) => {
    auditRow(db, NOW - 1000, "make_picture_failed", { code: "EMPTY_MARKUP" });
    const provider = fakeProvider("[]");
    const review = createSelfReview({ db, provider, now: () => NOW });
    await review.review();
    const again = await review.review();
    assert.equal(again.code, "TOO_SOON");
    assert.equal(provider.calls, 1);
  });
});

test("a week with nothing on record says so instead of inventing a lesson", () => {
  return withTemp(async ({ db }) => {
    const provider = fakeProvider('[{"lesson":"should not be written"}]');
    const review = createSelfReview({ db, provider, now: () => NOW });
    const result = await review.review();
    assert.equal(result.code, "NOTHING_TO_LEARN");
    assert.equal(provider.calls, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM lessons").get().count, 0);
  });
});
