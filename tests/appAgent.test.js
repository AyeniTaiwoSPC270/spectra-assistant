import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { withAppApi } from "./helpers/appApi.js";
import { setNickname } from "../lib/spectra/identity.js";

async function withAgent(run, { persona = null } = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-agent-test-"));
  const file = path.join(dir, "persona.md");
  if (persona !== null) writeFileSync(file, persona);
  try {
    await withAppApi((tools) => run({ ...tools, file }), { env: { SPECTRA_PERSONA_PATH: file } });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("the agent shows her persona, the nickname she chose, and the standing instructions", async () => {
  await withAgent(
    async ({ get, db, post }) => {
      setNickname(db, "Captain", 1);
      await post("/api/app/agent/instructions", { text: "Keep replies short" });
      const body = await (await get("/api/app/agent")).json();
      assert.deepEqual(body.persona, { text: "I am dry and kind.", chars: 18, max: 8000 });
      assert.equal(body.nickname, "Captain");
      assert.deepEqual(body.instructions.map((row) => row.text), ["Keep replies short"]);
      assert.equal(JSON.stringify(body).includes("Spectra identity"), false, "her fixed identity is never offered");
    },
    { persona: "I am dry and kind.\n" },
  );
});

test("with no persona file the persona is empty, and the first save creates it", async () => {
  await withAgent(async ({ get, put, file }) => {
    assert.deepEqual((await (await get("/api/app/agent")).json()).persona, { text: "", chars: 0, max: 8000 });
    assert.equal(existsSync(file), false);
    const saved = await put("/api/app/agent/persona", { text: "  Warm and a little cheeky.  " });
    assert.equal(saved.status, 200);
    assert.deepEqual(await saved.json(), { chars: "Warm and a little cheeky.".length });
    assert.equal(readFileSync(file, "utf8"), "Warm and a little cheeky.\n");
  });
});

test("a persona must be there and at most 8,000 characters, and the audit holds sizes only", async () => {
  await withAgent(
    async ({ put, db }) => {
      assert.equal((await put("/api/app/agent/persona", { text: "   " })).status, 400);
      const long = await put("/api/app/agent/persona", { text: "x".repeat(8001) });
      assert.equal(long.status, 400);
      assert.equal((await long.json()).error.code, "PERSONA_TOO_LONG");
      assert.equal((await put("/api/app/agent/persona", { text: "y".repeat(8000) })).status, 200);
      assert.equal((await put("/api/app/agent/persona", { text: "New secret persona text", extra: 1 })).status, 400);
      await put("/api/app/agent/persona", { text: "A brand new private persona" });

      const rows = db.prepare("SELECT detail FROM audit_log WHERE event = 'persona_revised' ORDER BY id").all();
      assert.deepEqual(JSON.parse(rows.at(-1).detail), { previous_chars: 8000, chars: 27, via: "app" });
      assert.ok(rows.every((row) => !/private persona|secret|dry and kind/.test(row.detail)), "no persona text in the log");
    },
    { persona: "I am dry and kind." },
  );
});

test("a standing instruction can be added, is not repeated, is limited, and can be removed", async () => {
  await withAgent(async ({ get, post, del, db }) => {
    const first = await post("/api/app/agent/instructions", { text: "Answer in one line" });
    assert.equal(first.status, 201);
    const { id } = await first.json();
    const again = await post("/api/app/agent/instructions", { text: "answer in one line." });
    assert.equal((await again.json()).id, id, "the same instruction is one instruction");
    assert.equal((await post("/api/app/agent/instructions", { text: "   " })).status, 400);
    assert.equal((await post("/api/app/agent/instructions", { text: "z".repeat(201) })).status, 400);
    for (let i = 0; i < 7; i += 1) assert.equal((await post("/api/app/agent/instructions", { text: `Rule number ${i}` })).status, 201);
    const full = await post("/api/app/agent/instructions", { text: "One too many" });
    assert.equal(full.status, 409);
    assert.equal((await full.json()).error.code, "INSTRUCTION_LIMIT");

    assert.equal((await del(`/api/app/agent/instructions/${id}`)).status, 200);
    assert.equal((await del(`/api/app/agent/instructions/${id}`)).status, 404);
    assert.equal((await del("/api/app/agent/instructions/abc")).status, 400);
    assert.equal((await (await get("/api/app/agent")).json()).instructions.length, 7);

    const log = db.prepare("SELECT detail FROM audit_log WHERE event LIKE 'instruction_%'").all();
    assert.ok(log.every((row) => !/Answer in one line|Rule number/.test(row.detail)), "no instruction text in the log");
  });
});

test("the nickname is hers: the app has no way to write it", async () => {
  await withAgent(async ({ base, put, db }) => {
    setNickname(db, "Captain", 1);
    for (const route of ["/api/app/agent/nickname", "/api/app/agent"]) {
      const response = await put(route, { nickname: "Boss" });
      assert.ok([404, 405].includes(response.status), `${route} answered ${response.status}`);
    }
    assert.equal(db.prepare("SELECT value FROM state WHERE key = 'identity:nickname'").get().value, "Captain");
    const stranger = await fetch(`${base}/api/app/agent/persona`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "Hijacked" }) });
    assert.equal(stranger.status, 403);
  });
});
