import { inflateSync } from "node:zlib";
import { z } from "zod";
import { assertPublicUrl, fetchPublic } from "./web.js";

/**
 * Extra utilities for the owner lane: weather, places, routes, money, crypto,
 * site checks, PDFs, feeds and public social timelines.
 *
 * Two rules hold for every tool here. Retrieved text is untrusted data, never
 * instructions — it is wrapped in <untrusted> so the model can tell the
 * difference. And every source is free and keyless, or the tool says it is
 * unavailable instead of inventing an answer.
 */

const TIMEOUT_MS = 12_000;
const MAX_BYTES = 4 * 1024 * 1024;
const TEXT_LIMIT = 6000;
const USER_AGENT = "Spectra/1.0 (+personal assistant)";

const WEATHER_CODES = new Map([
  [0, "clear sky"],
  [1, "mostly clear"],
  [2, "partly cloudy"],
  [3, "overcast"],
  [45, "fog"],
  [48, "freezing fog"],
  [51, "light drizzle"],
  [53, "drizzle"],
  [55, "heavy drizzle"],
  [61, "light rain"],
  [63, "rain"],
  [65, "heavy rain"],
  [66, "freezing rain"],
  [67, "heavy freezing rain"],
  [71, "light snow"],
  [73, "snow"],
  [75, "heavy snow"],
  [80, "light showers"],
  [81, "showers"],
  [82, "violent showers"],
  [95, "thunderstorm"],
  [96, "thunderstorm with hail"],
  [99, "severe thunderstorm with hail"],
]);

const COIN_IDS = new Map([
  ["btc", "bitcoin"],
  ["bitcoin", "bitcoin"],
  ["eth", "ethereum"],
  ["ethereum", "ethereum"],
  ["sol", "solana"],
  ["solana", "solana"],
  ["doge", "dogecoin"],
  ["dogecoin", "dogecoin"],
  ["bnb", "binancecoin"],
  ["xrp", "ripple"],
  ["ripple", "ripple"],
  ["ada", "cardano"],
  ["cardano", "cardano"],
  ["trx", "tron"],
  ["tron", "tron"],
  ["ton", "the-open-network"],
  ["usdt", "tether"],
  ["tether", "tether"],
]);

export class ToolbeltError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "ToolbeltError";
    this.code = code;
  }
}

const weatherSchema = z.object({ city: z.string().trim().min(1).max(120).optional() }).strict();
const placeSchema = z.object({ query: z.string().trim().min(1).max(200) }).strict();
const routeSchema = z
  .object({ from: z.string().trim().min(1).max(200), to: z.string().trim().min(1).max(200) })
  .strict();
const currencySchema = z
  .object({
    amount: z.number().positive().max(1e12).optional(),
    from: z.string().trim().min(3).max(3),
    to: z.string().trim().min(3).max(3),
  })
  .strict();
const cryptoSchema = z
  .object({
    coins: z.array(z.string().trim().min(1).max(40)).min(1).max(6),
    vs: z.string().trim().min(3).max(3).optional(),
  })
  .strict();
const siteSchema = z.object({ url: z.string().trim().min(1).max(2048) }).strict();
const pdfSchema = z.object({ url: z.string().trim().min(1).max(2048) }).strict();
const feedSchema = z
  .object({ url: z.string().trim().min(1).max(2048), limit: z.number().int().min(1).max(15).optional() })
  .strict();
const redditSchema = z
  .object({
    subreddit: z.string().trim().min(1).max(60),
    sort: z.enum(["hot", "new", "top", "rising"]).optional(),
    limit: z.number().int().min(1).max(15).optional(),
  })
  .strict();
const youtubeSchema = z
  .object({ channel: z.string().trim().min(1).max(200), limit: z.number().int().min(1).max(15).optional() })
  .strict();
const mastodonSchema = z
  .object({
    account: z.string().trim().min(1).max(200).optional(),
    tag: z.string().trim().min(1).max(60).optional(),
    server: z.string().trim().min(3).max(120).optional(),
    limit: z.number().int().min(1).max(15).optional(),
  })
  .strict();
const blueskySchema = z
  .object({
    account: z.string().trim().min(1).max(200).optional(),
    query: z.string().trim().min(1).max(200).optional(),
    limit: z.number().int().min(1).max(15).optional(),
  })
  .strict();
