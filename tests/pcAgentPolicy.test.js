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
  for (const kind of ["shell", "run", "format_disk"]) {
    const verdict = judgeAction({ kind, x: 5, y: 5 }, { window: "Notepad", auto: false });
    assert.equal(verdict.verdict, "never", `${kind} should be never when auto=false`);
    assert.equal(verdict.reason, "unknown_kind", `${kind} should have reason unknown_kind when auto=false`);
  }
  for (const kind of ["shell", "run", "format_disk"]) {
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

test("in a chat or mail window, enter or a typed newline sends, so it asks even in auto", () => {
  for (const window of ["WhatsApp", "Inbox - Outlook", "Mail", "Gmail - Edge", "Slack | general", "Microsoft Teams", "Telegram", "Discord", "Messenger", "Signal"]) {
    for (const action of [{ kind: "key", text: "enter" }, { kind: "type", text: "hi there\n", field: "message" }, { kind: "type", text: "hi\r", field: "message" }]) {
      const verdict = judgeAction(action, { window, auto: true });
      assert.equal(verdict.verdict, "ask", `${window} ${JSON.stringify(action)}`);
      assert.equal(verdict.risk, "send", `${window} ${JSON.stringify(action)}`);
    }
  }
  assert.equal(riskOf({ kind: "key", text: "enter" }, "WhatsApp"), "send");
  assert.equal(riskOf({ kind: "key", text: "enter" }), null);
});

test("the delete key always asks, in any window, even in auto", () => {
  for (const window of ["Notepad", "File Explorer", "WhatsApp"]) {
    const verdict = judgeAction({ kind: "key", text: "delete" }, { window, auto: true });
    assert.equal(verdict.verdict, "ask", window);
    assert.equal(verdict.risk, "delete", window);
  }
  assert.equal(riskOf({ kind: "key", text: "delete" }), "delete");
});

test("enter and newlines outside a chat or mail window stay ordinary steps", () => {
  assert.equal(judgeAction({ kind: "key", text: "enter" }, { window: "Untitled - Notepad", auto: true }).verdict, "free");
  assert.equal(judgeAction({ kind: "type", text: "line one\nline two", field: "document" }, { window: "Untitled - Notepad", auto: true }).verdict, "free");
});

test("a card number typed anywhere is never typed, even in auto and even in an ordinary field", () => {
  for (const text of ["4111111111111111", "4111 1111 1111 1111", "my card is 4111-1111-1111-1111 ok", "5555555555554444", "378282246310005"]) {
    const verdict = judgeAction({ kind: "type", text, field: "notes" }, { window: "Untitled - Notepad", auto: true });
    assert.deepEqual(verdict, { verdict: "never", reason: "card_number" }, text);
  }
});

test("long numbers that are not card numbers, phone numbers and dates are not blocked by the card rule", () => {
  for (const text of ["4111111111111112", "+234 803 123 4567", "08031234567", "2026-12-19", "19/12/2026", "order 1234567890"]) {
    const verdict = judgeAction({ kind: "type", text, field: "notes" }, { window: "Untitled - Notepad", auto: true });
    assert.equal(verdict.verdict, "free", text);
  }
});

test("a payment or billing window is never acted in", () => {
  for (const window of ["Payment - Edge", "Billing details - Chrome", "Update billing information"]) {
    assert.equal(judgeAction({ kind: "scroll", text: "down" }, { window, auto: true }).verdict, "never", window);
  }
  assert.equal(judgeAction({ kind: "scroll", text: "down" }, { window: "Paymentsplan.xlsx - Excel", auto: true }).verdict, "free");
});

// The eleventh live run: with Chrome showing "Relaunch to update", she clicked it three times, restarting the owner's
// browser. Anything that restarts or leaves what is open now asks every time, even in auto mode.
test("restarting or leaving what is open asks every time, even in auto mode", () => {
  for (const label of ["Relaunch to update", "Relaunch", "Restart now", "Restart", "Shut down", "Sign out", "Log off", "Reboot", "Power off"]) {
    const verdict = judgeAction({ kind: "click", x: 1, y: 1, label }, { window: "Google Chrome", auto: true });
    assert.equal(verdict.verdict, "ask", label);
    assert.equal(verdict.risk, "change_settings", label);
  }
  // Ordinary labels are untouched.
  for (const label of ["Search", "Close", "New tab", "Restaurants near me"]) {
    assert.equal(judgeAction({ kind: "click", x: 1, y: 1, label }, { window: "Google Chrome", auto: true }).verdict, "free", label);
  }
});
