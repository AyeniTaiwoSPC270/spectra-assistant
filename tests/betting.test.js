import test from "node:test";
import assert from "node:assert/strict";
import { openSpectraDb } from "../lib/spectra/db.js";
import {
  BET_COLUMNS,
  PRIORITY_LEAGUES,
  bestPrice,
  buildPicks,
  buildSlip,
  consensusMarket,
  createBetting,
  expectedValue,
  fairPrice,
  formatPreview,
  kellyUnits,
  matchExpectedGoals,
  parseOddsPayload,
  poissonPmf,
  poissonTotals,
  rankPicks,
  ratesFromStats,
  scoreGrid,
  scoreMarkets,
  seasonFor,
  shrinkRate,
  summariseBets,
} from "../lib/spectra/betting.js";

function fakeFetch(routes) {
  const calls = [];
  const impl = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    for (const [match, reply] of Object.entries(routes)) {
      if (String(url).includes(match)) {
        const value = typeof reply === "function" ? reply(url, options) : reply;
        return {
          ok: value.status ? value.status < 400 : true,
          status: value.status || 200,
          headers: { get: () => (value.remaining === undefined ? null : String(value.remaining)) },
          text: async () => JSON.stringify(value.body ?? value),
        };
      }
    }
    return { ok: false, status: 404, headers: { get: () => null }, text: async () => "{}" };
  };
  impl.calls = calls;
  return impl;
}

const seasonStats = ({ scoredHome = 1.8, scoredAway = 1.3, concededHome = 0.9, concededAway = 1.5, played = 12 } = {}) => ({
  fixtures: { played: { total: played, home: played / 2, away: played / 2 } },
  goals: {
    for: { average: { home: String(scoredHome), away: String(scoredAway), total: String((scoredHome + scoredAway) / 2) } },
    against: { average: { home: String(concededHome), away: String(concededAway), total: String((concededHome + concededAway) / 2) } },
  },
  cards: { yellow: { "0-15": { total: 1 }, "16-30": { total: 1 }, "31-45": { total: 1 } } },
  clean_sheet: { total: 3 },
});

const oddsPayload = (overrides = {}) => ({
  response: [
    {
      fixture: { id: 1001 },
      bookmakers: [
        {
          id: 8,
          name: "Bet365",
          bets: [
            { id: 1, name: "Match Winner", values: [
              { value: "Home", odd: "2.20" },
              { value: "Draw", odd: "3.10" },
              { value: "Away", odd: "3.40" },
            ] },
            { id: 5, name: "Goals Over/Under", values: [
              { value: "Over 2.5", odd: "2.20" },
              { value: "Under 2.5", odd: "1.70" },
            ] },
            { id: 12, name: "Both Teams Score", values: [
              { value: "Yes", odd: "1.95" },
              { value: "No", odd: "1.85" },
            ] },
            { id: 4, name: "Asian Handicap", values: [{ value: "Home -1", odd: "3.10" }] },
            ...(overrides.bets || []),
          ],
        },
      ],
    },
  ],
});

test("poisson pmf sums to one over a sensible range", () => {
  let total = 0;
  for (let k = 0; k < 30; k += 1) total += poissonPmf(k, 1.6);
  assert.ok(Math.abs(total - 1) < 1e-6);
  assert.equal(poissonPmf(-1, 2), 0);
});

test("the score grid is normalised and the markets add up", () => {
  const grid = scoreGrid(1.6, 1.1);
  const total = grid.flat().reduce((sum, value) => sum + value, 0);
  assert.ok(Math.abs(total - 1) < 1e-9);
  const markets = scoreMarkets(grid);
  assert.ok(Math.abs(markets.home + markets.draw + markets.away - 1) < 1e-9);
  assert.ok(Math.abs(markets.btts.yes + markets.btts.no - 1) < 1e-9);
  assert.ok(Math.abs(markets.totals["2.5"].over + markets.totals["2.5"].under - 1) < 1e-9);
  assert.ok(markets.home > markets.away);
  assert.equal(markets.topScores.length, 5);
});

test("a handicap line with a push prices only the matches that settle", () => {
  const markets = scoreMarkets(scoreGrid(1.4, 1.4));
  const line = markets.handicaps["-1"];
  assert.ok(line.push > 0);
  assert.ok(line.fair > line.win);
  assert.ok(line.fair < 1);
});