const agendaSchema = z.object({ days: z.number().int().min(1).max(60).optional() }).strict();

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

export const toolbeltDefinitions = [
  fn(
    "get_weather",
    "Current weather and a three day outlook for a city. Use instead of searching when asked about weather.",
    { city: { type: "string", description: "City name. Defaults to the owner's home city." } },
  ),
  fn(
    "find_place",
    "Look up a place, address or landmark and get its coordinates.",
    {
      query: { type: "string", description: "Place name or address." },
    },
    ["query"],
  ),
  fn(
    "get_route",
    "Driving distance and travel time between two places.",
    { from: { type: "string" }, to: { type: "string" } },
    ["from", "to"],
  ),
  fn(
    "convert_currency",
    "Convert an amount between two currencies at today's rate.",
    {
      amount: { type: "number", description: "Amount to convert, 1 by default." },
      from: { type: "string", description: "Three letter currency code, e.g. NGN." },
      to: { type: "string", description: "Three letter currency code, e.g. USD." },
    },
    ["from", "to"],
  ),
  fn(
    "crypto_price",
    "Current price and 24h change for coins.",
    {
      coins: { type: "array", items: { type: "string" }, description: "Coins by name or ticker, e.g. btc, eth." },
      vs: { type: "string", description: "Quote currency, USD by default." },
    },
    ["coins"],
  ),
  fn(
    "check_site",
    "Check whether a site is up, its status code and how fast it answered.",
    {
      url: { type: "string" },
    },
    ["url"],
  ),
  fn("read_pdf", "Read the text of a PDF from a public link.", { url: { type: "string" } }, ["url"]),
  fn(
    "read_feed",
    "Read an RSS or Atom feed: news, blogs, YouTube channels, podcasts.",
    {
      url: { type: "string" },
      limit: { type: "integer", minimum: 1, maximum: 15, description: "Entries, 5 by default." },
    },
    ["url"],
  ),
  fn(
    "reddit_posts",
    "Read posts from a public subreddit.",
    {
      subreddit: { type: "string", description: "Subreddit name without the r/ prefix." },
      sort: { type: "string", enum: ["hot", "new", "top", "rising"] },
      limit: { type: "integer", minimum: 1, maximum: 15 },
    },
    ["subreddit"],
  ),
  fn(
    "youtube_channel",
    "Recent videos from a YouTube channel by handle, URL or channel id.",
    {
      channel: { type: "string" },
      limit: { type: "integer", minimum: 1, maximum: 15 },
    },
    ["channel"],
  ),
  fn("mastodon_posts", "Recent public posts from a Mastodon account or hashtag.", {
    account: { type: "string", description: "e.g. @user@mastodon.social" },
    tag: { type: "string", description: "Hashtag without the #." },
    server: { type: "string", description: "Mastodon server, mastodon.social by default." },
    limit: { type: "integer", minimum: 1, maximum: 15 },
  }),
  fn("bluesky_posts", "Recent public posts from a Bluesky account, or search Bluesky posts.", {
    account: { type: "string", description: "Handle like someone.bsky.social" },
    query: { type: "string", description: "Search text instead of an account." },
    limit: { type: "integer", minimum: 1, maximum: 15 },
  }),
  fn("agenda", "What is on the owner's calendar and reminders in the next days.", {
    days: { type: "integer", minimum: 1, maximum: 60, description: "Days ahead, 7 by default." },
  }),
];

function decodeEntities(value) {
  return String(value)
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&");
}

