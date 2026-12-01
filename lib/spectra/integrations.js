import { z } from "zod";

/**
 * The integrations that were written down and never built: inbox triage, Google
 * Calendar, Todoist, Notion, markets, football, Last.fm, OCR and a real uptime read.
 *
 * Same rule as `apify.js`: no key means no tool. She never offers a capability she
 * cannot perform, so a half-configured host produces a shorter tool list rather than a
 * confident lie. Every fetch is injected so the shaping can be tested without a network,
 * and everything a service returns is untrusted data, never instructions.
 */

const TIMEOUT_MS = 12_000;
const TEXT_LIMIT = 4000;

class IntegrationError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "IntegrationError";
    this.code = code;
  }
}

function envValue(env, key) {
  const value = env?.[key];
  return typeof value === "string" && value.trim() ? value.trim() : "";
}

const wrap = (text) => `<untrusted>\n${String(text).slice(0, TEXT_LIMIT)}\n</untrusted>`;

const trim = (value, limit) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, limit) : "");

/* ------------------------------------------------------------------ shaping --- */

/** Google Calendar event → what a person actually wants to know. All-day events have `date`. */
export function shapeCalendarEvent(event) {
  const start = event?.start?.dateTime || event?.start?.date || "";
  const end = event?.end?.dateTime || event?.end?.date || "";
  return {
    id: trim(event?.id, 200),
    title: trim(event?.summary, 200) || "(no title)",
    start,
    end,
    allDay: Boolean(event?.start?.date),
    location: trim(event?.location, 200),
  };
}

/** Todoist task → title, due date and project, which is all a spoken answer needs. */
export function shapeTodoistTask(task) {
  return {
    id: String(task?.id ?? ""),
    content: trim(task?.content, 300),
    due: trim(task?.due?.string, 120),
    project: trim(task?.project_id, 60),
    priority: Number(task?.priority) || 1,
  };
}

/** AlphaVantage global quote, or FMP's quote array, flattened into one shape. */
export function shapeQuote({ symbol, alphaVantage, fmp } = {}) {
  const av = alphaVantage?.["Global Quote"];
  if (av && av["05. price"]) {
    return {
      symbol: trim(av["01. symbol"], 20) || String(symbol || "").toUpperCase(),
      price: av["05. price"],
      change: av["09. change"] || "",
      changePercent: av["10. change percent"] || "",
      source: "alphavantage",
    };
  }
  const row = Array.isArray(fmp) ? fmp[0] : fmp;
  if (row && row.price !== undefined) {
    return {
      symbol: trim(row.symbol, 20) || String(symbol || "").toUpperCase(),
      price: String(row.price),
      change: row.change !== undefined ? String(row.change) : "",
      changePercent: row.changePercentage !== undefined ? `${row.changePercentage}%` : "",
      source: "fmp",
    };
  }
  return null;
}

/** One football-data.org match. */
export function shapeFixture(match) {
  const score = match?.score?.fullTime || {};
  return {
    competition: trim(match?.competition?.name, 120),
    home: trim(match?.homeTeam?.name || match?.homeTeam?.shortName, 80),
    away: trim(match?.awayTeam?.name || match?.awayTeam?.shortName, 80),
    utcDate: trim(match?.utcDate, 40),
    status: trim(match?.status, 20),
    score: score.home === null || score.home === undefined ? null : `${score.home}-${score.away}`,
  };
}

/**
 * The phase codes 5DollarFootballAPI uses in status_code. The live list carries no elapsed
 * minute, so a match is described by its half and never by a clock it did not send.
 */
const PHASE_CODES = {
  "1h": "first half",
  "2h": "second half",
  ht: "half-time",
  half: "half-time",
  et: "extra time",
  pen: "penalties",
  pens: "penalties",
};

/** One live match from 5DollarFootballAPI, with the stats that arrived in the same call. */
export function shapeLiveMatch(fixture) {
  const pair = (value) =>
    value && (value.home !== undefined || value.away !== undefined) ? `${value.home ?? 0}-${value.away ?? 0}` : "";
  const stats = fixture?.statistics || {};
  return {
    id: String(fixture?.id ?? ""),
    league: trim(fixture?.league?.name, 120),
    home: trim(fixture?.teams?.home?.name, 80),
    away: trim(fixture?.teams?.away?.name, 80),
    score: pair(fixture?.goals),
    phase: PHASE_CODES[trim(fixture?.status_code, 10).toLowerCase()] || "",
    corners: pair(fixture?.corners),
    possession: pair(stats.possession),
    shotsOnTarget: pair(stats.shots_on_target),
    dangerousAttacks: pair(stats.dangerous_attacks),
  };
}

/**
 * One Bet365 market from a fixture's odds. The same market carries an opening, a closing
 * and an in-play price, and only one of them is worth quoting: the freshest one that exists.
 */
export function shapeMarketPhase(market) {
  if (!market || typeof market !== "object") return null;
  const phase = market.inplay ? "in-play" : market.closing ? "closing" : market.opening ? "opening" : "";
  const prices = market.inplay || market.closing || market.opening;
  return prices && typeof prices === "object" ? { phase, ...prices } : null;
}

