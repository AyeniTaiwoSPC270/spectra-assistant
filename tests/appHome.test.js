import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { buildHome, defaultLook } from "../lib/spectra/api/appHome.js";
import { createAgentStore } from "../lib/spectra/agentTeam.js";
import { createChannelStore } from "../lib/spectra/channels.js";
import { createPairingCode } from "../lib/spectra/devices.js";
import { createSpectraApi } from "../lib/spectra/api/server.js";
import { hashPassphrase } from "../lib/spectra/api/auth.js";

const T = Date.UTC(2026, 11, 2, 9, 0); // 10:00 in Lagos
const HOUR = 3_600_000;
const QUIET_OFF = { SPECTRA_QUIET: "off" };

function withDb(run) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-apphome-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  return Promise.resolve(run(db, dir)).finally(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
}

const addRun = (db, state, finishedAt = null) =>
  Number(
    db
      .prepare("INSERT INTO runs(goal, state, budget_json, created_at, updated_at, finished_at) VALUES ('a goal', ?, '{}', ?, ?, ?)")
      .run(state, T - 2 * HOUR, T - 2 * HOUR, finishedAt).lastInsertRowid,
  );
const addAction = (db, runId, key, status = "pending") =>
  db
    .prepare(
      "INSERT INTO run_actions(run_id, tool, action_class, summary, idempotency_key, status, created_at) VALUES (?, 'send_email', 'external_message', 'Send the reply', ?, ?, ?)",
    )
    .run(runId, key, status, T - HOUR);
const addDraft = (db, status, expiresAt) =>
  db
    .prepare("INSERT INTO pending_actions(kind, payload, status, created_at, expires_at) VALUES ('reply', '{}', ?, ?, ?)")
    .run(status, T - HOUR, expiresAt);

test("an empty database gives a quiet home with only the general channel", async () => {
  await withDb((db) => {
    const home = buildHome(db, { now: T, timezone: "Africa/Lagos", env: QUIET_OFF });
    assert.equal(home.generatedAt, T);
    assert.equal(home.spectra.state, "idle");
    assert.deepEqual(home.today, { needsYou: 0, running: 0, done: 0 });
    assert.equal(home.channels.length, 1);
    assert.equal(home.channels[0].id, "general");
    assert.equal(home.channels[0].name, "#general");
    assert.equal(home.channels[0].agent, null);
    assert.equal(home.channels[0].badge, null);
    assert.equal(home.channels[0].state, "idle");
  });
});

test("things waiting for a yes make her say she needs him, and only live ones count", async () => {
  await withDb((db) => {
    const run = addRun(db, "waiting_approval");
    addAction(db, run, "k1");
    addAction(db, run, "k2", "approved");
    addDraft(db, "pending", T + HOUR);
    addDraft(db, "pending", T - HOUR); // expired
    addDraft(db, "rejected", T + HOUR); // already decided
    const home = buildHome(db, { now: T, timezone: "Africa/Lagos", env: QUIET_OFF });
    assert.equal(home.today.needsYou, 2);
    assert.equal(home.spectra.state, "needs");
    assert.deepEqual(home.channels[0].badge, { kind: "needs", text: "Needs you" });
    assert.equal(home.channels[0].state, "needs");
  });
});

test("running work and work finished today are counted separately", async () => {
  await withDb((db) => {
    addRun(db, "running");
    addRun(db, "queued");
    addRun(db, "done", T - HOUR); // 09:00 Lagos, today
    addRun(db, "done", T - 30 * HOUR); // yesterday
    addRun(db, "failed", T - HOUR);
    const home = buildHome(db, { now: T, timezone: "Africa/Lagos", env: QUIET_OFF });
    assert.deepEqual(home.today, { needsYou: 0, running: 2, done: 1 });
    assert.equal(home.spectra.state, "working");
    assert.equal(home.channels[0].state, "working");
  });
});

test("she is asleep in quiet hours when nothing else is going on", async () => {
  await withDb((db) => {
    const night = Date.UTC(2026, 11, 2, 23, 30); // 00:30 in Lagos
    assert.equal(buildHome(db, { now: night, timezone: "Africa/Lagos", env: {} }).spectra.state, "asleep");
    addRun(db, "running");
    assert.equal(buildHome(db, { now: night, timezone: "Africa/Lagos", env: {} }).spectra.state, "working", "work outranks sleep");
  });
});

