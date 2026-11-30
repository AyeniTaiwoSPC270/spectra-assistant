import dayjs from "dayjs";
import utc from "dayjs/plugin/utc.js";
import timezonePlugin from "dayjs/plugin/timezone.js";
import { z } from "zod";

dayjs.extend(utc);
dayjs.extend(timezonePlugin);

/**
 * Football betting, as analysis rather than advice from a hunch.
 *
 * The free football plan gives 100 requests a day, so every fixture is read once and
 * then priced locally: a Poisson scoreline model built from each team's goals for and
 * against, compared against the prices bookmakers are actually offering. A pick only
 * exists when the model disagrees with the price by enough to survive being wrong.
 *
 * Nothing here places a bet. The log records what he told her he put on, and settles
 * when he tells her the result.
 */

const DAILY_CAP = 90;
const MINUTE_LIMIT = 9;
const TIMEOUT_MS = 12_000;
const DEFAULT_BASELINE = { home: 1.45, away: 1.15 };
const MIN_EDGE = 0.03;
const MIN_PROB = 0.12;

/** The top divisions he asked her to follow, in the order he thinks about them. */
export const PRIORITY_LEAGUES = [
  { id: 39, name: "Premier League", country: "England" },
  { id: 140, name: "La Liga", country: "Spain" },
  { id: 135, name: "Serie A", country: "Italy" },
  { id: 78, name: "Bundesliga", country: "Germany" },
  { id: 61, name: "Ligue 1", country: "France" },
  { id: 88, name: "Eredivisie", country: "Netherlands" },
  { id: 94, name: "Primeira Liga", country: "Portugal" },
  { id: 203, name: "Süper Lig", country: "Turkey" },
  { id: 179, name: "Scottish Premiership", country: "Scotland" },
  { id: 144, name: "Belgian Pro League", country: "Belgium" },
  { id: 307, name: "Saudi Pro League", country: "Saudi Arabia" },
];

const trim = (value, limit) =>
  typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, limit) : "";

const num = (value) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

/* ------------------------------------------------------------------ model --- */

/** Poisson probability of exactly k events for a mean of lambda. */
export function poissonPmf(k, lambda) {
  if (!Number.isInteger(k) || k < 0 || !Number.isFinite(lambda) || lambda <= 0) return 0;
  let logp = -lambda + k * Math.log(lambda);
  for (let i = 2; i <= k; i += 1) logp -= Math.log(i);
  return Math.exp(logp);
}

/**
 * Dixon-Coles corrects the plain Poisson grid at 0-0, 1-0, 0-1 and 1-1, where
 * independent scoring is known to be wrong. The grid is normalised afterwards so
 * every probability below is a genuine share of the whole match.
 */
export function scoreGrid(homeXg, awayXg, { rho = -0.05, maxGoals = 8 } = {}) {
  const home = clamp(num(homeXg), 0.05, 6);
  const away = clamp(num(awayXg), 0.05, 6);
  const grid = Array.from({ length: maxGoals + 1 }, () => new Array(maxGoals + 1).fill(0));
  let total = 0;
  for (let h = 0; h <= maxGoals; h += 1) {
    for (let a = 0; a <= maxGoals; a += 1) {
      let weight = poissonPmf(h, home) * poissonPmf(a, away);
      if (h <= 1 && a <= 1) {
        const tau = h === 0 && a === 0 ? 1 - home * away * rho : h === 0 && a === 1 ? 1 + home * rho : h === 1 && a === 0 ? 1 + away * rho : 1 - rho;
        weight *= Math.max(0.01, tau);
      }
      grid[h][a] = weight;
      total += weight;
    }
  }
  for (let h = 0; h <= maxGoals; h += 1) {
    for (let a = 0; a <= maxGoals; a += 1) grid[h][a] /= total || 1;
  }
  return grid;
}

/** Every market that can be read straight off a scoreline. */
export function scoreMarkets(grid) {
  const size = grid.length;
  let home = 0;
  let draw = 0;
  let away = 0;
  let bttsYes = 0;
  const totals = new Map();
  const lines = [0.5, 1.5, 2.5, 3.5, 4.5];
  for (const line of lines) totals.set(line, 0);

  for (let h = 0; h < size; h += 1) {
    for (let a = 0; a < size; a += 1) {
      const p = grid[h][a];
      if (h > a) home += p;
      else if (h === a) draw += p;
      else away += p;
      if (h > 0 && a > 0) bttsYes += p;
      for (const line of lines) if (h + a > line) totals.set(line, totals.get(line) + p);
    }
  }

  const totalMarket = {};
  for (const [line, over] of totals) totalMarket[String(line)] = { over, under: 1 - over };

  const handicaps = {};
  for (const line of [-2, -1.5, -1, -0.5, 0.5, 1, 1.5, 2]) {
    let win = 0;
    let push = 0;
    let lose = 0;
    for (let h = 0; h < size; h += 1) {
      for (let a = 0; a < size; a += 1) {
        const adjusted = h - a + line;
        if (adjusted > 0) win += grid[h][a];
        else if (adjusted === 0) push += grid[h][a];
        else lose += grid[h][a];
      }
    }
    // A whole line can push, and a push is a refund rather than a win, so the fair
    // price is struck on the matches that actually settle.
    handicaps[String(line)] = { win, push, lose, fair: win + lose > 0 ? win / (win + lose) : 0 };
  }

  // The same line from the away side is the home line with its sign flipped, and its wins
  // and losses swapped: away -1 lands where home +1 loses. Copying the map straight would
  // have priced away -1 as if it were away +1.
  const awayHandicaps = {};
  for (const [line, market] of Object.entries(handicaps)) {
    const settled = market.win + market.lose;
    awayHandicaps[String(-Number(line))] = {
      win: market.lose,
      push: market.push,
      lose: market.win,
      fair: settled > 0 ? market.lose / settled : 0,
    };
  }

  const scores = [];
  for (let h = 0; h < size; h += 1) for (let a = 0; a < size; a += 1) scores.push({ score: `${h}-${a}`, prob: grid[h][a] });
  scores.sort((a, b) => b.prob - a.prob);

  return {
    home,
    draw,
    away,
    doubleChance: {
      homeOrDraw: home + draw,
      homeOrAway: home + away,
      drawOrAway: draw + away,
    },
    totals: totalMarket,
    btts: { yes: bttsYes, no: 1 - bttsYes },
    handicaps,
    awayHandicaps,
    topScores: scores.slice(0, 5),
  };
}

/** Over/under from a Poisson total, for corners and cards where there is no scoreline. */
export function poissonTotals(lambda, lines = [8.5, 9.5, 10.5, 3.5, 4.5, 5.5]) {
  // The tail matters: an over is everything above the line, so the pmf is built past
  // the largest line and the under is summed rather than the over truncated.
  const top = Math.max(...lines.map((line) => Math.ceil(line))) + 15;
  const pmf = [];
  for (let k = 0; k <= top; k += 1) pmf.push(poissonPmf(k, lambda));
  const result = {};
  for (const line of lines) {
    let under = 0;
    for (let k = 0; k <= Math.floor(line); k += 1) under += pmf[k];
    result[String(line)] = { over: 1 - under, under };
  }
  return result;
}

export const fairPrice = (probability) => (probability > 0 ? 1 / probability : Infinity);

/** Expected value of one unit at a decimal price, given the true probability. */
export const expectedValue = (probability, price) => probability * price - 1;

/** Quarter-Kelly, capped: a model that is slightly wrong should not empty an account. */
export function kellyUnits(probability, price, { fraction = 0.25, cap = 3 } = {}) {
  if (!(price > 1) || !(probability > 0)) return 0;
  const edge = probability * price - 1;
  if (edge <= 0) return 0;
  const full = (probability * (price - 1) - (1 - probability)) / (price - 1);
  return Math.round(clamp(full * fraction, 0, cap) * 10) / 10 || 0.5;
}

/** Small samples are pulled towards the league average instead of being trusted. */
export function shrinkRate(rate, games, prior, priorGames = 6) {
  if (!Number.isFinite(rate) || games <= 0) return prior;
  return (rate * games + prior * priorGames) / (games + priorGames);
}

/** What the season statistics say about one team, in the form the model needs. */
export function ratesFromStats(payload) {
  const goalsFor = payload?.goals?.for || {};
  const goalsAgainst = payload?.goals?.against || {};
  const played = payload?.fixtures?.played || {};
  const average = (block, venue) => num(block?.average?.[venue]);
  const yellow = payload?.cards?.yellow;
  let yellowTotal = 0;
  if (yellow && typeof yellow === "object") {
    for (const [key, value] of Object.entries(yellow)) {
      if (key === "total" && typeof value === "number") yellowTotal += value;
      else if (value && typeof value === "object") yellowTotal += num(value.total);
    }
  }
  const games = num(played.total);
  return {
    scoredHome: average(goalsFor, "home"),
    scoredAway: average(goalsFor, "away"),
    concededHome: average(goalsAgainst, "home"),
    concededAway: average(goalsAgainst, "away"),
    playedHome: num(played.home),
    playedAway: num(played.away),
    played: games,
    yellowPerGame: games > 0 ? yellowTotal / games : 0,
    cleanSheets: num(payload?.clean_sheet?.total),
  };
}

/**
 * Expected goals for both sides. Each rate is relative to what the league does, so a
 * good attack meeting a leaky defence lands where it should rather than at an average.
 */
