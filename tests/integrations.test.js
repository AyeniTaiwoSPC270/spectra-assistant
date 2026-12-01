import test from "node:test";
import assert from "node:assert/strict";
import {
  createIntegrations,
  mailSearchCriteria,
  shapeCalendarEvent,
  shapeFixture,
  shapeLiveMatch,
  shapeMatchOdds,
  shapeNowPlaying,
  shapeOcr,
  shapeQuote,
  shapeTableRow,
  shapeTodoistTask,
} from "../lib/spectra/integrations.js";

const ALL_KEYS = {
  GMAIL_USER: "me@example.com",
  GMAIL_APP_PASSWORD: "app-pass",
  GOOGLE_CLIENT_ID: "id",
  GOOGLE_CLIENT_SECRET: "secret",
  GOOGLE_REFRESH_TOKEN: "refresh",
  TODOIST_TOKEN: "todo",
  NOTION_TOKEN: "notion",
  FMP_KEY: "fmp",
  FOOTBALL_DATA_KEY: "football",
  FIVE_DOLLAR_FOOTBALL_KEY: "fb_live_test",
  LASTFM_KEY: "lastfm",
  LASTFM_USER: "listener",
  OCRSPACE_KEY: "ocr",
  UPTIMEROBOT_KEY: "uptime",
  UPTIMEROBOT_MONITOR: "1234",
};

function fakeFetch(routes) {
  const calls = [];
  const impl = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    for (const [match, reply] of Object.entries(routes)) {
      if (String(url).includes(match)) {
        const body = typeof reply === "function" ? reply(String(url), options) : reply;
        return {
          ok: body?.__status ? body.__status < 400 : true,
          status: body?.__status || 200,
          text: async () => JSON.stringify(body),
        };
      }
    }
    return { ok: false, status: 404, text: async () => "{}" };
  };
  impl.calls = calls;
  return impl;
}

test("with no keys the tools do not exist at all", async () => {
  const integrations = createIntegrations({ env: {} });
  assert.equal(integrations.enabled, false);
  assert.deepEqual(integrations.toolDefinitions, []);
  assert.equal(integrations.handles("inbox_unread"), false);
  assert.equal(integrations.handles("stock_quote"), false);
  const result = await integrations.execute("inbox_unread", {});
  assert.equal(result.ok, false);
  assert.equal(result.code, "UNKNOWN_TOOL");
});

test("each service appears only when its own key is present", () => {
  const markets = createIntegrations({ env: { FMP_KEY: "k" } });
  assert.equal(markets.handles("stock_quote"), true);
  assert.equal(markets.handles("inbox_unread"), false);
  assert.equal(markets.handles("now_playing"), false);
  const all = createIntegrations({ env: ALL_KEYS });
  for (const name of ["inbox_recent", "calendar_events", "todo_list", "notion_search", "competition_fixtures", "now_playing", "ocr_read", "uptime_status"])
    assert.equal(all.handles(name), true, name);
  // A time shows its real type, so the model is not told a day count is a string.
  const calendar = all.toolDefinitions.find((tool) => tool.function.name === "calendar_events");
  assert.equal(calendar.function.parameters.properties.days.type, "number");
  assert.deepEqual(calendar.function.parameters.required, undefined);
});

test("a calendar event is flattened whoever made it", () => {
  assert.deepEqual(
    shapeCalendarEvent({
      id: "e1",
      summary: "Dentist",
      location: "Lekki",
      start: { dateTime: "2026-11-24T09:00:00+01:00" },
      end: { dateTime: "2026-11-24T09:30:00+01:00" },
    }),
    { id: "e1", title: "Dentist", start: "2026-11-24T09:00:00+01:00", end: "2026-11-24T09:30:00+01:00", allDay: false, location: "Lekki" },
  );
  const allDay = shapeCalendarEvent({ id: "e2", summary: "Birthday", start: { date: "2026-11-25" }, end: { date: "2026-11-26" } });
  assert.equal(allDay.allDay, true);
  assert.equal(allDay.start, "2026-11-25");
});

