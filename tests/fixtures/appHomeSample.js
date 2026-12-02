import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../../lib/spectra/db.js";
import { buildHome } from "../../lib/spectra/api/appHome.js";
import { createAgentStore } from "../../lib/spectra/agentTeam.js";
import { createChannelStore } from "../../lib/spectra/channels.js";

const T = Date.UTC(2026, 11, 2, 9, 0); // 10:00 in Lagos
const HOUR = 3_600_000;

/** A fixed Home response from a seeded scratch database. The phone app's tests parse a copy of it. */
export function sampleHome() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-home-sample-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  try {
    const run = (goal, state, finishedAt = null) =>
      Number(
        db
          .prepare("INSERT INTO runs(goal, state, budget_json, created_at, updated_at, finished_at) VALUES (?, ?, '{}', ?, ?, ?)")
          .run(goal, state, T - 3 * HOUR, T - 3 * HOUR, finishedAt).lastInsertRowid,
      );
    const waiting = run("Renew the data bundle", "waiting_approval");
    db.prepare(
      "INSERT INTO run_actions(run_id, tool, action_class, summary, idempotency_key, status, created_at) VALUES (?, 'hand_off', 'external_change', 'Hand the basket to you', 'sample-1', 'pending', ?)",
    ).run(waiting, T - HOUR);
    db.prepare("INSERT INTO pending_actions(kind, payload, status, created_at, expires_at) VALUES ('reply', '{}', 'pending', ?, ?)").run(T - HOUR, T + HOUR);
    run("Compare three laptops", "running");
    run("Summarise the week", "done", T - 2 * HOUR);
    run("Book the barber", "done", T - HOUR);
    const agents = createAgentStore(db);
    agents.create({ name: "scout", role: "Finds things on the web and reports back.", tools: ["web"] }, T - 48 * HOUR);
    const channels = createChannelStore(db);
    const jobs = channels.create({ name: "jobs", agent: "scout" }, T - 24 * HOUR).id;
    channels.addMessage(jobs, { role: "user", text: "Find roles near Yaba." }, T - 2 * HOUR);
    channels.addMessage(jobs, { role: "agent", agent: "scout", text: "Found four new listings near Yaba." }, T - HOUR);
    db.prepare("INSERT INTO conversations(role, text, transport, ts) VALUES ('assistant', 'Morning. Two things are waiting for you.', 'web', ?)").run(T - HOUR / 2);
    return buildHome(db, { now: T, timezone: "Africa/Lagos", env: { SPECTRA_QUIET: "off" } });
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}
