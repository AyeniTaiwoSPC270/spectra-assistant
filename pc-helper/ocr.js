/**
 * Finding words on the screen, on this PC. A picture goes in; the places where a phrase appears come out. The server
 * asks "where does 'Sign in' show?" and gets back only the centres of the matches, never the text that was read, so a
 * click on a word is exact where a vision model's guess at a position is not.
 *
 * tesseract.js is loaded the first time it is needed (it is large and the helper runs on a PC short of memory), keeps
 * one worker, and lets it go after a few idle minutes. Nothing here writes the picture or the text anywhere.
 */

const PUNCTUATION = /[^\p{L}\p{N}]+/gu;
const clean = (text) => String(text ?? "").toLowerCase().replace(PUNCTUATION, "");

/** The centres of the places in `words` where the phrase appears. Pure, so it can be tested without any OCR engine. */
export function matchPhrase(words, phrase, { scaleX = 1, scaleY = 1, limit = 5 } = {}) {
  const tokens = String(phrase ?? "").split(/\s+/).map(clean).filter(Boolean);
  if (!tokens.length || !Array.isArray(words)) return [];
  const same = (word, token) => {
    const text = clean(word?.text);
    if (!text) return false;
    return text === token || (token.length >= 3 && text.includes(token));
  };
  const found = [];
  for (let start = 0; start + tokens.length <= words.length; start += 1) {
    const run = words.slice(start, start + tokens.length);
    if (!run.every((word, index) => same(word, tokens[index]))) continue;
    // A phrase that wraps onto another line is not one thing to click.
    const top = Math.min(...run.map((word) => word.bbox.y0));
    const bottom = Math.max(...run.map((word) => word.bbox.y1));
    const height = Math.max(...run.map((word) => word.bbox.y1 - word.bbox.y0));
    if (bottom - top > height * 1.8) continue;
    const left = Math.min(...run.map((word) => word.bbox.x0));
    const right = Math.max(...run.map((word) => word.bbox.x1));
    found.push({ x: Math.round(((left + right) / 2) * scaleX), y: Math.round(((top + bottom) / 2) * scaleY), width: Math.round((right - left) * scaleX) });
  }
  return found.sort((a, b) => a.y - b.y || a.x - b.x).slice(0, limit);
}

export function createOcr({ loadTesseract = () => import("tesseract.js"), cachePath, idleMs = 120_000, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  let worker = null;
  let starting = null;
  let timer = null;

  async function getWorker() {
    if (worker) return worker;
    starting ??= (async () => {
      const mod = await loadTesseract();
      const createWorker = mod.createWorker ?? mod.default?.createWorker;
      worker = await createWorker("eng", 1, cachePath ? { cachePath } : {});
      return worker;
    })();
    try {
      return await starting;
    } finally {
      starting = null;
    }
  }

  function rest() {
    clearTimer(timer);
    timer = setTimer(() => {
      const idle = worker;
      worker = null;
      idle?.terminate?.().catch?.(() => {});
    }, idleMs);
    timer.unref?.();
  }

  return {
    /** `picture` is the screenshot as the helper makes it; `screen` is the real screen size the matches are scaled to. */
    async findText({ jpeg, width, height, screen }, phrase) {
      const engine = await getWorker();
      try {
        const result = await engine.recognize(Buffer.from(jpeg, "base64"));
        const words = result?.data?.words ?? [];
        return matchPhrase(words, phrase, { scaleX: screen.width / width, scaleY: screen.height / height });
      } finally {
        rest();
      }
    },
    async close() {
      clearTimer(timer);
      const idle = worker;
      worker = null;
      await idle?.terminate?.();
    },
  };
}
