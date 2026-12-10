import { preferenceFromChoices } from "../designCritique.js";

/**
 * His taste profile as the app shows it: the style guide she works to and which way his past picks lean.
 * Read only: it is changed by telling her, so there is one way in and she can explain every change.
 */

const GUIDE_KEY = "design:guide";
const SHOWN = 5;

function readGuide(db) {
  try {
    const raw = JSON.parse(db.prepare("SELECT value FROM state WHERE key = ?").get(GUIDE_KEY)?.value || "null");
    if (!raw || !Array.isArray(raw.palette)) return null;
    return { palette: raw.palette, fonts: raw.fonts ?? [], notes: raw.notes ?? "" };
  } catch {
    return null;
  }
}

export function buildTaste(db) {
  const rows = db.prepare("SELECT id, options_json, picked, reason, created_at FROM design_choices ORDER BY id").all();
  const history = rows.map((row) => ({ briefId: row.id, options: JSON.parse(row.options_json), picked: row.picked, reason: row.reason, at: row.created_at }));
  const traits = Object.entries(preferenceFromChoices(history)).map(([trait, score]) => ({ trait, score: Math.round(score * 100) / 100 }));
  return {
    guide: readGuide(db),
    picks: history.length,
    likes: traits.filter((entry) => entry.score > 0).sort((a, b) => b.score - a.score).slice(0, SHOWN),
    dislikes: traits.filter((entry) => entry.score < 0).sort((a, b) => a.score - b.score).slice(0, SHOWN),
  };
}
