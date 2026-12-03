import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { withAppApi } from "./helpers/appApi.js";
import { createRun, getRun } from "../lib/spectra/runs.js";
import { saveConnection } from "../lib/spectra/connections.js";
import { buildActivity } from "../lib/spectra/api/appControl.js";

const json = (response) => response.json();
const T = 1_800_000_000_000;

test("the rules list shows every rule-able class and marks the locked ones", async () => {
  await withAppApi(async ({ get }) => {
    const body = await json(await get("/api/app/rules"));
    const byId = Object.fromEntries(body.classes.map((row) => [row.id, row]));
    assert.equal(byId.send_message.mode, "ask");
    assert.equal(byId.send_message.canFree, true);
    assert.equal(byId.shell_command.locked, true);
    assert.equal(byId.shell_command.canFree, false);
    assert.equal(byId.payment.mode, "handoff");
    assert.equal(byId.payment.locked, true);
    assert.equal(byId.payment.fixed, true, "nothing about payment can be changed");
    assert.equal(byId.shell_command.fixed, false, "shell can still be made stricter");
    assert.equal(byId.read, undefined, "reading is not rule-able");
    assert.match(body.scope, /tasks and routines/);
  });
});

test("a paired phone can set a rule, a locked one refuses, and the change is audited", async () => {
  await withAppApi(async ({ get, put, db }) => {
    const ok = await put("/api/app/rules/send_message", { mode: "free" });
    assert.equal(ok.status, 200);
    assert.deepEqual(await json(ok), { id: "send_message", mode: "free" });
    const after = await json(await get("/api/app/rules"));
    assert.equal(after.classes.find((row) => row.id === "send_message").mode, "free");

    const locked = await put("/api/app/rules/shell_command", { mode: "free" });
    assert.equal(locked.status, 409);
    assert.equal((await json(locked)).error.code, "LOCKED_CLASS");
    assert.equal((await put("/api/app/rules/shell_command", { mode: "handoff" })).status, 200);

    assert.equal((await put("/api/app/rules/nonsense", { mode: "ask" })).status, 400);
    assert.equal((await put("/api/app/rules/send_message", { mode: "sometimes" })).status, 400);
    assert.equal((await put("/api/app/rules/send_message", { mode: "ask", extra: 1 })).status, 400);

    const row = db.prepare("SELECT detail FROM audit_log WHERE event = 'rules_changed' ORDER BY id").get();
    assert.deepEqual(JSON.parse(row.detail), { actionClass: "send_message", mode: "free", source: "app" });
  });
});

test("rule writes need the phone's token", async () => {
  await withAppApi(async ({ base }) => {
    const response = await fetch(`${base}/api/app/rules/send_message`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ mode: "free" }),
    });
    assert.equal(response.status, 403, "a page with no token and no CSRF header cannot change a rule");
  });
});

test("apps show how each is connected and how far she may go", async () => {
  await withAppApi(
    async ({ get, put, db }) => {
      saveConnection(db, "notion", { token: "secret-token-value" }, { env: { SPECTRA_CONNECTOR_KEY: "k".repeat(20) }, now: T });
      const body = await json(await get("/api/app/apps"));
      const byId = Object.fromEntries(body.items.map((row) => [row.id, row]));
      assert.equal(byId.notion.connected, true);
      assert.equal(byId.notion.via, "connection");
      assert.equal(byId.notion.tokenEntry, true);
      assert.equal(byId.calendar.connected, false);
      assert.equal(byId.calendar.tokenEntry, false, "Google signs in from chat, not with a pasted token");
      assert.equal(byId.mail.connected, true);
      assert.equal(byId.mail.via, "env");
      assert.equal(byId["mcp:files"].via, "mcp");
      assert.equal(byId.mail.ceiling, "act");
      assert.ok(JSON.stringify(body).includes("secret-token-value") === false, "no secret is ever returned");

      assert.equal((await put("/api/app/apps/mail/ceiling", { ceiling: "draft" })).status, 200);
      assert.equal((await put("/api/app/apps/mcp%3Afiles/ceiling", { ceiling: "read" })).status, 200);
      const again = Object.fromEntries((await json(await get("/api/app/apps"))).items.map((row) => [row.id, row]));
      assert.equal(again.mail.ceiling, "draft");
      assert.equal(again["mcp:files"].ceiling, "read");
      assert.equal((await put("/api/app/apps/nothing/ceiling", { ceiling: "read" })).status, 404);
      assert.equal((await put("/api/app/apps/mail/ceiling", { ceiling: "everything" })).status, 400);
    },
    {
      runtime: { events: new EventEmitter(), mcp: { summary: () => ({ servers: ["files"] }) } },
      env: { MAIL_IMAP_HOST: "imap.example.com", MAIL_IMAP_USER: "me@example.com" },
    },
  );
});

