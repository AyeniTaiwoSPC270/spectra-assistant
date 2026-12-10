import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createAgentPool } from "../lib/spectra/agents.js";
import { openSpectraDb } from "../lib/spectra/db.js";
import { AGENT_TOOL_GROUPS, MAX_AGENTS, createAgentStore } from "../lib/spectra/agentTeam.js";
import { createChannelStore } from "../lib/spectra/channels.js";
import { defaultLook } from "../lib/spectra/looks.js";
import { buildTeam, createTeammate, dropTeammate, updateTeammate } from "../lib/spectra/api/appTeam.js";
import { withAppApi } from "./helpers/appApi.js";

async function withDb(run) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-app-team-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  try {
    await run(db);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

const ROLE = "Finds suppliers and compares their prices.";

test("the store keeps a look, falls back to one from the name, and forgets it with the teammate", async () => {
  await withDb(async (db) => {
    const store = createAgentStore(db);
    store.create({ name: "analyst", role: ROLE }, 1);
    assert.deepEqual(store.lookOf("analyst"), defaultLook("analyst"), "no stored look yet");
    store.setLook("analyst", { shape: 3, hue: 1 }, 2);
    assert.deepEqual(store.lookOf("analyst"), { shape: 3, hue: 1 });
    assert.equal(store.update("analyst", { role: "A new role that is long enough." }, 3), true);
    assert.equal(store.get("analyst").role, "A new role that is long enough.");
    assert.deepEqual(store.get("analyst").tools, ["web"], "tools are kept when not given");
    assert.equal(store.update("ghost", { role: "Nobody is here at all." }, 3), false);
    store.remember("analyst", "Found three suppliers", 4);
    assert.equal(store.drop("analyst"), true);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM agent_looks").get().n, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM agent_notes").get().n, 0);
  });
});

test("buildTeam lists teammates with their look, their notes and the last job", async () => {
  await withDb(async (db) => {
    const store = createAgentStore(db);
    store.create({ name: "analyst", role: ROLE, tools: ["web", "files"] }, 1);
    store.create({ name: "writer", role: "Drafts documents and tidies prose." }, 2);
    store.setLook("analyst", { shape: 3, hue: 1 }, 2);
    store.remember("analyst", "Found two suppliers", 3);
    store.remember("analyst", "Found three suppliers", 4);
    const team = buildTeam(db);
    assert.equal(team.limit, MAX_AGENTS);
    assert.deepEqual(team.groups, AGENT_TOOL_GROUPS);
    const [analyst, writer] = team.items;
    assert.deepEqual(analyst, { name: "analyst", role: ROLE, tools: ["web", "files"], look: { shape: 3, hue: 1 }, notes: 2, lastJob: "Found three suppliers", working: null });
    assert.deepEqual(writer.look, defaultLook("writer"));
    assert.equal(writer.notes, 0);
    assert.equal(writer.lastJob, null);
  });
});

test("a teammate shows as working while it has a job, and as idle again when the job ends, even if it fails", async () => {
  await withDb(async (db) => {
    createAgentStore(db).create({ name: "analyst", role: ROLE, tools: ["web"] }, 1);
    createAgentStore(db).create({ name: "writer", role: "Drafts documents and tidies prose." }, 2);
    const during = [];
    let fail = false;
    const provider = {
      generate: async () => {
        during.push(buildTeam(db).items.map((item) => [item.name, item.working?.title ?? null]));
        if (fail) throw new Error("model down");
        return { text: "done", toolCalls: [] };
      },
    };
    const pool = createAgentPool({ provider, toolDefinitions: [], executeTool: async () => ({ ok: true }), db });
    await pool.execute("delegate_tasks", { tasks: [{ title: "Find suppliers", instructions: "look", agent: "analyst" }] });
    assert.deepEqual(during[0], [["analyst", "Find suppliers"], ["writer", null]]);
    assert.deepEqual(buildTeam(db).items.map((item) => item.working), [null, null]);
    fail = true;
    await pool.execute("delegate_tasks", { tasks: [{ title: "Again", instructions: "look", agent: "analyst" }] }).catch(() => {});
    assert.deepEqual(buildTeam(db).items.map((item) => item.working), [null, null]);
  });
});