test("value and staking refuse a bet when the price is short", () => {
  assert.ok(Math.abs(expectedValue(0.5, 2.2) - 0.1) < 1e-9);
  assert.equal(fairPrice(0.5), 2);
  assert.equal(kellyUnits(0.5, 1.5), 0);
  assert.ok(kellyUnits(0.5, 2.2) > 0);
  assert.ok(kellyUnits(0.95, 5) <= 3);
});

test("small samples are shrunk towards the league average", () => {
  assert.equal(shrinkRate(3, 2, 1.45), (3 * 2 + 1.45 * 6) / 8);
  assert.equal(shrinkRate(0, 0, 1.45), 1.45);
});

test("season statistics become rates, and the model turns them into xG", () => {
  const rates = ratesFromStats(seasonStats());
  assert.equal(rates.scoredHome, 1.8);
  assert.equal(rates.played, 12);
  assert.equal(rates.yellowPerGame, 3 / 12);
  const { homeXg, awayXg } = matchExpectedGoals({ home: rates, away: rates });
  assert.ok(homeXg > 0 && awayXg > 0);
  assert.ok(homeXg > awayXg);
  assert.ok(homeXg < 4.5);
});

test("a missing season falls back to the league baseline", () => {
  const { homeXg, awayXg } = matchExpectedGoals({ home: null, away: null });
  assert.ok(Math.abs(homeXg - 1.45) < 0.01);
  assert.ok(Math.abs(awayXg - 1.15) < 0.01);
});

test("the odds payload flattens into searchable books and prices", () => {
  const { books } = parseOddsPayload(oddsPayload());
  assert.equal(books.length, 1);
  const best = bestPrice(books, (name) => /match winner/i.test(name), (label) => label.toLowerCase() === "home");
  assert.equal(best.price, 2.2);
  assert.equal(best.bookmaker, "Bet365");
});

test("consensus removes the margin and keeps only markets two books priced", () => {
  const multi = parseOddsPayload({
    response: [
      {
        fixture: { id: 1 },
        bookmakers: [
          { name: "A", bets: [{ name: "Player Shots", values: [{ value: "Over 1.5", odd: "2.10" }, { value: "Under 1.5", odd: "1.75" }] }] },
          { name: "B", bets: [{ name: "Player Shots", values: [{ value: "Over 1.5", odd: "2.45" }, { value: "Under 1.5", odd: "1.62" }] }] },
        ],
      },
    ],
  }).books;
  const rows = consensusMarket(multi, (name) => /player/i.test(name));
  assert.equal(rows.length, 2);
  const over = rows.find((row) => row.label === "Over 1.5");
  assert.equal(over.books, 2);
  assert.equal(over.price, 2.45);
  assert.ok(over.edge > 0);
  assert.ok(Math.abs(over.fairProbability + rows.find((row) => row.label === "Under 1.5").fairProbability - 1) < 1e-9);
});

test("picks only exist when the price is on the right side of the model", () => {
  const markets = scoreMarkets(scoreGrid(2.1, 0.9));
  const books = parseOddsPayload(oddsPayload()).books;
  const picks = buildPicks({ homeName: "Arsenal", awayName: "Chelsea", markets, books });
  assert.ok(picks.length > 0);
  for (const pick of picks) {
    assert.ok(pick.edge >= 0.03);
    assert.ok(pick.price > 1);
    assert.equal(typeof pick.selection, "string");
  }
  assert.ok(picks.some((pick) => /Arsenal/.test(pick.selection)));
});

test("a fair price yields no pick at all", () => {
  const markets = scoreMarkets(scoreGrid(1.45, 1.15));
  const books = parseOddsPayload({
    response: [
      {
        fixture: { id: 1 },
        bookmakers: [
          {
            name: "Fair",
            bets: [
              { name: "Match Winner", values: [
                { value: "Home", odd: String(1 / markets.home) },
                { value: "Draw", odd: String(1 / markets.draw) },
                { value: "Away", odd: String(1 / markets.away) },
              ] },
            ],
          },
        ],
      },
    ],
  }).books;
  const picks = buildPicks({ homeName: "A", awayName: "B", markets, books });
  assert.equal(picks.length, 0);
});

