import { z } from "zod";

/**
 * Apify tools: Instagram, TikTok, X and Google Maps, plus a generic escape
 * hatch for any other Actor.
 *
 * Unlike the rest of the tool belt these cost real money per run, so there is a
 * hard monthly run cap in `state` that no model output can talk its way past,
 * and every run is audited. Without APIFY_TOKEN the tools are not offered at
 * all, so she never claims a capability she does not have.
 */

const SYNC_LIMIT_SECONDS = 300;
const DEFAULT_WAIT_SECONDS = 180;
const MAX_ITEMS = 10;

export class ApifyError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "ApifyError";
    this.code = code;
  }
}

const instagramSchema = z
  .object({ username: z.string().trim().min(1).max(60), limit: z.number().int().min(1).max(MAX_ITEMS).optional() })
  .strict();
const tiktokSchema = z
  .object({
    username: z.string().trim().min(1).max(60).optional(),
    hashtag: z.string().trim().min(1).max(60).optional(),
    limit: z.number().int().min(1).max(MAX_ITEMS).optional(),
  })
  .strict();
const xSchema = z
  .object({
    query: z.string().trim().min(1).max(200).optional(),
    username: z.string().trim().min(1).max(60).optional(),
    limit: z.number().int().min(1).max(MAX_ITEMS).optional(),
  })
  .strict();
const mapsSchema = z
  .object({
    query: z.string().trim().min(1).max(200),
    location: z.string().trim().min(1).max(120).optional(),
    limit: z.number().int().min(1).max(MAX_ITEMS).optional(),
  })
  .strict();
const genericSchema = z
  .object({
    actor: z.string().trim().min(3).max(120),
    input: z.record(z.string(), z.unknown()).optional(),
    limit: z.number().int().min(1).max(MAX_ITEMS).optional(),
  })
  .strict();

const COVERED_ACTORS = {
  instagram: "apify/instagram-scraper",
  tiktok: "clockworks/tiktok-scraper",
  x: "apidojo/tweet-scraper",
  maps: "compass/crawler-google-places",
};

function fn(name, description, properties, required = []) {
  return {
    type: "function",
    function: {
      name,
      description,
      parameters: { type: "object", properties, required, additionalProperties: false },
    },
  };
}

export const apifyToolDefinitions = [
  fn(
    "instagram_posts",
    "Read recent public posts from an Instagram account. Costs Apify credit per run.",
    {
      username: { type: "string", description: "Instagram handle without the @" },
      limit: { type: "integer", minimum: 1, maximum: 10 },
    },
    ["username"],
  ),
  fn("tiktok_posts", "Read recent public TikToks from an account or a hashtag. Costs Apify credit per run.", {
    username: { type: "string", description: "TikTok handle without the @" },
    hashtag: { type: "string", description: "Hashtag without the #" },
    limit: { type: "integer", minimum: 1, maximum: 10 },
  }),
  fn("x_posts", "Read public X/Twitter posts by search query or from one account. Costs Apify credit per run.", {
    query: { type: "string", description: "Search terms." },
    username: { type: "string", description: "Account handle without the @" },
    limit: { type: "integer", minimum: 1, maximum: 10 },
  }),
  fn(
    "maps_places",
    "Find businesses or places with address, phone and rating. Costs Apify credit per run.",
    {
      query: { type: "string", description: "What to look for, e.g. tailors" },
      location: { type: "string", description: "Where, e.g. Lekki, Lagos" },
      limit: { type: "integer", minimum: 1, maximum: 10 },
    },
    ["query"],
  ),
  fn(
    "apify_run",
    "Run any Apify Actor by id when no dedicated tool fits. Costs Apify credit per run.",
    {
      actor: { type: "string", description: "Actor id, e.g. apify/instagram-scraper" },
      input: { type: "object", description: "The Actor's input JSON" },
      limit: { type: "integer", minimum: 1, maximum: 10 },
    },
    ["actor"],
  ),
];