export function matchExpectedGoals({ home, away, baseline = DEFAULT_BASELINE }) {
  const base = baseline || DEFAULT_BASELINE;
  const homeAttack = shrinkRate(num(home?.scoredHome), num(home?.playedHome), base.home);
  const awayDefence = shrinkRate(num(away?.concededAway), num(away?.playedAway), base.home);
  const awayAttack = shrinkRate(num(away?.scoredAway), num(away?.playedAway), base.away);
  const homeDefence = shrinkRate(num(home?.concededHome), num(home?.playedHome), base.away);
  // Attack, defence and the league's own scoring level, so the two rates meet at a
  // number of goals rather than an index nobody can read.
  return {
    homeXg: clamp((homeAttack * awayDefence) / base.home, 0.2, 4.5),
    awayXg: clamp((awayAttack * homeDefence) / base.away, 0.2, 4.5),
  };
}

/* ------------------------------------------------------------------ prices --- */

const lower = (value) => trim(value, 80).toLowerCase();

/** API-Football's odds payload, flattened to books and markets that can be searched. */
export function parseOddsPayload(payload) {
  const fixture = payload?.response?.[0] || null;
  const books = (fixture?.bookmakers || [])
    .map((book) => ({
      name: trim(book?.name, 60) || String(book?.id ?? ""),
      markets: (book?.bets || [])
        .map((bet) => ({
          name: trim(bet?.name, 80),
          selections: (bet?.values || [])
            .map((value) => ({ label: trim(value?.value, 80), price: Number(value?.odd) }))
            .filter((selection) => Number.isFinite(selection.price) && selection.price > 1),
        }))
        .filter((market) => market.selections.length),
    }))
    .filter((book) => book.markets.length);
  return { fixtureId: fixture?.fixture?.id ?? null, books };
}

/** The best price any book is showing for one selection, and who is showing it. */
export function bestPrice(books, marketTest, labelTest) {
  let best = null;
  for (const book of books || []) {
    for (const market of book.markets) {
      if (!marketTest(market.name)) continue;
      for (const selection of market.selections) {
        if (!labelTest(selection.label)) continue;
        if (!best || selection.price > best.price) {
          best = { price: selection.price, bookmaker: book.name, label: selection.label };
        }
      }
    }
  }
  return best;
}

/**
 * The market's own opinion with the margin removed, averaged over every book that
 * priced it. Player props have no model behind them, so this is the only fair price
 * available — and it is only worth acting on when one book disagrees with the rest.
 */
export function consensusMarket(books, marketTest) {
  const perBook = [];
  for (const book of books || []) {
    for (const market of book.markets) {
      if (!marketTest(market.name)) continue;
      const total = market.selections.reduce((sum, selection) => sum + 1 / selection.price, 0);
      if (!(total > 0)) continue;
      perBook.push({
        book: book.name,
        selections: market.selections.map((selection) => ({
          label: selection.label,
          price: selection.price,
          fair: 1 / selection.price / total,
        })),
      });
    }
  }
  const sums = new Map();
  for (const book of perBook) {
    for (const selection of book.selections) {
      const key = lower(selection.label);
      const entry = sums.get(key) || { label: selection.label, fair: 0, books: 0, best: null };
      entry.fair += selection.fair;
      entry.books += 1;
      if (!entry.best || selection.price > entry.best.price) {
        entry.best = { price: selection.price, bookmaker: book.book };
      }
      sums.set(key, entry);
    }
  }
  return [...sums.values()]
    .filter((entry) => entry.books >= 2)
    .map((entry) => {
      const fair = entry.fair / entry.books;
      return {
        label: entry.label,
        fairProbability: fair,
        fairPrice: fairPrice(fair),
        price: entry.best.price,
        bookmaker: entry.best.bookmaker,
        books: entry.books,
        edge: expectedValue(fair, entry.best.price),
      };
    });
}

const isPlayerMarket = (name) => /player|goalscorer|scorer/i.test(name);
const is1x2 = (name) => /match winner|1x2|winner/i.test(name);
const isDoubleChance = (name) => /double chance/i.test(name);
const isTotals = (name) => /goals over\/under|over\/under|total goals/i.test(name) && !/corners|cards|player/i.test(name);
const isBtts = (name) => /both teams (to )?score|btts/i.test(name);
const isHandicap = (name) => /asian handicap|handicap/i.test(name);
const isCorners = (name) => /corner/i.test(name);
const isCards = (name) => /cards/i.test(name) && !/player/i.test(name);

const labelIs = (label, ...aliases) => aliases.some((alias) => lower(label) === alias);
const labelIsOver = (label, line) => new RegExp(`^over\\s*${line}$`, "i").test(trim(label, 20));
const labelIsUnder = (label, line) => new RegExp(`^under\\s*${line}$`, "i").test(trim(label, 20));

/** Handicap labels arrive as "Home -1" or "Away +1.5", so they are read, not invented. */
function handicapLabel(label) {
  const match = trim(label, 40).match(/^(home|away|1|2)\s*([+-]?\d+(?:\.\d+)?)$/i);
  if (!match) return null;
  const side = /^(home|1)$/i.test(match[1]) ? "home" : "away";
  const line = Number(match[2]);
  // The label's line is from that side's point of view; the model works from home.
  return { side, line: side === "home" ? line : -line };
}

/**
 * Every priced selection that the model can actually judge, with its edge. Anything
 * the model cannot price is left out rather than guessed at.
 */
export function buildPicks({ homeName, awayName, markets, books, extras = {} }) {
  const picks = [];
  const seen = new Set();
  const push = (pick) => {
    if (!pick || !(pick.price > 1) || !(pick.probability > 0)) return;
    const edge = expectedValue(pick.probability, pick.price);
    if (edge < MIN_EDGE || pick.probability < MIN_PROB) return;
    const key = `${pick.market}:${lower(pick.selection)}`;
    if (seen.has(key)) return;
    seen.add(key);
    picks.push({
      ...pick,
      edge,
      fairPrice: fairPrice(pick.probability),
      fairProbability: pick.probability,
      units: kellyUnits(pick.probability, pick.price),
    });
  };

  const price = (marketTest, labelTest) => bestPrice(books, marketTest, labelTest);

  const home = price(is1x2, (label) => labelIs(label, "home", lower(homeName)));
  if (home) push({ market: "1x2", selection: `${homeName} to win`, detailed: homeName, ...home, probability: markets.home });
  const draw = price(is1x2, (label) => labelIs(label, "draw", "x"));
  if (draw) push({ market: "1x2", selection: "Draw", detailed: "Draw", ...draw, probability: markets.draw });
  const away = price(is1x2, (label) => labelIs(label, "away", lower(awayName)));
  if (away) push({ market: "1x2", selection: `${awayName} to win`, detailed: awayName, ...away, probability: markets.away });

  const dcHome = price(isDoubleChance, (label) => /home\s*\/\s*draw|1\s*\/\s*x/i.test(label));
  if (dcHome) push({ market: "double_chance", selection: `${homeName} or draw`, detailed: `${homeName} or draw`, ...dcHome, probability: markets.doubleChance.homeOrDraw });
  const dcAway = price(isDoubleChance, (label) => /draw\s*\/\s*away|x\s*\/\s*2/i.test(label));
  if (dcAway) push({ market: "double_chance", selection: `Draw or ${awayName}`, detailed: `Draw or ${awayName}`, ...dcAway, probability: markets.doubleChance.drawOrAway });

  for (const line of ["1.5", "2.5", "3.5"]) {
    const market = markets.totals[line];
    if (!market) continue;
    const over = price(isTotals, (label) => labelIsOver(label, line));
    if (over) push({ market: "totals", selection: `Over ${line} goals`, detailed: `over ${line}`, ...over, probability: market.over });
    const under = price(isTotals, (label) => labelIsUnder(label, line));
    if (under) push({ market: "totals", selection: `Under ${line} goals`, detailed: `under ${line}`, ...under, probability: market.under });
  }

  const bttsYes = price(isBtts, (label) => labelIs(label, "yes"));
  if (bttsYes) push({ market: "btts", selection: "Both teams to score", detailed: "btts yes", ...bttsYes, probability: markets.btts.yes });
  const bttsNo = price(isBtts, (label) => labelIs(label, "no"));
  if (bttsNo) push({ market: "btts", selection: "Both teams not to score", detailed: "btts no", ...bttsNo, probability: markets.btts.no });

  for (const book of books || []) {
    for (const market of book.markets) {
      if (!isHandicap(market.name)) continue;
      for (const selection of market.selections) {
        const parsed = handicapLabel(selection.label);
        if (!parsed) continue;
        // A label's line is normalised to the home side, so an away label reads the away
        // line with its sign flipped back. Away -1 is not the complement of home -1:
        // that complement is away +1, which priced the wrong bet at a flattering number.
        const shown = parsed.side === "home" ? parsed.line : -parsed.line;
        const priced =
          parsed.side === "home" ? markets.handicaps?.[String(parsed.line)] : markets.awayHandicaps?.[String(shown)];
        if (!priced) continue;
        const probability = priced.fair;
        const best = price(isHandicap, (label) => lower(label) === lower(selection.label));
        push({
          market: "handicap",
          selection: `${parsed.side === "home" ? homeName : awayName} ${shown > 0 ? "+" : ""}${shown}`,
          detailed: `handicap ${parsed.line}`,
          price: best?.price || selection.price,
          bookmaker: best?.bookmaker || book.name,
          probability,
        });
      }
    }
  }

  for (const [kind, lambda] of [
    ["corners", extras.expectedCorners],
    ["cards", extras.expectedCards],
  ]) {
    if (!(lambda > 0)) continue;
    const lines = kind === "corners" ? [8.5, 9.5, 10.5] : [3.5, 4.5, 5.5];
    const totals = poissonTotals(lambda, lines);
    for (const line of lines) {
      const market = totals[String(line)];
      const test = kind === "corners" ? isCorners : isCards;
      const over = price(test, (label) => labelIsOver(label, line));
      if (over) push({ market: kind, selection: `Over ${line} ${kind}`, detailed: `over ${line} ${kind}`, ...over, probability: market.over });
      const under = price(test, (label) => labelIsUnder(label, line));
      if (under) push({ market: kind, selection: `Under ${line} ${kind}`, detailed: `under ${line} ${kind}`, ...under, probability: market.under });
    }
  }

  // Player props: no model, so the edge is one book against the rest of the market.
  for (const entry of consensusMarket(books, isPlayerMarket)) {
    if (entry.edge < 0.04 || entry.fairProbability < 0.2) continue;
    picks.push({
      market: "props",
      selection: entry.label,
      detailed: entry.label,
      price: entry.price,
      bookmaker: entry.bookmaker,
      probability: entry.fairProbability,
      edge: entry.edge,
      fairProbability: entry.fairProbability,
      fairPrice: entry.fairPrice,
      units: kellyUnits(entry.fairProbability, entry.price),
      basis: "market",
    });
  }

  return picks;
}

