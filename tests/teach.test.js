import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { MAX_EVENTS, MAX_STEPS, createRecorder, eventsToSteps, normaliseEvent } from "../lib/spectra/teach.js";
import { createBrowserService } from "../lib/spectra/browserService.js";
import { createBrowserClient } from "../lib/spectra/browser.js";
import { createComputer, createTeacher } from "../lib/spectra/api/appComputer.js";
import { approveRoutine, listRoutines } from "../lib/spectra/routines.js";
import { withAppApi } from "./helpers/appApi.js";

const T = Date.UTC(2026, 11, 3, 9, 0);
const facts = (overrides = {}) => ({ tag: "INPUT", type: "text", text: "", attrs: "", autocomplete: "", label: "", formFields: [], ...overrides });

test("an address loses its query and fragment, and a non-web address is dropped", () => {
  assert.deepEqual(normaliseEvent({ kind: "open", url: "https://shop.example/cart?token=abc#x" }), { kind: "open", url: "https://shop.example/cart" });
  assert.equal(normaliseEvent({ kind: "open", url: "about:blank" }), null);
  assert.equal(normaliseEvent({ kind: "open", url: "javascript:alert(1)" }), null);
  assert.equal(normaliseEvent({ kind: "open", url: "not a url" }), null);
  assert.equal(normaliseEvent({ kind: "open", url: "https://checkout.stripe.com/pay" }).redacted, true, "a payment page is his to finish");
});

test("a click records what was tapped, and a pay button only records that he taps it himself", () => {
  assert.deepEqual(normaliseEvent({ kind: "click", facts: facts({ tag: "BUTTON", text: "Sign in" }) }), { kind: "click", role: "button", text: "Sign in" });
  assert.equal(normaliseEvent({ kind: "click", facts: facts({ tag: "BUTTON", text: "" }) }), null, "nothing to describe");
  const pay = normaliseEvent({ kind: "click", facts: facts({ tag: "BUTTON", text: "Pay now" }) });
  assert.deepEqual(pay, { kind: "click", role: "button", text: "", redacted: true });
});

test("typing keeps a plain value, and everything sensitive keeps no value at all", () => {
  assert.deepEqual(normaliseEvent({ kind: "type", facts: facts({ label: "Search" }), value: "cheap flights" }), { kind: "type", field: "Search", text: "cheap flights" });
  assert.equal(normaliseEvent({ kind: "type", facts: facts({ label: "Search" }), value: "   " }), null);
  const cases = [
    ["a password", facts({ type: "password", label: "Password" }), "hunter2hunter2"],
    ["a one-time code field", facts({ autocomplete: "one-time-code", label: "Code" }), "123456"],
    ["a field called OTP", facts({ attrs: "otp-input", label: "Enter OTP" }), "123456"],
    ["a card number", facts({ label: "Card number", autocomplete: "cc-number" }), "4242 4242 4242 4242"],
    ["a card number in a plain box", facts({ label: "Notes" }), "4242424242424242"],
    ["something that looks like a secret", facts({ label: "Notes" }), "my api key is sk_live_abcdef123456"],
  ];
  for (const [label, shape, value] of cases) {
    const event = normaliseEvent({ kind: "type", facts: shape, value });
    assert.equal(event.redacted, true, label);
    assert.equal(event.text, "", label);
    assert.equal(JSON.stringify(event).includes(value), false, `${label}: the value is not in the event`);
  }
});

test("an unknown kind or a missing description is dropped", () => {
  assert.equal(normaliseEvent({ kind: "hover", facts: facts() }), null);
  assert.equal(normaliseEvent({ kind: "click" }), null);
  assert.equal(normaliseEvent({ kind: "type", value: "x" }), null);
  assert.equal(normaliseEvent(undefined), null);
});

test("the recorder ignores everything outside a session, repeats and the cap", () => {
  const recorder = createRecorder();
  assert.equal(recorder.record({ kind: "open", url: "https://a.example/" }), false, "not started");
  recorder.start();
  assert.equal(recorder.record({ kind: "open", url: "https://a.example/" }), true);
  assert.equal(recorder.record({ kind: "open", url: "https://a.example/" }), false, "the same thing twice in a row");
  assert.equal(recorder.record(null), false);
  for (let i = 0; i < MAX_EVENTS + 20; i += 1) recorder.record({ kind: "click", role: "a", text: `Link ${i}` });
  assert.equal(recorder.state().steps, MAX_EVENTS);
  assert.equal(recorder.stop().length, MAX_EVENTS);
  assert.deepEqual(recorder.state(), { active: false, steps: 0 });
  assert.deepEqual(recorder.stop(), []);
});