test("a quote is read from whichever provider answered", () => {
  const av = shapeQuote({
    symbol: "aapl",
    alphaVantage: { "Global Quote": { "01. symbol": "AAPL", "05. price": "189.10", "09. change": "-1.20", "10. change percent": "-0.63%" } },
  });
  assert.deepEqual(av, { symbol: "AAPL", price: "189.10", change: "-1.20", changePercent: "-0.63%", source: "alphavantage" });
  const fmp = shapeQuote({ symbol: "tsla", fmp: [{ symbol: "TSLA", price: 245.5, change: 3.1, changePercentage: 1.28 }] });
  assert.equal(fmp.price, "245.5");
  assert.equal(fmp.changePercent, "1.28%");
  assert.equal(shapeQuote({ symbol: "x", alphaVantage: { Note: "quota" } }), null);
});

test("tasks, fixtures, tables, music and OCR all come back in one shape", () => {
  assert.deepEqual(shapeTodoistTask({ id: 7, content: "Pay rent", due: { string: "every month" }, priority: 3 }), {
    id: "7",
    content: "Pay rent",
    due: "every month",
    project: "",
    priority: 3,
  });
  assert.deepEqual(shapeFixture({ competition: { name: "PL" }, homeTeam: { name: "Arsenal" }, awayTeam: { name: "Chelsea" }, utcDate: "2026-11-22T15:00:00Z", status: "FINISHED", score: { fullTime: { home: 2, away: 1 } } }), {
    competition: "PL",
    home: "Arsenal",
    away: "Chelsea",
    utcDate: "2026-11-22T15:00:00Z",
    status: "FINISHED",
    score: "2-1",
  });
  assert.deepEqual(shapeTableRow({ position: 1, team: { name: "Arsenal" }, playedGames: 12, points: 30, goalDifference: 15 }), {
    position: 1,
    team: "Arsenal",
    played: 12,
    points: 30,
    goalDifference: 15,
  });
  assert.deepEqual(shapeNowPlaying({ recenttracks: { track: [{ artist: { "#text": "Burna Boy" }, name: "City Boys", album: { "#text": "I Told Them" }, "@attr": { nowplaying: "true" } }] } }), {
    artist: "Burna Boy",
    track: "City Boys",
    album: "I Told Them",
    nowPlaying: true,
    playedAt: "",
  });
  assert.equal(shapeNowPlaying({}), null);
  assert.deepEqual(shapeOcr({ ParsedResults: [{ ParsedText: "HELLO" }] }), { ok: true, text: "HELLO", reason: "" });
  assert.equal(shapeOcr({ IsErroredOnProcessing: true, ErrorMessage: ["no text"] }).ok, false);
});

test("mail search keeps the words he used and asks three fields at once", () => {
  assert.deepEqual(mailSearchCriteria("  invoice  "), { or: [{ subject: "invoice" }, { from: "invoice" }, { body: "invoice" }] });
  assert.equal(mailSearchCriteria("   "), null);
});

test("the calendar reads a token and then the events, and never writes", async () => {
  const fetchImpl = fakeFetch({
    "oauth2.googleapis.com/token": { access_token: "ya29", expires_in: 3600 },
    "calendar/v3": {
      items: [{ id: "e1", summary: "Standup", start: { dateTime: "2026-11-24T09:00:00Z" }, end: { dateTime: "2026-11-24T09:15:00Z" } }],
    },
  });
  const integrations = createIntegrations({ env: ALL_KEYS, fetchImpl, now: () => Date.parse("2026-11-23T00:00:00Z") });
  const result = await integrations.execute("calendar_events", { days: 3 });
  assert.equal(result.ok, true);
  assert.equal(result.events.length, 1);
  assert.match(result.message, /Standup/);
  assert.equal(fetchImpl.calls.length, 2);
  assert.equal(fetchImpl.calls[1].options.method || "GET", "GET");
  assert.match(fetchImpl.calls[1].url, /timeMin=2026-11-23/);
});

test("a market tool says it is out of quota instead of inventing a price", async () => {
  const fetchImpl = fakeFetch({ "alphavantage.co": { Information: "daily rate limit" } });
  const integrations = createIntegrations({ env: { ALPHAVANTAGE_KEY: "av" }, fetchImpl });
  const quote = await integrations.execute("stock_quote", { symbol: "AAPL" });
  assert.equal(quote.ok, false);
  assert.equal(quote.code, "QUOTA");
});