test("ranked picks never contradict each other", () => {
  const picks = [
    { market: "totals", detailed: "over 2.5", selection: "Over 2.5", probability: 0.6, price: 2.2, edge: 0.32 },
    { market: "totals", detailed: "under 2.5", selection: "Under 2.5", probability: 0.42, price: 2.6, edge: 0.09 },
    { market: "1x2", detailed: "Arsenal", selection: "Arsenal to win", probability: 0.5, price: 2.4, edge: 0.2 },
    { market: "1x2", detailed: "Draw", selection: "Draw", probability: 0.3, price: 4.2, edge: 0.26 },
  ];
  const ranked = rankPicks(picks, 3);
  assert.equal(ranked.length, 2);
  assert.equal(ranked[0].selection, "Over 2.5");
  // Only one side of the result survives: the draw's edge was higher, so it is kept.
  assert.equal(ranked.filter((pick) => pick.market === "1x2").length, 1);
  assert.equal(ranked[1].selection, "Draw");
});

test("a slip prices its legs together and skips a single leg", () => {
  const picks = [
    { fixtureKey: "1", selection: "Over 2.5", probability: 0.6, price: 2.0, edge: 0.2 },
    { fixtureKey: "1", selection: "BTTS", probability: 0.7, price: 1.5, edge: 0.05 },
    { fixtureKey: "2", selection: "Home", probability: 0.5, price: 2.2, edge: 0.1 },
  ];
  const slip = buildSlip(picks, { legs: 3 });
  assert.equal(slip.legs.length, 2);
  assert.ok(Math.abs(slip.odds - 4.4) < 1e-9);
  assert.equal(buildSlip([picks[0]], { legs: 3 }), null);
});

test("the preview reads like a message, not a table", () => {
  const text = formatPreview({
    dateLabel: "Sat 21 Nov",
    fixtures: [{ id: "1", home: "Arsenal", away: "Chelsea", best: { selection: "Over 2.5 goals" }, why: "2.9 goals expected." }],
    best: { selection: "Over 2.5 goals", price: 2.1, probability: 0.58, fairPrice: 1.72, edge: 0.22, bookmaker: "Bet365" },
    runnerUp: [],
    slip: null,
  });
  assert.match(text, /Sat 21 Nov/);
  assert.match(text, /Over 2\.5 goals @ 2\.10/);
  assert.match(text, /Model 58%/);
  assert.match(text, /not a promise/);
});

test("the season straddles the year for European and Saudi divisions", () => {
  assert.equal(seasonFor("2026-11-21"), 2026);
  assert.equal(seasonFor("2026-03-01"), 2025);
  assert.equal(seasonFor("2026-07-01"), 2026);
  assert.equal(PRIORITY_LEAGUES.length, 11);
  assert.deepEqual(
    PRIORITY_LEAGUES.map((league) => league.name),
    [
      "Premier League",
      "La Liga",
      "Serie A",
      "Bundesliga",
      "Ligue 1",
      "Eredivisie",
      "Primeira Liga",
      "Süper Lig",
      "Scottish Premiership",
      "Belgian Pro League",
      "Saudi Pro League",
    ],
  );
});

test("poisson totals give a complementary over and under", () => {
  const totals = poissonTotals(10, [9.5]);
  assert.ok(totals["9.5"].over > 0.4 && totals["9.5"].over < 0.6);
  assert.ok(Math.abs(totals["9.5"].over + totals["9.5"].under - 1) < 1e-9);
});

test("without a key the priced tools are gone and the log still works", async () => {
  const betting = createBetting({ env: {}, fetchImpl: fakeFetch({}) });
  assert.equal(betting.enabled, false);
  const names = betting.toolDefinitions.map((tool) => tool.function.name);
  assert.ok(!names.includes("betting_preview"));
  assert.ok(names.includes("betting_log"));
  assert.ok(names.includes("betting_bets"));
  const result = await betting.execute("betting_preview", {});
  assert.equal(result.ok, false);
  assert.equal(result.code, "UNKNOWN_TOOL");
});

test("the card is built from fixtures and odds, then cached", async () => {
  const env = { RAPIDAPI_KEY: "test-key", BETTING_DAILY_CALLS: "40" };
  const db = openSpectraDb(":memory:");
  const fetchImpl = fakeFetch({
    "/fixtures?date=2026-11-21": { body: { response: [
      {
        fixture: { id: 1001, date: "2026-11-21T15:00:00+00:00", status: { short: "NS", elapsed: null } },
        league: { id: 39, name: "Premier League", season: 2026 },
        teams: { home: { id: 50, name: "Arsenal" }, away: { id: 49, name: "Chelsea" } },
        goals: { home: null, away: null },
      },
    ] } },
    "/teams/statistics": { body: { response: seasonStats() } },
    "/odds?fixture=1001": { body: oddsPayload() },
  });
  const betting = createBetting({
    env,
    db,
    fetchImpl,
    now: () => Date.parse("2026-11-21T06:00:00Z"),
    timezone: "Africa/Lagos",
  });
  const card = await betting.preview({ date: "2026-11-21" });
  assert.equal(card.ok, true);
  assert.equal(card.fixtures.length, 1);
  assert.equal(card.fixtures[0].home, "Arsenal");
  assert.ok(card.fixtures[0].picks.length > 0);
  assert.equal(betting.callsToday(), 4);
  const again = await betting.preview({ date: "2026-11-21" });
  assert.equal(again.cached, true);
  assert.equal(betting.callsToday(), 4);
});

