/**
 * What she may do without being asked. Pure rules: the caller supplies the standing rules from
 * Control and the day's counters, and acts on the verdict.
 */

const LOW_RISK = new Set(["read", "organise", "draft", "calendar_add", "prepare_file"]);
const NEVER = new Set(["pay", "enter_password", "banking"]);

/** allow | ask | never. A standing rule can lift an ask to allow; nothing lifts a never. */
export function classifyProactiveAction({ action, rules = [] }) {
  if (NEVER.has(action)) return { verdict: "never", reason: "permanent_no_go" };
  if (LOW_RISK.has(action)) return { verdict: "allow", reason: "low_risk_reversible" };
  const rule = rules.find((entry) => entry.action === action);
  if (rule?.mode === "allow") return { verdict: "allow", reason: "standing_rule" };
  return { verdict: "ask", reason: "needs_owner_yes" };
}

export function proactiveAllowance({ spentUsd, messagesSent, caps }) {
  return {
    canSpend: Number(spentUsd) < Number(caps.dailySpendUsd),
    canMessage: Number(messagesSent) < Number(caps.dailyMessages),
  };
}

const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const PROMISE = /\b(?:i['’]?ll|i will|i['’]?m going to|i am going to|i promise to|i need to|i have to|i must)\s+(?!never\b|probably never\b)([^.!?]+)/i;
const DEADLINE = /\b(?:is |are )?due\b\s*([^.!?]*)/i;

function dueFrom(text, now) {
  const lower = text.toLowerCase();
  const base = new Date(now);
  if (/\btomorrow\b/.test(lower)) return now + 24 * 3_600_000;
  if (/\btoday\b|\btonight\b/.test(lower)) return now;
  for (let index = 0; index < DAYS.length; index += 1) {
    if (!lower.includes(DAYS[index])) continue;
    let ahead = (index - base.getUTCDay() + 7) % 7;
    if (ahead === 0) ahead = 7;
    return now + ahead * 24 * 3_600_000;
  }
  return null;
}

/** Promises and deadlines the owner states in their own message. Opinions and questions are not commitments. */
export function detectCommitments(text, { now = Date.now() } = {}) {
  const body = String(text || "").trim();
  if (!body || body.endsWith("?")) return [];
  const found = [];
  const deadline = DEADLINE.exec(body);
  if (deadline) found.push({ kind: "deadline", text: body.slice(0, 200), dueAt: dueFrom(deadline[1] || body, now) });
  else {
    const promise = PROMISE.exec(body);
    if (promise && !/\bnever\b/i.test(body)) found.push({ kind: "promise", text: promise[1].trim().slice(0, 200), dueAt: dueFrom(body, now) });
  }
  return found;
}
