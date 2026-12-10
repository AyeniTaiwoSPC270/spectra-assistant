/**
 * Taste as checks she can run on herself before showing anything: a rubric (contrast, hierarchy,
 * alignment, spacing, consistency, accessibility), a style-guide check, and a record of which
 * variants the owner picked so the next brief leans their way.
 */

function channel(value) {
  const scaled = value / 255;
  return scaled <= 0.03928 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4;
}

function rgb(hex) {
  const clean = String(hex).replace("#", "");
  return [0, 2, 4].map((index) => parseInt(clean.slice(index, index + 2), 16));
}

function luminance(hex) {
  const [r, g, b] = rgb(hex).map(channel);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(a, b) {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

const BASE_GRID = 4;

export function critiqueDesign(design) {
  const failures = [];
  const fail = (line, detail) => failures.push({ line, detail });

  const ratio = contrastRatio(design.text, design.background);
  if (ratio < 4.5) fail("contrast", `text contrast is ${ratio.toFixed(2)}, below 4.5`);

  const sizes = [...new Set(design.fontSizes)].sort((a, b) => b - a);
  if (sizes.length < 3 || sizes[0] / sizes[sizes.length - 1] < 1.5) fail("hierarchy", "needs at least three distinct sizes with a clear step between largest and smallest");

  if (new Set(design.leftEdges).size > 2) fail("alignment", `${new Set(design.leftEdges).size} different left edges`);

  const offGrid = design.spacings.filter((space) => space % BASE_GRID !== 0);
  if (offGrid.length) fail("spacing", `values off the ${BASE_GRID}px grid: ${offGrid.join(", ")}`);

  if (new Set(design.fonts).size > 2) fail("consistency", `${new Set(design.fonts).size} typefaces in use`);

  if (Math.min(...design.fontSizes) < 12) fail("accessibility", "text below 12 px");
  if (design.touchTargets.some((size) => size < 44)) fail("accessibility", "a touch target is smaller than 44 px");

  return { pass: failures.length === 0, failures };
}

function distance(a, b) {
  const [r1, g1, b1] = rgb(a);
  const [r2, g2, b2] = rgb(b);
  return Math.max(Math.abs(r1 - r2), Math.abs(g1 - g2), Math.abs(b1 - b2));
}

export function checkAgainstStyleGuide(design, guide) {
  const problems = [];
  const tolerance = Number(guide.tolerance) || 0;
  for (const color of design.colors) {
    if (!guide.palette.some((allowed) => distance(color, allowed) <= tolerance)) problems.push({ kind: "color", value: color });
  }
  for (const font of design.fonts) if (!guide.fonts.includes(font)) problems.push({ kind: "font", value: font });
  return { pass: problems.length === 0, problems };
}

/** Add a pick (with the owner's reason) to the history. Returns a new array. */
export function recordChoice(history, { briefId, options, picked, reason, at }) {
  if (!options.some((option) => option.id === picked)) throw new Error(`${picked} is not one of the options`);
  return [...history, { briefId, options, picked, reason, at }];
}

/** For each trait, how many times the picked option had it minus how many times a rejected one did. */
export function preferenceFromChoices(history) {
  const score = {};
  for (const choice of history) {
    for (const option of choice.options) {
      const weight = option.id === choice.picked ? 1 : -1 / Math.max(1, choice.options.length - 1);
      for (const trait of option.traits) score[trait] = (score[trait] || 0) + weight;
    }
  }
  return score;
}
