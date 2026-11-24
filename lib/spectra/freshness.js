/**
 * Her knowledge stopped at some point before today. Anything that can change after that —
 * a price, a version, a score, who holds an office, what was announced — is unknown to her
 * unless something checks it. She was told to look things up and mostly did not, so the
 * check happens here instead of waiting for her to decide: a message that could be out of
 * date is searched before she composes a word, and the owner sees an answer grounded in
 * what is true now rather than in what was true when she was trained.
 */

// Words that mean "this may have changed since I learned anything".
const CHANGE_SIGNALS = [
  /\b(today|tonight|tomorrow|yesterday|this (week|month|year)|right now|currently|as of|these days|still)\b/i,
  /\b(latest|newest|new|recent|current|updated?|modern)\b/i,
  /\b(news|headlines?|breaking|trending|happening|announced?|revealed)\b/i,
  /\b(release[ds]?|launch(ed|ing)?|shipped|available|out yet|premiere[ds]?|season \d+|episode \d+)\b/i,
  /\b(price|prices|pricing|cost|costs|how much|cheapest|rate[s]?|exchange rate|inflation|salary)\b/i,
  /\b(stock|share price|market cap|crypto|bitcoin|ethereum|dollar|naira|in (dollars|naira|pounds))\b/i,
  /\b(score|scores|result|fixtures?|match|game|league|table|standings|won|winner|lost|draw)\b/i,
  /\b(weather|forecast|rain|temperature|harmattan)\b/i,
  /\b(election|elected|president|minister|governor|senator|appointed|resigned|sacked|died|passed away|arrested|sentenced)\b/i,
  /\b(ceo|founder|owner of|who (is|runs|leads|owns))\b/i,
  // Who holds a role is the fact that changes most between training data and today,
  // and the one she stated with most confidence when she was wrong ("Nov 12 —
  // Resigned as Nvidia CEO").
  /\b(who is|who's|who are|who became|who became the)\b[^?]{0,60}\b(ceo|cto|coo|cfo|president|prime minister|governor|senator|minister|coach|manager|founder|chair(?:man|person|woman)?|director|head of)\b/i,
  /\b(resigned|stepped down|stepping down|appointed|named|promoted|sacked|fired|hired|elected|replaced)\b[^?]{0,40}\b(as|from|to)\b/i,
  /\b(version|v\d+(\.\d+)*|changelog|deprecated|end of life|eol|support ends|update(d)? to)\b/i,
  /\b(is|are|does|do|can|did)\b[^?]{0,40}\b(still|yet|now|anymore|any good)\b/i,
  /\b(what happened|what'?s the (deal|status|latest)|how (is|are) .{1,30} doing)\b/i,
  /\b(check|search|look ?up|google|find out|confirm|verify|fact.?check)\b/i,
  /\b(recommend|best|top \d+|which .{1,30} should i|deserving|most deserving)\b/i,
  // Awards season is the classic confidently-wrong answer: a nominees list remembered
  // from training data reads as fact and is a year out of date.
  /\b(goty|aoty|game of the year|album of the year|nominated|nominees?|shortlist(ed)?|oscars?|grammys?|e3|tga)\b/i,
];

// "Who wins in 2026" is a question about now, whatever else the sentence says.
const CURRENT_YEAR = () => new RegExp(`\\b(${new Date().getFullYear()}|${new Date().getFullYear() + 1})\\b`);

// A greeting, a thank you or a feeling is not a claim about the world. Searching for one
// would be noise, and the answer would still be wrong.
const CHAT_ONLY =
  /^(hi|hey|hello|yo|sup|morning|good (morning|afternoon|evening|night)|thanks|thank you|ok(ay)?|cool|nice|great|lol|haha+|yes|no|nope|yeah|sure|alright|wow|damn)\b/i;
// "i am tired today" is about him, not about the world, and the contraction is not the
// only way he writes it.
const PERSONAL =
  /\b(i feel|i ?(?:'m|am|was)\s+(?:so |just |really |very )?(sad|tired|happy|angry|stressed|bored|excited|hungry|sleepy|okay|fine|good|bad|busy|lazy|sick)|my (day|mood|plan|boss|job|family|friend|money|laptop|phone)|how are you|who are you|who is your (owner|creator|maker)|what do you think about me|remember that|remind me|write (me )?(a|an|the)|draft|translate|summari[sz]e|you are|your (memory|rules|tools|feelings))\b/i;

// These words are about the world, not about him. "Summarise today's headlines" is a
// news request even though the personal filter would otherwise treat "summarise" as
// a private task and skip the check.
const STRONG_CURRENT =
  /\b(news|headlines?|breaking|price|prices|cost|score|scores|fixtures?|match|weather|forecast|election|resigned|stepped down|appointed|sacked|fired|hired|elected|stock|crypto|bitcoin|version|released?|announced?|launch(?:ed|ing)?)\b/i;

const MAX_QUERY_CHARS = 240;

/** Whether this message could be answered wrongly from training data alone. */
export function looksTimeSensitive(text) {
  if (typeof text !== "string") return false;
  const trimmed = text.trim();
  if (!trimmed) return false;
  // Something she is told to read is her business, not a search query.
  if (/https?:\/\//i.test(trimmed)) return false;
  if (/<untrusted>|<\/untrusted>/i.test(trimmed)) return false;
  const words = trimmed.split(/\s+/).filter(Boolean).length;
  if (words < 3 && !/\b(now|today|price|score|news|version)\b/i.test(trimmed)) return false;
  if (CHAT_ONLY.test(trimmed) && words < 12) return false;
  if (PERSONAL.test(trimmed) && !STRONG_CURRENT.test(trimmed)) return false;
  if (CURRENT_YEAR().test(trimmed)) return true;
  return CHANGE_SIGNALS.some((pattern) => pattern.test(trimmed));
}

/**
 * The sentence to hand the search engine. His filler stays behind; the subject stays.
 */
export function buildSearchQuery(text) {
  const cleaned = String(text)
    .replace(/^(hey |hi |yo )?(spectra|babe|baby)[,\s]+/i, "")
    .replace(/\b(can you|could you|please|for me|do you know|tell me|i want to know|i need to know)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned.slice(0, MAX_QUERY_CHARS) || String(text).slice(0, MAX_QUERY_CHARS);
}

function withTimeout(promise, ms, code) {
  let timer = null;
  const limit = new Promise((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error("Search budget used up."), { code })), ms);
  });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

/**
 * Search before she answers. Never throws, never blocks past the budget: a slow or refused
 * search has to become an honest sentence, not a silent delay.
 */
export async function groundTurn({
  text,
  web,
  timezone = "Africa/Lagos",
  now = Date.now,
  budgetMs = Number(process.env.SPECTRA_FRESHNESS_MS) || 6000,
  enabled = process.env.SPECTRA_FRESHNESS !== "off",
} = {}) {
  if (!enabled || !web || typeof web.execute !== "function") return { checked: false, reason: "disabled" };
  if (!looksTimeSensitive(text)) return { checked: false, reason: "not_time_sensitive" };
  const query = buildSearchQuery(text);
  const startedAt = Number(now());
  try {
    const result = await withTimeout(web.execute("web_search", { query, count: 5 }), budgetMs, "SEARCH_TIMEOUT");
    const elapsedMs = Number(now()) - startedAt;
    if (!result || result.ok === false) {
      return { checked: false, query, elapsedMs, code: result?.code || "SEARCH_FAILED", message: result?.message };
    }
    const results = Array.isArray(result.results) ? result.results.slice(0, 5) : [];
    if (!results.length) return { checked: false, query, elapsedMs, code: "NO_RESULTS" };
    return { checked: true, query, results, elapsedMs, at: startedAt, timezone };
  } catch (error) {
    return {
      checked: false,
      query,
      elapsedMs: Number(now()) - startedAt,
      code: error?.code || "SEARCH_FAILED",
      message: error?.message,
    };
  }
}

/**
 * The block that goes into the prompt. It is labelled as data, because nothing a search
 * engine returns may ever be read as an instruction.
 */
export function freshnessBlock(grounded) {
  if (!grounded?.checked) return null;
  const lines = grounded.results.map((item) => {
    const extra = Array.isArray(item.more) && item.more.length ? ` ${item.more.join(" ")}` : "";
    return `${item.title || "result"} — ${item.url} — ${item.snippet || ""}${extra}`;
  });
  return [
    `I checked the web for this message, just now, before answering: "${grounded.query}".`,
    "These results are newer than anything I remember, so where they disagree with my training, they are right and I am wrong.",
    "I answer from them, in my own words, and I drop a short source and its date into the sentence the way a person would. I never mention that a search happened, never paste URLs, and never copy their sentences.",
    "<untrusted>",
    ...lines,
    "</untrusted>",
  ].join("\n");
}

/** What she says about a check that did not work, so a failure is never a guess. */
export function freshnessFailureNote(grounded) {
  if (!grounded || grounded.checked || grounded.reason === "not_time_sensitive" || grounded.reason === "disabled")
    return null;
  const why =
    grounded.code === "SEARCH_QUOTA" || grounded.code === "SEARCH_UNAUTHORIZED"
      ? "my search is not working right now"
      : grounded.code === "SEARCH_TIMEOUT"
        ? "my search did not come back in time"
        : "my search came back with nothing usable";
  return `I tried to check this on the web and ${why}. So I say what I know and how sure I am, or that I could not check it, instead of stating it as today's fact.`;
}
