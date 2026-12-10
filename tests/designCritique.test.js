import test from "node:test";
import assert from "node:assert/strict";
import {
  checkAgainstStyleGuide,
  contrastRatio,
  critiqueDesign,
  preferenceFromChoices,
  recordChoice,
} from "../lib/spectra/designCritique.js";

const GOOD = {
  background: "#FFFFFF",
  text: "#1B1B1F",
  fonts: ["Inter"],
  fontSizes: [32, 20, 16, 12],
  spacings: [8, 16, 24, 32],
  leftEdges: [16, 16, 16, 16],
  touchTargets: [48, 48],
  colors: ["#6D4AFF", "#1B1B1F", "#FFFFFF"],
};

test("contrast follows the standard ratio", () => {
  assert.ok(Math.abs(contrastRatio("#000000", "#FFFFFF") - 21) < 0.01);
  assert.ok(Math.abs(contrastRatio("#777777", "#FFFFFF") - 4.48) < 0.05);
  assert.equal(contrastRatio("#FFFFFF", "#FFFFFF"), 1);
});

test("a sound design passes every rubric line", () => {
  const result = critiqueDesign(GOOD);
  assert.equal(result.pass, true, JSON.stringify(result.failures));
  assert.deepEqual(result.failures, []);
});

test("each known flaw is caught by its own line of the rubric", () => {
  const cases = [
    ["contrast", { text: "#9A9A9A" }],
    ["hierarchy", { fontSizes: [16, 16, 16] }],
    ["alignment", { leftEdges: [16, 23, 40, 9, 31] }],
    ["spacing", { spacings: [7, 13, 22, 31] }],
    ["consistency", { fonts: ["Inter", "Comic Sans", "Papyrus"] }],
    ["accessibility", { fontSizes: [32, 20, 16, 9], touchTargets: [48, 28] }],
  ];
  for (const [line, flaw] of cases) {
    const result = critiqueDesign({ ...GOOD, ...flaw });
    assert.equal(result.pass, false, line);
    assert.ok(result.failures.some((failure) => failure.line === line), `${line}: ${JSON.stringify(result.failures)}`);
  }
});

test("the style guide passes a design in its palette and fails one that wanders", () => {
  const guide = { palette: ["#6D4AFF", "#1B1B1F", "#FFFFFF"], fonts: ["Inter"], tolerance: 12 };
  assert.equal(checkAgainstStyleGuide(GOOD, guide).pass, true);
  const nearly = checkAgainstStyleGuide({ ...GOOD, colors: ["#6E4BFE", "#1B1B1F"] }, guide);
  assert.equal(nearly.pass, true, "a near match is within tolerance");
  const off = checkAgainstStyleGuide({ ...GOOD, colors: ["#FF3300", "#1B1B1F"], fonts: ["Papyrus"] }, guide);
  assert.equal(off.pass, false);
  assert.deepEqual(off.problems.map((problem) => problem.kind).sort(), ["color", "font"]);
});

test("the owner's picks are recorded with a reason and shift the next brief toward what they chose", () => {
  let history = [];
  history = recordChoice(history, { briefId: 1, options: [{ id: "a", traits: ["dark", "dense"] }, { id: "b", traits: ["light", "airy"] }, { id: "c", traits: ["dark", "airy"] }], picked: "b", reason: "calmer", at: 1 });
  history = recordChoice(history, { briefId: 2, options: [{ id: "a", traits: ["light", "airy"] }, { id: "b", traits: ["dark", "dense"] }, { id: "c", traits: ["light", "dense"] }], picked: "a", reason: "easier to read", at: 2 });
  assert.equal(history.length, 2);
  assert.equal(history[0].reason, "calmer");
  const preference = preferenceFromChoices(history);
  assert.ok(preference.light > preference.dark);
  assert.ok(preference.airy > preference.dense);
  assert.deepEqual(preferenceFromChoices([]), {});
  assert.throws(() => recordChoice([], { briefId: 3, options: [{ id: "a", traits: [] }], picked: "zzz", reason: "", at: 3 }), /not one of the options/);
});
