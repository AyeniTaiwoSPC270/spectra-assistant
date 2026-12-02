import { z } from "zod";
import { assertPublicUrl, fetchPublic } from "./web.js";
import { parseFeed } from "./toolbelt.js";

/**
 * Keyless reference tools: Wikipedia, a dictionary, Hacker News, arXiv, Open
 * Library, GDELT world news, GitHub and npm.
 *
 * None of these need an account, so they are always on. Everything they return
 * is untrusted third-party text and is wrapped as such.
 */

const TIMEOUT_MS = 12_000;
const MAX_BYTES = 3 * 1024 * 1024;
const TEXT_LIMIT = 6000;
const USER_AGENT = "Spectra/1.0 (+personal assistant)";

export class KnowledgeError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "KnowledgeError";
    this.code = code;
  }
}

const querySchema = z.object({ query: z.string().trim().min(1).max(200) }).strict();
const limitedSchema = z
  .object({ query: z.string().trim().min(1).max(200), limit: z.number().int().min(1).max(10).optional() })
  .strict();
const wordSchema = z.object({ word: z.string().trim().min(1).max(60) }).strict();
// Headlines are a different question from a search: "what is happening in Nigeria" has
// no query to type, so the topic sections WhatsApp's own news surface exposes are named
// directly. Unknown topics fall back to the country's top stories instead of failing.
const NEWS_TOPICS = {
  top: null,
  world: "WORLD",
  nation: "NATION",
  business: "BUSINESS",
  technology: "TECHNOLOGY",
  entertainment: "ENTERTAINMENT",
  sports: "SPORTS",
  science: "SCIENCE",
  health: "HEALTH",
};
const NEWS_COUNTRIES = {
  NG: "Nigeria",
  US: "the United States",
  GB: "the United Kingdom",
  GH: "Ghana",
  KE: "Kenya",
  ZA: "South Africa",
  CA: "Canada",
  IN: "India",
  AU: "Australia",
  AE: "the UAE",
};
const newsSchema = z
  .object({
    topic: z.string().trim().max(30).optional(),
    country: z.string().trim().max(40).optional(),
    limit: z.number().int().min(1).max(10).optional(),
  })
  .strict();
const repoSchema = z.object({ repo: z.string().trim().min(3).max(140) }).strict();
const packageSchema = z.object({ name: z.string().trim().min(1).max(140) }).strict();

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

export const knowledgeToolDefinitions = [
  fn("wikipedia", "Look up a topic on Wikipedia and get a summary.", { query: { type: "string" } }, ["query"]),
  fn(
    "define_word",
    "Dictionary definition, pronunciation and examples for a word.",
    {
      word: { type: "string" },
    },
    ["word"],
  ),
  fn(
    "hacker_news",
    "Search Hacker News for stories and comments about a topic.",
    { query: { type: "string" }, limit: { type: "integer", minimum: 1, maximum: 10 } },
    ["query"],
  ),
  fn(
    "arxiv_search",
    "Find academic papers on arXiv by topic.",
    { query: { type: "string" }, limit: { type: "integer", minimum: 1, maximum: 10 } },
    ["query"],
  ),
  fn(
    "find_book",
    "Search Open Library for books by title, author or subject.",
    {
      query: { type: "string" },
      limit: { type: "integer", minimum: 1, maximum: 10 },
    },
    ["query"],
  ),
  fn(
    "world_news",
    "Search recent news coverage about any subject or person. Use when he names a topic, team, company or person and asks what is being said. Returns dated headlines with their links; empty or rate-limited sources say so with a code rather than an empty list. For \"what's happening\" without a subject, use news_headlines instead.",
    { query: { type: "string" }, limit: { type: "integer", minimum: 1, maximum: 10 } },
    ["query"],
  ),
  fn(
    "news_headlines",
    "Top stories right now, by topic and country, when he asks for the news without naming a subject: \"what's the news\", \"any news today\", \"what's happening in Nigeria\", \"tech news\", \"sports headlines\", \"world news\". Topic is one of top (default), world, nation, business, technology, entertainment, sports, science, health; country is a two-letter code or a country name and defaults to Nigeria. Returns up to ten headlines with their publisher and link, newest first and de-duplicated. It reads Google News RSS, so a topic with nothing fresh returns NO_RESULTS and an unreachable feed returns UNREACHABLE; it never invents a story to fill the list.",
    {
      topic: {
        type: "string",
        description: "top, world, nation, business, technology, entertainment, sports, science or health",
      },
      country: { type: "string", description: "Two-letter code or country name, e.g. NG, US, GB or Nigeria" },
      limit: { type: "integer", minimum: 1, maximum: 10 },
    },
  ),
  fn(
    "github_repo",
    "Stats, language, stars and latest release for a public GitHub repository.",
    {
      repo: { type: "string", description: "owner/name" },
    },
    ["repo"],
  ),
  fn(
    "npm_package",
    "Latest version, description, licence and publish date of an npm package.",
    {
      name: { type: "string" },
    },
    ["name"],
  ),
];

