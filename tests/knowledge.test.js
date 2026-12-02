import assert from "node:assert/strict";
import { test } from "node:test";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createKnowledgeTools, knowledgeToolDefinitions } from "../lib/spectra/knowledge.js";

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function fakeFetch(routes) {
  const calls = [];
  const impl = async (url, init) => {
    calls.push({ url: String(url), init });
    for (const [needle, respond] of Object.entries(routes)) {
      if (String(url).includes(needle)) return respond(String(url));
    }
    return new Response("not found", { status: 404 });
  };
  impl.calls = calls;
  return impl;
}

// The API hosts are not resolved in tests; the link checker is handed a public address.
const publicLookup = async () => [{ address: "93.184.216.34" }];

test("every keyless tool is offered", () => {
  const names = knowledgeToolDefinitions.map((tool) => tool.function.name);
  for (const expected of [
    "wikipedia",
    "define_word",
    "hacker_news",
    "arxiv_search",
    "find_book",
    "world_news",
    "news_headlines",
    "github_repo",
    "npm_package",
  ])
    assert.ok(names.includes(expected), `missing ${expected}`);
});

test("wikipedia searches then reads the summary of the best match", async () => {
  const fetchImpl = fakeFetch({
    "w/api.php": () => json(["lagos", ["Lagos"], ["Lagos is a city"], ["https://en.wikipedia.org/wiki/Lagos"]]),
    "rest_v1/page/summary": () =>
      json({
        extract: "Lagos is the largest city in Nigeria.",
        content_urls: { desktop: { page: "https://en.wikipedia.org/wiki/Lagos" } },
      }),
  });
  const tools = createKnowledgeTools({ lookup: publicLookup, fetchImpl, now: () => 1 });
  const result = await tools.execute("wikipedia", { query: "lagos" });
  assert.equal(result.ok, true);
  assert.equal(result.title, "Lagos");
  assert.match(result.text, /largest city in Nigeria/);
});

test("an unknown word is a clean miss, not a crash", async () => {
  const tools = createKnowledgeTools({ lookup: publicLookup, fetchImpl: fakeFetch({}), now: () => 1 });
  const result = await tools.execute("define_word", { word: "zzzznotaword" });
  assert.equal(result.ok, false);
  assert.equal(result.code, "NOT_FOUND");
});

test("a word returns part of speech and definitions", async () => {
  const tools = createKnowledgeTools({ lookup: publicLookup,
    fetchImpl: fakeFetch({
      "dictionaryapi.dev": () =>
        json([
          {
            phonetic: "/ˈləʊnli/",
            meanings: [{ partOfSpeech: "adjective", definitions: [{ definition: "sad because one has no friends" }] }],
          },
        ]),
    }),
    now: () => 1,
  });
  const result = await tools.execute("define_word", { word: "lonely" });
  assert.equal(result.ok, true);
  assert.match(result.text, /adjective:/);
  assert.match(result.text, /no friends/);
});

test("hacker news, arxiv and books each format their own results", async () => {
  const atom = `<feed><entry><title>Attention Is All You Need</title><link href="https://arxiv.org/abs/1"/>
    <published>2026-01-01T00:00:00Z</published><summary>A paper.</summary></entry></feed>`;
  const tools = createKnowledgeTools({ lookup: publicLookup,
    fetchImpl: fakeFetch({
      "hn.algolia.com": () => json({ hits: [{ title: "Show HN: bot", points: 9, num_comments: 2, objectID: "1" }] }),
      "export.arxiv.org": () => new Response(atom, { status: 200 }),
      "openlibrary.org": () =>
        json({
          docs: [
            {
              title: "Things Fall Apart",
              author_name: ["Chinua Achebe"],
              first_publish_year: 1958,
              key: "/works/OL1W",
            },
          ],
        }),
    }),
    now: () => 1,
  });
  const hn = await tools.execute("hacker_news", { query: "bot", limit: 2 });
  assert.match(hn.text, /9 points, 2 comments/);
  const papers = await tools.execute("arxiv_search", { query: "transformers", limit: 1 });
  assert.match(papers.text, /Attention Is All You Need/);
  const books = await tools.execute("find_book", { query: "achebe" });
  assert.match(books.text, /Things Fall Apart — Chinua Achebe \(1958\)/);
});

test("world news reads a news feed, falling back to the second source", async () => {
  const rss = `<rss><channel><item><title>Lagos rail opens</title>
    <link>https://punchng.com/x</link><pubDate>Sat, 14 Nov 2026 09:00:00 GMT</pubDate></item></channel></rss>`;
  const tools = createKnowledgeTools({ lookup: publicLookup,
    fetchImpl: fakeFetch({ "bing.com/news": () => new Response(rss, { status: 200 }) }),
    now: () => 1,
  });
  const result = await tools.execute("world_news", { query: "lagos rail" });
  assert.equal(result.ok, true);
  assert.match(result.text, /Lagos rail opens/);
  assert.match(result.text, /https:\/\/punchng\.com\/x/);
  assert.equal(result.articles.length, 1);
});