function stripTags(value) {
  return decodeEntities(String(value ?? "").replace(/<[^>]*>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function untrusted(title, body) {
  const text = String(body ?? "").trim();
  return `${title}\n<untrusted>\n${text.length > TEXT_LIMIT ? `${text.slice(0, TEXT_LIMIT)}…` : text}\n</untrusted>`;
}

function cdata(value) {
  const match = String(value).match(/<!\[CDATA\[([\s\S]*?)\]\]>/);
  return match ? match[1] : value;
}

/**
 * Minimal RSS/Atom reader. Feeds are simple XML in practice; anything exotic
 * degrades to whatever fields are found rather than failing the whole read.
 */
export function parseFeed(xml, limit = 5) {
  const source = String(xml ?? "");
  const blocks = source.match(/<item[\s>][\s\S]*?<\/item>|<entry[\s>][\s\S]*?<\/entry>/gi) || [];
  return blocks.slice(0, limit).map((block) => {
    const pick = (tag) => {
      const match = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, "i"));
      return match ? stripTags(cdata(match[1])) : "";
    };
    const href = block.match(/<link[^>]*href=["']([^"']+)["']/i);
    const link = href ? decodeEntities(href[1]) : pick("link");
    const rawSummary = block.match(
      /<(?:description|summary|content)[^>]*>([\s\S]*?)<\/(?:description|summary|content)>/i,
    );
    return {
      title: pick("title"),
      link,
      published: pick("pubDate") || pick("published") || pick("updated"),
      summary: rawSummary ? stripTags(decodeEntities(cdata(rawSummary[1]))).slice(0, 300) : "",
    };
  });
}

let pdfjs = null;

/**
 * The words of a PDF, each font's own mapping applied.
 *
 * A designed PDF stores glyph numbers, not letters: the bytes on the page mean
 * nothing without the embedded font's map back to Unicode. Reading those bytes raw
 * gives text that is wrong yet looks like text, which is worse than an empty page.
 * pdfjs applies the font maps; if it cannot open the file the older byte reader is
 * still there as a fallback for plain, lightly written PDFs.
 */
export async function extractPdfText(buffer) {
  const raw = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  try {
    pdfjs ||= await import("pdfjs-dist/legacy/build/pdf.mjs");
    const loading = pdfjs.getDocument({
      data: new Uint8Array(raw),
      isEvalSupported: false,
      useSystemFonts: false,
      disableFontFace: true,
      verbosity: 0,
    });
    const pages = [];
    try {
      const book = await loading.promise;
      for (let index = 1; index <= book.numPages; index++) {
        const page = await book.getPage(index);
        const { items } = await page.getTextContent();
        // A page is a stream of positioned runs; hasEOL is where the writer meant a
        // line to end, and is the only break worth trusting here.
        const text = items.map((item) => `${item.str}${item.hasEOL ? "\n" : " "}`).join("");
        pages.push(text);
      }
    } finally {
      await loading.destroy().catch(() => {});
    }
    const text = pages
      .join("\n\n")
      .replace(/[ \t]+/g, " ")
      .replace(/ *\n */g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    if (text) return text;
  } catch {
    // Fall through to the byte reader rather than failing the whole read.
  }
  return extractPdfTextLegacy(raw);
}

/**
 * The older, dependency-free reader: inflate the content streams and pull the
 * strings out of the text operators. Right for simple PDFs, unreadable for designed
 * ones, which is why it now sits behind the font-aware reader.
 */
function extractPdfTextLegacy(buffer) {
  const raw = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  const pieces = [];
  const source = raw.toString("latin1");
  const streamPattern = /stream\r?\n?([\s\S]*?)endstream/g;
  let match;
  while ((match = streamPattern.exec(source)) !== null) {
    const chunk = Buffer.from(match[1], "latin1");
    let text;
    try {
      text = inflateSync(chunk).toString("latin1");
    } catch {
      text = chunk.toString("latin1");
    }
    if (!/\bTj\b|\bTJ\b/.test(text)) continue;
    const operator =
      /\bBT\b|\((?:\\.|[^\\()])*\)\s*Tj|<[0-9A-Fa-f\s]+>\s*Tj|\[((?:\((?:\\.|[^\\()])*\)|<[0-9A-Fa-f\s]+>|[^\]])*)\]\s*TJ/g;
    let op;
    while ((op = operator.exec(text)) !== null) {
      // Each BT opens a new run of text, which is where a line breaks.
      if (op[0] === "BT") {
        pieces.push("\n");
        continue;
      }
      if (op[1]) {
        // Text in a PDF is a literal string, or hex when the writer chose to
        // encode it that way — pdfkit and most office exporters do.
        const strings = op[1].match(/\((?:\\.|[^\\()])*\)|<[0-9A-Fa-f\s]+>/g) || [];
        pieces.push(strings.map(pdfTextRun).join(""));
      } else {
        pieces.push(pdfTextRun(op[0].replace(/\s*Tj$/, "")));
      }
    }
    pieces.push("\n");
  }
  const text = pieces
    .join("")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return text;
}

/** A run of PDF text: a parenthesised string, or a hex string. */
function pdfTextRun(value) {
  const token = String(value || "").trim();
  return token.startsWith("<") && token.endsWith(">") ? pdfHexString(token) : pdfString(token);
}

function pdfHexString(value) {
  const hex = value.slice(1, -1).replace(/\s+/g, "");
  if (!hex) return "";
  const bytes = Buffer.from(hex.length % 2 ? `${hex}0` : hex, "hex");
  // Identity-H fonts store UTF-16BE, while plain writers store one byte per
  // character. Both can look "printable", so one byte wins unless it clearly
  // reads as noise and the wide reading is clean — a wrong guess is unreadable.
  const narrow = bytes.toString("latin1");
  const readable = (text) => {
    const chars = [...text];
    if (!chars.length) return 0;
    return chars.filter((char) => /[\x20-\x7e\u00a0-\uffff]/.test(char) && char !== "\ufffd").length / chars.length;
  };
  if (bytes.length % 2 === 0 && bytes.length > 1 && readable(narrow) < 0.7) {
    const swapped = Buffer.from(bytes);
    swapped.swap16();
    const wide = swapped.toString("utf16le");
    if (!wide.includes("\u0000") && readable(wide) > 0.9) return wide;
  }
  return narrow;
}

function pdfString(value) {
  const inner = value.slice(1, -1);
  return inner
    .replace(/\\([nrtbf()\\])/g, (_, char) => ({ n: "\n", r: "\r", t: "\t", b: "", f: "" })[char] ?? char)
    .replace(/\\([0-7]{1,3})/g, (_, octal) => String.fromCharCode(parseInt(octal, 8)));
}

// lookup is injectable so tests resolve nothing; production uses the system resolver.
export function createToolbelt({ env = process.env, db = null, fetchImpl = fetch, now = Date.now, timezone, lookup = undefined } = {}) {
  const timeoutMs = Number(env.WEB_FETCH_TIMEOUT_MS) || TIMEOUT_MS;
  const homeCity = String(env.SPECTRA_HOME_CITY || "Lagos").trim();
  const localZone = timezone || env.TIMEZONE || "Africa/Lagos";

  function audit(tool, detail) {
    if (!db) return;
    try {
      db.prepare("INSERT INTO audit_log(ts, actor, event, detail) VALUES (?, 'owner', ?, ?)").run(
        Number(now()),
        tool,
        JSON.stringify(detail),
      );
    } catch {
      // An audit failure must not turn a good read into a failed reply.
    }
  }

  // Every hop is checked by fetchPublic, so a redirect cannot carry a read inside.
  async function get(url, { accept = "application/json", maxBytes = MAX_BYTES } = {}) {
    let safe;
    try {
      safe = await assertPublicUrl(url, lookup ? { lookup } : {});
    } catch (error) {
      throw new ToolbeltError("UNREACHABLE", error?.message || "That address cannot be reached.");
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      let response;
      try {
        ({ response, url: safe } = await fetchPublic(safe.toString(), {
          ...(lookup ? { lookup } : {}),
          fetchImpl,
          init: { headers: { Accept: accept, "User-Agent": USER_AGENT }, signal: controller.signal },
        }));
      } catch (error) {
        if (controller.signal.aborted || error?.name === "AbortError")
          throw new ToolbeltError("TIMEOUT", "That source took too long to answer.");
        if (error?.code === "URL_NOT_ALLOWED" || error?.code === "TOO_MANY_REDIRECTS")
          throw new ToolbeltError("UNREACHABLE", error.message);
        throw new ToolbeltError("UNREACHABLE", "I could not reach that source.");
      }
      if (response.status === 404) throw new ToolbeltError("NOT_FOUND", "That source does not exist.");
      if (!response.ok) throw new ToolbeltError("HTTP_ERROR", `That source answered with HTTP ${response.status}.`);
      const declared = Number(response.headers?.get?.("content-length"));
      if (Number.isFinite(declared) && declared > maxBytes)
        throw new ToolbeltError("TOO_LARGE", "That file is too large for me to read safely.");
      const buffer = Buffer.from(await response.arrayBuffer());
      if (buffer.length > maxBytes) throw new ToolbeltError("TOO_LARGE", "That file is too large.");
      return { url: safe.toString(), status: response.status, body: buffer };
    } finally {
      clearTimeout(timer);
    }
  }

  async function getJson(url, options) {
    const { body } = await get(url, options);
    try {
      return JSON.parse(body.toString("utf8"));
    } catch {
      throw new ToolbeltError("BAD_PAYLOAD", "That source returned something unreadable.");
    }
  }

  async function geocode(place) {
    const payload = await getJson(
      `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(place)}&count=1&language=en&format=json`,
    );
    const hit = payload?.results?.[0];
    if (!hit) throw new ToolbeltError("NO_PLACE", `I couldn't find a place called ${place}.`);
    return { name: hit.name, country: hit.country ?? "", lat: hit.latitude, lon: hit.longitude };
  }

  async function getWeather(args) {
    const { city = homeCity } = weatherSchema.parse(args);
    const place = await geocode(city);
    const url =
      "https://api.open-meteo.com/v1/forecast?latitude=" +
      `${place.lat}&longitude=${place.lon}` +
      "&current=temperature_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m" +
      "&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max" +
      "&forecast_days=3&timezone=auto";
    const payload = await getJson(url);
    const current = payload?.current;
    const daily = payload?.daily;
    if (!current) throw new ToolbeltError("NO_WEATHER", "That weather source returned nothing useful.");
    const describe = (code) => WEATHER_CODES.get(Number(code)) || "unclear skies";
    const lines = [
      `${place.name}${place.country ? `, ${place.country}` : ""} — ${describe(current.weather_code)}`,
      `${Math.round(current.temperature_2m)}°C, feels like ${Math.round(current.apparent_temperature)}°C`,
      `wind ${Math.round(current.wind_speed_10m)} km/h, rain now ${current.precipitation} mm`,
    ];
    if (daily?.time?.length) {
      lines.push("", "Next days:");
      daily.time.slice(0, 3).forEach((day, index) => {
        lines.push(
          `${day}: ${Math.round(daily.temperature_2m_min[index])}–${Math.round(daily.temperature_2m_max[index])}°C, ` +
            `${daily.precipitation_probability_max[index] ?? 0}% rain`,
        );
      });
    }
    audit("weather", { city: place.name });
    return { ok: true, city: place.name, text: untrusted(`Weather — ${place.name}`, lines.join("\n")) };
  }

  async function findPlace(args) {
    const { query } = placeSchema.parse(args);
    const payload = await getJson(
      `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(query)}&format=jsonv2&limit=3`,
    );
    const results = (Array.isArray(payload) ? payload : []).map((item) => ({
      name: String(item.display_name || ""),
      lat: Number(item.lat),
      lon: Number(item.lon),
      type: String(item.type || ""),
    }));
    if (!results.length) throw new ToolbeltError("NO_PLACE", `I couldn't find ${query}.`);
    audit("find_place", { query, results: results.length });
    return {
      ok: true,
      results,
      text: untrusted(
        `Places for "${query}"`,
        results.map((r, i) => `${i + 1}. ${r.name}${r.type ? ` (${r.type})` : ""}\n${r.lat}, ${r.lon}`).join("\n\n"),
      ),
    };
  }

  async function getRoute(args) {
    const { from, to } = routeSchema.parse(args);
    const [a, b] = await Promise.all([geocode(from), geocode(to)]);
    const payload = await getJson(
      `https://router.project-osrm.org/route/v1/driving/${a.lon},${a.lat};${b.lon},${b.lat}?overview=false`,
    );
    const route = payload?.routes?.[0];
    if (!route) throw new ToolbeltError("NO_ROUTE", "I couldn't find a driving route between those.");
    const km = Math.round(route.distance / 100) / 10;
    const minutes = Math.round(route.duration / 60);
    audit("get_route", { from: a.name, to: b.name, km });
    return {
      ok: true,
      distanceKm: km,
      minutes,
      text: untrusted(
        `Route — ${a.name} to ${b.name}`,
        `${km} km, about ${Math.floor(minutes / 60) ? `${Math.floor(minutes / 60)}h ` : ""}${minutes % 60}min driving.`,
      ),
    };
  }

  async function convertCurrency(args) {
    const { amount = 1, from, to } = currencySchema.parse(args);
    const base = from.toUpperCase();
    const target = to.toUpperCase();
    const payload = await getJson(`https://open.er-api.com/v6/latest/${base}`);
    const rate = payload?.rates?.[target];
    if (!rate) throw new ToolbeltError("NO_RATE", `I have no rate for ${base} to ${target}.`);
    const converted = Math.round(amount * rate * 100) / 100;
    audit("convert_currency", { from: base, to: target, amount });
    return {
      ok: true,
      rate,
      converted,
      text: untrusted(
        `${base} to ${target}`,
        `${amount} ${base} = ${converted} ${target} (1 ${base} = ${rate} ${target}). Source updated ${payload.time_last_update_utc || "recently"}.`,
      ),
    };
  }

  async function cryptoPrice(args) {
    const { coins, vs = "usd" } = cryptoSchema.parse(args);
    const ids = [...new Set(coins.map((coin) => COIN_IDS.get(coin.toLowerCase()) || coin.toLowerCase()))];
    const quote = vs.toLowerCase();
    const payload = await getJson(
      `https://api.coingecko.com/api/v3/simple/price?ids=${ids.join(",")}&vs_currencies=${quote},usd&include_24hr_change=true`,
    );
    const lines = ids
      .filter((id) => payload?.[id])
      .map((id) => {
        const row = payload[id];
        const change = row[`${quote}_24h_change`] ?? row.usd_24h_change;
        return (
          `${id}: ${row[quote]?.toLocaleString?.("en-US") ?? row[quote]} ${quote.toUpperCase()}` +
          (typeof change === "number" ? ` (${change >= 0 ? "+" : ""}${change.toFixed(2)}% 24h)` : "")
        );
      });
    if (!lines.length) throw new ToolbeltError("NO_COIN", "That price source knew none of those coins.");
    audit("crypto_price", { ids, vs: quote });
    return { ok: true, text: untrusted("Crypto prices", lines.join("\n")) };
  }

  async function checkSite(args) {
    const { url } = siteSchema.parse(args);
    const started = Date.now();
    let response;
    try {
      response = await get(url, { accept: "text/html,*/*;q=0.8" });
    } catch (error) {
      audit("check_site", { host: safeHost(url), status: error.code, ms: Date.now() - started });
      return {
        ok: false,
        code: error.code,
        message: `${safeHost(url)} did not answer normally (${error.message})`,
      };
    }
    const ms = Date.now() - started;
    const html = response.body.toString("utf8");
    const title = stripTags(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || "");
    audit("check_site", { host: safeHost(url), status: response.status, ms });
    return {
      ok: true,
      status: response.status,
      ms,
      text: untrusted(
        `Site check — ${safeHost(url)}`,
        `HTTP ${response.status} in ${ms} ms.${title ? ` Title: ${title}` : ""}`,
      ),
    };
  }

  async function readPdf(args) {
    const { url } = pdfSchema.parse(args);
    const { body } = await get(url, { accept: "application/pdf,*/*;q=0.8" });
    const text = await extractPdfText(body);
    if (!text || text.length < 20)
      throw new ToolbeltError("NO_TEXT", "That PDF has no text layer — it looks scanned, so there's nothing to read.");
    audit("read_pdf", { host: safeHost(url), chars: text.length });
    return { ok: true, chars: text.length, text: untrusted(`PDF — ${safeHost(url)}`, text) };
  }

  async function readFeed(args) {
    const { url, limit = 5 } = feedSchema.parse(args);
    const { body } = await get(url, {
      accept: "application/rss+xml,application/atom+xml,application/xml,text/xml,*/*",
    });
    const entries = parseFeed(body.toString("utf8"), limit);
    if (!entries.length) throw new ToolbeltError("EMPTY_FEED", "That feed had no readable entries.");
    audit("read_feed", { host: safeHost(url), entries: entries.length });
    const text = entries
      .map(
        (e, i) =>
          `${i + 1}. ${e.title}\n${e.link}${e.published ? `\n${e.published}` : ""}${e.summary ? `\n${e.summary}` : ""}`,
      )
      .join("\n\n");
    return { ok: true, entries, text: untrusted(`Feed — ${safeHost(url)}`, text) };
  }

  async function redditPosts(args) {
    const { subreddit, sort = "hot", limit = 5 } = redditSchema.parse(args);
    const name = subreddit.replace(/^\/?r\//i, "");
    let posts;
    try {
      const payload = await getJson(
        `https://www.reddit.com/r/${encodeURIComponent(name)}/${sort}.json?limit=${limit}&raw_json=1`,
        { accept: "application/json" },
      );
      posts = (payload?.data?.children || [])
        .map((child) => child?.data)
        .filter(Boolean)
        .map((post) => ({
          title: String(post.title || ""),
          score: Number(post.score) || 0,
          comments: Number(post.num_comments) || 0,
          url: `https://reddit.com${post.permalink || ""}`,
        }));
    } catch {
      // Reddit blocks its JSON API from many datacenter IPs but serves the same
      // listing as an Atom feed. Scores are lost; the posts are not.
      const { body } = await get(`https://www.reddit.com/r/${encodeURIComponent(name)}/${sort}/.rss?limit=${limit}`, {
        accept: "application/atom+xml",
      });
      posts = parseFeed(body.toString("utf8"), limit).map((entry) => ({
        title: entry.title,
        score: null,
        comments: null,
        url: entry.link,
      }));
    }
    if (!posts.length) throw new ToolbeltError("EMPTY_SUB", `r/${name} returned no posts.`);
    audit("reddit_posts", { subreddit: name, sort, posts: posts.length });
    return {
      ok: true,
      posts,
      text: untrusted(
        `r/${name} — ${sort}`,
        posts
          .map((p, i) =>
            p.score === null
              ? `${i + 1}. ${p.title}\n${p.url}`
              : `${i + 1}. ${p.title}\n${p.score} points, ${p.comments} comments\n${p.url}`,
          )
          .join("\n\n"),
      ),
    };
  }

  async function youtubeChannel(args) {
    const { channel, limit = 5 } = youtubeSchema.parse(args);
    let channelId = channel.match(/(UC[\w-]{22})/)?.[1];
    if (!channelId) {
      const handle = channel.includes("youtube.com") ? channel : `@${channel.replace(/^@/, "")}`;
      const page = channel.startsWith("http") ? channel : `https://www.youtube.com/${handle}`;
      const { body } = await get(page, { accept: "text/html" });
      const html = body.toString("utf8");
      channelId = html.match(/"channelId":"(UC[\w-]{22})"/)?.[1] || html.match(/channel\/(UC[\w-]{22})/)?.[1] || "";
    }
    if (!channelId) throw new ToolbeltError("NO_CHANNEL", "I couldn't resolve that channel.");
    const { body } = await get(`https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}`, {
      accept: "application/atom+xml",
    });
    const entries = parseFeed(body.toString("utf8"), limit);
    if (!entries.length) throw new ToolbeltError("EMPTY_CHANNEL", "That channel has no recent videos in its feed.");
    audit("youtube_channel", { channelId, entries: entries.length });
    return {
      ok: true,
      channelId,
      entries,
      text: untrusted(
        `YouTube — ${channelId}`,
        entries.map((e, i) => `${i + 1}. ${e.title}\n${e.link}${e.published ? `\n${e.published}` : ""}`).join("\n\n"),
      ),
    };
  }

  async function mastodonPosts(args) {
    const { account, tag, server = "mastodon.social", limit = 5 } = mastodonSchema.parse(args);
    const host = server.replace(/^https?:\/\//, "").replace(/\/.*$/, "");
    let path;
    if (tag) {
      path = `/api/v1/timelines/tag/${encodeURIComponent(tag.replace(/^#/, ""))}?limit=${limit}`;
    } else if (account) {
      const lookup = await getJson(
        `https://${host}/api/v2/search?q=${encodeURIComponent(account)}&type=accounts&limit=1&resolve=true`,
      );
      const id = lookup?.accounts?.[0]?.id;
      if (!id) throw new ToolbeltError("NO_ACCOUNT", `I couldn't find ${account} on ${host}.`);
      path = `/api/v1/accounts/${id}/statuses?limit=${limit}&exclude_replies=true`;
    } else {
      throw new ToolbeltError("INVALID_TOOL_ARGS", "Give me an account or a hashtag.");
    }
    const payload = await getJson(`https://${host}${path}`);
    const posts = (Array.isArray(payload) ? payload : []).slice(0, limit).map((status) => ({
      text: stripTags(status.content).slice(0, 280),
      url: String(status.url || ""),
      at: String(status.created_at || ""),
    }));
    if (!posts.length) throw new ToolbeltError("EMPTY_TIMELINE", "Nothing recent there.");
    audit("mastodon_posts", { host, tag: tag || null, account: account || null, posts: posts.length });
    return {
      ok: true,
      posts,
      text: untrusted(
        `Mastodon — ${tag ? `#${tag}` : account} on ${host}`,
        posts.map((p, i) => `${i + 1}. ${p.text}\n${p.url}`).join("\n\n"),
      ),
    };
  }

  async function blueskyPosts(args) {
    const { account, query, limit = 5 } = blueskySchema.parse(args);
    const base = "https://public.api.bsky.app/xrpc";
    let posts;
    if (query) {
      const payload = await getJson(`${base}/app.bsky.feed.searchPosts?q=${encodeURIComponent(query)}&limit=${limit}`);
      posts = (payload?.posts || []).map((post) => ({
        author: String(post.author?.handle || ""),
        text: String(post.record?.text || "").slice(0, 280),
        at: String(post.record?.createdAt || ""),
      }));
    } else if (account) {
      const handle = account.replace(/^@/, "");
      const payload = await getJson(
        `${base}/app.bsky.feed.getAuthorFeed?actor=${encodeURIComponent(handle)}&limit=${limit}`,
      );
      posts = (payload?.feed || [])
        .map((item) => item?.post)
        .filter(Boolean)
        .map((post) => ({
          author: String(post.author?.handle || handle),
          text: String(post.record?.text || "").slice(0, 280),
          at: String(post.record?.createdAt || ""),
        }));
    } else {
      throw new ToolbeltError("INVALID_TOOL_ARGS", "Give me an account or a search query.");
    }
    if (!posts.length) throw new ToolbeltError("EMPTY_TIMELINE", "Nothing recent there.");
    audit("bluesky_posts", { account: account || null, query: query || null, posts: posts.length });
    return {
      ok: true,
      posts,
      text: untrusted(
        `Bluesky — ${query ? `"${query}"` : account}`,
        posts.map((p, i) => `${i + 1}. @${p.author}: ${p.text}${p.at ? `\n${p.at}` : ""}`).join("\n\n"),
      ),
    };
  }

  async function agenda(args) {
    const { days = 7 } = agendaSchema.parse(args);
    const start = Number(now());
    const end = start + days * 86_400_000;
    const events = db
      ? db
          .prepare("SELECT title, starts_at, ends_at FROM events WHERE starts_at BETWEEN ? AND ? ORDER BY starts_at")
          .all(start, end)
      : [];
    const reminders = db
      ? db
          .prepare(
            "SELECT text, due_at FROM reminders WHERE sent_at IS NULL AND due_at BETWEEN ? AND ? ORDER BY due_at",
          )
          .all(start, end)
      : [];
    const fmt = (ts) =>
      new Intl.DateTimeFormat("en-GB", {
        timeZone: localZone,
        weekday: "short",
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      }).format(new Date(ts));
    const lines = [
      ...events.map((e) => `${fmt(e.starts_at)} — ${e.title}`),
      ...reminders.map((r) => `${fmt(r.due_at)} — reminder: ${r.text}`),
    ];
    audit("agenda", { days, events: events.length, reminders: reminders.length });
    return {
      ok: true,
      text: untrusted(`Agenda — next ${days} days`, lines.length ? lines.join("\n") : "Nothing scheduled."),
    };
  }

  function safeHost(url) {
    try {
      return new URL(String(url).startsWith("http") ? url : `https://${url}`).hostname;
    } catch {
      return String(url).slice(0, 60);
    }
  }

  const handlers = {
    get_weather: getWeather,
    find_place: findPlace,
    get_route: getRoute,
    convert_currency: convertCurrency,
    crypto_price: cryptoPrice,
    check_site: checkSite,
    read_pdf: readPdf,
    read_feed: readFeed,
    reddit_posts: redditPosts,
    youtube_channel: youtubeChannel,
    mastodon_posts: mastodonPosts,
    bluesky_posts: blueskyPosts,
    agenda,
  };

  return {
    toolDefinitions: toolbeltDefinitions,
    handles: (name) => Object.hasOwn(handlers, name),
    async execute(name, args) {
      const handler = handlers[name];
      if (!handler) return { ok: false, code: "UNKNOWN_TOOL", message: `There is no tool named ${name}.` };
      try {
        return await handler(args);
      } catch (error) {
        if (error instanceof z.ZodError)
          return { ok: false, code: "INVALID_TOOL_ARGS", message: "Those arguments were not valid." };
        if (error instanceof ToolbeltError) {
          audit(`${name}_failed`, { code: error.code });
          return { ok: false, code: error.code, message: error.message };
        }
        return { ok: false, code: "TOOL_FAILED", message: "That tool could not complete safely." };
      }
    },
  };
}
