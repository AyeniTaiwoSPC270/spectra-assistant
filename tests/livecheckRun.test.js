import test from "node:test";
import assert from "node:assert/strict";
import { STATUS, makeRedactor, plan, runRow, withTimeout } from "../scripts/livecheck/run.js";
import { cleanAnswer, gotFile, hasText, okResult } from "../scripts/livecheck/expect.js";

const ref = new Set(["a", "b", "c", "post_message", "phone_set_alarm"]);

test("plan: a registered tool with no probe is UNPROBED", () => {
  const rows = plan({ reference: new Set(["a", "b"]), live: new Set(["a", "b"]), probes: [{ tool: "a", tier: 1 }], writes: false });
  assert.deepEqual(rows.find((r) => r.tool === "b"), { tool: "b", status: STATUS.UNPROBED, reason: "no probe" });
});

test("plan: a probe for an unregistered tool is STALE", () => {
  const rows = plan({ reference: new Set(["a"]), live: new Set(["a"]), probes: [{ tool: "a", tier: 1 }, { tool: "gone", tier: 1 }], writes: false });
  assert.equal(rows.find((r) => r.tool === "gone").status, STATUS.STALE);
});

test("plan: a tool missing from the live registry is SKIPPED for its key, not failed", () => {
  const rows = plan({ reference: new Set(["a"]), live: new Set(), probes: [{ tool: "a", tier: 1 }], writes: false });
  assert.equal(rows[0].status, STATUS.SKIPPED);
  assert.match(rows[0].reason, /not registered with the keys set here/);
});

test("plan: never-run and deferred tools are SKIPPED with their reason, even with a probe", () => {
  const rows = plan({
    reference: ref,
    live: ref,
    probes: [{ tool: "a", tier: 1 }, { tool: "b", tier: 1 }, { tool: "c", tier: 1 }, { tool: "post_message", tier: 2 }],
    writes: true,
  });
  const post = rows.find((r) => r.tool === "post_message");
  assert.equal(post.status, STATUS.SKIPPED);
  assert.match(post.reason, /never run/);
  const alarm = rows.find((r) => r.tool === "phone_set_alarm");
  assert.equal(alarm.status, STATUS.SKIPPED);
  assert.match(alarm.reason, /sub-project 4/);
});

test("plan: a tool in the live registry but not the reference registry is UNPROBED with the reason", () => {
  const rows = plan({ reference: new Set(["a"]), live: new Set(["a", "extra"]), probes: [{ tool: "a", tier: 1 }], writes: false });
  assert.deepEqual(rows.find((r) => r.tool === "extra"), {
    tool: "extra",
    status: STATUS.UNPROBED,
    reason: "missing from the reference registry: add its key to ALL_KEYS",
  });
});

test("plan: tier 2 probes are SKIPPED without --writes and runnable with it", () => {
  const probes = [{ tool: "a", tier: 2 }];
  const off = plan({ reference: new Set(["a"]), live: new Set(["a"]), probes, writes: false });
  assert.equal(off[0].status, STATUS.SKIPPED);
  const on = plan({ reference: new Set(["a"]), live: new Set(["a"]), probes, writes: true });
  assert.ok(on[0].probe && !on[0].status);
});

const redact = makeRedactor({ BRAVE_API_KEY: "sk-super-secret-value", HOME_CITY: "Lagos", SHORT_TOKEN: "abc" });

test("runRow: PASS when the answer matches, with timing", async () => {
  const kit = { executeTool: async () => ({ ok: true, text: "26°C" }) };
  const out = await runRow({ row: { tool: "t", probe: { tool: "t", tier: 1, args: {}, expect: hasText(/°C/) } }, kit, timeoutMs: 1000, redact });
  assert.equal(out.status, STATUS.PASS);
  assert.equal(typeof out.ms, "number");
});

test("runRow: FAIL on a wrong answer, a throw and a timeout, never a crash", async () => {
  const expectOk = { tool: "t", tier: 1, args: {}, expect: okResult };
  const wrong = await runRow({ row: { tool: "t", probe: expectOk }, kit: { executeTool: async () => ({ ok: false, code: "UPSTREAM", message: "down" }) }, timeoutMs: 1000, redact });
  assert.equal(wrong.status, STATUS.FAIL);
  assert.match(wrong.note, /UPSTREAM/);
  const threw = await runRow({ row: { tool: "t", probe: expectOk }, kit: { executeTool: async () => { throw new TypeError("boom"); } }, timeoutMs: 1000, redact });
  assert.equal(threw.status, STATUS.FAIL);
  assert.match(threw.note, /threw TypeError/);
  const slow = await runRow({ row: { tool: "t", probe: expectOk }, kit: { executeTool: () => new Promise(() => {}) }, timeoutMs: 30, redact });
  assert.equal(slow.status, STATUS.FAIL);
  assert.match(slow.note, /no answer within 30 ms/);
});