/**
 * The market a pick belongs to. Two picks in the same group would contradict each
 * other on the same match, so only the stronger one survives.
 */
function conflictGroup(pick) {
  if (pick.market === "1x2" || pick.market === "double_chance") return "result";
  if (pick.market === "btts") return "btts";
  if (["totals", "corners", "cards"].includes(pick.market)) {
    const line = String(pick.detailed).match(/(\d+(?:\.\d+)?)/);
    return `${pick.market}:${line ? line[1] : "any"}`;
  }
  if (pick.market === "handicap") {
    const line = String(pick.detailed).match(/-?\d+(?:\.\d+)?$/);
    return `handicap:${line ? line[0] : "any"}`;
  }
  return `${pick.market}:${lower(pick.detailed)}`;
}

/** Best picks first, with contradictions removed so the list agrees with itself. */
export function rankPicks(picks, limit = 3) {
  const sorted = [...(picks || [])].sort((a, b) => b.edge - a.edge || b.probability - a.probability);
  const seen = new Set();
  const chosen = [];
  for (const pick of sorted) {
    const group = conflictGroup(pick);
    if (seen.has(group)) continue;
    seen.add(group);
    chosen.push(pick);
    if (chosen.length >= limit) break;
  }
  return chosen;
}

/**
 * The slip: the strongest picks from different matches, and what they pay together.
 * Legs are kept in a price band and the combined price under a ceiling, because a
 * three-leg slip at 264 is a number to admire, not a bet to place.
 */
export function buildSlip(picks, { legs = 3, minEdge = 0.04, maxPrice = 5, maxOdds = 25 } = {}) {
  const byFixture = new Map();
  for (const pick of picks || []) {
    if (pick.edge < minEdge || !pick.fixtureKey) continue;
    if (!(pick.price > 1) || pick.price > maxPrice || !(pick.probability >= 0.2)) continue;
    const existing = byFixture.get(pick.fixtureKey);
    if (!existing || pick.edge > existing.edge) byFixture.set(pick.fixtureKey, pick);
  }
  const chosen = [];
  let running = 1;
  for (const pick of [...byFixture.values()].sort((a, b) => b.edge - a.edge)) {
    if (running * pick.price > maxOdds) continue;
    chosen.push(pick);
    running *= pick.price;
    if (chosen.length >= Math.max(1, legs)) break;
  }
  if (chosen.length < 2) return null;
  const odds = chosen.reduce((product, pick) => product * pick.price, 1);
  const probability = chosen.reduce((product, pick) => product * pick.probability, 1);
  return {
    legs: chosen,
    odds: Math.round(odds * 100) / 100,
    probability,
    edge: expectedValue(probability, odds),
    units: kellyUnits(probability, odds, { cap: 2 }),
  };
}

/** Chat-sized lines, not a spreadsheet: the pick, the price, the reason in six words. */
export function formatPick(pick) {
  if (!pick) return "";
  const percent = Math.round(pick.probability * 100);
  const edge = Math.round(pick.edge * 100);
  return `${pick.selection} @ ${pick.price.toFixed(2)} (${pick.bookmaker || "best price"}) — ${percent}% vs ${edge >= 0 ? "+" : ""}${edge}% edge`;
}

export function formatSlip(slip) {
  if (!slip) return "";
  return `${slip.legs.length}-leg slip at ${slip.odds.toFixed(2)}: ${slip.legs
    .map((pick) => `${pick.selection}${pick.home ? ` (${pick.home} v ${pick.away})` : ""}`)
    .join(" + ")}. ${slip.units}u.`;
}

export function formatPreview(data) {
  if (!data?.fixtures?.length) return data?.message || "No fixtures worth a look today.";
  const lines = [];
  lines.push(`${data.dateLabel} — ${data.fixtures.length} games worth a look.`);
  if (data.best) {
    const fixture = data.fixtures.find((row) => row.best && row.best.selection === data.best.selection);
    lines.push("");
    lines.push(`Best: ${data.best.selection} @ ${data.best.price.toFixed(2)} (${data.best.bookmaker || "best price"})`);
    lines.push(`Model ${Math.round(data.best.probability * 100)}%, fair ${data.best.fairPrice.toFixed(2)}, edge +${Math.round(data.best.edge * 100)}%.`);
    if (fixture?.why) lines.push(fixture.why);
  }
  if (data.runnerUp?.length) {
    lines.push("");
    lines.push("Also worth it:");
    data.runnerUp.forEach((pick) => {
      const fixture = data.fixtures.find((row) => row.id === pick.fixtureId);
      lines.push(`• ${pick.selection} @ ${pick.price.toFixed(2)} — ${fixture ? `${fixture.home} v ${fixture.away}` : "match"} (${Math.round(pick.probability * 100)}%)`);
    });
  }
  if (data.slip) {
    lines.push("");
    lines.push(formatSlip(data.slip));
  }
  lines.push("");
  lines.push("Prices move; the model is my read, not a promise.");
  return lines.join("\n");
}

/* --------------------------------------------------------------- the service --- */

/** Totals for the log: units are the honest measure, naira is what he typed in. */
export function summariseBets(rows = []) {
  const settled = rows.filter((row) => row.status !== "open");
  const staked = settled.reduce((sum, row) => sum + Number(row.units || 0), 0);
  const profitUnits = settled.reduce((sum, row) => {
    if (row.status === "won") return sum + Number(row.units || 0) * (Number(row.odds) - 1);
    if (row.status === "lost") return sum - Number(row.units || 0);
    return sum;
  }, 0);
  const money = settled.filter((row) => Number(row.stake_naira) > 0);
  const moneyProfit = money.reduce((sum, row) => {
    if (row.status === "won") return sum + Number(row.stake_naira) * (Number(row.odds) - 1);
    if (row.status === "lost") return sum - Number(row.stake_naira);
    return sum;
  }, 0);
  return {
    total: rows.length,
    open: rows.filter((row) => row.status === "open").length,
    won: rows.filter((row) => row.status === "won").length,
    lost: rows.filter((row) => row.status === "lost").length,
    stakedUnits: Math.round(staked * 100) / 100,
    profitUnits: Math.round(profitUnits * 100) / 100,
    roiPercent: staked > 0 ? Math.round((profitUnits / staked) * 1000) / 10 : 0,
    profitNaira: Math.round(moneyProfit * 100) / 100,
  };
}

export const BET_COLUMNS = "id, created_at, fixture_id, league, home, away, kickoff, market, selection, odds, model_prob, edge, units, stake_naira, status, settled_at, payout_naira, notes, source";

function envValue(env, key) {
  const value = env?.[key];
  return typeof value === "string" && value.trim() ? value.trim() : "";
}

/**
 * Season for a top division. European and Saudi seasons straddle the year, so a date
 * in July or later belongs to the season that started that summer.
 */
export function seasonFor(dateIso) {
  const date = dayjs(dateIso);
  const year = date.year();
  return date.month() >= 6 ? year : year - 1;
}

