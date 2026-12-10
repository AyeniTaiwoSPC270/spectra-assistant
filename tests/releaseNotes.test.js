import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { remember } from "../lib/spectra/memory.js";
import {
  announcePendingRelease,
  applyRelease,
  buildReleaseNote,
  renderReleaseSummary,
  retireStaleLimitations,
} from "../lib/spectra/releaseNotes.js";

function withDb(body) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-release-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  return Promise.resolve(body(db)).finally(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
}

const COMMITS = [
  { sha: "a1", subject: "feat(alarms): ring at the exact time with an exact alarm" },
  { sha: "b2", subject: "fix(files): word documents keep their tables when converted to pdf" },
  { sha: "c3", subject: "docs: tidy the readme" },
  { sha: "d4", subject: "chore: bump a dependency" },
  { sha: "e5", subject: "feat(convert): turn a video into mp3" },
];

test("the note sorts commits by their own prefix, drops chores and docs, and diffs the tool list", () => {
  const note = buildReleaseNote({
    commits: COMMITS,
    toolsBefore: ["web_search", "convert_document"],
    toolsAfter: ["web_search", "convert_document", "set_alarm", "convert_video"],
  });
  assert.deepEqual(note.features.map((entry) => entry.sha), ["a1", "e5"]);
  assert.deepEqual(note.fixes.map((entry) => entry.sha), ["b2"]);
  assert.deepEqual(note.addedTools, ["convert_video", "set_alarm"]);
  assert.deepEqual(note.removedTools, []);
  assert.equal(note.features[0].text, "ring at the exact time with an exact alarm");
});

test("the summary says what she can now do and is empty when nothing user-facing changed", () => {
  const note = buildReleaseNote({ commits: COMMITS, toolsBefore: ["a"], toolsAfter: ["a", "set_alarm"] });
  const text = renderReleaseSummary(note);
  assert.match(text, /I can now/);
  assert.match(text, /ring at the exact time/);
  assert.match(text, /Fixed/i);
  assert.match(text, /set_alarm/);
  const quiet = buildReleaseNote({ commits: [COMMITS[2], COMMITS[3]], toolsBefore: ["a"], toolsAfter: ["a"] });
  assert.equal(renderReleaseSummary(quiet), "");
});

test("a limitation memory is retired only when the note covers it, and the retirement is recorded", () =>
  withDb(async (db) => {
    remember(db, "I cannot set alarms on the phone.", ["limitation"], 1, { source: "auto" });
    remember(db, "I can't convert a word document without losing its tables.", [], 2, { source: "auto" });
    remember(db, "I can't browse sites that need a login.", ["limitation"], 3, { source: "auto" });
    remember(db, "The owner studies at UNILAG.", [], 4);
    const note = buildReleaseNote({ commits: COMMITS, toolsBefore: [], toolsAfter: ["set_alarm"] });
    const retired = retireStaleLimitations(db, note, 1000);
    assert.equal(retired.length, 2, "alarms and word tables are covered");
    const left = db.prepare("SELECT content FROM memories ORDER BY id").all().map((row) => row.content);
    assert.ok(left.some((text) => /needs a login|need a login/.test(text)), "an unrelated limitation stays");
    assert.ok(left.some((text) => /UNILAG/.test(text)), "ordinary facts are never touched");
    const logged = db.prepare("SELECT detail FROM audit_log WHERE event = 'limitation_retired'").all();
    assert.equal(logged.length, 2);
  }));

test("the summary waits in state and is announced once, then cleared; a failed send keeps it for next time", () =>
  withDb(async (db) => {
    applyRelease(db, { head: "z9", commits: COMMITS, toolsAfter: ["set_alarm"] }, 7000);
    const sent = [];
    assert.equal(await announcePendingRelease(db, async (text) => sent.push(text)), true);
    assert.equal(sent.length, 1);
    assert.match(sent[0], /I can now/);
    assert.equal(await announcePendingRelease(db, async (text) => sent.push(text)), false, "announced once");
    assert.equal(sent.length, 1);

    applyRelease(db, { head: "z10", commits: [{ sha: "q", subject: "feat: do a new thing" }], toolsAfter: ["set_alarm"] }, 8000);
    const failing = async () => {
      throw new Error("channel down");
    };
    assert.equal(await announcePendingRelease(db, failing), false);
    assert.equal(await announcePendingRelease(db, async (text) => sent.push(text)), true, "kept until it could be sent");
    assert.match(sent[1], /do a new thing/);
  }));

test("a deploy is summarised once: the same commit applied twice stores one note and sends one message", () =>
  withDb(async (db) => {
    const input = { head: "e5", commits: COMMITS, toolsAfter: ["set_alarm", "convert_video"] };
    const first = applyRelease(db, input, 5000);
    assert.equal(first.applied, true);
    assert.match(first.message, /I can now/);
    const second = applyRelease(db, input, 6000);
    assert.equal(second.applied, false);
    assert.equal(second.message, "");
    const notes = db.prepare("SELECT content, tags FROM memories WHERE tags LIKE '%release_note%'").all();
    assert.equal(notes.length, 1);
    assert.match(notes[0].tags, /trusted/);
  }));