function decodeEntities(value) {
  return String(value)
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&");
}

function plain(value) {
  return decodeEntities(String(value ?? "").replace(/<[^>]*>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function untrusted(title, body) {
  const text = String(body ?? "").trim();
  return `${title}\n<untrusted>\n${text.length > TEXT_LIMIT ? `${text.slice(0, TEXT_LIMIT)}…` : text}\n</untrusted>`;
}

// lookup is injectable so tests resolve nothing; production uses the system resolver.
export function createKnowledgeTools({ env = process.env, db = null, fetchImpl = fetch, now = Date.now, lookup = undefined } = {}) {
  const timeoutMs = Number(env.WEB_FETCH_TIMEOUT_MS) || TIMEOUT_MS;
  const githubToken = String(env.GITHUB_TOKEN || "").trim();

  function audit(tool, detail) {
    if (!db) return;
    try {
      db.prepare("INSERT INTO audit_log(ts, actor, event, detail) VALUES (?, 'owner', ?, ?)").run(
        Number(now()),
        tool,
        JSON.stringify(detail),
      );
    } catch {
      // Audit trouble must not break a read.
    }
  }

  async function request(url, { accept = "application/json", headers = {}, raw = false } = {}) {
    let safe;
    try {
      safe = await assertPublicUrl(url, lookup ? { lookup } : {});
    } catch (error) {
      throw new KnowledgeError("UNREACHABLE", error?.message || "That address cannot be reached.");
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      let response;
      try {
        // Every redirect hop is checked too, as for every other fetch a source can steer.
        ({ response } = await fetchPublic(safe.toString(), {
          fetchImpl,
          ...(lookup ? { lookup } : {}),
          init: { headers: { Accept: accept, "User-Agent": USER_AGENT, ...headers }, signal: controller.signal },
        }));
      } catch (error) {
        if (controller.signal.aborted || error?.name === "AbortError")
          throw new KnowledgeError("TIMEOUT", "That source took too long to answer.");
        throw new KnowledgeError("UNREACHABLE", "I could not reach that source.");
      }
      if (response.status === 404) throw new KnowledgeError("NOT_FOUND", "That source does not exist.");
      if (response.status === 429) throw new KnowledgeError("RATE_LIMITED", "That source says I'm asking too often.");
      if (!response.ok) throw new KnowledgeError("HTTP_ERROR", `That source answered with HTTP ${response.status}.`);
      const buffer = Buffer.from(await response.arrayBuffer());
      if (buffer.length > MAX_BYTES) throw new KnowledgeError("TOO_LARGE", "That answer is too large to read.");
      if (raw) return buffer.toString("utf8");
      try {
        return JSON.parse(buffer.toString("utf8"));
      } catch {
        throw new KnowledgeError("BAD_PAYLOAD", "That source returned something unreadable.");
      }
    } finally {
      clearTimeout(timer);
    }
  }

  async function wikipedia(args) {
    const { query } = querySchema.parse(args);
    const search = await request(
      `https://en.wikipedia.org/w/api.php?action=opensearch&search=${encodeURIComponent(query)}&limit=1&format=json`,
    );
    const title = search?.[1]?.[0];
    if (!title) throw new KnowledgeError("NO_ARTICLE", `I found no Wikipedia article for ${query}.`);
    const summary = await request(
      `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, "_"))}`,
    );
    audit("wikipedia", { query, title });
    return {
      ok: true,
      title,
      url: summary?.content_urls?.desktop?.page || `https://en.wikipedia.org/wiki/${encodeURIComponent(title)}`,
      text: untrusted(
        `Wikipedia — ${title}`,
        `${plain(summary?.extract) || "(no summary)"}\n${summary?.content_urls?.desktop?.page || ""}`,
      ),
    };
  }

  async function defineWord(args) {
    const { word } = wordSchema.parse(args);
    const payload = await request(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`);
    const entry = Array.isArray(payload) ? payload[0] : null;
    if (!entry) throw new KnowledgeError("NO_WORD", `I found no definition for "${word}".`);
    const lines = [];
    for (const meaning of (entry.meanings || []).slice(0, 3)) {
      const defs = (meaning.definitions || []).slice(0, 2).map((d) => `  - ${d.definition}`);
      lines.push(`${meaning.partOfSpeech}:`, ...defs);
    }
    const phonetic = entry.phonetic || entry.phonetics?.find((p) => p.text)?.text || "";
    audit("define_word", { word });
    return { ok: true, text: untrusted(`Definition — ${word}${phonetic ? ` ${phonetic}` : ""}`, lines.join("\n")) };
  }

  async function hackerNews(args) {
    const { query, limit = 5 } = limitedSchema.parse(args);
    const payload = await request(`https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(query)}&tags=story`);
    const hits = (payload?.hits || []).slice(0, limit).map((hit) => ({
      title: String(hit.title || hit.story_title || ""),
      points: Number(hit.points) || 0,
      comments: Number(hit.num_comments) || 0,
      url: hit.url || `https://news.ycombinator.com/item?id=${hit.objectID}`,
    }));
    if (!hits.length) throw new KnowledgeError("NO_RESULTS", `Nothing on Hacker News about ${query}.`);
    audit("hacker_news", { query, hits: hits.length });
    return {
      ok: true,
      hits,
      text: untrusted(
        `Hacker News — ${query}`,
        hits.map((h, i) => `${i + 1}. ${h.title}\n${h.points} points, ${h.comments} comments\n${h.url}`).join("\n\n"),
      ),
    };
  }

  async function arxivSearch(args) {
    const { query, limit = 5 } = limitedSchema.parse(args);
    const xml = await request(
      `http://export.arxiv.org/api/query?search_query=all:${encodeURIComponent(query)}&start=0&max_results=${limit}`,
      { accept: "application/atom+xml", raw: true },
    );
    const entries = parseFeed(xml, limit).map((entry) => ({
      title: plain(entry.title),
      link: entry.link,
      published: entry.published,
      summary: entry.summary,
    }));
    if (!entries.length) throw new KnowledgeError("NO_RESULTS", `I found no papers on ${query}.`);
    audit("arxiv_search", { query, entries: entries.length });
    return {
      ok: true,
      entries,
      text: untrusted(
        `arXiv — ${query}`,
        entries.map((e, i) => `${i + 1}. ${e.title}\n${e.link}\n${e.summary}`).join("\n\n"),
      ),
    };
  }

  async function findBook(args) {
    const { query, limit = 5 } = limitedSchema.parse(args);
    const payload = await request(
      `https://openlibrary.org/search.json?q=${encodeURIComponent(query)}&limit=${limit}&fields=title,author_name,first_publish_year,key`,
    );
    const books = (payload?.docs || []).map((book) => ({
      title: String(book.title || ""),
      author: (book.author_name || []).slice(0, 2).join(", "),
      year: book.first_publish_year ?? null,
      url: book.key ? `https://openlibrary.org${book.key}` : "",
    }));
    if (!books.length) throw new KnowledgeError("NO_RESULTS", `I found no books for ${query}.`);
    audit("find_book", { query, books: books.length });
    return {
      ok: true,
      books,
      text: untrusted(
        `Books — ${query}`,
        books
          .map(
            (b, i) =>
              `${i + 1}. ${b.title}${b.author ? ` — ${b.author}` : ""}${b.year ? ` (${b.year})` : ""}\n${b.url}`,
          )
          .join("\n\n"),
      ),
    };
  }

  async function worldNews(args) {
    const { query, limit = 5 } = limitedSchema.parse(args);
    // News RSS rather than GDELT: GDELT rate-limits hard and stops answering
    // from cloud IPs. Google News is tried first, Bing News as a fallback.
    const feeds = [
      `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=en-NG&gl=NG&ceid=NG:en`,
      `https://www.bing.com/news/search?q=${encodeURIComponent(query)}&format=RSS`,
    ];
    let entries = [];
    let lastError = null;
    for (const feed of feeds) {
      try {
        const xml = await request(feed, { accept: "application/rss+xml,application/xml,text/xml", raw: true });
        entries = parseFeed(xml, limit);
        if (entries.length) break;
      } catch (error) {
        lastError = error;
      }
    }
    if (!entries.length) throw lastError || new KnowledgeError("NO_RESULTS", `No recent coverage about ${query}.`);
    const articles = entries.slice(0, limit).map((entry) => ({
      title: plain(entry.title),
      url: entry.link,
      at: entry.published,
    }));
    if (!articles.length) throw new KnowledgeError("NO_RESULTS", `No recent coverage about ${query}.`);
    audit("world_news", { query, articles: articles.length });
    return {
      ok: true,
      articles,
      text: untrusted(
        `News — ${query}`,
        articles.map((a, i) => `${i + 1}. ${a.title}\n${a.at ? `${a.at}\n` : ""}${a.url}`).join("\n\n"),
      ),
    };
  }

  function newsTopicOf(value) {
    const asked = String(value || "").trim().toLowerCase();
    if (!asked) return "top";
    if (Object.hasOwn(NEWS_TOPICS, asked)) return asked;
    const aliases = {
      tech: "technology",
      naija: "nation",
      nigeria: "nation",
      politics: "nation",
      football: "sports",
      sport: "sports",
      biz: "business",
      economy: "business",
      showbiz: "entertainment",
      global: "world",
      international: "world",
    };
    return aliases[asked] || "top";
  }

  function newsCountryOf(value, fallback = "NG") {
    const asked = String(value || "").trim();
    if (!asked) return fallback.toUpperCase();
    const upper = asked.toUpperCase();
    if (/^[A-Z]{2}$/.test(upper)) return upper;
    const named = Object.entries(NEWS_COUNTRIES).find(
      ([, name]) => name.toLowerCase().replace(/^the /, "") === asked.toLowerCase(),
    );
    return named ? named[0] : fallback.toUpperCase();
  }

  function newsFeed(country, topic) {
    const section = NEWS_TOPICS[topic];
    const hl = `en-${country}`;
    return section
      ? `https://news.google.com/rss/headlines/section/topic/${section}?hl=${hl}&gl=${country.toLowerCase()}&ceid=${country}:en`
      : `https://news.google.com/rss?hl=${hl}&gl=${country.toLowerCase()}&ceid=${country}:en`;
  }

  /**
   * Top stories, not a search. "What's in the news" has no query to type, so the
   * topic section is read directly; an empty section falls back to the country's top
   * stories instead of answering with nothing.
   */
  async function newsHeadlines(args) {
    const { topic: rawTopic, country: rawCountry, limit = 6 } = newsSchema.parse(args);
    const topic = newsTopicOf(rawTopic);
    const fallbackCountry = String(env.NEWS_COUNTRY || "NG");
    const country = newsCountryOf(rawCountry, fallbackCountry);
    const feeds = [newsFeed(country, topic)];
    if (topic !== "top") feeds.push(newsFeed(country, "top"));
    let entries = [];
    let lastError = null;
    for (const feed of feeds) {
      try {
        const xml = await request(feed, { accept: "application/rss+xml,application/xml,text/xml", raw: true });
        const parsed = parseFeed(xml, limit * 4);
        if (parsed.length) {
          entries = parsed;
          break;
        }
      } catch (error) {
        lastError = error;
      }
    }
    const where = NEWS_COUNTRIES[country] || country;
    if (!entries.length)
      throw lastError || new KnowledgeError("NO_RESULTS", `No headlines came back for ${topic === "top" ? "the top stories" : topic} in ${where}.`);
    const seen = new Set();
    const headlines = [];
    for (const entry of entries) {
      const full = plain(entry.title);
      // Google appends " - Publisher" to every headline; the publisher is the source,
      // not part of the story title.
      const cut = full.lastIndexOf(" - ");
      const title = cut > 0 ? full.slice(0, cut) : full;
      const source = cut > 0 ? full.slice(cut + 3) : "";
      const key = title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      headlines.push({ title, source: source || null, at: entry.published || null, url: entry.link });
      if (headlines.length >= limit) break;
    }
    if (!headlines.length)
      throw new KnowledgeError("NO_RESULTS", `No headlines came back for ${topic === "top" ? "the top stories" : topic} in ${where}.`);
    const label = `${topic === "top" ? "Top stories" : `${topic[0].toUpperCase()}${topic.slice(1)}`} — ${where}`;
    audit("news_headlines", { topic, country, headlines: headlines.length });
    return {
      ok: true,
      topic,
      country,
      label,
      headlines,
      text: untrusted(
        label,
        headlines
          .map(
            (h, i) =>
              `${i + 1}. ${h.title}${h.source ? ` — ${h.source}` : ""}${h.at ? `\n${h.at}` : ""}\n${h.url}`,
          )
          .join("\n\n"),
      ),
    };
  }

  async function githubRepo(args) {
    const { repo } = repoSchema.parse(args);
    const name = repo.replace(/^https?:\/\/github\.com\//i, "").replace(/\.git$/, "");
    const headers = githubToken ? { Authorization: `Bearer ${githubToken}` } : {};
    const payload = await request(`https://api.github.com/repos/${name}`, { headers });
    const release = await request(`https://api.github.com/repos/${name}/releases/latest`, { headers }).catch(
      () => null,
    );
    audit("github_repo", { repo: name, stars: payload?.stargazers_count });
    const lines = [
      `${payload.full_name} — ${payload.description || "(no description)"}`,
      `${payload.stargazers_count} stars, ${payload.forks_count} forks, ${payload.open_issues_count} open issues`,
      `language ${payload.language || "unknown"}, licence ${payload.license?.spdx_id || "none"}`,
      `last push ${payload.pushed_at}`,
      release?.tag_name ? `latest release ${release.tag_name} (${release.published_at})` : "no releases",
    ];
    return { ok: true, text: untrusted(`GitHub — ${name}`, lines.join("\n")) };
  }

  async function npmPackage(args) {
    const { name } = packageSchema.parse(args);
    const payload = await request(`https://registry.npmjs.org/${encodeURIComponent(name)}/latest`);
    audit("npm_package", { name, version: payload?.version });
    const lines = [
      `${name}@${payload.version} — ${payload.description || "(no description)"}`,
      `licence ${payload.license || "unknown"}`,
      payload.deprecated ? `DEPRECATED: ${payload.deprecated}` : "",
    ].filter(Boolean);
    return { ok: true, version: payload.version, text: untrusted(`npm — ${name}`, lines.join("\n")) };
  }

  const handlers = {
    wikipedia,
    define_word: defineWord,
    hacker_news: hackerNews,
    arxiv_search: arxivSearch,
    find_book: findBook,
    world_news: worldNews,
    news_headlines: newsHeadlines,
    github_repo: githubRepo,
    npm_package: npmPackage,
  };

  return {
    toolDefinitions: knowledgeToolDefinitions,
    handles: (name) => Object.hasOwn(handlers, name),
    async execute(name, args) {
      const handler = handlers[name];
      if (!handler) return { ok: false, code: "UNKNOWN_TOOL", message: `There is no tool named ${name}.` };
      try {
        return await handler(args);
      } catch (error) {
        if (error instanceof z.ZodError)
          return { ok: false, code: "INVALID_TOOL_ARGS", message: "Those arguments were not valid." };
        if (error instanceof KnowledgeError) return { ok: false, code: error.code, message: error.message };
        return { ok: false, code: "TOOL_FAILED", message: "That tool could not complete safely." };
      }
    },
  };
}
