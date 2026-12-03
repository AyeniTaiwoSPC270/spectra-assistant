import { personaPath, readNickname, readPersona, savePersona } from "../identity.js";
import { addInstruction, clearInstructions, listInstructions } from "../instructions.js";

/**
 * What the owner can shape about her from the app: the persona file, and the standing instructions.
 * Her name and her fixed identity live in code and are not offered here. The nickname she uses for
 * him is hers to choose (see identity.js), so it is shown but not written from the app.
 */

export const PERSONA_MAX = 8000;

function audit(db, now, event, detail) {
  try {
    db.prepare("INSERT INTO audit_log(ts, actor, event, detail) VALUES (?, 'owner', ?, ?)").run(Number(now), event, JSON.stringify(detail));
  } catch {
    // The file or row that changed is the record that matters.
  }
}

function currentPersona(env) {
  try {
    return readPersona(personaPath(env));
  } catch {
    // No file yet is an empty persona, not an error.
    return "";
  }
}

export function readAgent(db, { env = process.env } = {}) {
  const text = currentPersona(env).trim();
  return {
    persona: { text, chars: text.length, max: PERSONA_MAX },
    nickname: readNickname(db),
    instructions: listInstructions(db).map((row) => ({ id: row.id, text: row.text })),
  };
}

export function savePersonaText(db, text, now = Date.now(), { env = process.env } = {}) {
  const clean = String(text ?? "").trim();
  if (!clean) return { ok: false, code: "PERSONA_EMPTY" };
  if (clean.length > PERSONA_MAX) return { ok: false, code: "PERSONA_TOO_LONG" };
  const previous = currentPersona(env).trim().length;
  const saved = savePersona(clean, personaPath(env));
  audit(db, now, "persona_revised", { previous_chars: previous, chars: saved.chars, via: "app" });
  return { ok: true, chars: saved.chars };
}

export function addStandingInstruction(db, text, now = Date.now()) {
  const result = addInstruction(db, { text }, now);
  if (result.ok && !result.duplicate) audit(db, now, "instruction_added", { id: result.id, via: "app" });
  return result;
}

export function dropStandingInstruction(db, id, now = Date.now()) {
  const result = clearInstructions(db, { id: Number(id) }, now);
  if (!result.cleared) return { ok: false, code: "INSTRUCTION_UNKNOWN" };
  audit(db, now, "instruction_cleared", { id: Number(id), via: "app" });
  return { ok: true };
}