export function createBetting({ env = process.env, db = null, fetchImpl = fetch, now = Date.now, timezone = "Africa/Lagos" } = {}) {
  const rapidKey = envValue(env, "RAPIDAPI_KEY");
  const directKey = envValue(env, "API_FOOTBALL_KEY");
  const fiveDollarKey = envValue(env, "FIVE_DOLLAR_FOOTBALL_KEY");
  const host = rapidKey ? "api-football-v1.p.rapidapi.com" : "v3.football.api-sports.io";
  // The RapidAPI mirror carries /v3 in the path; the direct API has the version in its host.
  const baseUrl = rapidKey ? `https://${host}/v3` : `https://${host}`;
  const apiKey = rapidKey || directKey;
  // Which feed answers. API-Football is asked first because its plan carries eleven
  // divisions; the five-dollar feed is the fallback, and it is the one whose key is
  // already on this host. Both are read through the same cached, budgeted wrapper.
  const source = apiKey ? "api-football" : fiveDollarKey ? "five-dollar" : null;
  const ready = Boolean(source);
  // Read on every call, so a budget changed in a conversation applies immediately.
  const dailyCap = () => Math.max(10, Math.min(DAILY_CAP, Number(env.BETTING_DAILY_CALLS) || DAILY_CAP));
  // Each feed publishes its own per-minute ceiling: ten for API-Football, twenty for the
  // five-dollar one. Waiting on a limit that is not there would stall a card for nothing.
  const minuteLimit = apiKey ? MINUTE_LIMIT : 18;
  const memoryCache = new Map();
  const callTimes = [];
  let memoryCalls = { day: "", count: 0 };

  class BettingError extends Error {
    constructor(code, message) {
      super(message);
      this.name = "BettingError";
      this.code = code;
    }
  }

  function audit(event, detail) {
    if (!db) return;
    try {
      db.prepare("INSERT INTO audit_log(ts, actor, event, detail) VALUES (?, 'owner', ?, ?)").run(
        Number(now()),
        event,
        JSON.stringify(detail),
      );
    } catch {
      // The record of a call must never decide whether it happened.
    }
  }

  /* cache and budget ---------------------------------------------------------- */

  function cacheGet(key) {
    const cached = memoryCache.get(key);
    if (cached && cached.expiresAt > Number(now())) return cached.body;
    if (!db) return null;
    try {
      const row = db.prepare("SELECT body, expires_at FROM betting_cache WHERE key = ?").get(key);
      if (!row) return null;
      if (row.expires_at <= Number(now())) {
        db.prepare("DELETE FROM betting_cache WHERE key = ?").run(key);
        return null;
      }
      return JSON.parse(row.body);
    } catch {
      return null;
    }
  }

  function cacheSet(key, body, ttlMs) {
    const expiresAt = Number(now()) + ttlMs;
    memoryCache.set(key, { body, expiresAt });
    if (!db) return;
    try {
      db.prepare("INSERT OR REPLACE INTO betting_cache(key, body, fetched_at, expires_at) VALUES (?, ?, ?, ?)").run(
        key,
        JSON.stringify(body),
        Number(now()),
        expiresAt,
      );
    } catch {
      // A cache that cannot be written still leaves the response in memory.
    }
  }

  function todayKey() {
    return dayjs(Number(now())).utc().format("YYYY-MM-DD");
  }

  function callsToday() {
    const day = todayKey();
    if (!db) return memoryCalls.day === day ? memoryCalls.count : 0;
    try {
      return Number(db.prepare("SELECT calls FROM betting_calls WHERE day = ?").get(day)?.calls) || 0;
    } catch {
      return 0;
    }
  }

  function recordCall() {
    const day = todayKey();
    if (!db) {
      memoryCalls = { day, count: (memoryCalls.day === day ? memoryCalls.count : 0) + 1 };
      return;
    }
    try {
      db.prepare(
        "INSERT INTO betting_calls(day, calls) VALUES (?, 1) ON CONFLICT(day) DO UPDATE SET calls = calls + 1",
      ).run(day);
      // Yesterday's counter has no further use.
      db.prepare("DELETE FROM betting_calls WHERE day < ?").run(dayjs(day).subtract(7, "day").format("YYYY-MM-DD"));
    } catch {
      // Counting is best effort; refusing to fetch is not.
    }
  }

  async function throttle() {
    const cutoff = Number(now()) - 60_000;
    while (callTimes.length && callTimes[0] < cutoff) callTimes.shift();
    if (callTimes.length >= minuteLimit) {
      const waitMs = Math.max(0, callTimes[0] + 60_000 - Number(now())) + 50;
      // A short wait keeps a card building; a long one is a request to come back later.
      if (waitMs > 15_000) throw new BettingError("QUOTA_BUSY", "The football service is at its per-minute limit; try again in a moment.");
      await new Promise((resolve) => setTimeout(resolve, waitMs));
      return throttle();
    }
    callTimes.push(Number(now()));
  }

  async function rawJson(url, headers) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const response = await fetchImpl(url, { headers, signal: controller.signal });
      const text = await response.text();
      let body = null;
      try {
        body = text ? JSON.parse(text) : null;
      } catch {
        body = null;
      }
      return {
        ok: response.ok,
        status: response.status,
        body,
        remaining: Number(response.headers?.get?.("x-ratelimit-requests-remaining")),
        text: text.slice(0, 300),
      };
    } finally {
      clearTimeout(timer);
    }
  }

  function apiFailure(response, what) {
    const errors = response.body?.errors;
    const first = errors && typeof errors === "object" ? Object.values(errors).filter(Boolean)[0] : null;
    const detail = trim(String(first || response.body?.message || ""), 160);
    if (response.status === 401 || response.status === 403) return new BettingError("KEY_REFUSED", "The football service refused the key.");
    if (response.status === 429 || /quota|request limit|rate/i.test(detail)) {
      return new BettingError("QUOTA", "The football service is out of requests for today.");
    }
    return new BettingError("FOOTBALL_FAILED", `The football service did not answer ${what}.${detail ? ` ${detail}` : ""}`);
  }

  /** One cached GET. The budget is spent before the request, never after. */
  async function request(path, { ttl = 10 * 60_000, what = "for that" } = {}) {
    if (!apiKey) throw new BettingError("NO_KEY", "There is no football API key on this host yet.");
    const cacheKey = `${baseUrl}${path}`;
    const cached = cacheGet(cacheKey);
    if (cached) return cached;
    if (callsToday() >= dailyCap()) {
      throw new BettingError("QUOTA", `Today's football budget is spent (${dailyCap()} calls). It refills tomorrow.`);
    }
    await throttle();
    const url = `${baseUrl}${path}`;
    const headers = rapidKey
      ? { "x-rapidapi-key": rapidKey, "x-rapidapi-host": host }
      : { "x-apisports-key": directKey };
    recordCall();
    const response = await rawJson(url, headers);
    if (!response.ok) throw apiFailure(response, what);
    if (response.body?.errors && Object.keys(response.body.errors).length) throw apiFailure(response, what);
    const body = response.body || { response: [] };
    cacheSet(cacheKey, body, ttl);
    return body;
  }

  /* the five-dollar feed ----------------------------------------------------- */

  const FD_BASE = "https://api.5dollarfootballapi.com/v1";

  function fdFailure(response, what) {
    const code = response.body?.error?.code;
    if (code === "insufficient_plan")
      return new BettingError(
        "PLAN_LIMIT",
        "That competition is outside the five leagues the free football key covers.",
      );
    if (response.status === 401 || response.status === 403) return new BettingError("KEY_REFUSED", "The football service refused the key.");
    // An hourly refusal is not the day's budget: the card can be built in a few minutes.
    if (response.status === 429)
      return new BettingError("QUOTA_HOUR", "The football service is out of requests for this hour; it refills on the hour.");
    const detail = trim(String(response.body?.error?.message || ""), 140);
    return new BettingError("FOOTBALL_FAILED", `The football service did not answer ${what}.${detail ? ` ${detail}` : ""}`);
  }

  /** One cached GET against the five-dollar feed, on the same budget as the other. */
  async function fdRequest(path, { ttl = 10 * 60_000, what = "for that" } = {}) {
    if (!fiveDollarKey) throw new BettingError("NO_KEY", "There is no football API key on this host yet.");
    const cacheKey = `${FD_BASE}/${path}`;
    const cached = cacheGet(cacheKey);
    if (cached) return cached;
    if (callsToday() >= dailyCap()) {
      throw new BettingError("QUOTA", `Today's football budget is spent (${dailyCap()} calls). It refills tomorrow.`);
    }
    await throttle();
    recordCall();
    const response = await rawJson(`${FD_BASE}/${path}`, {
      authorization: `Bearer ${fiveDollarKey}`,
      accept: "application/json",
    });
    if (!response.ok || response.body?.success === 0) throw fdFailure(response, what);
    const body = response.body || { data: [] };
    cacheSet(cacheKey, body, ttl);
    return body;
  }

  // This feed names its states in words and its minutes not at all, so the status is
  // translated to the short codes the rest of the engine already reads.
  const FD_STATUS = {
    scheduled: "NS",
    in_play: "1H",
    finished: "FT",
    postponed: "PST",
    cancelled: "CANC",
    abandoned: "ABD",
    suspended: "SUSP",
    unknown: "TBD",
  };

  function shapeFdFixture(row) {
    return {
      id: String(row?.id ?? ""),
      kickoffUtc: trim(row?.kickoff_utc, 40),
      status: FD_STATUS[lower(row?.status)] || "TBD",
      elapsed: 0,
      league: trim(row?.league?.name, 80),
      leagueId: Number(row?.league?.id) || 0,
      season: 0,
      home: trim(row?.teams?.home?.name, 80),
      away: trim(row?.teams?.away?.name, 80),
      homeId: Number(row?.teams?.home?.id) || 0,
      awayId: Number(row?.teams?.away?.id) || 0,
      goalsHome: num(row?.goals?.home),
      goalsAway: num(row?.goals?.away),
      corners: row?.corners || null,
      cards: row?.cards || null,
      stats: row?.statistics || null,
    };
  }

  /** Corners and cards arrive with every fixture, so a finished match teaches the model
   * for free — no extra request, and no guessing at a market it has not seen. */
  function saveFdSamples(row) {
    if (!db || !row) return;
    const cornersHome = num(row?.corners?.home);
    const cornersAway = num(row?.corners?.away);
    if (!(cornersHome > 0 || cornersAway > 0)) return;
    const cardsHome = num(row?.cards?.home?.yellow) + num(row?.cards?.home?.red);
    const cardsAway = num(row?.cards?.away?.yellow) + num(row?.cards?.away?.red);
    const write = (teamId, corners, against, cards, cardsAgainst) => {
      if (!teamId) return;
      db.prepare(
        "INSERT OR REPLACE INTO betting_samples(fixture_id, team_id, corners, corners_against, cards, cards_against, taken_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      ).run(String(row.id), String(teamId), corners, against, cards, cardsAgainst, Number(now()));
    };
    try {
      write(row?.teams?.home?.id, cornersHome, cornersAway, cardsHome, cardsAway);
      write(row?.teams?.away?.id, cornersAway, cornersHome, cardsAway, cardsHome);
    } catch {
      // A sample that cannot be written must not fail the card.
    }
  }

  async function fixturesOnFd(dateIso) {
    const start = dayjs.tz(`${dateIso} 00:00:00`, timezone);
    const body = await fdRequest(
      `fixtures?start_time=${start.unix()}&end_time=${start.add(1, "day").unix()}&per_page=50`,
      { ttl: 15 * 60_000, what: "with that day's fixtures" },
    );
    const rows = Array.isArray(body?.data) ? body.data : [];
    for (const row of rows) if (row?.status === "finished") saveFdSamples(row);
    return rows.map(shapeFdFixture);
  }

  async function fdStandingsTable(leagueId, type = "total") {
    const body = await fdRequest(`standings?league=${encodeURIComponent(leagueId)}&type=${type}`, {
      ttl: 3 * 24 * 60 * 60_000,
      what: "with that league's table",
    });
    return Array.isArray(body?.data?.table) ? body.data.table : [];
  }

  /** Goals for and against from the league table. It carries one total, not a home and
   * away split, so both venues are given the same rate rather than a made-up one. */
  async function teamRatesFd(teamId, leagueId) {
    if (!teamId || !leagueId) return null;
    try {
      const [table, cards] = await Promise.all([fdStandingsTable(leagueId), fdStandingsTable(leagueId, "card")]);
      const row = table.find((entry) => String(entry?.team?.id) === String(teamId));
      if (!row) return null;
      const played = num(row.played);
      if (!(played > 0)) return null;
      const scored = num(row.goals_for) / played;
      const conceded = num(row.goals_against) / played;
      const cardRow = cards.find((entry) => String(entry?.team?.id) === String(teamId));
      const cardGames = num(cardRow?.played) || played;
      return {
        scoredHome: scored,
        scoredAway: scored,
        concededHome: conceded,
        concededAway: conceded,
        playedHome: played,
        playedAway: played,
        played,
        yellowPerGame: cardRow ? (num(cardRow.yellow) + num(cardRow.red)) / cardGames : 0,
        cleanSheets: 0,
      };
    } catch {
      return null;
    }
  }

  /** The freshest price the book is showing: in play, then closing, then opening. */
  function fdPhase(block) {
    if (!block || typeof block !== "object") return null;
    return block.inplay || block.closing || block.opening || null;
  }

  // The feed's line is the home team's handicap, sign and all: +1 is home receiving one.
  const fdSigned = (line) => (line > 0 ? `+${line}` : line < 0 ? String(line) : "0");

  /** Bet365's markets, flattened into the books-and-selections shape the model reads. */
  function fdBooks(payload) {
    const books = [];
    for (const book of payload?.data?.bookmakers || []) {
      const odds = book?.odds || {};
      const markets = [];
      const result = fdPhase(odds["1x2"]);
      if (result) {
        const selections = [
          { label: "Home", price: num(result.home) },
          { label: "Draw", price: num(result.draw) },
          { label: "Away", price: num(result.away) },
        ].filter((selection) => selection.price > 1);
        if (selections.length >= 2) markets.push({ name: "1X2", selections });
      }
      const addLine = (name, phase) => {
        if (!phase) return;
        const over = num(phase.over);
        const under = num(phase.under);
        const at = num(phase.line);
        if (!(over > 1 && under > 1)) return;
        markets.push({
          name,
          selections: [
            { label: `Over ${at}`, price: over },
            { label: `Under ${at}`, price: under },
          ],
        });
      };
      addLine("Goals Over/Under", fdPhase(odds.goal_line));
      // The fixed ladder is where the model actually finds a fair line to argue with.
      for (const fixed of Array.isArray(odds.goal_line_fixed) ? odds.goal_line_fixed : []) addLine("Goals Over/Under", fdPhase(fixed));
      addLine("Corners Over/Under", fdPhase(odds.corner_line));
      addLine("Cards Over/Under", fdPhase(odds.card_line));
      const btts = fdPhase(odds.btts);
      if (btts && num(btts.yes) > 1 && num(btts.no) > 1) {
        markets.push({
          name: "Both Teams to Score",
          selections: [
            { label: "Yes", price: num(btts.yes) },
            { label: "No", price: num(btts.no) },
          ],
        });
      }
      const handicap = fdPhase(odds.asian_handicap);
      if (handicap && num(handicap.home) > 1 && num(handicap.away) > 1) {
        const line = num(handicap.line);
        markets.push({
          name: "Asian Handicap",
          selections: [
            { label: `Home ${fdSigned(line)}`, price: num(handicap.home) },
            { label: `Away ${fdSigned(-line)}`, price: num(handicap.away) },
          ],
        });
      }
      const kept = markets.filter((market) => market.selections.length >= 2);
      if (kept.length) books.push({ name: trim(book?.name, 60) || "Bet365", markets: kept });
    }
    return books;
  }

  async function oddsForFd(fixtureId) {
    const body = await fdRequest(`fixtures/${encodeURIComponent(fixtureId)}/odds`, {
      ttl: 25 * 60_000,
      what: "with prices for that match",
    });
    return { fixtureId, books: fdBooks(body) };
  }

  /** The live list's statistics block, in the shape the in-play read already expects. */
  function fdStatBlocks(fixture) {
    const stats = fixture?.stats || {};
    const block = (teamId, side) => ({
      team: { id: teamId },
      statistics: [
        { type: "Corner Kicks", value: num(fixture?.corners?.[side]) },
        { type: "Shots on Goal", value: num(stats?.shots_on_target?.[side]) },
        { type: "Ball Possession", value: num(stats?.possession?.[side]) },
      ],
    });
    return [block(fixture?.homeId, "home"), block(fixture?.awayId, "away")];
  }

  async function liveFixturesFd() {
    const body = await fdRequest("fixtures?status=live&per_page=50&include=stats", {
      ttl: 45_000,
      what: "with the live list",
    });
    return (Array.isArray(body?.data) ? body.data : []).map(shapeFdFixture).map((fixture) => ({
      ...fixture,
      // The minute is not sent, but the kick-off is, so the clock is read from that.
      elapsed:
        fixture.status === "1H"
          ? clamp(Math.round((Number(now()) - dayjs(fixture.kickoffUtc).valueOf()) / 60_000), 1, 90)
          : 0,
    }));
  }

  /**
   * One request for the whole day, filtered to the divisions he follows. Asking league
   * by league would cost eleven of the hundred and trip the ten-a-minute limit before
   * the first card was even priced.
   */
  async function fixturesOnApi(dateIso) {
    const body = await request(`/fixtures?date=${dateIso}&timezone=${encodeURIComponent(timezone)}`, {
      ttl: 15 * 60_000,
      what: "with that day's fixtures",
    });
    const wanted = new Set(PRIORITY_LEAGUES.map((league) => league.id));
    return (Array.isArray(body?.response) ? body.response : [])
      .map(shapeFixture)
      .filter((fixture) => wanted.has(fixture.leagueId));
  }

  function shapeFixture(row) {
    const status = trim(row?.fixture?.status?.short, 6);
    return {
      id: String(row?.fixture?.id ?? ""),
      kickoffUtc: trim(row?.fixture?.date, 40),
      status,
      elapsed: Number(row?.fixture?.status?.elapsed) || 0,
      league: trim(row?.league?.name, 80),
      leagueId: Number(row?.league?.id) || 0,
      season: Number(row?.league?.season) || 0,
      home: trim(row?.teams?.home?.name, 80),
      away: trim(row?.teams?.away?.name, 80),
      homeId: Number(row?.teams?.home?.id) || 0,
      awayId: Number(row?.teams?.away?.id) || 0,
      goalsHome: Number(row?.goals?.home) || 0,
      goalsAway: Number(row?.goals?.away) || 0,
    };
  }

  async function teamRatesApi(teamId, leagueId, season) {
    if (!teamId || !leagueId || !season) return null;
    const body = await request(`/teams/statistics?league=${leagueId}&season=${season}&team=${teamId}`, {
      ttl: 3 * 24 * 60 * 60_000,
      what: "with that team's season",
    });
    return ratesFromStats(body?.response);
  }

  /** Corner and card samples she has already seen, so no extra request is spent on them. */
  function teamSamples(teamId) {
    if (!db) return null;
    try {
      return db
        .prepare("SELECT corners, corners_against, cards, cards_against FROM betting_samples WHERE team_id = ?")
        .all(String(teamId));
    } catch {
      return null;
    }
  }

  function averageOf(rows, key) {
    const values = (rows || []).map((row) => Number(row?.[key])).filter((value) => Number.isFinite(value) && value > 0);
    if (!values.length) return 0;
    return values.reduce((sum, value) => sum + value, 0) / values.length;
  }

  async function statisticsForApi(fixtureId) {
    const body = await request(`/fixtures/statistics?fixture=${fixtureId}`, {
      ttl: 3 * 60_000,
      what: "with that match's statistics",
    });
    return Array.isArray(body?.response) ? body.response : [];
  }

  function statValue(teamBlock, type) {
    const row = (teamBlock?.statistics || []).find((entry) => lower(entry?.type) === lower(type));
    if (!row || row.value === null || row.value === undefined) return null;
    return typeof row.value === "string" ? Number(String(row.value).replace("%", "")) : Number(row.value);
  }

  function saveSamples(fixtureId, stats, homeId, awayId) {
    if (!db || !Array.isArray(stats) || stats.length < 2) return;
    try {
      const rows = stats.map((block) => ({
        teamId: String(block?.team?.id ?? ""),
        corners: statValue(block, "Corner Kicks"),
        cards: num(statValue(block, "Yellow Cards")),
      }));
      const find = (id) => rows.find((row) => row.teamId === String(id));
      const home = find(homeId);
      const away = find(awayId);
      const write = (teamId, corners, cornersAgainst, cards, cardsAgainst) => {
        if (!teamId) return;
        db.prepare(
          "INSERT OR REPLACE INTO betting_samples(fixture_id, team_id, corners, corners_against, cards, cards_against, taken_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        ).run(String(fixtureId), String(teamId), corners, cornersAgainst, cards, cardsAgainst, Number(now()));
      };
      write(homeId, home?.corners, away?.corners, home?.cards, away?.cards);
      write(awayId, away?.corners, home?.corners, away?.cards, home?.cards);
    } catch {
      // Samples are a bonus, never a reason to fail an analysis.
    }
  }

  /**
   * Goals, corners and cards for one fixture. Corners only come from matches she has
   * seen, so the corner market stays shut until four samples exist per team.
   */
  async function modelFor(fixture) {
    const [home, away] = await Promise.all([
      teamRates(fixture.homeId, fixture.leagueId, fixture.season).catch(() => null),
      teamRates(fixture.awayId, fixture.leagueId, fixture.season).catch(() => null),
    ]);
    const { homeXg, awayXg } = matchExpectedGoals({ home, away });
    const grid = scoreGrid(homeXg, awayXg);
    const markets = scoreMarkets(grid);

    const homeSamples = teamSamples(fixture.homeId) || [];
    const awaySamples = teamSamples(fixture.awayId) || [];
    const cornersReady = homeSamples.length >= 4 && awaySamples.length >= 4;
    // Each side's corners are the average of what it wins and what its opponent gives
    // away, and the match total is both sides added together.
    const expectedCorners = cornersReady
      ? clamp(
          (averageOf(homeSamples, "corners") +
            averageOf(awaySamples, "corners_against") +
            averageOf(awaySamples, "corners") +
            averageOf(homeSamples, "corners_against")) /
            4,
          6,
          16,
        )
      : 0;
    // Cards need real yellow-card records on both sides. Without them the total falls to
    // the floor of the clamp, and a floored total argues for "under 4.5 cards" at 98% —
    // a number no book would ever agree with.
    const cardsReady = Boolean(home?.played >= 3 && away?.played >= 3 && home?.yellowPerGame > 0 && away?.yellowPerGame > 0);
    const expectedCards = cardsReady ? clamp((home.yellowPerGame + away.yellowPerGame) / 2 + 1.1, 1.5, 8) : 0;

    return { homeXg, awayXg, grid, markets, expectedCorners, expectedCards, samples: { home: homeSamples.length, away: awaySamples.length } };
  }

  async function oddsForApi(fixtureId) {
    const body = await request(`/odds?fixture=${fixtureId}`, { ttl: 25 * 60_000, what: "with prices for that match" });
    return parseOddsPayload(body);
  }

  /* which feed answers -------------------------------------------------------- */

  const fixturesOn = (dateIso) => (source === "api-football" ? fixturesOnApi(dateIso) : fixturesOnFd(dateIso));
  const teamRates = (teamId, leagueId, season) =>
    source === "api-football" ? teamRatesApi(teamId, leagueId, season) : teamRatesFd(teamId, leagueId);
  const oddsFor = (fixtureId) => (source === "api-football" ? oddsForApi(fixtureId) : oddsForFd(fixtureId));
  const statisticsFor = (fixture) =>
    source === "api-football" ? statisticsForApi(fixture.id) : Promise.resolve(fdStatBlocks(fixture));

  function whyLine(fixture, model) {
    const total = model.homeXg + model.awayXg;
    return `${fixture.home} ${model.homeXg.toFixed(2)} xG, ${fixture.away} ${model.awayXg.toFixed(2)}; ${total.toFixed(1)} goals expected.`;
  }

  async function analyseFixture(fixture) {
    const model = await modelFor(fixture);
    const odds = await oddsFor(fixture.id);
    const picks = buildPicks({
      homeName: fixture.home,
      awayName: fixture.away,
      markets: model.markets,
      books: odds.books,
      extras: { expectedCorners: model.expectedCorners, expectedCards: model.expectedCards },
    }).map((pick) => ({
      ...pick,
      fixtureId: fixture.id,
      fixtureKey: fixture.id,
      league: fixture.league,
      home: fixture.home,
      away: fixture.away,
      kickoff: fixture.kickoffUtc,
    }));
    return {
      fixture,
      model,
      books: odds.books.length,
      picks,
      ranked: rankPicks(picks, 3),
      why: whyLine(fixture, model),
    };
  }

  /* the day's card ----------------------------------------------------------- */

  function dateLabel(dateIso) {
    return dayjs(`${dateIso}T12:00:00`).format("ddd D MMM");
  }

  async function preview({ date, force = false, limit = 8 } = {}) {
    if (!ready) {
      return { ok: false, code: "NO_KEY", message: "No football API key is set, so I cannot price a card yet." };
    }
    const localDate = date || dayjs(Number(now())).tz(timezone).format("YYYY-MM-DD");
    const stateKey = `betting:preview:${localDate}`;
    if (!force && db) {
      try {
        const row = db.prepare("SELECT value FROM state WHERE key = ?").get(stateKey);
        if (row) {
          const stored = JSON.parse(row.value);
          if (Array.isArray(stored?.fixtures) && stored.fixtures.length) return { ok: true, ...stored, cached: true };
        }
      } catch {
        // An unreadable cache is the same as no cache.
      }
    }

    const collected = [];
    const failures = [];
    try {
      const fixtures = await fixturesOn(localDate);
      for (const fixture of fixtures) if (["NS", "TBD"].includes(fixture.status)) collected.push(fixture);
    } catch (error) {
      failures.push(error.code || "FOOTBALL_FAILED");
    }
    if (!collected.length) {
      return {
        ok: true,
        date: localDate,
        dateLabel: dateLabel(localDate),
        fixtures: [],
        message: failures.includes("QUOTA")
          ? "The football budget for today is spent, so I have no prices for this card."
          : failures.includes("QUOTA_HOUR")
            ? "The football service is at its hourly limit, so I have no prices for this card yet. It refills on the hour."
            : "No top-division fixtures are listed for that day.",
      };
    }

    // Two per league at most, so the card is a spread of competitions rather than
    // whichever league happens to kick off first.
    const perLeague = new Map();
    const selected = [];
    for (const fixture of collected.sort((a, b) => a.kickoffUtc.localeCompare(b.kickoffUtc))) {
      const used = perLeague.get(fixture.leagueId) || 0;
      if (used >= 2) continue;
      perLeague.set(fixture.leagueId, used + 1);
      selected.push(fixture);
      if (selected.length >= limit) break;
    }

    const analysed = [];
    for (const fixture of selected) {
      try {
        analysed.push(await analyseFixture(fixture));
      } catch (error) {
        if (error.code === "QUOTA") break;
      }
    }
    const flatPicks = analysed.flatMap((row) => row.ranked);
    const best = [...flatPicks].sort((a, b) => b.edge - a.edge)[0] || null;
    const runnerUp = [...flatPicks].filter((pick) => pick !== best).slice(0, 3);
    const slip = buildSlip(analysed.flatMap((row) => row.picks), { legs: 3 });

    const result = {
      ok: true,
      date: localDate,
      dateLabel: dateLabel(localDate),
      fixtures: analysed.map((row) => ({
        id: row.fixture.id,
        league: row.fixture.league,
        home: row.fixture.home,
        away: row.fixture.away,
        kickoff: row.fixture.kickoffUtc,
        homeXg: Math.round(row.model.homeXg * 100) / 100,
        awayXg: Math.round(row.model.awayXg * 100) / 100,
        why: row.why,
        best: row.ranked[0] || null,
        picks: row.ranked,
      })),
      best,
      runnerUp,
      slip,
      failures: [...new Set(failures)],
      callsUsed: callsToday(),
    };
    result.message = formatPreview(result);
    // The free feed only reads five divisions, and saying which five is the difference
    // between a missing pick and a missing league.
    if (source === "five-dollar")
      result.message += "\n\nCoverage: the five leagues the free football key carries — Premier League, La Liga, Serie A, Bundesliga, Ligue 1.";
    if (db) {
      try {
        db.prepare("INSERT OR REPLACE INTO state(key, value) VALUES (?, ?)").run(stateKey, JSON.stringify(result));
      } catch {
        // The answer stands even when the record of it does not.
      }
    }
    audit("betting_preview", { date: localDate, fixtures: analysed.length, calls: callsToday() });
    return result;
  }

  /* one match, on demand ------------------------------------------------------ */

  /** The five-dollar feed has no team search, so several days of fixtures are read and
   * matched by name instead. One cached request per day, and it stops at the first hit. */
  async function findTeamFixtureFd(query) {
    const wanted = lower(query);
    if (!wanted) throw new BettingError("NO_TEAM", "Which match do you mean?");
    const today = dayjs(Number(now())).tz(timezone);
    for (let offset = -1; offset <= 3; offset += 1) {
      const fixtures = await fixturesOnFd(today.add(offset, "day").format("YYYY-MM-DD"));
      const names = (fixture) => [lower(fixture.home), lower(fixture.away)];
      const find = (fixture) => names(fixture).some((name) => name && (name.includes(wanted) || wanted.includes(name)));
      const hit =
        fixtures.find((fixture) => find(fixture) && isLive(fixture.status)) ||
        fixtures.find((fixture) => find(fixture) && ["NS", "TBD"].includes(fixture.status)) ||
        fixtures.find(find);
      if (hit) return { fixture: hit, team: { id: hit.homeId, name: hit.home } };
    }
    throw new BettingError(
      "NOT_FOUND",
      `No match involving ${trim(query, 60)} in the next few days, in the five leagues the free football key covers.`,
    );
  }

  function findTeamFixture(query) {
    return source === "api-football" ? findTeamFixtureApi(query) : findTeamFixtureFd(query);
  }

  async function findTeamFixtureApi(query) {
    const wanted = trim(query, 60);
    if (!wanted) throw new BettingError("NO_TEAM", "Which match do you mean?");
    const teams = await request(`/teams?search=${encodeURIComponent(wanted)}`, {
      ttl: 7 * 24 * 60 * 60_000,
      what: "with that team",
    });
    const team = (teams?.response || [])[0]?.team;
    if (!team) throw new BettingError("NOT_FOUND", `No team called ${wanted} in the football service.`);

    const next = await request(`/fixtures?team=${team.id}&next=3`, { ttl: 30 * 60_000, what: "with their next match" });
    const upcoming = (next?.response || []).map(shapeFixture).filter((row) => ["NS", "TBD"].includes(row.status));
    if (upcoming.length) return { fixture: upcoming[0], team };
    const live = (next?.response || []).map(shapeFixture).filter((row) => isLive(row.status));
    if (live.length) return { fixture: live[0], team };
    const last = await request(`/fixtures?team=${team.id}&last=1`, { ttl: 30 * 60_000, what: "with their last match" });
    const finished = (last?.response || []).map(shapeFixture)[0];
    if (finished) return { fixture: finished, team };
    throw new BettingError("NOT_FOUND", `No recent or upcoming match for ${trim(team.name, 60)}.`);
  }

  const isLive = (status) => ["1H", "2H", "HT", "ET", "P", "LIVE", "BT"].includes(status);

  async function analyseMatchMatch(query) {
    const { fixture } = await findTeamFixture(query);
    if (fixture.status === "FT" || fixture.status === "AET" || fixture.status === "PEN") {
      return {
        ok: true,
        finished: true,
        fixture,
        message: `${fixture.home} ${fixture.goalsHome}-${fixture.goalsAway} ${fixture.away} is finished, so there is nothing to price.`,
      };
    }
    const analysis = await analyseFixture(fixture);
    return {
      ok: true,
      fixture,
      model: { homeXg: analysis.model.homeXg, awayXg: analysis.model.awayXg },
      home: analysis.model.markets.home,
      draw: analysis.model.markets.draw,
      away: analysis.model.markets.away,
      topScores: analysis.model.markets.topScores.slice(0, 3),
      picks: analysis.ranked,
      single: analysis.ranked[0] || null,
      books: analysis.books,
      message: [
        `${fixture.home} vs ${fixture.away} — ${analysis.why}`,
        analysis.ranked.length
          ? analysis.ranked.map((pick, index) => `${index + 1}. ${formatPick(pick)}`).join("\n")
          : "No price is far enough from my model to be worth taking.",
      ].join("\n"),
    };
  }

  /* in play ------------------------------------------------------------------ */

  async function liveFixturesApi() {
    const body = await request("/fixtures?live=all", { ttl: 45_000, what: "with the live list" });
    const priority = new Set(PRIORITY_LEAGUES.map((league) => league.id));
    return (body?.response || [])
      .map(shapeFixture)
      .filter((fixture) => priority.has(fixture.leagueId) && isLive(fixture.status));
  }

  async function liveCall({ match } = {}) {
    const wanted = trim(match, 60).toLowerCase();
    const options = source === "api-football" ? await liveFixturesApi() : await liveFixturesFd();
    const fixture = wanted
      ? options.find((row) => `${row.home} ${row.away}`.toLowerCase().includes(wanted))
      : options[0];
    if (!fixture) {
      return { ok: true, live: 0, message: wanted ? `No live top-division match involving ${trim(match, 60)}.` : "Nothing in play in the priority leagues." };
    }

    const stats = await statisticsFor(fixture);
    saveSamples(fixture.id, stats, fixture.homeId, fixture.awayId);
    const elapsed = clamp(fixture.elapsed || 45, 1, 90);
    const remaining = clamp(90 - elapsed, 5, 90);
    const homeBlock = stats.find((block) => String(block?.team?.id) === String(fixture.homeId)) || stats[0];
    const awayBlock = stats.find((block) => String(block?.team?.id) === String(fixture.awayId)) || stats[1];
    const cornersHome = num(statValue(homeBlock, "Corner Kicks"));
    const cornersAway = num(statValue(awayBlock, "Corner Kicks"));
    const shotsHome = num(statValue(homeBlock, "Shots on Goal"));
    const shotsAway = num(statValue(awayBlock, "Shots on Goal"));

    // Shot share says who is on top; it scales the goals still expected, never invents them.
    const shots = shotsHome + shotsAway;
    const intensity = shots >= 2 ? clamp(shots / Math.max(1.5, (6 * elapsed) / 90), 0.6, 1.8) : 1;
    const remainingLambda = ((2.6 / 90) * remaining) * intensity;
    const totals = poissonTotals(remainingLambda, [0.5, 1.5, 2.5]);
    const favouriteOver = totals["1.5"].over;
    const cornerPace = elapsed >= 15 ? ((cornersHome + cornersAway) / elapsed) * 90 : 0;
    const nextGoal =
      shotsHome === shotsAway ? "level" : shotsHome > shotsAway ? `${fixture.home} look likelier` : `${fixture.away} look likelier`;

    const parts = [
      `${fixture.home} ${fixture.goalsHome}-${fixture.goalsAway} ${fixture.away} (${elapsed}')`,
      `${remainingLambda.toFixed(2)} more goals expected`,
      `over 1.5 more: ${Math.round(favouriteOver * 100)}%`,
    ];
    if (cornerPace) parts.push(`corners on pace for ${Math.round(cornerPace)}`);
    if (shots) parts.push(`${shotsHome}-${shotsAway} on target`);
    return {
      ok: true,
      fixture,
      elapsed,
      remainingLambda,
      remainingTotals: totals,
      cornerPace,
      shots: { home: shotsHome, away: shotsAway },
      nextGoal,
      liveInLeagues: options.length,
      message: parts.join(" · "),
    };
  }

  /* the log ------------------------------------------------------------------ */

  const BET_FIELDS = BET_COLUMNS;

  function addBet(input = {}) {
    if (!db) return { ok: false, code: "DB_FAILED", message: "There is no database to log a bet in." };
    const selection = trim(input.selection, 200);
    const odds = Number(input.odds);
    if (!selection) return { ok: false, code: "BAD_ARGS", message: "A bet needs what was picked." };
    if (!(odds > 1)) return { ok: false, code: "BAD_ARGS", message: "A bet needs the price it was taken at, above 1.00." };
    const units = Number(input.units);
    const timestamp = Number(now());
    const kickoff = input.kickoff ? dayjs(input.kickoff).valueOf() : null;
    try {
      const result = db
        .prepare(
          "INSERT INTO bets(created_at, fixture_id, league, home, away, kickoff, market, selection, odds, model_prob, edge, units, stake_naira, status, notes, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)",
        )
        .run(
          timestamp,
          input.fixtureId ? String(input.fixtureId) : null,
          trim(input.league, 80) || null,
          trim(input.home, 80) || null,
          trim(input.away, 80) || null,
          Number.isFinite(kickoff) ? kickoff : null,
          trim(input.market, 40) || "other",
          selection,
          odds,
          Number.isFinite(Number(input.modelProb)) ? Number(input.modelProb) : null,
          Number.isFinite(Number(input.edge)) ? Number(input.edge) : null,
          Number.isFinite(units) && units > 0 ? Math.min(20, units) : 1,
          Number.isFinite(Number(input.stakeNaira)) && Number(input.stakeNaira) > 0 ? Number(input.stakeNaira) : null,
          trim(input.notes, 300) || null,
          ["chat", "preview", "manual"].includes(input.source) ? input.source : "manual",
        );
      audit("bet_logged", { id: Number(result.lastInsertRowid), odds });
      return { ok: true, id: Number(result.lastInsertRowid), message: `Logged: ${selection} at ${odds.toFixed(2)}, ${Number.isFinite(units) ? units : 1}u.` };
    } catch (error) {
      return { ok: false, code: "DB_FAILED", message: `I could not save that bet: ${trim(String(error?.message), 120)}` };
    }
  }

  const betStats = (rows) => summariseBets(rows);

  function listBets({ status, limit = 20 } = {}) {
    try {
      const rows = status
        ? db.prepare(`SELECT ${BET_FIELDS} FROM bets WHERE status = ? ORDER BY created_at DESC, id DESC LIMIT ?`).all(status, limit)
        : db.prepare(`SELECT ${BET_FIELDS} FROM bets ORDER BY created_at DESC, id DESC LIMIT ?`).all(limit);
      return { ok: true, items: rows, stats: betStats(db.prepare(`SELECT ${BET_FIELDS} FROM bets`).all()) };
    } catch {
      return { ok: true, items: [], stats: betStats([]) };
    }
  }

  function settleBet({ id, result } = {}) {
    const status = String(result || "").toLowerCase();
    if (!["won", "lost", "void"].includes(status)) {
      return { ok: false, code: "BAD_ARGS", message: "Say won, lost or void." };
    }
    const betId = Number(id);
    if (!Number.isInteger(betId) || betId <= 0) return { ok: false, code: "BAD_ARGS", message: "Which bet number?" };
    let row;
    try {
      row = db.prepare(`SELECT ${BET_FIELDS} FROM bets WHERE id = ?`).get(betId);
    } catch {
      row = null;
    }
    if (!row) return { ok: false, code: "NOT_FOUND", message: `There is no bet ${betId}.` };
    const payout =
      status === "won" ? Number(row.stake_naira || 0) * Number(row.odds) || null : status === "void" ? row.stake_naira : null;
    db.prepare("UPDATE bets SET status = ?, settled_at = ?, payout_naira = ? WHERE id = ?").run(status, Number(now()), payout, betId);
    audit("bet_settled", { id: betId, status });
    return {
      ok: true,
      id: betId,
      status,
      message: `Bet ${betId} marked ${status}.${payout ? ` Returned ${payout.toFixed(2)}.` : ""}`,
    };
  }

  function formatLog(list) {
    const stats = list.stats;
    const head = `${stats.total} bets · ${stats.won}W ${stats.lost}L ${stats.open} open`;
    const profit = `${stats.profitUnits >= 0 ? "+" : ""}${stats.profitUnits}u${stats.stakedUnits ? ` (${stats.roiPercent}% ROI)` : ""}`;
    const money = stats.profitNaira ? ` · ${stats.profitNaira >= 0 ? "+" : ""}₦${Math.abs(stats.profitNaira).toFixed(0)}` : "";
    if (!list.items.length) return "Nothing logged yet.";
    return [head, profit + money, "", ...list.items.slice(0, 10).map((row) => `#${row.id} ${row.selection} @ ${Number(row.odds).toFixed(2)} — ${row.status}${row.home ? ` (${row.home} v ${row.away})` : ""}`)].join("\n");
  }

  /* tools -------------------------------------------------------------------- */

  const dayFixturesSchema = z
    .object({
      team: z.string().trim().max(60).optional(),
      date: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      limit: z.number().int().min(1).max(20).optional(),
    })
    .strict();

  const schemas = {
    football_fixtures: dayFixturesSchema,
    football_results: dayFixturesSchema,
    betting_preview: z.object({ date: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), refresh: z.boolean().optional() }).strict(),
    betting_analyse: z.object({ match: z.string().trim().min(2).max(60) }).strict(),
    betting_slip: z.object({ legs: z.number().int().min(2).max(5).optional() }).strict(),
    betting_live: z.object({ match: z.string().trim().max(60).optional() }).strict(),
    betting_log: z
      .object({
        selection: z.string().trim().min(2).max(200),
        odds: z.number().min(1.01).max(1000),
        market: z.string().trim().max(40).optional(),
        match: z.string().trim().max(120).optional(),
        units: z.number().min(0.1).max(20).optional(),
        stake_naira: z.number().min(1).max(10_000_000).optional(),
        kickoff: z.string().trim().max(40).optional(),
        notes: z.string().trim().max(300).optional(),
      })
      .strict(),
    betting_bets: z.object({ status: z.enum(["open", "won", "lost", "void"]).optional(), limit: z.number().int().min(1).max(50).optional() }).strict(),
    betting_settle: z.object({ id: z.number().int().min(1), result: z.enum(["won", "lost", "void"]) }).strict(),
  };

  const definitions = [];
  const handlers = {};
  const add = (name, description, handler, available = true) => {
    if (!available) return;
    const schema = schemas[name];
    definitions.push({
      type: "function",
      function: {
        name,
        description,
        parameters: {
          type: "object",
          properties: Object.fromEntries(
            Object.entries(schema.shape).map(([key, given]) => {
              const inner = given instanceof z.ZodOptional ? given.unwrap() : given;
              return [key, inner instanceof z.ZodNumber ? { type: "number", description: `${key}, a number` } : inner instanceof z.ZodBoolean ? { type: "boolean", description: `${key}, true or false` } : { type: "string", description: `${key}, text` }];
            }),
          ),
          additionalProperties: false,
        },
      },
    });
    handlers[name] = handler;
  };

  const FINISHED_STATUS = new Set(["FT", "AET", "PEN"]);

  async function fixturesOnDate(dateIso) {
    return source === "api-football" ? fixturesOnApi(dateIso) : fixturesOnFd(dateIso);
  }

  function fixtureLine(fixture) {
    const finished = FINISHED_STATUS.has(fixture.status);
    const middle = finished ? ` ${fixture.goalsHome}-${fixture.goalsAway} ` : " vs ";
    const when = fixture.kickoffUtc ? ` (${String(fixture.kickoffUtc).slice(0, 16).replace("T", " ")})` : "";
    return `${fixture.home}${middle}${fixture.away} — ${fixture.league}${when}`;
  }

  /**
   * A plain list of matches, by day or by team. Results look back up to three days and
   * fixtures look forward three, so "yesterday's results" and "their next game" are one
   * question rather than a date he has to work out.
   */
  async function footballList({ team, date, limit = 8, finished }) {
    const wanted = trim(team, 60).toLowerCase();
    const base = date || dayjs(Number(now())).tz(timezone).format("YYYY-MM-DD");
    const offsets = date ? [0] : finished ? [0, -1, -2, -3] : [0, 1, 2, 3];
    const keep = (fixture) => FINISHED_STATUS.has(fixture.status) === Boolean(finished);
    let found = null;
    for (const offset of offsets) {
      const day = dayjs(base).add(offset, "day").format("YYYY-MM-DD");
      const rows = (await fixturesOnDate(day))
        .filter(keep)
        .filter((fixture) => !wanted || `${fixture.home} ${fixture.away}`.toLowerCase().includes(wanted));
      if (rows.length) {
        found = { day, rows };
        break;
      }
    }
    if (!found) {
      return {
        ok: true,
        fixtures: [],
        message: `${finished ? "No finished matches" : "No scheduled matches"}${wanted ? ` for ${trim(team, 60)}` : ""} in the last three days or the next three.`,
      };
    }
    const rows = found.rows.slice(0, limit);
    audit(finished ? "football_results" : "football_fixtures", { team: wanted || null, date: found.day, rows: rows.length });
    return {
      ok: true,
      date: found.day,
      fixtures: rows,
      message: `${finished ? "Results" : "Fixtures"} — ${found.day}\n\n${rows.map(fixtureLine).join("\n")}`,
    };
  }

  add(
    "football_fixtures",
    "Upcoming and in-play matches, by team or by day, across the leagues the football key covers. Say the team he named in `team`, or a YYYY-MM-DD date; with neither it looks at today and the next three days. Returns kickoff time, league and venue. Fails plainly when the key has no plan for that competition (PLAN_LIMIT), when the day's call budget is spent (QUOTA) or when no match matches (an empty list, never an invented fixture).",
    (args) => footballList({ ...args, finished: false }),
    ready,
  );
  add(
    "football_results",
    "Finished matches with their final scores, by team or by day. Say the team he named in `team`; with no date it looks back through today and the three days before. Use for 'how did X play', 'yesterday's results', 'last weekend's scores'. Fails with PLAN_LIMIT when the competition is outside the key's plan, QUOTA when the day's budget is gone, and an empty list when nothing finished — never a guessed score.",
    (args) => footballList({ ...args, finished: true }),
    ready,
  );

  add(
    "betting_preview",
    "Today's football card across the top divisions he follows: the best pick with its reasoning and price, the next three, and a slip. Free-plan requests are cached, so repeat asks cost nothing.",
    async (args) => preview({ date: args.date, force: Boolean(args.refresh) }),
    ready,
  );
  add(
    "betting_analyse",
    "Price one match: expected goals from both teams' season records, the top picks with fair price and edge, and the likeliest scorelines.",
    (args) => analyseMatchMatch(args.match),
    ready,
  );
  add(
    "betting_slip",
    "Build an accumulator from today's best picks, one leg per match, with the combined price and stake.",
    async (args) => {
      const card = await preview({});
      if (!card.ok) return card;
      const slip = buildSlip(card.fixtures.flatMap((row) => row.picks || []), { legs: args.legs || 3 });
      return slip ? { ok: true, slip, message: formatSlip(slip) } : { ok: true, slip: null, message: "Not enough separate edges today for a slip." };
    },
    ready,
  );
  add(
    "betting_live",
    "In-play read on a match: score, minute, goals still expected, the over/under on more goals, corner pace and who is on top.",
    (args) => liveCall(args),
    ready,
  );
  add(
    "betting_log",
    "Record a bet he actually placed, in units and optionally naira. It never places anything by itself.",
    (args) => {
      const match = trim(args.match, 120);
      const parts = match ? match.split(/\s+v(?:s\.?)?\s+/i) : [];
      return addBet({
        ...args,
        home: parts[0],
        away: parts[1],
        stakeNaira: args.stake_naira,
        source: "chat",
      });
    },
  );
  add("betting_bets", "His betting log and its running totals: units staked, profit in units and naira, ROI.", (args) => {
    const list = listBets(args);
    return { ...list, message: formatLog(list) };
  });
  add("betting_settle", "Mark a logged bet won, lost or void once the match is over.", (args) => settleBet(args));

  return {
    toolDefinitions: definitions,
    handles: (name) => Object.hasOwn(handlers, name),
    enabled: ready,
    source,
    has: { apiFootball: Boolean(apiKey), rapidKey: Boolean(rapidKey), fiveDollar: Boolean(fiveDollarKey) },
    preview,
    analyse: (args) => analyseMatchMatch(args.match),
    slip: (args = {}) => ({ legs: args.legs }),
    live: liveCall,
    addBet,
    listBets,
    settleBet,
    betStats,
    formatLog,
    callsToday,
    dailyCap: dailyCap(),
    /** The scheduler's entry point: build the card once a day and hand back its text. */
    async morningPreview() {
      if (!ready) return { ok: false, code: "NO_KEY", message: "No football key, so no card." };
      const result = await preview({});
      return { ok: result.ok, text: result.message || "", card: result };
    },
    async execute(name, args) {
      const handler = handlers[name];
      if (!handler) return { ok: false, code: "UNKNOWN_TOOL", message: `There is no tool named ${name}.` };
      const schema = schemas[name];
      const parsed = schema.safeParse(args || {});
      if (!parsed.success) return { ok: false, code: "BAD_ARGS", message: "That tool was called with arguments I cannot use." };
      try {
        return await handler(parsed.data);
      } catch (error) {
        const code = error instanceof BettingError ? error.code : "BETTING_FAILED";
        audit(`${name}_failed`, { code });
        return { ok: false, code, message: error?.message ? trim(String(error.message), 300) : "That football request failed." };
      }
    },
  };
}
