import { z } from "zod";
import { runHandler } from "./invalidArgs.js";
import { makeVariants } from "./designVariants.js";
import { checkAgainstStyleGuide, critiqueDesign, preferenceFromChoices, recordChoice } from "./designCritique.js";

/**
 * Taste as owner-only tools: the style guide, the self-critique before showing work, the record of
 * which variant the owner picked and why, and a gallery of what she has made.
 */

const GUIDE_KEY = "design:guide";
const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const designSchema = z.object({
  background: hex,
  text: hex,
  fonts: z.array(z.string().max(60)).max(10),
  fontSizes: z.array(z.number().positive()).min(1).max(30),
  spacings: z.array(z.number().nonnegative()).max(40),
  leftEdges: z.array(z.number()).max(60),
  touchTargets: z.array(z.number().positive()).max(40),
  colors: z.array(hex).max(30),
});
const guideSchema = z
  .object({ palette: z.array(hex).min(1).max(20), fonts: z.array(z.string().max(60)).min(1).max(6), tolerance: z.number().min(0).max(60).optional(), notes: z.string().max(600).optional() })
  .strict();
const critiqueSchema = z.object({ brief: z.string().trim().min(1).max(300), title: z.string().trim().min(1).max(120), design: designSchema, artifact: z.string().max(300).optional() }).strict();
const pickSchema = z
  .object({
    brief: z.string().trim().min(1).max(300),
    options: z.array(z.object({ id: z.string().max(40), traits: z.array(z.string().max(40)).max(12) })).min(2).max(6),
    picked: z.string().max(40),
    reason: z.string().max(300).optional(),
  })
  .strict();
const variantsSchema = z.object({ brief: z.string().trim().min(1).max(300), headline: z.string().trim().min(1).max(120), body: z.string().max(600).optional() }).strict();
const emptySchema = z.object({}).strict();

const fn = (name, description, properties = {}, required = []) => ({
  type: "function",
  function: { name, description, parameters: { type: "object", properties, required, additionalProperties: false } },
});

const definitions = [
  fn("design_taste", "His style guide (palette, typefaces, notes) and which way his past picks lean. Read it before designing anything for him."),
  fn(
    "design_taste_set",
    "Save his style guide after he has shared references he likes: a palette of hex colours, the typefaces, a few notes. Replaces the old one.",
    { palette: { type: "array", items: { type: "string" } }, fonts: { type: "array", items: { type: "string" } }, tolerance: { type: "number" }, notes: { type: "string" } },
    ["palette", "fonts"],
  ),
  fn(
    "design_critique",
    "Score a design against the rubric (contrast, hierarchy, alignment, spacing, consistency, accessibility) and his style guide BEFORE showing it to him, then fix what fails. Describe the design with its colours, typefaces, sizes, spacings, left edges and touch targets. Every call is kept in the gallery.",
    { brief: { type: "string" }, title: { type: "string" }, design: { type: "object" }, artifact: { type: "string" } },
    ["brief", "title", "design"],
  ),
  fn(
    "design_pick",
    "Record which of the variants he chose and why, so later designs lean his way.",
    { brief: { type: "string" }, options: { type: "array", items: { type: "object" } }, picked: { type: "string" }, reason: { type: "string" } },
    ["brief", "options", "picked"],
  ),
  fn(
    "design_variants",
    "Make three genuinely different takes on a brief from his style guide (airy and quiet, bold and dark, dense and gridded), each already checked against the rubric and his guide. Returns each one's id, traits and HTML to draw with make_picture. Show him all three, then record his choice and why with design_pick, using these ids and traits as the options.",
    { brief: { type: "string" }, headline: { type: "string" }, body: { type: "string" } },
    ["brief", "headline"],
  ),
  fn("design_gallery", "What she has designed for him over time, newest first, with how many rubric lines each failed."),
];

export function createDesignTools({ db, now = Date.now } = {}) {
  const readGuide = () => {
    try {
      return JSON.parse(db.prepare("SELECT value FROM state WHERE key = ?").get(GUIDE_KEY)?.value || "null");
    } catch {
      return null;
    }
  };
  const history = () =>
    db
      .prepare("SELECT id, options_json, picked, reason, created_at FROM design_choices ORDER BY id")
      .all()
      .map((row) => ({ briefId: row.id, options: JSON.parse(row.options_json), picked: row.picked, reason: row.reason, at: row.created_at }));

  const handlers = {
    design_taste(args) {
      emptySchema.parse(args);
      return { ok: true, guide: readGuide(), leaning: preferenceFromChoices(history()) };
    },
    design_taste_set(args) {
      const guide = guideSchema.parse(args);
      db.prepare("INSERT INTO state(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(GUIDE_KEY, JSON.stringify(guide));
      return { ok: true, guide };
    },
    design_critique(args) {
      const input = critiqueSchema.parse(args);
      const rubric = critiqueDesign(input.design);
      const guide = readGuide();
      const styleGuide = guide ? checkAgainstStyleGuide(input.design, guide) : { pass: true, problems: [] };
      const failures = rubric.failures.length + styleGuide.problems.length;
      db.prepare("INSERT INTO design_gallery(brief, title, score_failures, critique_json, artifact, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(
        input.brief,
        input.title,
        failures,
        JSON.stringify({ rubric: rubric.failures, style: styleGuide.problems }),
        input.artifact ?? null,
        now(),
      );
      return { ok: true, pass: rubric.pass && styleGuide.pass, failures: rubric.failures, styleGuide };
    },
    design_pick(args) {
      const input = pickSchema.parse(args);
      try {
        recordChoice([], { briefId: 0, options: input.options, picked: input.picked, reason: input.reason ?? "", at: now() });
      } catch (error) {
        return { ok: false, code: "PICK_INVALID", message: error.message };
      }
      db.prepare("INSERT INTO design_choices(brief, options_json, picked, reason, created_at) VALUES (?, ?, ?, ?, ?)").run(
        input.brief,
        JSON.stringify(input.options),
        input.picked,
        input.reason ?? null,
        now(),
      );
      return { ok: true };
    },
    design_variants(args) {
      const input = variantsSchema.parse(args);
      const variants = makeVariants({ ...input, guide: readGuide() });
      return { ok: true, usedGuide: Boolean(readGuide()), variants };
    },
    design_gallery(args) {
      emptySchema.parse(args);
      const items = db
        .prepare("SELECT id, brief, title, score_failures AS failures, artifact, created_at AS at FROM design_gallery ORDER BY id DESC LIMIT 50")
        .all();
      return { ok: true, items };
    },
  };

  return {
    toolDefinitions: definitions,
    handles: (name) => Object.hasOwn(handlers, name),
    execute: (name, args) => runHandler(handlers, name, args),
  };
}