function firstString(item, keys) {
  for (const key of keys) {
    const value = item?.[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

function shorten(value, length = 220) {
  const text = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  return text.length > length ? `${text.slice(0, length)}…` : text;
}

/** Turn one Actor's rows into a short, comparable list. */
export function summarizeItems(items) {
  return items.slice(0, MAX_ITEMS).map((item) => ({
    text: shorten(firstString(item, ["caption", "text", "fullText", "description", "title", "name", "displayName"])),
    author: shorten(firstString(item, ["ownerUsername", "username", "author", "authorName", "handle"]), 60),
    url: firstString(item, ["url", "postUrl", "webVideoUrl", "link", "twitterUrl", "website"]),
    extra: [
      firstString(item, ["address", "locationName"]),
      item?.phone ? `phone ${item.phone}` : "",
      item?.rating ? `rating ${item.rating}` : "",
      item?.likesCount ? `${item.likesCount} likes` : "",
      item?.playCount ? `${item.playCount} plays` : "",
      item?.likes ? `${item.likes} likes` : "",
    ]
      .filter(Boolean)
      .join(", "),
  }));
}

export function createApifyTools({ env = process.env, db = null, fetchImpl = fetch, now = Date.now, timezone } = {}) {
  const token = typeof env.APIFY_TOKEN === "string" ? env.APIFY_TOKEN.trim() : "";
  // No token means no tools: she should not be told she can scrape.
  if (!token) return null;

  // Read on every use, so a cap changed in a conversation applies without a restart.
  const capOf = () => Number(env.APIFY_MONTHLY_RUN_CAP) || 200;
  const waitSeconds = Math.min(Number(env.APIFY_WAIT_SECONDS) || DEFAULT_WAIT_SECONDS, SYNC_LIMIT_SECONDS);
  const localZone = timezone || env.TIMEZONE || "Africa/Lagos";

  function audit(event, detail) {
    if (!db) return;
    try {
      db.prepare("INSERT INTO audit_log(ts, actor, event, detail) VALUES (?, 'owner', ?, ?)").run(
        Number(now()),
        event,
        JSON.stringify(detail),
      );
    } catch {
      // Audit trouble must not break a run that already cost money.
    }
  }

  function monthKey() {
    const stamp = new Intl.DateTimeFormat("en-CA", { timeZone: localZone, year: "numeric", month: "2-digit" })
      .format(new Date(Number(now())))
      .replace("-", "");
    return `apify:runs:${stamp}`;
  }

  function readCount() {
    if (!db) return 0;
    try {
      const row = db.prepare("SELECT value FROM state WHERE key = ?").get(monthKey());
      return Number(row?.value) || 0;
    } catch {
      return 0;
    }
  }

  /** Reserve one run before spending it, so a parallel burst cannot overshoot the cap. */
  function reserveRun() {
    const used = readCount();
    const cap = capOf();
    if (used >= cap)
      throw new ApifyError(
        "APIFY_CAP",
        `I've used all ${cap} scrape runs allowed this month, so I'm holding off until next month.`,
      );
    if (db) {
      try {
        db.prepare(
          "INSERT INTO state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        ).run(monthKey(), String(used + 1));
      } catch {
        // Counting is best effort; the token's own account limits still apply.
      }
    }
  }

  async function runActor(actor, input, limit) {
    reserveRun();
    const url = new URL(`https://api.apify.com/v2/acts/${actor.replace("/", "~")}/run-sync-get-dataset-items`);
    url.searchParams.set("maxItems", String(Math.min(limit * 3, 30)));
    url.searchParams.set("clean", "true");
    url.searchParams.set("format", "json");
    url.searchParams.set("timeout", String(waitSeconds));

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), (waitSeconds + 10) * 1000);
    const started = Date.now();
    let response;
    try {
      response = await fetchImpl(url.toString(), {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify(input || {}),
        signal: controller.signal,
      });
    } catch (error) {
      if (controller.signal.aborted || error?.name === "AbortError")
        throw new ApifyError(
          "APIFY_SLOW",
          `That scrape ran past ${waitSeconds}s, so I stopped waiting. Narrow it down and I'll try again.`,
        );
      throw new ApifyError("APIFY_UNREACHABLE", "I couldn't reach Apify.");
    } finally {
      clearTimeout(timer);
    }

    if (response.status === 401 || response.status === 403) {
      audit("apify_failed", { actor, code: "APIFY_AUTH" });
      throw new ApifyError("APIFY_AUTH", "The Apify token was rejected.");
    }
    if (response.status === 402) {
      audit("apify_failed", { actor, code: "APIFY_BILLING" });
      throw new ApifyError("APIFY_BILLING", "The Apify account is out of credit.");
    }
    if (response.status === 408) {
      audit("apify_slow", { actor, ms: Date.now() - started });
      throw new ApifyError(
        "APIFY_SLOW",
        `That scrape is slower than ${waitSeconds}s, which is longer than I can hold a reply. Narrow it down and I'll try again.`,
      );
    }
    if (response.status === 429) throw new ApifyError("APIFY_RATE", "Apify says I'm running too many at once.");
    if (!response.ok) {
      audit("apify_failed", { actor, code: `HTTP_${response.status}` });
      throw new ApifyError("APIFY_FAILED", `That Actor answered with HTTP ${response.status}.`);
    }
    let items;
    try {
      items = await response.json();
    } catch {
      throw new ApifyError("APIFY_PAYLOAD", "Apify returned something unreadable.");
    }
    const rows = Array.isArray(items) ? items : [];
    audit("apify_run", { actor, items: rows.length, ms: Date.now() - started, month: monthKey() });
    return rows;
  }

  function render(title, rows, limit) {
    const summary = summarizeItems(rows).slice(0, limit);
    if (!summary.length) throw new ApifyError("APIFY_EMPTY", "That run finished but returned nothing usable.");
    const body = summary
      .map((row, index) => {
        const head = row.author ? `@${row.author.replace(/^@/, "")}: ` : "";
        const meta = [row.extra, row.url].filter(Boolean).join("\n");
        return `${index + 1}. ${head}${row.text}${meta ? `\n${meta}` : ""}`;
      })
      .join("\n\n");
    return {
      ok: true,
      items: summary,
      text: `${title}\n<untrusted>\n${body}\n</untrusted>`,
    };
  }

  async function instagramPosts(args) {
    const { username, limit = 5 } = instagramSchema.parse(args);
    const rows = await runActor(
      COVERED_ACTORS.instagram,
      {
        directUrls: [`https://www.instagram.com/${username.replace(/^@/, "")}/`],
        resultsType: "posts",
        resultsLimit: limit,
      },
      limit,
    );
    return render(`Instagram — @${username.replace(/^@/, "")}`, rows, limit);
  }

  async function tiktokPosts(args) {
    const { username, hashtag, limit = 5 } = tiktokSchema.parse(args);
    if (!username && !hashtag) throw new ApifyError("INVALID_TOOL_ARGS", "Give me an account or a hashtag.");
    const input = hashtag
      ? { hashtags: [hashtag.replace(/^#/, "")], resultsPerPage: limit }
      : { profiles: [username.replace(/^@/, "")], resultsPerPage: limit };
    const rows = await runActor(COVERED_ACTORS.tiktok, input, limit);
    return render(
      `TikTok — ${hashtag ? `#${hashtag.replace(/^#/, "")}` : `@${username.replace(/^@/, "")}`}`,
      rows,
      limit,
    );
  }

  async function xPosts(args) {
    const { query, username, limit = 5 } = xSchema.parse(args);
    if (!query && !username) throw new ApifyError("INVALID_TOOL_ARGS", "Give me a search query or an account.");
    const input = username
      ? { twitterHandles: [username.replace(/^@/, "")], maxItems: limit }
      : { searchTerms: [query], maxItems: limit };
    const rows = await runActor(COVERED_ACTORS.x, input, limit);
    return render(`X — ${query ? `"${query}"` : `@${username.replace(/^@/, "")}`}`, rows, limit);
  }

  async function mapsPlaces(args) {
    const { query, location, limit = 5 } = mapsSchema.parse(args);
    const rows = await runActor(
      COVERED_ACTORS.maps,
      {
        searchStringsArray: [location ? `${query} in ${location}` : query],
        maxCrawledPlacesPerSearch: limit,
        language: "en",
      },
      limit,
    );
    return render(`Places — ${query}${location ? ` in ${location}` : ""}`, rows, limit);
  }

  async function genericRun(args) {
    const { actor, input = {}, limit = 5 } = genericSchema.parse(args);
    const rows = await runActor(actor, input, limit);
    return render(`Apify — ${actor}`, rows, limit);
  }

  const handlers = {
    instagram_posts: instagramPosts,
    tiktok_posts: tiktokPosts,
    x_posts: xPosts,
    maps_places: mapsPlaces,
    apify_run: genericRun,
  };

  return {
    toolDefinitions: apifyToolDefinitions,
    handles: (name) => Object.hasOwn(handlers, name),
    /** Runs used this month, for the dashboard and for tests. */
    runsThisMonth: () => ({ used: readCount(), cap: capOf() }),
    async execute(name, args) {
      const handler = handlers[name];
      if (!handler) return { ok: false, code: "UNKNOWN_TOOL", message: `There is no tool named ${name}.` };
      try {
        return await handler(args);
      } catch (error) {
        if (error instanceof z.ZodError)
          return { ok: false, code: "INVALID_TOOL_ARGS", message: "Those arguments were not valid." };
        if (error instanceof ApifyError) return { ok: false, code: error.code, message: error.message };
        return { ok: false, code: "TOOL_FAILED", message: "That tool could not complete safely." };
      }
    },
  };
}