test("the daily budget stops requests instead of failing silently", async () => {
  const env = { RAPIDAPI_KEY: "test-key", BETTING_DAILY_CALLS: "10" };
  const db = openSpectraDb(":memory:");
  db.prepare("INSERT OR REPLACE INTO betting_calls(day, calls) VALUES (?, 10)").run(
    new Date().toISOString().slice(0, 10),
  );
  const betting = createBetting({ env, db, fetchImpl: fakeFetch({}) });
  const result = await betting.execute("betting_analyse", { match: "Arsenal" });
  assert.equal(result.ok, false);
  assert.equal(result.code, "QUOTA");
});

test("a logged bet is stored in units, settles, and rolls up", () => {
  const db = openSpectraDb(":memory:");
  const betting = createBetting({ env: {}, db });
  const first = betting.addBet({ selection: "Over 2.5 goals", odds: 1.9, units: 2, stakeNaira: 1000, home: "Arsenal", away: "Chelsea" });
  assert.equal(first.ok, true);
  const second = betting.addBet({ selection: "Arsenal to win", odds: 2.4, units: 1 });
  assert.equal(second.ok, true);
  betting.settleBet({ id: first.id, result: "won" });
  betting.settleBet({ id: second.id, result: "lost" });
  const stats = summariseBets(db.prepare(`SELECT ${BET_COLUMNS} FROM bets`).all());
  assert.equal(stats.total, 2);
  assert.equal(stats.won, 1);
  assert.equal(stats.lost, 1);
  assert.ok(Math.abs(stats.profitUnits - (1.8 - 1)) < 1e-9);
  assert.equal(stats.profitNaira, 900);
  const list = betting.listBets({});
  assert.equal(list.items.length, 2);
  assert.match(betting.formatLog(list), /1W 1L/);
});

test("a slip keeps its legs in a price band instead of paying 264", () => {
  const pick = (fixtureKey, price, probability, edge) => ({ fixtureKey, price, probability, edge, selection: fixtureKey });
  const slip = buildSlip([
    pick("a", 13, 0.17, 1.2),
    pick("b", 1.9, 0.56, 0.06),
    pick("c", 2.1, 0.5, 0.05),
    pick("d", 1.8, 0.55, 0.04),
  ]);
  assert.ok(slip);
  assert.ok(slip.legs.every((leg) => leg.price <= 5));
  assert.ok(slip.odds <= 25);
  assert.ok(slip.legs.length >= 2);
});

test("an away handicap is priced on the away line, not its complement", () => {
  const markets = scoreMarkets(scoreGrid(0.8, 1.7));
  // Away -1 lands exactly where home +1 loses, which is the only way the two agree.
  assert.ok(Math.abs(markets.awayHandicaps["-1"].win - markets.handicaps["1"].lose) < 1e-12);
  // The old code read away -1 as the complement of home -1, which for an away favourite
  // claimed more than ninety per cent. The away line itself is nowhere near that.
  assert.ok(markets.awayHandicaps["-1"].fair < 0.5);
  assert.ok(1 - markets.handicaps["-1"].fair > 0.7);
  const books = [
    {
      name: "Bet365",
      markets: [
        {
          name: "Asian Handicap",
          selections: [
            { label: "Away -1", price: 6 },
            { label: "Home +1", price: 1.4 },
          ],
        },
      ],
    },
  ];
  const picks = buildPicks({ homeName: "Newcastle", awayName: "Arsenal", markets, books });
  const away = picks.find((pick) => pick.selection === "Arsenal -1");
  assert.ok(away, "the away pick is still offered when the price is big enough");
  // A team winning away by two is not a near-certainty, which is what the old
  // complement-based probability claimed.
  assert.ok(away.probability < 0.5);
  assert.ok(Math.abs(away.probability - markets.awayHandicaps["-1"].fair) < 1e-12);
});

