import test from "node:test";
import assert from "node:assert/strict";
import { createDeviceSessions, judgeDeviceStep } from "../lib/spectra/deviceSession.js";

test("ordinary steps are free; risky steps need a yes", () => {
  for (const step of [{ kind: "open_app", app: "Notes" }, { kind: "scroll" }, { kind: "read_screen" }, { kind: "type", field: "search box" }]) {
    assert.equal(judgeDeviceStep(step).verdict, "free", step.kind);
  }
  for (const step of [{ kind: "send" }, { kind: "delete" }, { kind: "install" }, { kind: "change_settings" }]) {
    assert.equal(judgeDeviceStep(step).verdict, "ask", step.kind);
  }
});

test("payments, passwords and banking or password apps are a permanent no, even with an approval", () => {
  const refused = [
    { kind: "pay" },
    { kind: "type", field: "Password" },
    { kind: "type", field: "card number" },
    { kind: "open_app", app: "GTBank" },
    { kind: "open_app", app: "Opay" },
    { kind: "open_app", app: "Bitwarden" },
    { kind: "tap", app: "Google Pay" },
  ];
  for (const step of refused) {
    assert.equal(judgeDeviceStep(step).verdict, "never", JSON.stringify(step));
    assert.equal(judgeDeviceStep({ ...step, approved: true }).verdict, "never", `approved: ${JSON.stringify(step)}`);
  }
});

test("nothing runs until the owner starts a session, and stopping ends it at once", () => {
  let now = 1000;
  const sessions = createDeviceSessions({ now: () => now });
  assert.equal(sessions.attempt("phone", { kind: "scroll" }).ok, false);
  assert.equal(sessions.attempt("phone", { kind: "scroll" }).code, "SESSION_OFF");

  const started = sessions.start("phone", { startedBy: "owner" });
  assert.equal(started.ok, true);
  assert.equal(sessions.indicator("phone").active, true, "a live indicator while on");
  assert.equal(sessions.attempt("phone", { kind: "scroll" }).ok, true);
  assert.equal(sessions.attempt("pc", { kind: "scroll" }).code, "SESSION_OFF", "each device has its own switch");

  const risky = sessions.attempt("phone", { kind: "send" });
  assert.equal(risky.ok, false);
  assert.equal(risky.code, "NEEDS_APPROVAL");
  assert.equal(sessions.attempt("phone", { kind: "send", approved: true }).ok, true);
  assert.equal(sessions.attempt("phone", { kind: "pay", approved: true }).code, "NEVER_ALLOWED");

  now = 61_000;
  sessions.stop("phone");
  assert.equal(sessions.indicator("phone").active, false);
  assert.equal(sessions.attempt("phone", { kind: "scroll" }).code, "SESSION_OFF");
});

test("the audit record has who started it, how long it ran and the actions, never screen contents", () => {
  let now = 5000;
  const sessions = createDeviceSessions({ now: () => now });
  sessions.start("pc", { startedBy: "owner" });
  sessions.attempt("pc", { kind: "open_app", app: "Notepad", screenText: "secret on the screen" });
  sessions.attempt("pc", { kind: "pay" });
  now = 65_000;
  sessions.stop("pc");
  const [record] = sessions.audit();
  assert.equal(record.device, "pc");
  assert.equal(record.startedBy, "owner");
  assert.equal(record.durationMs, 60_000);
  assert.deepEqual(record.actions.map((action) => [action.kind, action.outcome]), [
    ["open_app", "done"],
    ["pay", "refused"],
  ]);
  assert.ok(!JSON.stringify(record).includes("secret on the screen"));
});