test("adding a task waits for his go-ahead and creates nothing until then", async () => {
  const fetchImpl = fakeFetch({ "api.todoist.com": { id: "99", content: "Buy milk" } });
  let approved = null;
  const shell = {
    requestApproval(request) {
      approved = request;
      return { id: 12 };
    },
    async approve(id) {
      assert.equal(id, 12);
      return approved.run();
    },
  };
  const integrations = createIntegrations({ env: { TODOIST_TOKEN: "t" }, fetchImpl, shell });
  const asked = await integrations.execute("todo_add", { content: "Buy milk" });
  assert.equal(asked.code, "NEEDS_APPROVAL");
  assert.equal(fetchImpl.calls.length, 0, "nothing is written before he agrees");
  const done = await shell.approve(asked.id);
  assert.equal(done.ok, true);
  assert.equal(fetchImpl.calls.length, 1);
  assert.equal(fetchImpl.calls[0].options.method, "POST");
});

test("a live match carries the stats that came with it, and its odds prefer in-play", () => {
  const match = shapeLiveMatch({
    id: 422841891,
    league: { id: 3120672213, name: "Premier League" },
    teams: { home: { name: "Arsenal" }, away: { name: "Chelsea" } },
    status: "in_play",
    status_code: "2h",
    goals: { home: 2, away: 1 },
    corners: { home: 7, away: 3 },
    statistics: {
      possession: { home: 58, away: 42 },
      shots_on_target: { home: 6, away: 3 },
      dangerous_attacks: { home: 54, away: 39 },
    },
  });
  assert.equal(match.phase, "second half");
  assert.equal(match.score, "2-1");
  assert.equal(match.possession, "58-42");
  assert.equal(match.shotsOnTarget, "6-3");
  assert.equal(shapeLiveMatch({ status: "in_play", status_code: "half" }).phase, "half-time");
  assert.equal(shapeLiveMatch({ status: "in_play", status_code: "full" }).phase, "", "a code it does not know is not turned into a clock");
  const odds = shapeMatchOdds({
    data: {
      fixture_id: 422841891,
      bookmakers: [
        {
          name: "Bet 365",
          slug: "bet365",
          odds: {
            "1x2": { opening: { home: 1.53, draw: 3.75, away: 5.0 }, closing: { home: 1.18, draw: 5.5, away: 15.0 }, inplay: null },
            goal_line: { opening: { line: 2.5, over: 1.9, under: 1.9 }, closing: { line: 2.75, over: 1.85, under: 1.95 }, inplay: { line: 3.0, over: 2.05, under: 1.75 } },
            btts: { opening: { yes: 1.8, no: 1.95 }, closing: null, inplay: null },
          },
        },
      ],
    },
  });
  assert.equal(odds.bookmaker, "Bet 365");
  assert.equal(odds.oneXtwo.phase, "closing", "a market with no in-play price quotes its closing one");
  assert.equal(odds.goalLine.phase, "in-play");
  assert.equal(odds.goalLine.line, 3.0);
  assert.equal(odds.cornerLine, null);
});

test("the live list asks for stats and can be narrowed to one competition", async () => {
  const fetchImpl = fakeFetch({
    "fixtures?status=live": {
      data: [
        { id: 1, league: { name: "Premier League" }, teams: { home: { name: "Arsenal" }, away: { name: "Chelsea" } }, status_code: "2h", goals: { home: 2, away: 1 }, corners: { home: 7, away: 3 }, statistics: { possession: { home: 58, away: 42 } } },
        { id: 2, league: { name: "La Liga" }, teams: { home: { name: "Real Madrid" }, away: { name: "Sevilla" } }, status_code: "1h", goals: { home: 0, away: 0 } },
      ],
    },
  });
  const integrations = createIntegrations({ env: { FIVE_DOLLAR_FOOTBALL_KEY: "fb_live_test" }, fetchImpl });
  const result = await integrations.execute("football_live", { league: "premier" });
  assert.equal(result.ok, true);
  assert.equal(result.matches.length, 1);
  assert.match(result.message, /Arsenal 2-1 Chelsea, second half/);
  assert.match(result.message, /possession 58-42/);
  assert.match(fetchImpl.calls[0].url, /status=live/);
  assert.match(fetchImpl.calls[0].url, /include=stats/);
  assert.equal(fetchImpl.calls[0].options.headers.authorization, "Bearer fb_live_test");
});