test("the general channel previews her last reply, clipped", async () => {
  await withDb((db) => {
    db.prepare("INSERT INTO conversations(role, text, transport, ts) VALUES ('assistant', ?, 'web', ?)").run(`Here is the plan. ${"x".repeat(200)}`, T - HOUR);
    db.prepare("INSERT INTO conversations(role, text, transport, ts) VALUES ('user', 'thanks', 'web', ?)").run(T - HOUR + 1);
    const preview = buildHome(db, { now: T, timezone: "Africa/Lagos", env: QUIET_OFF }).channels[0].preview;
    assert.ok(preview.startsWith("Here is the plan."));
    assert.ok(preview.length <= 80);
    assert.ok(preview.endsWith("…"));
  });
});

test("stored channels are listed with their teammate's look, a preview, unread and a working state", async () => {
  await withDb((db) => {
    const agents = createAgentStore(db);
    agents.create({ name: "scout", role: "Finds things on the web and reports back.", tools: ["web"] }, T - 48 * HOUR);
    agents.create({ name: "tick", role: "Keeps the calendar tidy and warns about clashes.", tools: ["calendar"] }, T - 48 * HOUR);
    const store = createChannelStore(db);
    const jobs = store.create({ name: "jobs", agent: "scout" }, T - 24 * HOUR).id;
    const errands = store.create({ name: "errands" }, T - 24 * HOUR).id;
    store.addMessage(jobs, { role: "user", text: "Find roles." }, T - 2 * HOUR);
    store.addMessage(jobs, { role: "agent", agent: "scout", text: `Found four new listings near Yaba that match the brief. ${"y".repeat(80)}` }, T - HOUR);
    const home = buildHome(db, { now: T, timezone: "Africa/Lagos", env: QUIET_OFF, working: new Set([String(errands)]) });
    assert.deepEqual(home.channels.map((c) => c.id), ["general", String(jobs), String(errands)], "a teammate with no channel gets none");
    const [, jobsRow, errandsRow] = home.channels;
    assert.equal(jobsRow.name, "#jobs");
    assert.deepEqual(jobsRow.agent, { name: "scout", look: defaultLook("scout") });
    assert.ok(jobsRow.preview.length <= 80 && jobsRow.preview.endsWith("…"));
    assert.deepEqual(jobsRow.badge, { kind: "count", text: "1" }, "the teammate's report is unread");
    assert.equal(jobsRow.state, "done", "a report from the last day reads as done");
    assert.equal(errandsRow.agent, null);
    assert.equal(errandsRow.preview, "Nothing here yet.");
    assert.equal(errandsRow.state, "working", "a turn in flight shows as working");
    assert.equal(errandsRow.badge, null);
  });
});

test("unread replies in #general show as a count when nothing needs him", async () => {
  await withDb((db) => {
    buildHome(db, { now: T, timezone: "Africa/Lagos", env: QUIET_OFF }); // the first look sets the marker
    db.prepare("INSERT INTO conversations(role, text, transport, ts) VALUES ('assistant', 'one', 'telegram', ?)").run(T);
    db.prepare("INSERT INTO conversations(role, text, transport, ts) VALUES ('assistant', 'two', 'telegram', ?)").run(T + 1);
    const home = buildHome(db, { now: T, timezone: "Africa/Lagos", env: QUIET_OFF });
    assert.deepEqual(home.channels[0].badge, { kind: "count", text: "2" });
  });
});

// --- through the real API --------------------------------------------------------------------

async function withApi(run) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-apphome-api-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  const api = createSpectraApi({
    db,
    runtime: { events: new EventEmitter() },
    env: { SPECTRA_WEB_PASSPHRASE_HASH: await hashPassphrase("correct horse battery staple"), SPECTRA_WEB_ORIGIN: "http://localhost:5173" },
    secureCookie: false,
    docsRoot: path.join(dir, "docs"),
    audioRoot: path.join(dir, "audio"),
  });
  const server = await api.listen(0, "127.0.0.1");
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await run({ base, db });
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

test("a paired phone can read Home and nobody else can", async () => {
  await withApi(async ({ base, db }) => {
    assert.equal((await fetch(`${base}/api/app/home`)).status, 401);
    const { code } = createPairingCode(db);
    const paired = await fetch(`${base}/api/pair`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code, name: "Pixel" }) });
    const { token } = await paired.json();
    const response = await fetch(`${base}/api/app/home`, { headers: { authorization: `Bearer ${token}` } });
    assert.equal(response.status, 200);
    const home = await response.json();
    assert.deepEqual(Object.keys(home).sort(), ["channels", "generatedAt", "paused", "spectra", "today"]);
    assert.equal(home.channels[0].id, "general");
  });
});