test("a bet without a sensible price is refused", () => {
  const db = openSpectraDb(":memory:");
  const betting = createBetting({ env: {}, db });
  assert.equal(betting.addBet({ selection: "Arsenal", odds: 0.8 }).ok, false);
  assert.equal(betting.addBet({ selection: "", odds: 2 }).ok, false);
});

/* ------------------------------------------- the five-dollar feed, no signup --- */

const fdFixture = (overrides = {}) => ({
  id: 1001,
  league: { id: 4160026622, name: "England Premier League" },
  teams: { home: { id: 3103334772, name: "Man City" }, away: { id: 248206832, name: "Fulham" } },
  kickoff_utc: "2026-11-21T15:00:00+00:00",
  kickoff_ts: 1795282800,
  status: "scheduled",
  status_code: null,
  goals: { home: null, away: null, half_home: null, half_away: null },
  corners: null,
  cards: null,
  ...overrides,
});

const fdTable = (rows) => ({ success: 1, data: { league_id: 4160026622, type: "total", table: rows } });

const fdOddsPayload = () => ({
  success: 1,
  data: {
    fixture_id: 1001,
    bookmakers: [
      {
        name: "Bet 365",
        slug: "bet365",
        odds: {
          "1x2": { opening: { home: 2.4, draw: 3.5, away: 3.1 }, closing: { home: 2.5, draw: 3.4, away: 3.0 }, inplay: null },
          goal_line: { opening: { line: 2.5, over: 1.9, under: 1.9 }, closing: { line: 2.5, over: 1.9, under: 1.9 }, inplay: null },
          goal_line_fixed: [
            { line: 1.5, opening: { over: 1.3, under: 3.6 }, closing: { over: 1.3, under: 3.6 }, inplay: null },
            { line: 2.5, opening: { over: 1.9, under: 1.9 }, closing: { over: 1.9, under: 1.9 }, inplay: null },
          ],
          btts: { opening: { yes: 1.8, no: 2.0 }, closing: { yes: 1.8, no: 2.0 }, inplay: null },
          corner_line: { opening: { line: 10.5, over: 1.95, under: 1.85 }, closing: { line: 10.5, over: 1.95, under: 1.85 }, inplay: null },
          card_line: { opening: { line: 3.5, over: 1.9, under: 1.9 }, closing: { line: 3.5, over: 1.9, under: 1.9 }, inplay: null },
          asian_handicap: { opening: { line: 0.75, home: 1.95, away: 1.85 }, closing: { line: 0.75, home: 1.95, away: 1.85 }, inplay: null },
        },
      },
    ],
  },
});

const fdRoutes = () => ({
  "fixtures/1001/odds": { body: fdOddsPayload() },
  "fixtures?start_time=": { body: { success: 1, data: [fdFixture()] } },
  "type=card": {
    body: { success: 1, data: { type: "card", table: [{ team: { id: 3103334772, name: "Man City" }, played: 11, yellow: 18, red: 1 }] } },
  },
  "type=total": {
    body: fdTable([
      { team: { id: 3103334772, name: "Man City" }, played: 11, goals_for: 22, goals_against: 14 },
      { team: { id: 248206832, name: "Fulham" }, played: 11, goals_for: 12, goals_against: 18 },
    ]),
  },
});

test("the five-dollar key alone is enough to price a card", async () => {
  const db = openSpectraDb(":memory:");
  const betting = createBetting({
    env: { FIVE_DOLLAR_FOOTBALL_KEY: "fb_test", BETTING_DAILY_CALLS: "40" },
    db,
    fetchImpl: fakeFetch(fdRoutes()),
    now: () => Date.parse("2026-11-21T06:00:00Z"),
    timezone: "Africa/Lagos",
  });
  assert.equal(betting.enabled, true);
  assert.equal(betting.source, "five-dollar");
  assert.equal(betting.has.fiveDollar, true);
  assert.ok(betting.toolDefinitions.some((tool) => tool.function.name === "betting_preview"));

  const card = await betting.preview({ date: "2026-11-21" });
  assert.equal(card.ok, true);
  assert.equal(card.fixtures.length, 1);
  assert.equal(card.fixtures[0].home, "Man City");
  assert.ok(card.fixtures[0].homeXg > 1 && card.fixtures[0].awayXg > 0.5);
  assert.ok(card.fixtures[0].picks.length > 0);
  // The free plan only carries five divisions, and the card says so rather than guessing.
  assert.match(card.message, /five leagues/);
});

