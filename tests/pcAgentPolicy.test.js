import test from "node:test";
import assert from "node:assert/strict";
import { judgeAction, riskOf } from "../lib/spectra/pcAgent/policy.js";
import { createAutoMode } from "../lib/spectra/pcAgent/auto.js";

const click = (label, extra = {}) => ({ kind: "click", x: 5, y: 5, label, ...extra });

test("looking and scrolling are free; ordinary changes ask unless auto is on", () => {
  assert.equal(judgeAction({ kind: "scroll", text: "down" }, { window: "Notepad" }).verdict, "free");
  assert.equal(judgeAction({ kind: "wait", seconds: 2 }, { window: "Notepad" }).verdict, "free");
  assert.equal(judgeAction(click("File"), { window: "Notepad" }).verdict, "ask");
  assert.equal(judgeAction({ kind: "type", text: "hi", field: "document" }, { window: "Notepad" }).verdict, "ask");
  assert.equal(judgeAction(click("File"), { window: "Notepad", auto: true }).verdict, "free");
  assert.equal(judgeAction({ kind: "key", text: "enter" }, { window: "Notepad", auto: true }).verdict, "free");
});

test("risky labels ask every time, even in auto", () => {
  for (const label of ["Send", "Delete", "Install", "Uninstall", "Allow", "Post", "Empty Recycle Bin"]) {
    const verdict = judgeAction(click(label), { window: "Mail", auto: true });
    assert.equal(verdict.verdict, "ask", label);
    assert.equal(verdict.reason, "risky_step", label);
    assert.ok(verdict.risk, label);
  }
});

test("payments, passwords, banks, shells and security prompts never run, even in auto", () => {
  const cases = [
    [click("Pay now"), { window: "Checkout - Shop" }],
    [click("OK"), { window: "User Account Control" }],
    [click("Yes"), { window: "Windows Security" }],
    [click("Open"), { window: "GTBank Online - Edge" }],
    [{ kind: "type", text: "ls", field: "" }, { window: "Windows PowerShell" }],
    [{ kind: "type", text: "x", field: "Password" }, { window: "Notepad" }],
    [{ kind: "type", text: "4111", field: "Card number" }, { window: "Notepad" }],
    [{ kind: "open_app", app: "Bitwarden" }, { window: "Desktop" }],
  ];
  for (const [action, where] of cases) {
    assert.equal(judgeAction(action, { ...where, auto: true }).verdict, "never", JSON.stringify(action));
  }
});

test("riskOf prefers what the label says over what the model claimed", () => {
  assert.equal(riskOf(click("Send")), "send");
  assert.equal(riskOf(click("OK", { risk: "delete" })), "delete");
  assert.equal(riskOf(click("OK")), null);
  assert.equal(riskOf(click("OK", { risk: "nonsense" })), null);
});

test("auto mode runs for the time asked and ends itself", () => {
  let t = 0;
  const auto = createAutoMode({ now: () => t });
  assert.equal(auto.active(), false);
  assert.deepEqual(auto.start(30), { ok: true, minutes: 30, until: 30 * 60_000 });
  assert.equal(auto.active(), true);
  t = 30 * 60_000 - 1;
  assert.equal(auto.active(), true);
  t = 30 * 60_000;
  assert.equal(auto.active(), false);
  assert.equal(auto.until(), null);
});

test("auto mode refuses under 5 or over 120 minutes and can be stopped", () => {
  const auto = createAutoMode({ now: () => 0 });
  assert.equal(auto.start(4).code, "BAD_DURATION");
  assert.equal(auto.start(121).code, "BAD_DURATION");
  assert.equal(auto.start(1.5).code, "BAD_DURATION");
  auto.start(10);
  auto.stop();
  assert.equal(auto.active(), false);
});

test("unknown kinds and null/undefined actions never run, even in auto", () => {
  for (const kind of ["shell", "run", "drag"]) {
    const verdict = judgeAction({ kind, x: 5, y: 5 }, { window: "Notepad", auto: false });
    assert.equal(verdict.verdict, "never", `${kind} should be never when auto=false`);
    assert.equal(verdict.reason, "unknown_kind", `${kind} should have reason unknown_kind when auto=false`);
  }
  for (const kind of ["shell", "run", "drag"]) {
    const verdict = judgeAction({ kind, x: 5, y: 5 }, { window: "Notepad", auto: true });
    assert.equal(verdict.verdict, "never", `${kind} should be never when auto=true`);
    assert.equal(verdict.reason, "unknown_kind", `${kind} should have reason unknown_kind when auto=true`);
  }
  const nullVerdict = judgeAction(null, { window: "Notepad", auto: false });
  assert.equal(nullVerdict.verdict, "never", "null action should be never");
  assert.equal(nullVerdict.reason, "unknown_kind", "null action should have reason unknown_kind");
  const undefinedVerdict = judgeAction(undefined, { window: "Notepad", auto: true });
  assert.equal(undefinedVerdict.verdict, "never", "undefined action should be never");
  assert.equal(undefinedVerdict.reason, "unknown_kind", "undefined action should have reason unknown_kind");
});