test("making a teammate checks the name, the role, the look and the size of the team", async () => {
  await withDb(async (db) => {
    const made = createTeammate(db, { name: "Analyst", role: ROLE, look: { shape: 3, hue: 1 } }, 10);
    assert.deepEqual(made, { ok: true, name: "analyst" });
    const store = createAgentStore(db);
    assert.deepEqual(store.lookOf("analyst"), { shape: 3, hue: 1 });
    assert.deepEqual(store.get("analyst").tools, ["web"], "web is the default");

    const again = createTeammate(db, { name: "analyst", role: ROLE }, 11);
    assert.deepEqual([again.ok, again.status, again.code], [false, 409, "AGENT_EXISTS"]);
    for (const bad of [
      { name: "Not A Name", role: ROLE },
      { name: "ok", role: "short" },
      { name: "fine", role: ROLE, look: { shape: 5, hue: 0 } },
      { name: "fine", role: ROLE, tools: ["shell"] },
      { name: "fine", role: ROLE, extra: true },
    ]) {
      const result = createTeammate(db, bad, 12);
      assert.deepEqual([result.ok, result.status, result.code], [false, 400, "INVALID_AGENT"], JSON.stringify(bad));
    }
    for (let i = 1; i < MAX_AGENTS; i += 1) assert.equal(createTeammate(db, { name: `mate${i}`, role: ROLE }, 13).ok, true);
    const full = createTeammate(db, { name: "onetoomany", role: ROLE }, 14);
    assert.deepEqual([full.ok, full.status, full.code], [false, 409, "TEAM_FULL"]);
  });
});

test("changing and dropping a teammate is audited by name and field, never by the role text", async () => {
  await withDb(async (db) => {
    createTeammate(db, { name: "analyst", role: ROLE }, 1);
    assert.deepEqual(updateTeammate(db, "Analyst", { role: "Now looks after the quarterly numbers." }, 2), { ok: true, name: "analyst" });
    assert.deepEqual(updateTeammate(db, "analyst", { tools: ["web", "email"] }, 3), { ok: true, name: "analyst" });
    assert.deepEqual(updateTeammate(db, "analyst", { look: { shape: 2, hue: 4 } }, 4), { ok: true, name: "analyst" });
    const store = createAgentStore(db);
    assert.equal(store.get("analyst").role, "Now looks after the quarterly numbers.");
    assert.deepEqual(store.get("analyst").tools, ["web", "email"]);
    assert.deepEqual(store.lookOf("analyst"), { shape: 2, hue: 4 });
    assert.equal(updateTeammate(db, "ghost", { role: "Nobody is here at all." }, 5).status, 404);
    assert.equal(updateTeammate(db, "analyst", { role: "short" }, 5).status, 400);
    assert.equal(updateTeammate(db, "analyst", { name: "renamed" }, 5).status, 400, "a name cannot be changed");

    assert.deepEqual(dropTeammate(db, "analyst", 6), { ok: true, name: "analyst" });
    assert.equal(dropTeammate(db, "analyst", 7).status, 404);

    const rows = db.prepare("SELECT event, detail FROM audit_log WHERE event LIKE 'agent_%' ORDER BY id").all();
    assert.deepEqual(rows.map((row) => row.event), ["agent_created", "agent_updated", "agent_updated", "agent_updated", "agent_dropped"]);
    assert.deepEqual(JSON.parse(rows[1].detail), { name: "analyst", fields: ["role"], via: "app" });
    assert.equal(rows.some((row) => row.detail.includes("quarterly")), false);
  });
});

test("the team routes round-trip, and Home shows the look the owner picked", async () => {
  await withAppApi(async ({ db, get, post, patch, del }) => {
    assert.deepEqual((await (await get("/api/app/team")).json()).items, []);
    const made = await post("/api/app/team", { name: "analyst", role: ROLE, look: { shape: 3, hue: 1 } });
    assert.equal(made.status, 201);
    assert.deepEqual(await made.json(), { name: "analyst" });
    assert.equal((await post("/api/app/team", { name: "analyst", role: ROLE })).status, 409);
    assert.equal((await post("/api/app/team", { name: "x", role: "no" })).status, 400);

    const channel = createChannelStore(db).create({ name: "jobs", agent: "analyst" });
    assert.equal(channel.ok, true);
    const home = await (await get("/api/app/home")).json();
    assert.deepEqual(home.channels[1].agent.look, { shape: 3, hue: 1 });

    const changed = await patch("/api/app/team/analyst", { role: "Handles the quarterly numbers.", look: { shape: 0, hue: 2 } });
    assert.equal(changed.status, 200);
    const team = await (await get("/api/app/team")).json();
    assert.equal(team.items[0].role, "Handles the quarterly numbers.");
    assert.deepEqual(team.items[0].look, { shape: 0, hue: 2 });
    assert.equal((await patch("/api/app/team/ghost", { role: "Nobody is here at all." })).status, 404);
    assert.equal((await patch("/api/app/team/analyst", { look: { shape: 9, hue: 0 } })).status, 400);

    assert.equal((await del("/api/app/team/analyst")).status, 200);
    assert.equal((await del("/api/app/team/analyst")).status, 404);
    assert.deepEqual((await (await get("/api/app/team")).json()).items, []);
  });
});