test("five-dollar odds become picks the model can argue with", async () => {
  const betting = createBetting({
    env: { FIVE_DOLLAR_FOOTBALL_KEY: "fb_test" },
    fetchImpl: fakeFetch(fdRoutes()),
    now: () => Date.parse("2026-11-21T06:00:00Z"),
    timezone: "Africa/Lagos",
  });
  const analysis = await betting.analyse({ match: "Man City" });
  assert.equal(analysis.ok, true);
  assert.equal(analysis.books, 1);
  assert.ok(analysis.picks.length > 0);
  const markets = new Set(analysis.picks.map((pick) => pick.market));
  assert.ok(markets.has("1x2"));
  assert.ok(analysis.picks.every((pick) => pick.price > 1 && pick.edge >= 0.03));
});

test("a table the plan refuses leaves the model at the league baseline", async () => {
  const betting = createBetting({
    env: { FIVE_DOLLAR_FOOTBALL_KEY: "fb_test" },
    fetchImpl: fakeFetch({
      "standings?league": { status: 403, body: { success: 0, error: { code: "insufficient_plan", message: "Pro plan required." } } },
      ...fdRoutes(),
    }),
    now: () => Date.parse("2026-11-21T06:00:00Z"),
    timezone: "Africa/Lagos",
  });
  // A refused table is a missing season, not a crash: the model falls back to the baseline
  // rather than inventing a record for a team it could not read.
  const analysis = await betting.analyse({ match: "Man City" });
  assert.equal(analysis.ok, true);
  assert.ok(Math.abs(analysis.model.homeXg - 1.45) < 1e-9);
  assert.ok(Math.abs(analysis.model.awayXg - 1.15) < 1e-9);
  // No card records means no card market: a floor total would argue for a near-certainty.
  assert.ok(!analysis.picks.some((pick) => pick.market === "cards"));
});

test("results and fixtures are plain match lists, by team and by day", async () => {
  const env = { RAPIDAPI_KEY: "test-key", BETTING_DAILY_CALLS: "40" };
  const db = openSpectraDb(":memory:");
  const fixture = (id, status, home, away, goals) => ({
    fixture: { id, date: "2026-11-29T15:00:00+00:00", status: { short: status, elapsed: 90 } },
    league: { id: 39, name: "Premier League", season: 2026 },
    teams: { home: { id: 1, name: home }, away: { id: 2, name: away } },
    goals: { home: goals[0], away: goals[1] },
  });
  const fetchImpl = fakeFetch({
    "/fixtures?date=2026-11-29": { body: { response: [fixture(1, "FT", "Arsenal", "Chelsea", [2, 1])] } },
    "/fixtures?date=2026-11-30": { body: { response: [fixture(2, "NS", "Liverpool", "Everton", [null, null])] } },
  });
  const betting = createBetting({
    env,
    db,
    fetchImpl,
    now: () => Date.parse("2026-11-30T06:00:00Z"),
    timezone: "Africa/Lagos",
  });

  const results = await betting.execute("football_results", { date: "2026-11-29" });
  assert.equal(results.ok, true);
  assert.match(results.message, /Arsenal 2-1 Chelsea — Premier League/);

  const today = await betting.execute("football_fixtures", { date: "2026-11-30" });
  assert.equal(today.ok, true);
  assert.match(today.message, /Liverpool vs Everton/);
});

test("a team filter that matches nothing returns an empty list, never a guess", async () => {
  const env = { RAPIDAPI_KEY: "test-key", BETTING_DAILY_CALLS: "40" };
  const db = openSpectraDb(":memory:");
  const fetchImpl = fakeFetch({
    "/fixtures?date=": { body: { response: [
      {
        fixture: { id: 9, date: "2026-11-30T15:00:00+00:00", status: { short: "FT", elapsed: 90 } },
        league: { id: 39, name: "Premier League", season: 2026 },
        teams: { home: { id: 1, name: "Arsenal" }, away: { id: 2, name: "Chelsea" } },
        goals: { home: 1, away: 1 },
      },
    ] } },
  });
  const betting = createBetting({
    env,
    db,
    fetchImpl,
    now: () => Date.parse("2026-11-30T06:00:00Z"),
    timezone: "Africa/Lagos",
  });
  const result = await betting.execute("football_results", { team: "Real Madrid", date: "2026-11-30" });
  assert.equal(result.ok, true);
  assert.deepEqual(result.fixtures, []);
  assert.match(result.message, /No finished matches for Real Madrid/);
});