test("runRow: the answer body is never copied into the note, and secrets are redacted", async () => {
  const kit = { executeTool: async () => ({ ok: false, code: "X", message: "key sk-super-secret-value rejected", text: "PRIVATE BODY" }) };
  const out = await runRow({ row: { tool: "t", probe: { tool: "t", tier: 1, args: {}, expect: okResult } }, kit, timeoutMs: 1000, redact });
  assert.doesNotMatch(out.note, /sk-super-secret-value/);
  assert.doesNotMatch(out.note, /PRIVATE BODY/);
  assert.match(out.note, /\[redacted\]/);
});

test("runRow: dynamic args and setup get the kit; cleanup steps run and a failed one fails the row", async () => {
  const calls = [];
  const kit = {
    marker: "kit",
    executeTool: async (name, args) => {
      calls.push([name, args]);
      return name === "undo" ? { ok: false, code: "NOPE" } : { ok: true, id: 7 };
    },
  };
  const probe = {
    tool: "make", tier: 2,
    setup: (k) => calls.push(["setup", k.marker]),
    args: (k) => ({ from: k.marker }),
    expect: okResult,
    cleanup: (result) => [{ tool: "undo", args: { id: result.id } }],
  };
  const out = await runRow({ row: { tool: "make", probe }, kit, timeoutMs: 1000, redact });
  assert.equal(out.status, STATUS.FAIL, "a leaked cleanup is a failure");
  assert.match(out.note, /cleanup undo failed/);
  assert.deepEqual(calls, [["setup", "kit"], ["make", { from: "kit" }], ["undo", { id: 7 }]]);
});

test("withTimeout rejects slow work and passes fast work", async () => {
  assert.equal(await withTimeout(50, Promise.resolve(3)), 3);
  await assert.rejects(withTimeout(10, new Promise(() => {})), /no answer within 10 ms/);
});

test("makeRedactor hides secret-looking values of 6+ characters and leaves the rest", () => {
  assert.equal(redact("key sk-super-secret-value ok Lagos abc"), "key [redacted] ok Lagos abc");
});

test("expect helpers", () => {
  assert.equal(okResult({ ok: true }), true);
  assert.equal(okResult({ ok: false }), false);
  assert.equal(hasText(/hi/)({ ok: true, text: "oh hi" }), true);
  assert.equal(cleanAnswer({ ok: false, message: "No such run." }), true);
  assert.equal(cleanAnswer({ ok: false, message: "TypeError: x is undefined" }), false);
  assert.equal(cleanAnswer({}), false);
  assert.equal(gotFile("pdf")({ ok: true, format: "pdf", bytes: 4000 }), true);
  assert.equal(gotFile("pdf")({ ok: true, format: "pdf", bytes: 10 }), false);
});

const okRow = (expect = okResult) => ({ tool: "t", probe: { tool: "t", tier: 1, args: {}, expect } });

test("redaction: a secret straddling character 100 is hidden whole", async () => {
  const secret = "sk-straddle-secret-value-1234";
  const message = `${"x".repeat(90)}${secret} tail`;
  const kit = { executeTool: async () => ({ ok: false, code: "X", message }) };
  const out = await runRow({ row: okRow(), kit, timeoutMs: 1000, redact: makeRedactor({ BRAVE_API_KEY: secret }) });
  assert.doesNotMatch(out.note, /sk-strad/);
});

test("makeRedactor: wider key pattern, URL-encoded secrets and extraSecrets", () => {
  const env = {
    DATABASE_URL: "postgres://user:pw@db.internal/spectra",
    X_AUTH: "auth-value-123",
    X_SID: "sid-value-4567",
    BRAVE_API_KEY: "a secret/with+chars",
    HOME_CITY: "Lagos",
  };
  const hide = makeRedactor(env, ["innocent-looking-value"]);
  for (const text of [
    env.DATABASE_URL,
    env.X_AUTH,
    env.X_SID,
    encodeURIComponent(env.BRAVE_API_KEY),
    "innocent-looking-value",
  ])
    assert.equal(hide(`see ${text} here`), "see [redacted] here", text);
  assert.equal(hide("Lagos"), "Lagos");
});

