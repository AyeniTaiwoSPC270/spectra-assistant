import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { gapSinceText, markWhatsAppClosed, markWhatsAppOpen, whatsappGap } from "../lib/spectra/connectionGap.js";

async function withDb(run) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-gap-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  try {
    await run(db);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

test("a line that never dropped has no gap to report", async () => {
  await withDb(async (db) => {
    markWhatsAppOpen(db, 1_000);
    assert.equal(whatsappGap(db), null);
  });
});

test("a close with no reason still leaves a gap, because the messages did not arrive", async () => {
  await withDb(async (db) => {
    markWhatsAppOpen(db, 1_000);
    markWhatsAppClosed(db, { at: 5_000 });
    assert.deepEqual(whatsappGap(db), { since: 5_000, status: null, needsRelink: false });
  });
});

test("the status code of the drop is kept with it", async () => {
  await withDb(async (db) => {
    markWhatsAppOpen(db, 1_000);
    markWhatsAppClosed(db, { at: 9_000, status: 401, needsRelink: true });
    const gap = whatsappGap(db);
    assert.equal(gap.since, 9_000);
    assert.equal(gap.status, 401);
    assert.equal(gap.needsRelink, true);
  });
});

test("coming back up closes the gap, and a later drop opens a new one", async () => {
  await withDb(async (db) => {
    markWhatsAppOpen(db, 1_000);
    markWhatsAppClosed(db, { at: 5_000, status: 401 });
    markWhatsAppOpen(db, 6_000);
    assert.equal(whatsappGap(db), null);
    markWhatsAppClosed(db, { at: 8_000, status: 428 });
    assert.equal(whatsappGap(db).status, 428);
  });
});

test("the gap is written in his own timezone, not the server's", async () => {
  await withDb(async (db) => {
    markWhatsAppClosed(db, { at: Date.parse("2026-11-16T21:34:57Z"), status: 401 });
    assert.match(gapSinceText(whatsappGap(db), "Africa/Lagos"), /16 Nov|17 Nov/);
    assert.match(gapSinceText(whatsappGap(db), "Africa/Lagos"), /22:34/);
  });
});