test("an empty live feed is answered from the competition feed instead of 'nothing is playing'", async () => {
  const fetchImpl = fakeFetch({
    // The live feed really does drop a match mid-game, which is how he got told a game
    // he was watching was not playing.
    "fixtures?status=live": { data: [], notice: { code: "plan_league_scope" } },
    "api.football-data.org/v4/matches": {
      matches: [
        {
          id: 5,
          status: "IN_PLAY",
          competition: { name: "Premier League" },
          homeTeam: { name: "Man City" },
          awayTeam: { name: "Fulham" },
          score: { fullTime: { home: 0, away: 1 } },
        },
        {
          id: 6,
          status: "FINISHED",
          competition: { name: "Premier League" },
          homeTeam: { name: "Arsenal" },
          awayTeam: { name: "Spurs" },
          score: { fullTime: { home: 2, away: 0 } },
        },
      ],
    },
  });
  const integrations = createIntegrations({ env: ALL_KEYS, fetchImpl });
  const result = await integrations.execute("football_live", {});
  assert.equal(result.ok, true);
  assert.equal(result.source, "competition");
  assert.equal(result.matches.length, 1, "only the match still in play comes back");
  assert.match(result.message, /Man City 0-1 Fulham, in play/);
  assert.match(result.message, /competition feed/);
  assert.doesNotMatch(result.message, /Nothing is in play/);
});

test("odds fall back from the live list to the fixtures around now and quote the in-play price", async () => {
  const fetchImpl = fakeFetch({
    "fixtures?status=live": { data: [] },
    "fixtures?start_time=": {
      data: [
        { id: 8, league: { name: "Premier League" }, teams: { home: { name: "Arsenal" }, away: { name: "Spurs" } }, kickoff_utc: "2026-11-21T05:00:00+00:00", kickoff_ts: 1795246800, status: "finished" },
        { id: 9, league: { name: "Premier League" }, teams: { home: { name: "Arsenal" }, away: { name: "Chelsea" } }, kickoff_utc: "2026-11-21T16:30:00+00:00", kickoff_ts: 1795288200, status: "scheduled" },
      ],
    },
    "/odds": {
      data: {
        fixture_id: 9,
        bookmakers: [
          {
            name: "Bet 365",
            odds: {
              "1x2": { opening: { home: 1.53, draw: 3.75, away: 5.0 }, closing: null, inplay: { home: 1.4, draw: 4.5, away: 8.0 } },
              goal_line: { inplay: { line: 2.5, over: 1.95, under: 1.85 } },
            },
          },
        ],
      },
    },
  });
  const integrations = createIntegrations({ env: { FIVE_DOLLAR_FOOTBALL_KEY: "fb_live_test" }, fetchImpl });
  const result = await integrations.execute("football_odds", { team: "arsenal" });
  assert.equal(result.ok, true);
  assert.equal(result.match.home, "Arsenal");
  assert.equal(result.match.away, "Chelsea", "the match still to come wins over the one that finished");
  assert.equal(result.odds.oneXtwo.phase, "in-play");
  assert.match(result.message, /Arsenal 1\.4/);
  assert.match(result.message, /in-play/);
  assert.match(fetchImpl.calls[2].url, /fixtures\/9\/odds/);
});

test("an exhausted football quota is said plainly, not guessed around", async () => {
  const fetchImpl = fakeFetch({ "fixtures?status=live": { __status: 429, error: { code: "rate_limited" } } });
  const integrations = createIntegrations({ env: { FIVE_DOLLAR_FOOTBALL_KEY: "fb_live_test" }, fetchImpl });
  const result = await integrations.execute("football_live", {});
  assert.equal(result.ok, false);
  assert.equal(result.code, "QUOTA");
});

test("a bad argument is refused without touching the network", async () => {
  const fetchImpl = fakeFetch({});
  const integrations = createIntegrations({ env: ALL_KEYS, fetchImpl });
  const result = await integrations.execute("stock_quote", { symbol: "" });
  assert.equal(result.ok, false);
  assert.equal(result.code, "BAD_ARGS");
  assert.equal(fetchImpl.calls.length, 0);
});

test("a failing service is a plain code, never a stack trace", async () => {
  const fetchImpl = async () => {
    throw new Error("getaddrinfo ENOTFOUND api.football-data.org");
  };
  const integrations = createIntegrations({ env: { FOOTBALL_DATA_KEY: "f" }, fetchImpl });
  const result = await integrations.execute("football_table", { competition: "PL" });
  assert.equal(result.ok, false);
  assert.equal(result.code, "INTEGRATION_FAILED");
  assert.match(result.message, /ENOTFOUND/);
});
