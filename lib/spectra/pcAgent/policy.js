import { containsCardNumber } from "../../../pc-helper/luhn.js";
import { foregroundBlocked } from "../../../pc-helper/windows.js";
import { judgeDeviceStep } from "../deviceSession.js";
import { hotkeyRisk } from "../../../pc-helper/hotkeys.js";

/**
 * What one proposed action is allowed to do. The model proposes; this decides. "never" holds in every
 * mode, auto included. Anything that sends, deletes, installs or changes settings asks every time.
 */

const ALLOWED_KINDS = new Set(["click", "double_click", "right_click", "drag", "click_text", "type", "key", "scroll", "wait", "open_app"]);
const FREE_KINDS = new Set(["scroll", "wait"]);
const RISKS = new Set(["send", "delete", "install", "uninstall", "change_settings", "grant_permission"]);
const RISKY_LABEL = [
  [/\b(delete|remove|erase|discard|empty (the )?(recycle )?(bin|trash))\b/i, "delete"],
  [/\buninstall\b/i, "uninstall"],
  [/\binstall\b/i, "install"],
  [/\b(send|post|publish|reply|submit|share|forward)\b/i, "send"],
  [/\b(allow|grant|give access|permit)\b/i, "grant_permission"],
  [/\b(turn off|disable|change settings|apply changes)\b/i, "change_settings"],
  // Restarting or leaving something the owner has open (a browser's "Relaunch to update", a sign-out, a shut down) is
  // never done without his yes, even in auto mode.
  [/\b(relaunch|restart|reboot|shut ?down|power off|sign ?out|log ?out|log ?off)\b/i, "change_settings"],
];
const SCREEN_NEVER = /\b(card number|cvv|cvc|security code|expir(y|ation)|checkout|pay now|place (your )?order|complete purchase|payments?|billing)\b|user account control|windows security|lock screen/i;
// In these windows Enter, or a newline typed into the box, sends the message.
const SENDS_ON_ENTER = /whatsapp|telegram|teams|slack|outlook|\bmail\b|gmail|discord|messenger|signal/i;

/** The risk of one action, from what the screen says and the window it goes to; the model's own claim only adds. */
export function riskOf(action, window = "") {
  const text = `${action?.label ?? ""} ${action?.field ?? ""} ${action?.to ?? ""} ${action?.kind === "click_text" ? (action?.text ?? "") : ""}`;
  for (const [pattern, kind] of RISKY_LABEL) if (pattern.test(text)) return kind;
  // Dropping something onto the bin deletes it, whatever the thing is called.
  if (action?.kind === "drag" && /\b(recycle bin|trash|bin)\b/i.test(String(action.to ?? ""))) return "delete";
  const key = action?.kind === "key" ? String(action.text ?? "") : "";
  if (key && hotkeyRisk(key)) return hotkeyRisk(key);
  if (/\b(delete|del)\b/i.test(key)) return "delete";
  const pressesEnter = /\b(enter|return)\b/i.test(key) || (action?.kind === "type" && /[\r\n]/.test(String(action.text ?? "")));
  if (pressesEnter && SENDS_ON_ENTER.test(String(window ?? ""))) return "send";
  return RISKS.has(action?.risk) ? action.risk : null;
}

export function judgeAction(action, { window = "", auto = false } = {}) {
  if (!ALLOWED_KINDS.has(action?.kind)) return { verdict: "never", reason: "unknown_kind" };
  const shown = `${action?.label ?? ""} ${action?.field ?? ""} ${action?.to ?? ""} ${action?.kind === "click_text" ? (action?.text ?? "") : ""}`;
  if (SCREEN_NEVER.test(window) || SCREEN_NEVER.test(shown)) return { verdict: "never", reason: "payment_or_security_screen" };
  if (foregroundBlocked(window, (text) => judgeDeviceStep({ kind: "check", app: text }).verdict === "never")) return { verdict: "never", reason: "blocked_window" };
  if (action.kind === "type" && containsCardNumber(action.text)) return { verdict: "never", reason: "card_number" };
  const risk = riskOf(action, window);
  const gate = judgeDeviceStep({ kind: risk ?? action.kind, app: action.app ?? "", field: action.field ?? "" });
  if (gate.verdict === "never") return { verdict: "never", reason: gate.reason };
  if (risk) return { verdict: "ask", reason: "risky_step", risk };
  if (FREE_KINDS.has(action.kind)) return { verdict: "free", reason: "ordinary_step" };
  return auto ? { verdict: "free", reason: "auto" } : { verdict: "ask", reason: "changes_things" };
}
