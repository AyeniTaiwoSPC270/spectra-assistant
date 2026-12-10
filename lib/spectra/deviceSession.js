/**
 * The rules every device (phone, PC, her own desktop) shares: off until the owner starts a session,
 * ordinary steps free, risky steps ask, and a permanent no-go list that no approval can lift.
 */

const NEVER_KINDS = new Set(["pay", "enter_password", "transfer_money"]);
const RISKY_KINDS = new Set(["send", "delete", "install", "uninstall", "change_settings", "grant_permission"]);
const SENSITIVE_FIELD = /pass(word|code)?|pin\b|cvv|card\s*(number|no)|secret|otp|one[- ]time|account\s*number|bvn|ssn/i;
const NEVER_APPS =
  /\b(gtbank|gtco|zenith|access\s*bank|uba|first\s*bank|fcmb|sterling|wema|kuda|opay|palmpay|moniepoint|paga|flutterwave|paystack|paypal|google\s*pay|apple\s*pay|cash\s*app|venmo|binance|coinbase|bitwarden|1password|lastpass|dashlane|keepass|keeper|authenticator|banking|bank)\b/i;

export function judgeDeviceStep(step) {
  const kind = String(step?.kind || "");
  if (NEVER_KINDS.has(kind)) return { verdict: "never", reason: "payments_and_passwords" };
  if (SENSITIVE_FIELD.test(String(step?.field || ""))) return { verdict: "never", reason: "sensitive_field" };
  if (NEVER_APPS.test(String(step?.app || ""))) return { verdict: "never", reason: "banking_or_password_app" };
  if (RISKY_KINDS.has(kind)) return { verdict: "ask", reason: "risky_step" };
  return { verdict: "free", reason: "ordinary_step" };
}

export function createDeviceSessions({ now = Date.now } = {}) {
  const live = new Map();
  const records = [];

  function start(device, { startedBy = "owner" } = {}) {
    if (live.has(device)) return { ok: false, code: "ALREADY_ON" };
    live.set(device, { device, startedBy, startedAt: now(), actions: [] });
    return { ok: true };
  }

  function stop(device) {
    const session = live.get(device);
    if (!session) return { ok: false, code: "SESSION_OFF" };
    live.delete(device);
    // Only the kind, the app name and the outcome are kept; what was on the screen never is.
    records.push({
      device,
      startedBy: session.startedBy,
      startedAt: session.startedAt,
      durationMs: now() - session.startedAt,
      actions: session.actions,
    });
    return { ok: true };
  }

  function attempt(device, step) {
    const session = live.get(device);
    if (!session) return { ok: false, code: "SESSION_OFF" };
    const verdict = judgeDeviceStep(step);
    const log = (outcome) => session.actions.push({ kind: step.kind, app: step.app ?? null, outcome, at: now() });
    if (verdict.verdict === "never") {
      log("refused");
      return { ok: false, code: "NEVER_ALLOWED", reason: verdict.reason };
    }
    if (verdict.verdict === "ask" && step.approved !== true) {
      log("waiting");
      return { ok: false, code: "NEEDS_APPROVAL", reason: verdict.reason };
    }
    log("done");
    return { ok: true };
  }

  return {
    start,
    stop,
    attempt,
    indicator: (device) => ({ active: live.has(device), since: live.get(device)?.startedAt ?? null }),
    audit: () => records.slice(),
  };
}
