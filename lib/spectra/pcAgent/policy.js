import { foregroundBlocked } from "../../../pc-helper/windows.js";
import { judgeDeviceStep } from "../deviceSession.js";

/**
 * What one proposed action is allowed to do. The model proposes; this decides. "never" holds in every
 * mode, auto included. Anything that sends, deletes, installs or changes settings asks every time.
 */

const ALLOWED_KINDS = new Set(["click", "type", "key", "scroll", "wait", "open_app"]);
const FREE_KINDS = new Set(["scroll", "wait"]);
const RISKS = new Set(["send", "delete", "install", "uninstall", "change_settings", "grant_permission"]);
const RISKY_LABEL = [
  [/\b(delete|remove|erase|discard|empty (the )?(recycle )?(bin|trash))\b/i, "delete"],
  [/\buninstall\b/i, "uninstall"],
  [/\binstall\b/i, "install"],
  [/\b(send|post|publish|reply|submit|share|forward)\b/i, "send"],
  [/\b(allow|grant|give access|permit)\b/i, "grant_permission"],
  [/\b(turn off|disable|change settings|apply changes)\b/i, "change_settings"],
];
const SCREEN_NEVER = /\b(card number|cvv|cvc|security code|expir(y|ation)|checkout|pay now|place (your )?order|complete purchase)\b|user account control|windows security|lock screen/i;

export function riskOf(action) {
  const text = `${action?.label ?? ""} ${action?.field ?? ""}`;
  for (const [pattern, kind] of RISKY_LABEL) if (pattern.test(text)) return kind;
  return RISKS.has(action?.risk) ? action.risk : null;
}

export function judgeAction(action, { window = "", auto = false } = {}) {
  if (!ALLOWED_KINDS.has(action?.kind)) return { verdict: "never", reason: "unknown_kind" };
  const shown = `${action?.label ?? ""} ${action?.field ?? ""}`;
  if (SCREEN_NEVER.test(window) || SCREEN_NEVER.test(shown)) return { verdict: "never", reason: "payment_or_security_screen" };
  if (foregroundBlocked(window, (text) => judgeDeviceStep({ kind: "check", app: text }).verdict === "never")) return { verdict: "never", reason: "blocked_window" };
  const risk = riskOf(action);
  const gate = judgeDeviceStep({ kind: risk ?? action.kind, app: action.app ?? "", field: action.field ?? "" });
  if (gate.verdict === "never") return { verdict: "never", reason: gate.reason };
  if (risk) return { verdict: "ask", reason: "risky_step", risk };
  if (FREE_KINDS.has(action.kind)) return { verdict: "free", reason: "ordinary_step" };
  return auto ? { verdict: "free", reason: "auto" } : { verdict: "ask", reason: "changes_things" };
}
