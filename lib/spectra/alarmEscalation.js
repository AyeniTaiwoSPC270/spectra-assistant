import { escalationSteps } from "./alarms.js";

/**
 * What happens when an alarm he marked "must wake me" is not dismissed. The phone rings again by itself;
 * this is the server's part: after a few minutes it messages him on the pinned channel, and, only for a
 * contact he authorised one by one in advance, sends that contact one fixed message. Nothing here is
 * improvised: the contact list is his, the wording is fixed, and any dismissal or snooze from the phone
 * ends it. A step that is long overdue (the server was down) is skipped, never sent late.
 */

const POLICY_KEY = "alarm:escalation:policy";
const PENDING_KEY = "alarm:escalation:pending";
const MAX_CONTACTS = 3;
const STALE_MS = 30 * 60_000;
const FORGET_MS = 6 * 60 * 60_000;
const MINUTE = 60_000;

function read(db, key, fallback) {
  try {
    return JSON.parse(db.prepare("SELECT value FROM state WHERE key = ?").get(key)?.value ?? "null") ?? fallback;
  } catch {
    return fallback;
  }
}

function write(db, key, value) {
  db.prepare("INSERT INTO state(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, JSON.stringify(value));
}

const fail = (code, message) => ({ ok: false, code, message });

export function createAlarmEscalation({ db, now = Date.now, ownerMessage, contactMessage, audit = () => {} }) {
  const policy = () => read(db, POLICY_KEY, { contacts: [] });
  const pending = () => read(db, PENDING_KEY, {});

  function authoriseContact({ name, to, afterMin = 15 }) {
    const label = String(name ?? "").trim();
    const digits = String(to ?? "").replace(/[^\d]/g, "");
    if (!label || label.length > 40) return fail("BAD_NAME", "Give the contact a short name.");
    if (digits.length < 8 || digits.length > 15) return fail("BAD_NUMBER", "That does not look like a phone number with its country code.");
    const minutes = Number(afterMin);
    if (!Number.isFinite(minutes) || minutes < 10 || minutes > 120) return fail("BAD_DELAY", "Choose between 10 and 120 minutes after the alarm.");
    const current = policy();
    const others = current.contacts.filter((contact) => contact.name.toLowerCase() !== label.toLowerCase());
    if (others.length >= MAX_CONTACTS) return fail("TOO_MANY", `Only ${MAX_CONTACTS} contacts can be authorised. Remove one first.`);
    write(db, POLICY_KEY, { ...current, contacts: [...others, { name: label, to: digits, afterMin: Math.round(minutes), authorised: true, authorisedAt: Number(now()) }] });
    audit("alarm_contact_authorised", { name: label });
    return { ok: true };
  }

  function removeContact(name) {
    const current = policy();
    const kept = current.contacts.filter((contact) => contact.name.toLowerCase() !== String(name ?? "").trim().toLowerCase());
    if (kept.length === current.contacts.length) return fail("UNKNOWN_CONTACT", "That contact is not on the list.");
    write(db, POLICY_KEY, { ...current, contacts: kept });
    audit("alarm_contact_removed", { name: String(name).trim() });
    return { ok: true };
  }

  /** The list as he sees it: names and delays, never the numbers. */
  function contacts() {
    return policy().contacts.map(({ name, afterMin, authorisedAt }) => ({ name, afterMin, authorisedAt }));
  }

  /** The phone says an alarm that must wake him has rung. Anything not marked is ignored. */
  function rang({ alarmId, label = "", ringAt, escalate }) {
    if (escalate !== true || !Number.isFinite(Number(alarmId))) return { ok: true, armed: false };
    const at = Number.isFinite(Number(ringAt)) ? Number(ringAt) : Number(now());
    const steps = escalationSteps({ escalation: { contacts: policy().contacts } }, at).filter((step) => step.type !== "ring_again");
    const all = pending();
    all[String(alarmId)] = { label: String(label).slice(0, 80), ringAt: at, steps: steps.map((step) => ({ ...step, done: false })) };
    write(db, PENDING_KEY, all);
    return { ok: true, armed: true, steps: steps.length };
  }

  /** The phone says he dismissed or snoozed it: nothing more is sent. */
  function settled(alarmId) {
    const all = pending();
    if (!(String(alarmId) in all)) return { ok: true, cleared: false };
    delete all[String(alarmId)];
    write(db, PENDING_KEY, all);
    return { ok: true, cleared: true };
  }

  /** Do whatever is due. Called every half minute. Returns what it did, for the log and the tests. */
  async function run() {
    const at = Number(now());
    const all = pending();
    const did = [];
    for (const [id, entry] of Object.entries(all)) {
      for (const step of entry.steps) {
        if (step.done || step.at > at) continue;
        step.done = true;
        write(db, PENDING_KEY, all);
        if (at - step.at > STALE_MS) {
          did.push({ id, type: step.type, skipped: "stale" });
          continue;
        }
        const waited = Math.max(1, Math.round((at - entry.ringAt) / MINUTE));
        const name = entry.label || "Alarm";
        try {
          if (step.type === "message_owner") {
            await ownerMessage(`Your alarm "${name}" has been ringing for ${waited} minutes and has not been dismissed.`);
          } else if (step.type === "contact") {
            const contact = policy().contacts.find((c) => c.name === step.target && c.authorised === true);
            if (!contact) {
              did.push({ id, type: step.type, skipped: "no_longer_authorised" });
              continue;
            }
            await contactMessage(contact, `Spectra here, an assistant acting for someone who asked me to let you know: their alarm "${name}" has gone ${waited} minutes without being dismissed. If you can, please check on them. This is an automatic message.`);
            await ownerMessage(`I told ${contact.name} that your alarm "${name}" was not dismissed, as you asked me to.`);
          }
          did.push({ id, type: step.type, target: step.target });
          audit("alarm_escalated", { step: step.type, target: step.target ?? null });
        } catch {
          did.push({ id, type: step.type, failed: true });
        }
      }
      if (entry.steps.every((step) => step.done) || at - entry.ringAt > FORGET_MS) delete all[id];
    }
    write(db, PENDING_KEY, all);
    return did;
  }

  return { authoriseContact, removeContact, contacts, rang, settled, run };
}