test("runRow: an ok:true answer that fails expect gives key names only, never message or text", async () => {
  const kit = { executeTool: async () => ({ ok: true, message: "PRIVATE BODY", text: "PRIVATE TEXT" }) };
  const out = await runRow({ row: okRow(() => false), kit, timeoutMs: 1000, redact });
  assert.equal(out.status, STATUS.FAIL);
  assert.equal(out.note, "expectation not met (ok=true; fields: ok,message,text)");
});

test("runRow: a thrown message holding a secret is redacted", async () => {
  const kit = { executeTool: async () => { throw new Error(`bad key sk-super-secret-value ${"y".repeat(200)}`); } };
  const out = await runRow({ row: okRow(), kit, timeoutMs: 1000, redact });
  assert.doesNotMatch(out.note, /sk-super-secret-value/);
  assert.match(out.note, /\[redacted\]/);
});

const run = (probe, kit, timeoutMs = 1000) => runRow({ row: { tool: "t", probe: { tool: "t", tier: 1, args: {}, expect: okResult, ...probe } }, kit, timeoutMs, redact });
const fine = { executeTool: async () => ({ ok: true }) };

test("runRow: a throwing setup FAILs, a hanging setup FAILs within the limit", async () => {
  const threw = await run({ setup: () => { throw new Error("no seed"); } }, fine);
  assert.equal(threw.status, STATUS.FAIL);
  assert.match(threw.note, /no seed/);
  const started = Date.now();
  const hung = await run({ setup: () => new Promise(() => {}) }, fine, 40);
  assert.equal(hung.status, STATUS.FAIL);
  assert.match(hung.note, /no answer within 40 ms/);
  assert.ok(Date.now() - started < 1000);
});

test("runRow: a hanging args function FAILs within the limit", async () => {
  const hung = await run({ args: () => new Promise(() => {}) }, fine, 40);
  assert.equal(hung.status, STATUS.FAIL);
});

test("runRow: an async expect is awaited", async () => {
  assert.equal((await run({ expect: async () => false }, fine)).status, STATUS.FAIL);
  assert.equal((await run({ expect: async () => true }, fine)).status, STATUS.PASS);
});

test("runRow: a throwing cleanup plan FAILs with a note and does not reject", async () => {
  const out = await run({ cleanup: () => { throw new Error("plan broke"); } }, fine);
  assert.equal(out.status, STATUS.FAIL);
  assert.match(out.note, /cleanup plan threw/);
});

test("runRow: a cleanup tool that fails or times out FAILs the row", async () => {
  const failed = await run({ cleanup: () => [{ tool: "undo", args: {} }] }, { executeTool: async (name) => (name === "undo" ? { ok: false } : { ok: true }) });
  assert.equal(failed.status, STATUS.FAIL);
  const slow = await run({ cleanup: () => [{ tool: "undo", args: {} }] }, { executeTool: (name) => (name === "undo" ? new Promise(() => {}) : Promise.resolve({ ok: true })) }, 40);
  assert.equal(slow.status, STATUS.FAIL);
  assert.match(slow.note, /cleanup undo failed/);
});

test("runRow: a not-configured refusal is SKIPPED, with the code", async () => {
  for (const code of ["NO_SEARCH_KEY", "BROWSER_NOT_CONFIGURED"]) {
    const out = await run({}, { executeTool: async () => ({ ok: false, code, message: "set a key" }) });
    assert.equal(out.status, STATUS.SKIPPED, code);
    assert.equal(out.note, `not configured here: ${code}`);
  }
  const thrown = await run({}, { executeTool: async () => { throw Object.assign(new Error("x"), { code: "NO_MAIL_KEY" }); } });
  assert.equal(thrown.status, STATUS.SKIPPED);
});

test("runRow: a probe that expects the refusal keeps its PASS", async () => {
  const out = await run({ expect: cleanAnswer }, { executeTool: async () => ({ ok: false, code: "EMAIL_NOT_CONFIGURED", message: "No mail set up." }) });
  assert.equal(out.status, STATUS.PASS);
});