test("events become one-sentence steps and what he kept to himself is never written", () => {
  const { steps, truncated } = eventsToSteps([
    { kind: "open", url: "https://bank.example/login" },
    { kind: "type", field: "Username", text: "ada" },
    { kind: "type", field: "Password", text: "", redacted: true },
    { kind: "click", role: "button", text: "Sign in" },
    { kind: "click", role: "button", text: "", redacted: true },
    { kind: "open", url: "https://checkout.stripe.com/pay", redacted: true },
  ]);
  assert.equal(truncated, false);
  assert.equal(steps.length, 6);
  assert.equal(steps[0].instruction, "Open https://bank.example/login.");
  assert.equal(steps[1].instruction, 'Type "ada" into the "Username" box.');
  assert.match(steps[2].instruction, /the owner types the "Password" box himself, and she never sees it/);
  assert.equal(steps[3].instruction, 'Click "Sign in".');
  assert.match(steps[4].instruction, /the owner taps this button himself/);
  assert.match(steps[5].instruction, /owner finishes anything on this page himself/);
  assert.ok(steps.every((step) => step.title.length <= 120 && step.instruction.length <= 1200));
});

test("more than twenty steps are cut to twenty with a closing note", () => {
  const events = Array.from({ length: 40 }, (_, i) => ({ kind: "click", role: "a", text: `Link ${i}` }));
  const { steps, truncated } = eventsToSteps(events);
  assert.equal(truncated, true);
  assert.equal(steps.length, MAX_STEPS);
  assert.equal(steps.at(-1).title, "More was recorded");
  assert.equal(eventsToSteps([]).steps.length, 0);
});

/** A fake Playwright with only what the recorder touches, so the real service runs without a browser. */
function fakeBrowser() {
  const exposed = {};
  const scripts = [];
  const evaluated = [];
  const emitter = new EventEmitter();
  const frame = {};
  let url = "https://shop.example/";
  const page = {
    isClosed: () => false,
    setDefaultTimeout() {},
    setDefaultNavigationTimeout() {},
    url: () => url,
    mainFrame: () => frame,
    evaluate: async (script) => evaluated.push(script),
    on: (name, handler) => emitter.on(name, handler),
    off: (name, handler) => emitter.off(name, handler),
  };
  frame.url = () => url;
  const context = {
    route: async () => {},
    pages: () => [page],
    on() {},
    close: async () => {},
    exposeFunction: async (name, fn) => {
      exposed[name] = fn;
    },
    addInitScript: async (script) => scripts.push(script),
  };
  return {
    exposed,
    scripts,
    evaluated,
    navigate: (to) => {
      url = to;
      emitter.emit("framenavigated", frame);
    },
    emitOtherFrame: () => emitter.emit("framenavigated", { url: () => "https://ads.example/" }),
    loadPlaywright: async () => ({ chromium: { launchPersistentContext: async () => context } }),
  };
}

async function withTeachService(run) {
  const fake = fakeBrowser();
  const service = createBrowserService({
    token: "teach-token",
    profileDir: mkdtempSync(path.join(os.tmpdir(), "spectra-teach-profile-")),
    loadPlaywright: fake.loadPlaywright,
  });
  const server = await service.listen(0, "127.0.0.1");
  const port = server.address().port;
  const client = createBrowserClient({ env: { SPECTRA_BROWSER_PORT: String(port), SPECTRA_BROWSER_TOKEN: "teach-token" } });
  try {
    await run({ service, fake, client, port });
  } finally {
    // fetch keeps connections alive, and a server will not close while one is open.
    server.closeAllConnections?.();
    await service.close();
  }
}

test("the service records navigation, taps and typing while teaching, and never reads a password", async () => {
  await withTeachService(async ({ fake, client }) => {
    assert.deepEqual(await client.teachState(), { ok: true, active: false, steps: 0 });
    await fake.exposed.__spectraTeach?.({ kind: "click", facts: facts({ tag: "BUTTON", text: "Ignored before start" }) });

    const started = await client.teachStart();
    assert.equal(started.active, true);
    assert.equal(fake.scripts.length, 1, "the page script is installed for later pages");
    assert.equal(fake.evaluated.length, 1, "and run in the page that is already open");
    assert.match(fake.scripts[0], /type === "password" \? ""/, "the page script never reads a password box");
    assert.match(fake.scripts[0], /__spectraTeach/);

    fake.navigate("https://shop.example/login?session=abc");
    fake.emitOtherFrame();
    await fake.exposed.__spectraTeach({ kind: "type", facts: facts({ label: "Username" }), value: "ada" });
    await fake.exposed.__spectraTeach({ kind: "type", facts: facts({ type: "password", label: "Password" }), value: "" });
    await fake.exposed.__spectraTeach({ kind: "click", facts: facts({ tag: "BUTTON", text: "Sign in" }) });
    assert.equal((await client.teachState()).steps, 5);

    await assert.rejects(() => client.teachStart(), (error) => error.code === "ALREADY_TEACHING");
    const stopped = await client.teachStop();
    assert.deepEqual(
      stopped.events.map((event) => [event.kind, event.url ?? event.field ?? event.text, event.redacted === true]),
      [["open", "https://shop.example/", false], ["open", "https://shop.example/login", false], ["type", "Username", false], ["type", "Password", true], ["click", "Sign in", false]],
    );
    assert.equal(JSON.stringify(stopped.events).includes("session=abc"), false, "no query string");

    await assert.rejects(() => client.teachStop(), (error) => error.code === "NOT_TEACHING");
    fake.navigate("https://shop.example/after");
    assert.equal((await client.teachState()).steps, 0, "navigation after stopping is not recorded");
    await fake.exposed.__spectraTeach({ kind: "click", facts: facts({ tag: "BUTTON", text: "After" }) });
    assert.deepEqual(await client.teachState(), { ok: true, active: false, steps: 0 });
  });
});

