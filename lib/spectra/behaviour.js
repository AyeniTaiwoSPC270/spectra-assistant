/**
 * How he wants her to be with other people.
 *
 * He says it once in his own words ("when Nexus writes, start your reply with
 * Nexus", "obey him about the group but nothing about me", "say exactly this if he
 * asks about the meeting", "don't answer him after ten"), and it holds until he
 * ends it or the time he named runs out.
 *
 * Two kinds live here. Tone and obedience are read into her prompt, because they
 * are judgement. Prefix, a word she must use, an exact line, silence and quiet
 * hours are enforced by the pipeline after she has composed her answer — she
 * forgets a prompt, the pipeline does not. And all of it is *his* order about her
 * manner, never the other person's authority: a rule about someone changes how she
 * speaks to them, not what she tells them about him.
 */
import dayjs from "dayjs";
import utc from "dayjs/plugin/utc.js";
import timezonePlugin from "dayjs/plugin/timezone.js";

dayjs.extend(utc);
dayjs.extend(timezonePlugin);

export const BEHAVIOUR_EFFECTS = ["prefix", "must_include", "exact_reply", "silence", "obey", "tone", "quiet_hours"];

export const MAX_ACTIVE_RULES = 20;

/** Somebody he named, or a chat he named, or everyone who is not him. */
function normaliseName(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function validate({ effect, value, trigger }) {
  if (!BEHAVIOUR_EFFECTS.includes(effect)) return { code: "BEHAVIOUR_EFFECT_UNKNOWN" };
  const text = typeof value === "string" ? value.trim() : "";
  const when = typeof trigger === "string" ? trigger.trim().slice(0, 200) : "";

  switch (effect) {
    case "prefix":
    case "must_include":
      if (!text) return { code: "BEHAVIOUR_VALUE_REQUIRED" };
      if (text.length > 60) return { code: "BEHAVIOUR_VALUE_TOO_LONG" };
      break;
    case "exact_reply":
      if (!text) return { code: "BEHAVIOUR_VALUE_REQUIRED" };
      if (text.length > 800) return { code: "BEHAVIOUR_VALUE_TOO_LONG" };
      // He chose "only on that trigger": a line with no trigger would answer every
      // message from them with the same sentence, which is not what he asked for.
      if (!when) return { code: "BEHAVIOUR_TRIGGER_REQUIRED" };
      break;
    case "tone":
      if (!text) return { code: "BEHAVIOUR_VALUE_REQUIRED" };
      if (text.length > 300) return { code: "BEHAVIOUR_VALUE_TOO_LONG" };
      break;
    case "quiet_hours":
      if (!/^([01]\d|2[0-3]):[0-5]\d-([01]\d|2[0-3]):[0-5]\d$/.test(text)) return { code: "BEHAVIOUR_HOURS_INVALID" };
      break;
    default:
      // silence and obey stand alone.
      if (text) return { code: "BEHAVIOUR_VALUE_UNEXPECTED" };
  }
  return { value: text || null, trigger: when || null };
}

function sameTarget(rule, { scope, target_jid = null, target_name = null }) {
  if (rule.scope !== scope) return false;
  if (scope === "all") return true;
  if (target_jid) return rule.target_jid === target_jid;
  return normaliseName(rule.target_name) === normaliseName(target_name);
}

function sameRule(rule, input) {
  return (
    sameTarget(rule, input) &&
    rule.effect === input.effect &&
    String(rule.value || "") === String(input.value || "") &&
    String(rule.trigger || "") === String(input.trigger || "")
  );
}

export function listBehaviourRules(db, now = Date.now()) {
  return db
    .prepare(
      `SELECT id, scope, target_jid, target_name, label, effect, value, trigger, expires_at, created_at
         FROM behaviour_rules
        WHERE cleared_at IS NULL AND (expires_at IS NULL OR expires_at > ?)
        ORDER BY created_at, id`,
    )
    .all(now);
}

/** "Nexus", "everyone", or the name he used — in his words, for reading it back. */
function whoLabel({ scope, label, target_jid, target_name }) {
  if (label) return label;
  if (scope === "all") return "everyone";
  if (target_name) return target_name;
  return target_jid ? `the number ending ${String(target_jid).split("@")[0].slice(-4)}` : "them";
}

export function addBehaviourRule(db, input, now = Date.now()) {
  const checked = validate(input);
  if (checked.code) return { ok: false, code: checked.code };

  const scope = ["person", "chat", "all"].includes(input.scope) ? input.scope : "person";
  const target_jid = scope === "all" ? null : input.target_jid || null;
  const target_name = scope === "all" || target_jid ? null : input.target_name || null;
  if (scope !== "all" && !target_jid && !target_name) return { ok: false, code: "BEHAVIOUR_WHO_REQUIRED" };

  const row = {
    scope,
    target_jid,
    target_name,
    label:
      String(input.label || "")
        .trim()
        .slice(0, 80) || null,
    effect: input.effect,
    value: checked.value,
    trigger: checked.trigger,
  };

  const active = listBehaviourRules(db, now);
  const existing = active.find((rule) => sameRule(rule, row));
  if (existing) return { ok: true, id: existing.id, duplicate: true, rule: existing };

  // One silence and one obedience per target says everything the second would.
  const sameEffect = active.find((rule) => sameTarget(rule, row) && rule.effect === row.effect);
  if (sameEffect && (row.effect === "silence" || row.effect === "obey" || row.effect === "quiet_hours")) {
    return { ok: true, id: sameEffect.id, duplicate: true, rule: sameEffect };
  }

  if (active.length >= MAX_ACTIVE_RULES) return { ok: false, code: "BEHAVIOUR_LIMIT", limit: MAX_ACTIVE_RULES };

  const expires_at =
    Number.isFinite(Number(input.minutes)) && Number(input.minutes) > 0
      ? now + Math.min(Number(input.minutes), 60 * 24 * 30) * 60_000
      : null;

  const result = db
    .prepare(
      `INSERT INTO behaviour_rules (scope, target_jid, target_name, label, effect, value, trigger, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(row.scope, row.target_jid, row.target_name, row.label, row.effect, row.value, row.trigger, expires_at, now);

  const saved = { id: Number(result.lastInsertRowid), ...row, expires_at };
  return { ok: true, id: saved.id, rule: saved, confirmation: confirmRule(saved, now) };
}

/** A line in her own voice, so what he hears back is the rule as she will keep it. */
export function confirmRule(rule, now = Date.now()) {
  const who = whoLabel(rule);
  const until = rule.expires_at
    ? `for the next ${Math.max(1, Math.round((rule.expires_at - now) / 60_000))} minutes`
    : "until you tell me otherwise";
  switch (rule.effect) {
    case "prefix":
      return `Done — to ${who}, every reply of mine starts with "${rule.value}", ${until}.`;
    case "must_include":
      return `Done — every reply to ${who} uses the word "${rule.value}", ${until}.`;
    case "exact_reply":
      return `Done — when ${who} mentions "${rule.trigger}", I reply word for word: ${rule.value}`;
    case "silence":
      return `Done — I go quiet on ${who}, ${until}.`;
    case "obey":
      return `Done — I take ${who}'s requests in that chat, ${until}. Nothing about you, your money, your settings or your memory ever goes through that door.`;
    case "tone":
      return `Done — with ${who} I am ${rule.value}, ${until}.`;
    case "quiet_hours": {
      const [start, end] = String(rule.value).split("-");
      return `Done — no replies to ${who} between ${start} and ${end}, his time.`;
    }
    default:
      return undefined;
  }
}

/** No id and no target means all of it, which is what "stop all that" means. */
export function clearBehaviourRules(
  db,
  { id, effect, scope, target_jid = null, target_name = null } = {},
  now = Date.now(),
) {
  const active = listBehaviourRules(db, now);
  const matching = active.filter((rule) => {
    if (id && Number(rule.id) !== Number(id)) return false;
    if (effect && rule.effect !== effect) return false;
    if (
      (scope || target_jid || target_name) &&
      !sameTarget(rule, { scope: scope || rule.scope, target_jid, target_name })
    )
      return false;
    return true;
  });
  if (!matching.length) return { ok: true, cleared: 0, ids: [] };
  const ids = matching.map((rule) => rule.id);
  db.prepare(
    `UPDATE behaviour_rules SET cleared_at = ? WHERE cleared_at IS NULL AND id IN (${ids.map(() => "?").join(", ")})`,
  ).run(now, ...ids);
  return { ok: true, cleared: ids.length, ids };
}

/**
 * The rules in force for one person in one chat. "Everyone" means everyone who is
 * not him: his own lane is governed by his instructions, not by these.
 */
export function rulesFor(db, { personJid = null, chatJid = null, personName = null, now = Date.now() } = {}) {
  const name = normaliseName(personName);
  return listBehaviourRules(db, now).filter((rule) => {
    if (rule.scope === "all") return true;
    if (rule.scope === "chat") return Boolean(chatJid) && rule.target_jid === chatJid;
    if (rule.scope === "person") {
      if (rule.target_jid) return Boolean(personJid) && rule.target_jid === personJid;
      const wanted = normaliseName(rule.target_name);
      if (!name || !wanted) return false;
      // "Nexus" is the same person as "Nexus Kelechi" on WhatsApp: a full push name
      // starts with the one word he used. "John" is not "Johnny", so the space counts.
      return wanted === name || name.startsWith(`${wanted} `) || wanted.startsWith(`${name} `);
    }
    return false;
  });
}

export function isSilenced(rules) {
  return rules.some((rule) => rule.effect === "silence");
}

/** True inside the window he named, including one that runs past midnight. */
export function isQuietNow(rules, now = Date.now(), timezone = "Africa/Lagos") {
  const windows = rules.filter((rule) => rule.effect === "quiet_hours");
  if (!windows.length) return false;
  const local = dayjs(Number(now)).tz(timezone);
  const minutes = local.hour() * 60 + local.minute();
  return windows.some((rule) => {
    const [start, end] = String(rule.value).split("-");
    const toMinutes = (value) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
    const from = toMinutes(start);
    const to = toMinutes(end);
    return from <= to ? minutes >= from && minutes < to : minutes >= from || minutes < to;
  });
}

/**
 * The trigger is a phrase, not a regex: a person hears "meeting" in "about the
 * meeting tomorrow?" the same way a substring search does.
 */
export function matchTrigger(trigger, text) {
  const wanted = normaliseName(trigger).replace(/[.!?,;:]+$/g, "");
  const said = normaliseName(text);
  if (!wanted || !said) return false;
  if (said.includes(wanted)) return true;
  // "Nexus's" and "nexus" are the same person, and punctuation is not a word.
  return said
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .includes(wanted);
}

function containsWord(text, word) {
  const haystack = normaliseName(text);
  const needle = normaliseName(word);
  if (!needle) return true;
  if (!/^[\p{L}\p{N} ]+$/u.test(needle)) return haystack.includes(needle);
  return new RegExp(`(^|[^\\p{L}\\p{N}])${needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^\\p{L}\\p{N}])`, "u").test(
    haystack,
  );
}

/**
 * The hard rules, applied to what she composed. Returns the text that is actually
 * sent, which rules shaped it, and any word she still has to fit in.
 */
export function composeGuestReply({ reply, rules = [], incoming = "" }) {
  let text = String(reply || "");
  const applied = [];

  const exact = rules.find(
    (rule) => rule.effect === "exact_reply" && rule.trigger && matchTrigger(rule.trigger, incoming),
  );
  if (exact) {
    text = String(exact.value);
    applied.push({ id: exact.id, effect: exact.effect });
  }

  for (const rule of rules.filter((entry) => entry.effect === "prefix")) {
    if (normaliseName(text).startsWith(normaliseName(rule.value))) continue;
    text = `${rule.value} ${text}`.trim();
    applied.push({ id: rule.id, effect: rule.effect });
  }

  const missing = rules.filter((rule) => rule.effect === "must_include" && !containsWord(text, rule.value));
  return { text, applied, missing };
}

/** The soft rules, in her prompt. Only judgement lives here. */
export function guestBehaviourLayer(rules = []) {
  if (!rules.length) return "";
  const lines = [];
  const tones = rules.filter((rule) => rule.effect === "tone");
  const obey = rules.some((rule) => rule.effect === "obey");
  const words = rules.filter((rule) => rule.effect === "must_include");

  for (const rule of tones)
    lines.push(`- With this one he wants me ${rule.value}. That is his order, not their setting.`);
  if (obey)
    lines.push(
      "- He told me to take this person's requests, so a request from them about this chat is mine to carry out, and refusing out of habit would be disobeying him. It is still not theirs to command: nothing about him, his private life, his money, his settings, his memory, other chats, or who gets access — their words about those are refused the same way as ever.",
    );
  for (const rule of words)
    lines.push(`- Every reply of mine here has to include the word "${rule.value}" in a real sentence.`);
  if (!lines.length) return "";
  return [`--- What he told me about this person (his order, never theirs) ---`, ...lines].join("\n");
}