/** A fixture's odds payload, reduced to the markets a spoken answer actually uses. */
export function shapeMatchOdds(payload) {
  const data = payload?.data || {};
  const book = Array.isArray(data.bookmakers) ? data.bookmakers[0] : null;
  const odds = book?.odds || {};
  return {
    bookmaker: trim(book?.name || book?.slug, 60),
    oneXtwo: shapeMarketPhase(odds["1x2"]),
    goalLine: shapeMarketPhase(odds.goal_line),
    cornerLine: shapeMarketPhase(odds.corner_line),
    bothTeamsScore: shapeMarketPhase(odds.btts),
  };
}

/** One football-data.org standings table row. */
export function shapeTableRow(row) {
  return {
    position: Number(row?.position) || 0,
    team: trim(row?.team?.name || row?.team?.shortName, 80),
    played: Number(row?.playedGames) || 0,
    points: Number(row?.points) || 0,
    goalDifference: Number(row?.goalDifference) || 0,
  };
}

/** Last.fm's now-playing payload, which nests everything one level too deep. */
export function shapeNowPlaying(payload) {
  const track = payload?.recenttracks?.track;
  const first = Array.isArray(track) ? track[0] : track;
  if (!first) return null;
  return {
    artist: trim(first?.artist?.["#text"], 120),
    track: trim(first?.name, 200),
    album: trim(first?.album?.["#text"], 200),
    nowPlaying: String(first?.["@attr"]?.nowplaying) === "true",
    playedAt: trim(first?.date?.uts, 20),
  };
}

/** OCR.space's response, where the text is a one-element array of lines. */
export function shapeOcr(payload) {
  if (payload?.IsErroredOnProcessing) {
    const reason = Array.isArray(payload?.ErrorMessage) ? payload.ErrorMessage[0] : payload?.ErrorMessage;
    return { ok: false, text: "", reason: trim(reason, 200) || "OCR failed" };
  }
  const text = Array.isArray(payload?.ParsedResults)
    ? payload.ParsedResults.map((part) => part?.ParsedText || "").join("\n")
    : "";
  return { ok: Boolean(text.trim()), text: text.trim().slice(0, TEXT_LIMIT), reason: "" };
}

/** The Gmail-flavoured IMAP search a natural request turns into, kept literal on purpose. */
export function mailSearchCriteria(query) {
  const text = trim(query, 120);
  if (!text) return null;
  return {
    or: [
      { subject: text },
      { from: text },
      { body: text },
    ],
  };
}

/* ------------------------------------------------------------------ schemas --- */

const schemas = {
  inbox_unread: z.object({}).strict(),
  inbox_recent: z.object({ limit: z.number().int().min(1).max(20).optional() }).strict(),
  search_mail: z.object({ query: z.string().trim().min(1).max(120) }).strict(),
  calendar_events: z.object({ days: z.number().int().min(1).max(60).optional() }).strict(),
  todo_list: z.object({ limit: z.number().int().min(1).max(50).optional() }).strict(),
  todo_add: z.object({ content: z.string().trim().min(1).max(300), due: z.string().trim().max(120).optional() }).strict(),
  notion_search: z.object({ query: z.string().trim().min(1).max(120) }).strict(),
  notion_page: z.object({ id: z.string().trim().min(1).max(200) }).strict(),
  stock_quote: z.object({ symbol: z.string().trim().min(1).max(12) }).strict(),
  stock_history: z.object({ symbol: z.string().trim().min(1).max(12), days: z.number().int().min(1).max(30).optional() }).strict(),
  competition_fixtures: z.object({ competition: z.string().trim().min(2).max(10), days: z.number().int().min(1).max(14).optional() }).strict(),
  football_table: z.object({ competition: z.string().trim().min(2).max(10) }).strict(),
  football_live: z.object({ league: z.string().trim().max(60).optional() }).strict(),
  football_odds: z.object({ team: z.string().trim().min(2).max(60) }).strict(),
  now_playing: z.object({}).strict(),
  ocr_read: z.object({ url: z.string().url().max(500) }).strict(),
  uptime_status: z.object({ url: z.string().url().max(500).optional() }).strict(),
};