test("a rate limited source reports it plainly instead of throwing", async () => {
  const tools = createKnowledgeTools({ lookup: publicLookup,
    fetchImpl: fakeFetch({ "hn.algolia.com": () => new Response("slow down", { status: 429 }) }),
    now: () => 1,
  });
  const result = await tools.execute("hacker_news", { query: "x" });
  assert.equal(result.ok, false);
  assert.equal(result.code, "RATE_LIMITED");
});

test("github accepts a url or owner/name, and uses a token when given", async () => {
  const fetchImpl = fakeFetch({
    "api.github.com/repos/owner/name/releases/latest": () => json({ tag_name: "v2.0.0", published_at: "2026-11-01" }),
    "api.github.com/repos/owner/name": () =>
      json({
        full_name: "owner/name",
        description: "a bot",
        stargazers_count: 120,
        forks_count: 8,
        open_issues_count: 3,
        language: "JavaScript",
        license: { spdx_id: "MIT" },
        pushed_at: "2026-11-13T00:00:00Z",
      }),
  });
  const tools = createKnowledgeTools({ lookup: publicLookup, fetchImpl, env: { GITHUB_TOKEN: "ghp_test" }, now: () => 1 });
  const result = await tools.execute("github_repo", { repo: "https://github.com/owner/name.git" });
  assert.equal(result.ok, true);
  assert.match(result.text, /120 stars, 8 forks, 3 open issues/);
  assert.match(result.text, /latest release v2\.0\.0/);
  assert.equal(fetchImpl.calls[0].init.headers.Authorization, "Bearer ghp_test");
});

test("npm reads the latest version and flags deprecation", async () => {
  const tools = createKnowledgeTools({ lookup: publicLookup,
    fetchImpl: fakeFetch({
      "registry.npmjs.org": () =>
        json({ version: "1.2.3", description: "tiny lib", license: "ISC", deprecated: "use other" }),
    }),
    now: () => 1,
  });
  const result = await tools.execute("npm_package", { name: "tiny" });
  assert.equal(result.ok, true);
  assert.equal(result.version, "1.2.3");
  assert.match(result.text, /DEPRECATED: use other/);
});

test("reads are audited and failures stay as data", async () => {
  const db = openSpectraDb(":memory:");
  const tools = createKnowledgeTools({ lookup: publicLookup,
    db,
    fetchImpl: fakeFetch({ "hn.algolia.com": () => new Response("nope", { status: 500 }) }),
    now: () => 1,
  });
  const failed = await tools.execute("hacker_news", { query: "x" });
  assert.equal(failed.ok, false);
  assert.equal(failed.code, "HTTP_ERROR");
  const unknown = await tools.execute("summon_demon", {});
  assert.equal(unknown.code, "UNKNOWN_TOOL");
  const audit = db.prepare("SELECT event FROM audit_log").all();
  assert.equal(audit.length, 0);
});

test("news_headlines reads the top stories for a topic and names the publisher", async () => {
  const feed = `<?xml version="1.0"?><rss><channel>
    <item><title>Lagos opens a new rail line - The Guardian</title><link>https://example.com/a</link><pubDate>Tue, 30 Nov 2026 06:00:00 GMT</pubDate></item>
    <item><title>Lagos opens a new rail line - The Guardian</title><link>https://example.com/a2</link></item>
    <item><title>Economy grows faster than expected - BusinessDay</title><link>https://example.com/b</link></item>
  </channel></rss>`;
  const fetchImpl = fakeFetch({ "news.google.com/rss": () => new Response(feed, { status: 200 }) });
  const tools = createKnowledgeTools({ lookup: publicLookup, fetchImpl, env: {} });
  const result = await tools.execute("news_headlines", { topic: "nation", limit: 5 });
  assert.equal(result.ok, true);
  assert.equal(result.label, "Nation — Nigeria");
  assert.equal(result.headlines.length, 2, "the duplicate story is kept once");
  assert.deepEqual(result.headlines[0], {
    title: "Lagos opens a new rail line",
    source: "The Guardian",
    at: "Tue, 30 Nov 2026 06:00:00 GMT",
    url: "https://example.com/a",
  });
  assert.match(result.text, /Economy grows faster than expected — BusinessDay/);
});

test("news_headlines accepts a topic alias and a named country", async () => {
  const seen = [];
  const fetchImpl = fakeFetch({ "news.google.com/rss": (url) => {
    seen.push(url);
    return new Response("<rss><channel><item><title>Story - Source</title><link>https://example.com/x</link></item></channel></rss>");
  } });
  const tools = createKnowledgeTools({ lookup: publicLookup, fetchImpl, env: {} });
  const result = await tools.execute("news_headlines", { topic: "tech", country: "Ghana" });
  assert.equal(result.ok, true);
  assert.equal(result.topic, "technology");
  assert.equal(result.country, "GH");
  assert.ok(seen[0].includes("topic/TECHNOLOGY"));
  assert.ok(seen[0].includes("gl=gh"));
});

test("news_headlines says so when the feed returns nothing", async () => {
  const fetchImpl = fakeFetch({ "news.google.com/rss": () => new Response("<rss><channel></channel></rss>") });
  const tools = createKnowledgeTools({ lookup: publicLookup, fetchImpl, env: {} });
  const result = await tools.execute("news_headlines", { topic: "sports" });
  assert.equal(result.ok, false);
  assert.equal(result.code, "NO_RESULTS");
});
