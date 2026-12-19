import test from "node:test";
import assert from "node:assert/strict";
import { createPcHelper } from "../pc-helper/helper.js";

async function withHelper(body, options = {}) {
  const done = [];
  const exec = {
    open_app: async (step) => done.push(["open_app", step.app]),
    type: async (step) => done.push(["type", step.text]),
    key: async (step) => done.push(["key", step.text]),
    click: async (step) => done.push(["click", step.x, step.y]),
    scroll: async (step) => done.push(["scroll", step.text]),
  };
  const indicator = [];
  const helper = createPcHelper({
    token: "secret",
    exec,
    indicator: { show: () => indicator.push("on"), hide: () => indicator.push("off") },
    ...options,
  });
  const server = await helper.listen(0, "127.0.0.1");
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (path, body, token = "secret") =>
    (await fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json", ...(token ? { "x-spectra-pc-token": token } : {}) }, body: JSON.stringify(body) })).json();
  try {
    await body({ call, done, indicator, base, helper });
  } finally {
    await helper.close();
  }
}

test("nothing runs without the token, and health reveals nothing", () =>
  withHelper(async ({ call, base, done }) => {
    assert.equal((await call("/session", { action: "start" }, null)).code, "UNAUTHORIZED");
    assert.equal((await call("/session", { action: "start" }, "wrong")).code, "UNAUTHORIZED");
    assert.equal((await call("/step", { kind: "scroll" })).code, "SESSION_OFF");
    const health = await (await fetch(`${base}/health`)).json();
    assert.deepEqual(Object.keys(health).sort(), ["active", "ok"]);
    assert.equal(done.length, 0);
  }));

test("a session turns the indicator on, ordinary steps run, and stopping turns it off and ends the steps", () =>
  withHelper(async ({ call, done, indicator }) => {
    assert.equal((await call("/session", { action: "start" })).ok, true);
    assert.deepEqual(indicator, ["on"]);
    assert.equal((await call("/step", { kind: "open_app", app: "Notepad" })).ok, true);
    assert.equal((await call("/step", { kind: "type", text: "hello", field: "document" })).ok, true);
    assert.equal((await call("/step", { kind: "click", x: 10, y: 20 })).ok, true);
    assert.deepEqual(done, [["open_app", "Notepad"], ["type", "hello"], ["click", 10, 20]]);
    assert.equal((await call("/session", { action: "stop" })).ok, true);
    assert.deepEqual(indicator, ["on", "off"]);
    assert.equal((await call("/step", { kind: "scroll" })).code, "SESSION_OFF");
  }));

test("risky steps wait for a yes, and payments, passwords and banking apps are refused even with one", () =>
  withHelper(async ({ call, done }) => {
    await call("/session", { action: "start" });
    assert.equal((await call("/step", { kind: "send" })).code, "NEEDS_APPROVAL");
    assert.equal(done.length, 0, "a step waiting for approval does nothing");
    for (const step of [{ kind: "pay" }, { kind: "type", field: "Password", text: "x" }, { kind: "open_app", app: "GTBank" }, { kind: "open_app", app: "Bitwarden" }]) {
      assert.equal((await call("/step", step)).code, "NEVER_ALLOWED", JSON.stringify(step));
      assert.equal((await call("/step", { ...step, approved: true })).code, "NEVER_ALLOWED", `approved ${JSON.stringify(step)}`);
    }
    assert.equal(done.length, 0, "nothing refused ever reached the executor");
  }));

test("a step kind the helper does not know is refused, and an executor that fails is reported without detail", () =>
  withHelper(
    async ({ call }) => {
      await call("/session", { action: "start" });
      assert.equal((await call("/step", { kind: "format_disk" })).code, "UNKNOWN_STEP");
      const failed = await call("/step", { kind: "open_app", app: "Notepad" });
      assert.equal(failed.ok, false);
      assert.equal(failed.code, "STEP_FAILED");
      assert.equal(JSON.stringify(failed).includes("boom"), false, "an exception message never leaves the PC");
    },
    {
      exec: {
        open_app: async () => {
          throw new Error("boom: C:\\secret\\path");
        },
      },
    },
  ));

test("the audit keeps what was done and when, never what was typed", () =>
  withHelper(async ({ call, helper }) => {
    await call("/session", { action: "start" });
    await call("/step", { kind: "type", text: "my secret note" });
    await call("/session", { action: "stop" });
    const audit = helper.audit();
    assert.equal(audit.length, 1);
    assert.deepEqual(audit[0].actions.map((action) => action.kind), ["type"]);
    assert.equal(JSON.stringify(audit).includes("my secret note"), false);
  }));

test("an idle session closes itself and takes the indicator down", async () => {
  let now = 1000;
  const indicator = [];
  const helper = createPcHelper({
    token: "t",
    exec: {},
    indicator: { show: () => indicator.push("on"), hide: () => indicator.push("off") },
    now: () => now,
    idleMs: 60_000,
  });
  helper.start();
  assert.equal(helper.active(), true);
  now += 59_000;
  helper.sweep();
  assert.equal(helper.active(), true);
  now += 2_000;
  helper.sweep();
  assert.equal(helper.active(), false);
  assert.deepEqual(indicator, ["on", "off"]);
  await helper.close();
});

test("a click that the server says would send waits for a yes, and runs with one", () =>
  withHelper(async ({ call, done }) => {
    await call("/session", { action: "start" });
    assert.equal((await call("/step", { kind: "click", x: 1, y: 2, risk: "send" })).code, "NEEDS_APPROVAL");
    assert.equal(done.length, 0);
    assert.equal((await call("/step", { kind: "click", x: 1, y: 2, risk: "send", approved: true })).ok, true);
    assert.deepEqual(done, [["click", 1, 2]]);
    assert.equal((await call("/step", { kind: "click", x: 3, y: 4, risk: "not-a-risk" })).ok, true);
  }));

test("a card number is never typed, even with a yes, and the text is not kept or logged", async () => {
  const lines = [];
  await withHelper(
    async ({ call, done, helper }) => {
      await call("/session", { action: "start" });
      for (const text of ["4111111111111111", "card: 4111-1111-1111-1111"]) {
        assert.equal((await call("/step", { kind: "type", text, field: "notes" })).code, "NEVER_ALLOWED", text);
        assert.equal((await call("/step", { kind: "type", text, field: "notes", approved: true })).code, "NEVER_ALLOWED", `approved ${text}`);
      }
      assert.equal(done.length, 0, "the card number never reached the keyboard");
      assert.equal(JSON.stringify(helper.audit()).includes("4111"), false);
      assert.equal((await call("/step", { kind: "type", text: "4111111111111112", field: "notes" })).ok, true, "a non-card number still types");
      assert.equal((await call("/step", { kind: "type", text: "call 08031234567 on 2026-12-19", field: "notes" })).ok, true);
    },
    { log: (line) => lines.push(line) },
  );
  assert.equal(lines.join(" ").includes("4111"), false);
});

test("a click without a real position is refused before anything moves", () =>
  withHelper(async ({ helper, done }) => {
    helper.start();
    for (const [x, y] of [[null, 5], [5, undefined], ["10", 5], [Number.NaN, 1], [1, Infinity]]) {
      assert.equal((await helper.step({ kind: "click", x, y })).ok, false, `${x},${y}`);
    }
    assert.equal(done.length, 0, "no click at (0,0) or anywhere else");
    assert.equal((await helper.step({ kind: "click", x: 0, y: 0 })).ok, true, "a real (0,0) is still a position");
  }));

test("ending a session kills anything the executor still has running", async () => {
  let kills = 0;
  const helper = createPcHelper({ token: "t", exec: { killAll: () => (kills += 1) } });
  helper.start();
  helper.stop("abort");
  assert.equal(kills, 1);
  await helper.close();
});