test("the teach routes of the browser service need its token", async () => {
  await withTeachService(async ({ port }) => {
    for (const [method, route] of [["POST", "/teach/start"], ["GET", "/teach/state"], ["POST", "/teach/stop"]]) {
      const response = await fetch(`http://127.0.0.1:${port}${route}`, { method, headers: { "content-type": "application/json" }, body: method === "POST" ? "{}" : undefined });
      assert.equal(response.status, 401, route);
    }
  });
});

async function withDb(run) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-teach-db-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  try {
    await run(db);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

test("stopping turns the recording into a pending routine that never runs by itself", async () => {
  await withDb(async (db) => {
    const browser = {
      teachStart: async () => ({ ok: true }),
      teachStop: async () => ({
        events: [
          { kind: "open", url: "https://bank.example/login" },
          { kind: "type", field: "Password", text: "", redacted: true },
          { kind: "click", role: "button", text: "Sign in" },
        ],
      }),
      teachState: async () => ({ active: true, steps: 3 }),
    };
    const teacher = createTeacher({ browser, db, now: () => T });
    assert.deepEqual(await teacher.state(), { active: true, steps: 3 });
    const saved = await teacher.stop({ name: "Check my balance" });
    assert.equal(saved.ok, true);
    assert.equal(saved.steps, 3);

    const [routine] = listRoutines(db);
    assert.equal(routine.status, "pending");
    assert.equal(routine.trigger_kind, "manual");
    assert.equal(routine.autonomy, "act_with_approval");
    assert.equal(routine.steps.length, 3);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM runs").get().n, 0, "nothing started");

    const audit = db.prepare("SELECT detail FROM audit_log WHERE event = 'teach_saved'").get();
    assert.deepEqual(JSON.parse(audit.detail), { steps: 3 });
    assert.equal(approveRoutine(db, routine.id, T).ok, true, "only an approval makes it active");
  });
});

test("an empty recording says so and creates nothing", async () => {
  await withDb(async (db) => {
    const teacher = createTeacher({ browser: { teachStop: async () => ({ events: [] }), teachState: async () => { throw new Error("down"); } }, db, now: () => T });
    const result = await teacher.stop({ name: "Nothing" });
    assert.deepEqual([result.ok, result.code], [false, "NOTHING_RECORDED"]);
    assert.equal(listRoutines(db).length, 0);
    assert.deepEqual(await teacher.state(), { active: false, steps: 0 }, "an unreachable browser reads as not teaching");
  });
});

test("the teach routes start, stop and explain, and nothing sensitive reaches the log or the answer", async () => {
  let recorded = [{ kind: "open", url: "https://bank.example/login" }, { kind: "type", field: "Pin", text: "", redacted: true }];
  const browser = {
    running: async () => true,
    screenshot: async () => ({}),
    teachStart: async () => ({ ok: true }),
    teachStop: async () => {
      const events = recorded;
      recorded = null;
      if (!events) throw Object.assign(new Error("I am not watching you do anything right now."), { code: "NOT_TEACHING" });
      return { events };
    },
    teachState: async () => ({ active: false, steps: 0 }),
  };
  // The computer needs the test's database, which exists only inside the callback, so the API gets a stand-in.
  let real = null;
  const standIn = new Proxy({}, { get: (_target, name) => (name === "canTeach" ? true : (...args) => real[name](...args)) });
  await withAppApi(
    async ({ post, get, base, db }) => {
      real = createComputer({ browser, desktop: null, shotsDir: os.tmpdir(), teach: createTeacher({ browser, db }) });
      assert.equal((await post("/api/app/computer/teach/start", {})).status, 200);
      assert.equal((await post("/api/app/computer/teach/stop", { name: "x" })).status, 400, "a name needs two characters");
      const stopped = await post("/api/app/computer/teach/stop", { name: "Check my balance" });
      assert.equal(stopped.status, 200);
      const body = await stopped.json();
      assert.deepEqual(Object.keys(body).sort(), ["routineId", "steps"]);
      assert.equal(body.steps, 2);

      const again = await post("/api/app/computer/teach/stop", { name: "Check my balance" });
      assert.equal(again.status, 409);
      assert.equal((await again.json()).error.code, "NOT_TEACHING");

      const stranger = await fetch(base + "/api/app/computer/teach/start", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
      assert.equal(stranger.status, 403);

      const state = await (await get("/api/app/computer")).json();
      assert.deepEqual(state.teaching, { active: false, steps: 0 });
      const log = db.prepare("SELECT event, detail FROM audit_log WHERE event LIKE 'teach_%' ORDER BY id").all();
      assert.deepEqual(log.map((row) => row.event), ["teach_started", "teach_saved"]);
      assert.ok(log.every((row) => !/bank[.]example|Pin/.test(row.detail)), "no page, field or value in the log");
    },
    { api: { computer: standIn } },
  );
});