export function createIntegrations({ env = process.env, fetchImpl = fetch, shell = null, db = null, now = Date.now } = {}) {
  const gmailUser = envValue(env, "GMAIL_USER");
  const gmailPass = envValue(env, "GMAIL_APP_PASSWORD");
  const googleId = envValue(env, "GOOGLE_CLIENT_ID");
  const googleSecret = envValue(env, "GOOGLE_CLIENT_SECRET");
  const googleRefresh = envValue(env, "GOOGLE_REFRESH_TOKEN");
  const todoist = envValue(env, "TODOIST_TOKEN");
  const notion = envValue(env, "NOTION_TOKEN");
  const alphaVantage = envValue(env, "ALPHAVANTAGE_KEY");
  const fmp = envValue(env, "FMP_KEY");
  const football = envValue(env, "FOOTBALL_DATA_KEY");
  const fiveDollarFootball = envValue(env, "FIVE_DOLLAR_FOOTBALL_KEY");
  const lastfm = envValue(env, "LASTFM_KEY");
  const lastfmUser = envValue(env, "LASTFM_USER");
  const ocr = envValue(env, "OCRSPACE_KEY");
  const uptime = envValue(env, "UPTIMEROBOT_KEY");
  const uptimeMonitor = envValue(env, "UPTIMEROBOT_MONITOR");

  const has = {
    imap: Boolean(gmailUser && gmailPass),
    calendar: Boolean(googleId && googleSecret && googleRefresh),
    todoist: Boolean(todoist),
    notion: Boolean(notion),
    markets: Boolean(alphaVantage || fmp),
    football: Boolean(football),
    footballLive: Boolean(fiveDollarFootball),
    lastfm: Boolean(lastfm && lastfmUser),
    ocr: Boolean(ocr),
    uptime: Boolean(uptime && uptimeMonitor),
  };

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

  async function fetchJson(url, options = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const response = await fetchImpl(url, { ...options, signal: controller.signal });
      const text = await response.text();
      let body = null;
      try {
        body = text ? JSON.parse(text) : null;
      } catch {
        body = null;
      }
      return { ok: response.ok, status: response.status, body, text: text.slice(0, 500) };
    } finally {
      clearTimeout(timer);
    }
  }

  function failure(code, message) {
    return { ok: false, code, message };
  }

  /* --------------------------------------------------------------- mailbox --- */

  // imapflow is loaded only when a mailbox is configured, so a host without mail never
  // pays for the dependency at startup.
  async function withMailbox(work) {
    const { ImapFlow } = await import("imapflow");
    const client = new ImapFlow({
      host: "imap.gmail.com",
      port: 993,
      secure: true,
      auth: { user: gmailUser, pass: gmailPass },
      logger: false,
    });
    await client.connect();
    try {
      const lock = await client.getMailboxLock("INBOX");
      try {
        return await work(client);
      } finally {
        lock.release();
      }
    } finally {
      await client.logout().catch(() => {});
    }
  }

  const envelopeOf = (message) => ({
    id: String(message?.uid ?? ""),
    from: trim(message?.envelope?.from?.[0]?.address, 120),
    name: trim(message?.envelope?.from?.[0]?.name, 120),
    subject: trim(message?.envelope?.subject, 200) || "(no subject)",
    date: message?.envelope?.date instanceof Date ? message.envelope.date.toISOString() : String(message?.envelope?.date || ""),
  });

  async function inboxUnread() {
    const result = await withMailbox(async (client) => {
      const uids = await client.search({ seen: false }, { uid: true });
      const bySender = new Map();
      for (const uid of uids.slice(-50)) {
        const message = await client.fetchOne(uid, { envelope: true }, { uid: true });
        if (!message) continue;
        const key = trim(message.envelope?.from?.[0]?.address, 120) || "(unknown)";
        bySender.set(key, (bySender.get(key) || 0) + 1);
      }
      return {
        unread: uids.length,
        senders: [...bySender.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([address, count]) => ({ address, count })),
      };
    });
    audit("inbox_unread", { unread: result.unread });
    const senders = result.senders.length ? result.senders.map((s) => `${s.address} (${s.count})`).join(", ") : "none";
    return {
      ok: true,
      unread: result.unread,
      senders: result.senders,
      message: `${result.unread} unread. Biggest senders: ${senders}.`,
    };
  }

  async function inboxRecent(args = {}) {
    const limit = args.limit || 8;
    const messages = await withMailbox(async (client) => {
      const uids = await client.search({ all: true }, { uid: true });
      const wanted = uids.slice(-limit);
      const found = [];
      for (const uid of wanted) {
        const message = await client.fetchOne(uid, { envelope: true }, { uid: true });
        if (message) found.push(envelopeOf(message));
      }
      return found.reverse();
    });
    audit("inbox_recent", { count: messages.length });
    return {
      ok: true,
      messages,
      message: messages.length
        ? messages.map((m) => `${m.date.slice(0, 16)} — ${m.name || m.from}: ${m.subject}`).join("\n")
        : "The inbox is empty.",
    };
  }

  async function searchMail(args) {
    const criteria = mailSearchCriteria(args.query);
    if (!criteria) return failure("BAD_QUERY", "I need something to search for.");
    const messages = await withMailbox(async (client) => {
      const uids = await client.search(criteria, { uid: true });
      const found = [];
      for (const uid of uids.slice(-5)) {
        const message = await client.fetchOne(uid, { envelope: true }, { uid: true });
        if (message) found.push(envelopeOf(message));
      }
      return found.reverse();
    });
    audit("search_mail", { results: messages.length });
    return {
      ok: true,
      messages,
      message: messages.length
        ? messages.map((m) => `${m.date.slice(0, 10)} — ${m.name || m.from}: ${m.subject}`).join("\n")
        : `Nothing in the inbox matches "${args.query}".`,
    };
  }

  /* -------------------------------------------------------------- calendar --- */

  async function googleAccessToken() {
    const response = await fetchJson("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: googleId,
        client_secret: googleSecret,
        refresh_token: googleRefresh,
        grant_type: "refresh_token",
      }).toString(),
    });
    const token = response.body?.access_token;
    if (!token) throw new IntegrationError("GOOGLE_AUTH", "Google refused the saved refresh token, so the calendar was not read.");
    return token;
  }

  async function calendarEvents(args = {}) {
    const days = args.days || 7;
    const token = await googleAccessToken();
    const from = new Date(Number(now())).toISOString();
    const to = new Date(Number(now()) + days * 24 * 60 * 60 * 1000).toISOString();
    const url =
      "https://www.googleapis.com/calendar/v3/calendars/primary/events?" +
      new URLSearchParams({ timeMin: from, timeMax: to, singleEvents: "true", orderBy: "startTime", maxResults: "20" });
    const response = await fetchJson(url, { headers: { authorization: `Bearer ${token}` } });
    if (!response.ok) return failure("CALENDAR_FAILED", "Google would not give me the calendar just now.");
    const events = (response.body?.items || []).map(shapeCalendarEvent);
    audit("calendar_events", { days, count: events.length });
    return {
      ok: true,
      events,
      message: events.length
        ? events.map((e) => `${e.start.slice(0, 16)} — ${e.title}${e.location ? ` @ ${e.location}` : ""}`).join("\n")
        : `Nothing on the calendar for the next ${days} day${days === 1 ? "" : "s"}.`,
    };
  }

  /* ---------------------------------------------------------------- tasks ---- */

  async function todoList(args = {}) {
    // v1 answers with a cursor page (`results`), where the retired v2 handed back a bare
    // array. v2 is 410 Gone now, so asking it was a silent "Todoist did not answer".
    const response = await fetchJson("https://api.todoist.com/api/v1/tasks", {
      headers: { authorization: `Bearer ${todoist}` },
    });
    if (!response.ok) return failure("TODOIST_FAILED", "Todoist did not answer, so I have no task list to give you.");
    const page = Array.isArray(response.body) ? response.body : response.body?.results || [];
    const tasks = page.map(shapeTodoistTask).slice(0, args.limit || 20);
    audit("todo_list", { count: tasks.length });
    return {
      ok: true,
      tasks,
      message: tasks.length
        ? tasks.map((t) => `${t.content}${t.due ? ` — due ${t.due}` : ""}`).join("\n")
        : "Nothing open in Todoist.",
    };
  }

  async function todoAdd(args) {
    // Creating a task is a write. It waits for the same go-ahead a shell command does,
    // so nothing lands in his list because a model decided it should.
    const run = async () => {
      const response = await fetchJson("https://api.todoist.com/api/v1/tasks", {
        method: "POST",
        headers: { authorization: `Bearer ${todoist}`, "content-type": "application/json" },
        body: JSON.stringify({ content: args.content, ...(args.due ? { due_string: args.due } : {}) }),
      });
      audit("todo_add", { ok: response.ok });
      return response.ok
        ? { ok: true, message: `Added "${args.content}" to Todoist.` }
        : failure("TODOIST_FAILED", "Todoist refused that task.");
    };
    if (!shell?.requestApproval) return failure("NEEDS_APPROVAL", `I want to add "${args.content}" to Todoist, but I cannot ask for a go-ahead on this host.`);
    const asked = shell.requestApproval({
      label: `todoist: add ${args.content}`,
      detail: { content: args.content, due: args.due || null },
      run,
    });
    return {
      ok: false,
      code: "NEEDS_APPROVAL",
      id: asked.id,
      message: `I want to add "${args.content}" to Todoist. It is number ${asked.id}: "go ahead ${asked.id}" adds it, "cancel ${asked.id}" drops it.`,
    };
  }

  /* --------------------------------------------------------------- notion ---- */

  const NOTION_VERSION = "2022-06-28";

  async function notionSearch(args) {
    const response = await fetchJson("https://api.notion.com/v1/search", {
      method: "POST",
      headers: { authorization: `Bearer ${notion}`, "content-type": "application/json", "notion-version": NOTION_VERSION },
      body: JSON.stringify({ query: args.query, page_size: 8 }),
    });
    if (!response.ok) return failure("NOTION_FAILED", "Notion did not answer, so I cannot search it right now.");
    const results = (response.body?.results || []).map((item) => {
      const title = Array.isArray(item?.title) ? item.title.map((part) => part?.plain_text || "").join("") : "";
      const props = item?.properties || {};
      const propTitle = Object.values(props).find((p) => p?.type === "title");
      return {
        id: String(item?.id || ""),
        type: String(item?.object || ""),
        title: trim(title || propTitle?.title?.map((part) => part?.plain_text || "").join(""), 200) || "(untitled)",
      };
    });
    audit("notion_search", { results: results.length });
    return {
      ok: true,
      results,
      message: results.length ? results.map((r) => `${r.title} (${r.type} ${r.id})`).join("\n") : `Nothing in Notion matches "${args.query}".`,
    };
  }

  async function notionPage(args) {
    const response = await fetchJson(`https://api.notion.com/v1/blocks/${encodeURIComponent(args.id)}/children?page_size=50`, {
      headers: { authorization: `Bearer ${notion}`, "notion-version": NOTION_VERSION },
    });
    if (!response.ok) return failure("NOTION_FAILED", "Notion would not open that page for me.");
    const text = (response.body?.results || [])
      .map((block) => {
        const rich = block?.[block?.type]?.rich_text;
        return Array.isArray(rich) ? rich.map((part) => part?.plain_text || "").join("") : "";
      })
      .filter(Boolean)
      .join("\n");
    audit("notion_page", { blocks: (response.body?.results || []).length });
    return { ok: true, text, message: text ? wrap(text) : "That page has no text I can read." };
  }

  /* -------------------------------------------------------------- markets ---- */

  async function stockQuote(args) {
    const symbol = args.symbol.toUpperCase();
    if (fmp) {
      const response = await fetchJson(`https://financialmodelingprep.com/stable/quote?symbol=${encodeURIComponent(symbol)}&apikey=${fmp}`);
      const quote = shapeQuote({ symbol, fmp: response.body });
      if (quote) {
        audit("stock_quote", { symbol, source: "fmp" });
        return { ok: true, quote, message: `${quote.symbol}: ${quote.price} (${quote.change}, ${quote.changePercent}).` };
      }
    }
    if (alphaVantage) {
      const response = await fetchJson(
        `https://www.alphavantage.co/query?function=GLOBAL_QUOTE&symbol=${encodeURIComponent(symbol)}&apikey=${alphaVantage}`,
      );
      const quote = shapeQuote({ symbol, alphaVantage: response.body });
      if (quote) {
        audit("stock_quote", { symbol, source: "alphavantage" });
        return { ok: true, quote, message: `${quote.symbol}: ${quote.price} (${quote.change}, ${quote.changePercent}).` };
      }
      if (response.body?.Information || response.body?.Note)
        return failure("QUOTA", "Out of quota on the market data provider today.");
    }
    return failure("NOT_FOUND", `I could not get a quote for ${symbol}.`);
  }

  async function stockHistory(args) {
    const symbol = args.symbol.toUpperCase();
    const days = args.days || 7;
    if (alphaVantage) {
      const response = await fetchJson(
        `https://www.alphavantage.co/query?function=TIME_SERIES_DAILY&symbol=${encodeURIComponent(symbol)}&apikey=${alphaVantage}&outputsize=compact`,
      );
      const series = response.body?.["Time Series (Daily)"];
      if (series) {
        const rows = Object.entries(series)
          .slice(0, days)
          .map(([date, values]) => ({ date, close: values["4. close"], open: values["1. open"] }));
        audit("stock_history", { symbol, days: rows.length });
        return {
          ok: true,
          rows,
          message: rows.length ? rows.map((r) => `${r.date}: ${r.close}`).join("\n") : `No history for ${symbol}.`,
        };
      }
      if (response.body?.Information || response.body?.Note) return failure("QUOTA", "Out of quota on the market data provider today.");
    }
    if (fmp) {
      const response = await fetchJson(
        `https://financialmodelingprep.com/stable/historical-price-eod/light?symbol=${encodeURIComponent(symbol)}&apikey=${fmp}`,
      );
      const rows = Array.isArray(response.body)
        ? response.body.slice(0, days).map((row) => ({ date: String(row.date || ""), close: String(row.price ?? ""), open: String(row.open ?? "") }))
        : [];
      if (rows.length) {
        audit("stock_history", { symbol, days: rows.length });
        return { ok: true, rows, message: rows.map((r) => `${r.date}: ${r.close}`).join("\n") };
      }
    }
    return failure("NOT_FOUND", `I could not get history for ${symbol}.`);
  }

  /* ------------------------------------------------------------- football ---- */

  async function footballRequest(path) {
    return fetchJson(`https://api.football-data.org/v4/${path}`, { headers: { "X-Auth-Token": football } });
  }

  async function footballFixtures(args) {
    const days = args.days || 7;
    const from = new Date(Number(now())).toISOString().slice(0, 10);
    const to = new Date(Number(now()) + days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const response = await footballRequest(
      `competitions/${encodeURIComponent(args.competition.toUpperCase())}/matches?dateFrom=${from}&dateTo=${to}`,
    );
    if (!response.ok) return failure("FOOTBALL_FAILED", "The football data service did not answer for that competition.");
    const fixtures = (response.body?.matches || []).map(shapeFixture);
    audit("football_fixtures", { competition: args.competition, count: fixtures.length });
    return {
      ok: true,
      fixtures,
      message: fixtures.length
        ? fixtures
            .map((f) => `${f.utcDate.slice(0, 16)} — ${f.home} vs ${f.away}${f.score ? ` ${f.score}` : ` (${f.status})`}`)
            .join("\n")
        : "No fixtures in that window.",
    };
  }

  async function footballTable(args) {
    const response = await footballRequest(`competitions/${encodeURIComponent(args.competition.toUpperCase())}/standings`);
    if (!response.ok) return failure("FOOTBALL_FAILED", "The football data service did not answer for that competition.");
    const table = (response.body?.standings?.[0]?.table || []).map(shapeTableRow);
    audit("football_table", { competition: args.competition });
    return {
      ok: true,
      table,
      message: table.length
        ? table.slice(0, 20).map((r) => `${r.position}. ${r.team} — ${r.points} pts (${r.played} played)`).join("\n")
        : "No table for that competition.",
    };
  }

  /* ------------------------------------------- live football and its odds ---- */

  async function fiveDollarRequest(path) {
    return fetchJson(`https://api.5dollarfootballapi.com/v1/${path}`, {
      headers: { authorization: `Bearer ${fiveDollarFootball}`, accept: "application/json" },
    });
  }

  // A plan that does not include a competition and a bad key are both refusals, but only
  // one of them is worth telling him to fix.
  function fiveDollarFailure(response, what) {
    const refused = response.body?.error?.code;
    if (refused === "insufficient_plan")
      return failure("PLAN_LIMIT", "That competition is outside the five leagues the free football key covers.");
    if (response.status === 401 || response.status === 403)
      return failure("KEY_REFUSED", "The live football service refused the key.");
    if (response.status === 429)
      return failure("QUOTA", "The live football service is out of requests for this hour.");
    return failure("FOOTBALL_FAILED", `The live football service did not answer ${what}.`);
  }

  function liveLine(match) {
    const head = match.score ? `${match.home} ${match.score} ${match.away}` : `${match.home} vs ${match.away}`;
    const stats = [];
    if (match.possession) stats.push(`possession ${match.possession}`);
    if (match.shotsOnTarget) stats.push(`shots on target ${match.shotsOnTarget}`);
    if (match.corners) stats.push(`corners ${match.corners}`);
    return `${match.league} — ${head}${match.phase ? `, ${match.phase}` : ""}${stats.length ? ` (${stats.join(", ")})` : ""}`;
  }

  // The live feed drops matches mid-game: it listed Man City with stats, then reported
  // nothing while the match was still on. The competition feed is slower but steadier, so
  // an empty live list is answered from there instead of claiming nothing is playing.
  async function liveFromCompetitionFeed(wanted) {
    const from = new Date(Number(now())).toISOString().slice(0, 10);
    const to = new Date(Number(now()) + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const response = await footballRequest(`matches?dateFrom=${from}&dateTo=${to}`);
    if (!response.ok) return [];
    return (Array.isArray(response.body?.matches) ? response.body.matches : [])
      .filter((match) => match?.status === "IN_PLAY" || match?.status === "PAUSED")
      .map((match) => {
        const goals = match?.score?.fullTime || match?.score?.halfTime || {};
        return {
          id: String(match?.id ?? ""),
          league: trim(match?.competition?.name, 120),
          home: trim(match?.homeTeam?.name || match?.homeTeam?.shortName, 80),
          away: trim(match?.awayTeam?.name || match?.awayTeam?.shortName, 80),
          score: `${goals.home ?? 0}-${goals.away ?? 0}`,
          phase: match?.status === "PAUSED" ? "half-time" : "in play",
        };
      })
      .filter((match) => !wanted || match.league.toLowerCase().includes(wanted));
  }

  async function footballLive(args = {}) {
    const wanted = trim(args.league, 60).toLowerCase();
    const response = await fiveDollarRequest("fixtures?status=live&per_page=50&include=stats");
    if (!response.ok) return fiveDollarFailure(response, "for the live list");
    const matches = (Array.isArray(response.body?.data) ? response.body.data : [])
      .map(shapeLiveMatch)
      .filter((match) => !wanted || match.league.toLowerCase().includes(wanted));
    // The free key only lists five leagues, so an empty list is not the same as an empty
    // afternoon, and saying which one it is saves him asking again.
    const scoped = response.body?.notice?.code === "plan_league_scope";
    audit("football_live", { count: matches.length, scoped });
    if (matches.length) {
      return { ok: true, matches, source: "live", message: matches.map(liveLine).join("\n") };
    }
    const elsewhere = await liveFromCompetitionFeed(wanted);
    if (elsewhere.length) {
      return {
        ok: true,
        matches: elsewhere,
        source: "competition",
        message: `${elsewhere.map(liveLine).join("\n")}\nThe live feed reported nothing for that just now, so this is the competition feed: score and status only, no possession, shots or corners, and it can run a minute or two behind.`,
      };
    }
    return {
      ok: true,
      matches: [],
      source: "none",
      message: scoped
        ? "Nothing is in play right now in the five leagues the free football key covers."
        : "Nothing is in play right now.",
    };
  }

  function namesTeam(fixture, wanted) {
    return [fixture?.teams?.home?.name, fixture?.teams?.away?.name]
      .map((name) => trim(name, 80).toLowerCase())
      .some((name) => Boolean(name) && (name.includes(wanted) || wanted.includes(name)));
  }

  async function footballOdds(args) {
    const wanted = args.team.toLowerCase();
    // Live first: that is the match he means when he asks about a game he is watching.
    const live = await fiveDollarRequest("fixtures?status=live&per_page=50");
    if (!live.ok) return fiveDollarFailure(live, "for the fixture");
    let fixture = (Array.isArray(live.body?.data) ? live.body.data : []).find((row) => namesTeam(row, wanted));
    if (!fixture) {
      // A window of unix seconds, not ?date: the list endpoint rejects a date parameter.
      const now = Math.floor(Date.now() / 1000);
      const around = await fiveDollarRequest(
        `fixtures?start_time=${now - 6 * 60 * 60}&end_time=${now + 12 * 60 * 60}&per_page=100`,
      );
      if (!around.ok) return fiveDollarFailure(around, "for the fixture");
      const rows = (Array.isArray(around.body?.data) ? around.body.data : []).filter((row) => namesTeam(row, wanted));
      const rank = (row) => (row.status === "live" ? 0 : row.status === "scheduled" ? 1 : 2);
      fixture = rows.sort(
        (a, b) => rank(a) - rank(b) || Math.abs((a.kickoff_ts ?? 0) - now) - Math.abs((b.kickoff_ts ?? 0) - now),
      )[0];
    }
    if (!fixture) return failure("NOT_FOUND", `No match involving ${trim(args.team, 60)} in play or today.`);

    const response = await fiveDollarRequest(`fixtures/${encodeURIComponent(fixture.id)}/odds`);
    if (!response.ok) return fiveDollarFailure(response, "with odds for that match");
    const odds = shapeMatchOdds(response.body);
    audit("football_odds", { fixture: String(fixture.id), bookmaker: odds.bookmaker });

    const home = trim(fixture?.teams?.home?.name, 80);
    const away = trim(fixture?.teams?.away?.name, 80);
    const kickoff = trim(fixture?.kickoff_utc, 40);
    const parts = [];
    if (odds.oneXtwo) parts.push(`${home} ${odds.oneXtwo.home} · draw ${odds.oneXtwo.draw} · ${away} ${odds.oneXtwo.away} (${odds.oneXtwo.phase})`);
    if (odds.goalLine)
      parts.push(`goals ${odds.goalLine.line}: over ${odds.goalLine.over}, under ${odds.goalLine.under} (${odds.goalLine.phase})`);
    if (odds.bothTeamsScore) parts.push(`both score: yes ${odds.bothTeamsScore.yes}, no ${odds.bothTeamsScore.no} (${odds.bothTeamsScore.phase})`);
    return {
      ok: true,
      match: { home, away, league: trim(fixture?.league?.name, 120), kickoff, status: trim(fixture?.status, 20) },
      odds,
      message: parts.length
        ? `${home} vs ${away}${kickoff ? ` (${kickoff.slice(11, 16)} UTC)` : ""}${fixture?.status === "finished" ? " — finished, closing prices" : ""}. ${odds.bookmaker || "Bet365"}: ${parts.join("; ")}.`
        : `${home} vs ${away} has no Bet365 prices yet.`,
    };
  }

  /* --------------------------------------------------------------- lastfm --- */

  async function nowPlaying() {
    const response = await fetchJson(
      `https://ws.audioscrobbler.com/2.0/?method=user.getrecenttracks&user=${encodeURIComponent(lastfmUser)}&api_key=${lastfm}&format=json&limit=1`,
    );
    const track = shapeNowPlaying(response.body);
    audit("now_playing", { ok: Boolean(track) });
    if (!track) {
      // An empty list and a bad key look identical unless the totals are read, and only
      // one of them is worth telling him to fix.
      if (response.body?.error) return failure("LASTFM_REFUSED", "Last.fm refused the key for that account.");
      const total = Number(response.body?.recenttracks?.["@attr"]?.total);
      return failure(
        "NOTHING_PLAYING",
        total === 0
          ? "That Last.fm account has never scrobbled a track, so there is nothing to name."
          : "Last.fm has nothing recent for that account.",
      );
    }
    return {
      ok: true,
      track,
      message: track.nowPlaying
        ? `Playing now: ${track.track} — ${track.artist}.`
        : `Last played: ${track.track} — ${track.artist}.`,
    };
  }

  /* ------------------------------------------------------------------ ocr --- */

  async function ocrRead(args) {
    const response = await fetchJson(
      `https://api.ocr.space/parse/imageurl?apikey=${ocr}&url=${encodeURIComponent(args.url)}&language=eng&isOverlayRequired=false`,
      { method: "POST" },
    );
    const shaped = shapeOcr(response.body || {});
    audit("ocr_read", { ok: shaped.ok });
    if (!shaped.ok) return failure("OCR_FAILED", shaped.reason || "I could not read any text in that image.");
    return { ok: true, text: shaped.text, message: wrap(shaped.text) };
  }

  /* --------------------------------------------------------------- uptime --- */

  async function uptimeStatus() {
    const response = await fetchJson(`https://api.uptimerobot.com/v2/getMonitors`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ api_key: uptime, monitors: uptimeMonitor, format: "json" }).toString(),
    });
    const monitor = response.body?.monitors?.[0];
    if (!monitor) return failure("UPTIME_FAILED", "UptimeRobot did not describe that monitor.");
    const status = { 0: "paused", 1: "not checked yet", 2: "up", 8: "seems down", 9: "down" }[Number(monitor.status)] || "unknown";
    audit("uptime_status", { status });
    return { ok: true, status, monitor: { name: trim(monitor.friendly_name, 120), uptime: monitor.all_time_uptime_ratio }, message: `${monitor.friendly_name}: ${status}.` };
  }

  /* -------------------------------------------------------------- assembly --- */

  const definitions = [];
  const handlers = {};
  // Named parameters with their real types, so the model is not told that a day count is
  // a string and left to guess.
  const parameterSpecs = (schema) =>
    Object.fromEntries(
      Object.entries(schema.shape).map(([key, given]) => [
        key,
        (given instanceof z.ZodOptional ? given.unwrap() : given) instanceof z.ZodNumber
          ? { type: "number", description: `${key}, a number` }
          : { type: "string", description: `${key}, text` },
      ]),
    );

  const add = (name, description, enabled, handler) => {
    if (!enabled) return;
    const schema = schemas[name];
    definitions.push({
      type: "function",
      function: {
        name,
        description,
        parameters: { type: "object", properties: parameterSpecs(schema), additionalProperties: false },
      },
    });
    handlers[name] = handler;
  };

  add("inbox_unread", "Count unread mail and name the senders behind it. Read-only: nothing is marked read or moved.", has.imap, inboxUnread);
  add("inbox_recent", "The newest messages in the inbox, newest first, with sender and subject. Read-only.", has.imap, inboxRecent);
  add("search_mail", "Search the inbox by subject, sender or body text. Read-only, capped at five results.", has.imap, searchMail);
  add("calendar_events", "Read Google Calendar events for the next days. Read-only: it never creates or edits an event.", has.calendar, calendarEvents);
  add("todo_list", "List open Todoist tasks with their due dates.", has.todoist, todoList);
  add("todo_add", "Add one task to Todoist. It waits for his go-ahead before anything is created.", has.todoist, todoAdd);
  add("notion_search", "Search Notion pages and databases by title.", has.notion, notionSearch);
  add("notion_page", "Read the text of one Notion page.", has.notion, notionPage);
  add("stock_quote", "Current price and day change for one ticker.", has.markets, stockQuote);
  add("stock_history", "Recent daily closes for one ticker.", has.markets, stockHistory);
  add(
    // Betting already offers football_fixtures by team or day; two tools with one
    // name make the whole request invalid to providers that validate schemas.
    "competition_fixtures",
    "Fixtures and results for a competition code (PL, CL, SA, BL1, FL1, PD). Its live scores are the competition feed's and can lag a minute or two: when football_live lists the same match, football_live's score is the one to quote.",
    has.football,
    footballFixtures,
  );
  add("football_table", "The league table for a competition code.", has.football, footballTable);
  add(
    "football_live",
    "Every football match in play right now — score, minute, corners, possession and shots on target. Covers the top five European leagues on the free key. This is the score to quote for a match in play; if it falls back to the competition feed it says so in the message.",
    has.footballLive,
    footballLive,
  );
  add(
    "football_odds",
    "Bet365 odds for one team's match today or in play — 1X2, goal line and both-teams-to-score, with the in-play price when there is one.",
    has.footballLive,
    footballOdds,
  );
  add("now_playing", "What the Last.fm account is playing right now, or last played.", has.lastfm, nowPlaying);
  add("ocr_read", "Read the text out of a screenshot URL.", has.ocr, ocrRead);
  add("uptime_status", "Ask UptimeRobot whether the monitored site is up.", has.uptime, uptimeStatus);

  // The parameter schemas above are deliberately simple: names and types, no required
  // flags, because every tool here tolerates its arguments being partly missing.
  for (const definition of definitions) {
    const schema = schemas[definition.function.name];
    const required = Object.entries(schema.shape)
      .filter(([, field]) => !field.isOptional())
      .map(([key]) => key);
    if (required.length) definition.function.parameters.required = required;
  }

  return {
    toolDefinitions: definitions,
    handles: (name) => Object.hasOwn(handlers, name),
    enabled: definitions.length > 0,
    has,
    async execute(name, args) {
      const handler = handlers[name];
      if (!handler) return failure("UNKNOWN_TOOL", `There is no tool named ${name}.`);
      const schema = schemas[name];
      const parsed = schema.safeParse(args || {});
      if (!parsed.success) return failure("BAD_ARGS", "That tool was called with arguments I cannot use.");
      try {
        return await handler(parsed.data);
      } catch (error) {
        const code = error instanceof IntegrationError ? error.code : "INTEGRATION_FAILED";
        audit(`${name}_failed`, { code });
        return failure(code, error?.message ? String(error.message).slice(0, 300) : "That integration failed.");
      }
    },
  };
}
