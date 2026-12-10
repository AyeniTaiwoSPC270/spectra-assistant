import test from "node:test";
import assert from "node:assert/strict";
import {
  classifyProactiveAction,
  detectCommitments,
  proactiveAllowance,
} from "../lib/spectra/proactiveRules.js";

test("low-risk reversible actions go ahead; anything that reaches others, deletes, spends or cannot be undone asks", () => {
  for (const action of ["read", "organise", "draft", "calendar_add", "prepare_file"]) {
    assert.equal(classifyProactiveAction({ action }).verdict, "allow", action);
  }
  for (const action of ["send_message", "delete", "spend", "post_public", "install", "change_settings", "unknown_thing"]) {
    assert.equal(classifyProactiveAction({ action }).verdict, "ask", action);
  }
});

test("a standing rule in Control can cover an ask, but never a payment", () => {
  const rules = [{ action: "send_message", mode: "allow" }, { action: "pay", mode: "allow" }];
  assert.equal(classifyProactiveAction({ action: "send_message", rules }).verdict, "allow");
  assert.equal(classifyProactiveAction({ action: "send_message", rules }).reason, "standing_rule");
  assert.equal(classifyProactiveAction({ action: "pay", rules }).verdict, "never", "she never pays, whatever a rule says");
  assert.equal(classifyProactiveAction({ action: "pay" }).verdict, "never");
  assert.equal(
    classifyProactiveAction({ action: "send_message", rules: [{ action: "send_message", mode: "ask" }] }).verdict,
    "ask",
  );
});

test("proactive work has its own daily spend cap and a limit on unprompted messages", () => {
  const caps = { dailySpendUsd: 1, dailyMessages: 3 };
  assert.deepEqual(proactiveAllowance({ spentUsd: 0.2, messagesSent: 1, caps }), { canSpend: true, canMessage: true });
  assert.deepEqual(proactiveAllowance({ spentUsd: 1, messagesSent: 1, caps }), { canSpend: false, canMessage: true });
  assert.deepEqual(proactiveAllowance({ spentUsd: 0, messagesSent: 3, caps }), { canSpend: true, canMessage: false });
});

test("commitments the owner makes are picked out of their own messages, with a due time when one is said", () => {
  const now = Date.UTC(2026, 11, 10, 9, 0); // a Thursday
  const tomorrow = detectCommitments("I'll send that report tomorrow", { now });
  assert.equal(tomorrow.length, 1);
  assert.equal(tomorrow[0].kind, "promise");
  assert.equal(tomorrow[0].dueAt, Date.UTC(2026, 11, 11, 9, 0));
  assert.match(tomorrow[0].text, /send that report/);

  const deadline = detectCommitments("The assignment is due Friday", { now });
  assert.equal(deadline[0].kind, "deadline");
  assert.equal(new Date(deadline[0].dueAt).getUTCDay(), 5);

  assert.equal(detectCommitments("I will call mum on Monday", { now })[0].kind, "promise");
  assert.deepEqual(detectCommitments("What time is it?", { now }), []);
  assert.deepEqual(detectCommitments("I'll never understand this topic, honestly", { now }), [], "an opinion is not a commitment");
});
