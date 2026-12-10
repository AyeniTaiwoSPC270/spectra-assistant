import { checkAgainstStyleGuide, contrastRatio, critiqueDesign } from "./designCritique.js";

/**
 * Three genuinely different takes on one brief, built from his style guide, so he can choose and she can
 * record why. They differ in how much room they leave, how loud the headline is and how the page is
 * organised, not just in colour. Each one is checked against the rubric and his guide before it is shown.
 */

const FALLBACK = { palette: ["#111111", "#f5f0e8", "#c8553d"], fonts: ["Inter"] };
const esc = (text) => String(text ?? "").replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]);

function lightness(hex) {
  const clean = hex.replace("#", "");
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(clean.slice(i, i + 2), 16));
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

/** The palette ordered dark to light, with an accent that reads against the lightest colour when there is one. */
function roles(palette) {
  const sorted = [...new Set(palette.map((c) => c.toLowerCase()))].sort((a, b) => lightness(a) - lightness(b));
  const dark = sorted[0];
  const light = sorted[sorted.length - 1];
  const accent = sorted.slice(1, -1).find((c) => contrastRatio(c, light) >= 3) ?? dark;
  return { dark, light, accent };
}

const SPECS = [
  {
    id: "airy",
    traits: ["airy", "light", "quiet", "left-aligned"],
    sizes: { head: 64, body: 24, small: 14 },
    gap: { outer: 96, inner: 32, tiny: 16 },
    edges: [96],
    dark: false,
  },
  {
    id: "bold",
    traits: ["bold", "dark", "loud", "left-aligned"],
    sizes: { head: 120, body: 28, small: 16 },
    gap: { outer: 64, inner: 24, tiny: 12 },
    edges: [64],
    dark: true,
  },
  {
    id: "dense",
    traits: ["dense", "light", "grid", "two-column"],
    sizes: { head: 48, body: 20, small: 14 },
    gap: { outer: 48, inner: 24, tiny: 8 },
    edges: [48, 560],
    dark: false,
  },
];

function html(spec, { background, text, accent }, font, { headline, body, brief }) {
  const { sizes: s, gap: g } = spec;
  const column = spec.id === "dense";
  return `<div style="box-sizing:border-box;width:1080px;height:1080px;background:${background};color:${text};font-family:'${esc(font)}',sans-serif;padding:${g.outer}px;display:flex;flex-direction:column;justify-content:${spec.id === "bold" ? "flex-end" : "flex-start"};gap:${g.inner}px">
<div style="width:${spec.id === "airy" ? 96 : 160}px;height:8px;background:${accent}"></div>
<div style="font-size:${s.head}px;font-weight:${spec.id === "airy" ? 500 : 800};line-height:1.1">${esc(headline)}</div>
<div style="${column ? "columns:2;column-gap:" + g.outer + "px;" : "max-width:760px;"}font-size:${s.body}px;line-height:1.5">${esc(body)}</div>
<div style="font-size:${s.small}px;opacity:.8;margin-top:${g.tiny}px">${esc(brief)}</div>
</div>`;
}

export function makeVariants({ brief, headline, body = "", guide = null }) {
  const useGuide = guide?.palette?.length ? guide : FALLBACK;
  const font = useGuide.fonts?.[0] ?? FALLBACK.fonts[0];
  const { dark, light, accent } = roles(useGuide.palette.length >= 2 ? useGuide.palette : FALLBACK.palette);
  return SPECS.map((spec) => {
    const colours = spec.dark ? { background: dark, text: light, accent: contrastRatio(accent, dark) >= 3 ? accent : light } : { background: light, text: dark, accent };
    const design = {
      background: colours.background,
      text: colours.text,
      fonts: [font],
      fontSizes: [spec.sizes.head, spec.sizes.body, spec.sizes.small],
      spacings: [spec.gap.outer, spec.gap.inner, spec.gap.tiny],
      leftEdges: spec.edges,
      touchTargets: [],
      colors: [colours.background, colours.text, colours.accent],
    };
    const rubric = critiqueDesign(design);
    const style = guide?.palette?.length ? checkAgainstStyleGuide(design, guide) : { pass: true, problems: [] };
    return {
      id: spec.id,
      traits: spec.traits,
      html: html(spec, colours, font, { headline, body, brief }),
      design,
      checks: { rubric: rubric.failures, style: style.problems, pass: rubric.pass && style.pass },
    };
  });
}