test("pausing shows on Home and resuming puts the run back", async () => {
  await withAppApi(async ({ get, post, db }) => {
    const id = createRun(db, { goal: "Look into the thing", now: T }).id;
    assert.equal((await json(await get("/api/app/home"))).paused, false);
    assert.deepEqual(await json(await get("/api/app/pause")), { paused: false, since: null });

    const on = await json(await post("/api/app/pause", { paused: true }));
    assert.deepEqual(on, { paused: true, runsChanged: 1 });
    assert.equal(getRun(db, id).state, "paused");
    assert.equal((await json(await get("/api/app/home"))).paused, true);
    assert.equal((await json(await get("/api/app/pause"))).paused, true);

    const off = await json(await post("/api/app/pause", { paused: false }));
    assert.equal(off.paused, false);
    assert.notEqual(getRun(db, id).state, "paused");
    assert.equal((await post("/api/app/pause", { paused: "yes" })).status, 400);
  });
});

test("reset shows what will go first and needs a confirmation", async () => {
  await withAppApi(async ({ get, post, db }) => {
    db.prepare("INSERT INTO memories(content, tags, created_at, updated_at, kind) VALUES ('He likes tea', '', ?, ?, 'fact')").run(T, T);
    const preview = await json(await get("/api/app/reset/preview?level=memory"));
    assert.equal(preview.level, "memory");
    assert.equal(preview.counts.memories, 1);
    assert.equal((await get("/api/app/reset/preview?level=nonsense")).status, 400);

    const refused = await post("/api/app/reset", { level: "memory", confirm: false });
    assert.equal(refused.status, 400);
    assert.equal((await json(refused)).error.code, "CONFIRM_REQUIRED");
    assert.equal(db.prepare("SELECT COUNT(*) n FROM memories").get().n, 1, "nothing was deleted");

    const done = await json(await post("/api/app/reset", { level: "memory", confirm: true }));
    assert.equal(done.deleted.memories, 1);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM memories").get().n, 0);
    assert.equal((await post("/api/app/reset", { level: "memory" })).status, 400);
  });
});

test("the activity list shows kinds and plain sentences, never raw details", async () => {
  await withAppApi(async ({ get, put, post, db }) => {
    await put("/api/app/rules/send_message", { mode: "handoff" });
    await post("/api/app/pause", { paused: true });
    db.prepare("INSERT INTO audit_log(ts, actor, event, detail) VALUES (?, 'owner', 'run_action_approved', ?)").run(
      T,
      JSON.stringify({ action: 3, run: 9, actionClass: "send_message", secret: "do-not-show" }),
    );
    db.prepare("INSERT INTO audit_log(ts, actor, event, detail) VALUES (?, 'system', 'something_internal', '{}')").run(T);

    const body = await json(await get("/api/app/activity"));
    const kinds = body.items.map((row) => row.kind);
    assert.ok(kinds.includes("approved"));
    assert.ok(kinds.includes("changed"));
    assert.ok(kinds.includes("paused"));
    assert.equal(body.items.some((row) => /something_internal/.test(JSON.stringify(row))), false);
    assert.ok(body.items.every((row) => !("detail" in row)));
    assert.ok(JSON.stringify(body).includes("do-not-show") === false);
    assert.match(body.items.find((row) => row.kind === "approved").text, /send a message/);
    assert.equal(body.hasMore, false);

    const page = buildActivity(db, { before: null, limit: 1 });
    assert.equal(page.items.length, 1);
    assert.equal(page.hasMore, true);
    const next = buildActivity(db, { before: page.items[0].id, limit: 1 });
    assert.ok(next.items[0].id < page.items[0].id);
    assert.equal((await get("/api/app/activity?limit=0")).status, 400);
  });
});
