import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";
import { test } from "node:test";
import { openSpectraDb } from "../lib/spectra/db.js";
import { extractPdfText, parseFeed, createToolbelt, toolbeltDefinitions } from "../lib/spectra/toolbelt.js";

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function text(body, status = 200, type = "text/plain") {
  return new Response(body, { status, headers: { "content-type": type } });
}

/** Records every URL it is asked for and answers from a route table. */
function fakeFetch(routes) {
  const calls = [];
  const impl = async (url) => {
    calls.push(String(url));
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

test("the toolbelt exposes every promised tool with a schema", () => {
  const names = toolbeltDefinitions.map((tool) => tool.function.name);
  for (const expected of [
    "get_weather",
    "find_place",
    "get_route",
    "convert_currency",
    "crypto_price",
    "check_site",
    "read_pdf",
    "read_feed",
    "reddit_posts",
    "youtube_channel",
    "mastodon_posts",
    "bluesky_posts",
    "agenda",
  ]) {
    assert.ok(names.includes(expected), `missing ${expected}`);
  }
  for (const tool of toolbeltDefinitions) {
    assert.equal(tool.type, "function");
    assert.equal(tool.function.parameters.type, "object");
  }
});

test("weather comes back as plain language for the asked city", async () => {
  const fetchImpl = fakeFetch({
    "geocoding-api.open-meteo.com": () =>
      json({ results: [{ name: "Abuja", country: "Nigeria", latitude: 9.06, longitude: 7.49 }] }),
    "api.open-meteo.com": () =>
      json({
        current: {
          temperature_2m: 31.4,
          apparent_temperature: 36.2,
          precipitation: 0,
          weather_code: 2,
          wind_speed_10m: 9.1,
        },
        daily: {
          time: ["2026-11-14", "2026-11-15", "2026-11-16"],
          temperature_2m_max: [33, 34, 32],
          temperature_2m_min: [24, 25, 24],
          precipitation_probability_max: [10, 40, 60],
        },
      }),
  });
  const belt = createToolbelt({ lookup: publicLookup, fetchImpl, now: () => 1_700_000_000_000 });
  const result = await belt.execute("get_weather", { city: "Abuja" });
  assert.equal(result.ok, true);
  assert.match(result.text, /Abuja, Nigeria — partly cloudy/);
  assert.match(result.text, /31°C, feels like 36°C/);
  assert.match(result.text, /<untrusted>/);
});

test("currency converts at the returned rate", async () => {
  const bell = createToolbelt({ lookup: publicLookup,
    fetchImpl: fakeFetch({
      "open.er-api.com": () => json({ rates: { USD: 0.00065 }, time_last_update_utc: "Sat, 14 Nov 2026" }),
    }),
  });
  const result = await bell.execute("convert_currency", { amount: 100000, from: "NGN", to: "USD" });
  assert.equal(result.ok, true);
  assert.equal(result.converted, 65);
  assert.match(result.text, /100000 NGN = 65 USD/);
});

test("reddit posts keep their score, comments and link", async () => {
  const belt = createToolbelt({ lookup: publicLookup,
    fetchImpl: fakeFetch({
      "reddit.com": () =>
        json({
          data: {
            children: [
              { data: { title: "Show HN: my bot", score: 41, num_comments: 7, permalink: "/r/test/comments/abc/" } },
            ],
          },
        }),
    }),
  });
  const result = await belt.execute("reddit_posts", { subreddit: "r/test", limit: 3 });
  assert.equal(result.ok, true);
  assert.equal(result.posts[0].title, "Show HN: my bot");
  assert.match(result.text, /41 points, 7 comments/);
  assert.match(result.text, /https:\/\/reddit.com\/r\/test\/comments\/abc\//);
});

test("a blocked reddit json api falls back to the atom listing", async () => {
  const atom = `<feed><entry><title>Lagos traffic again</title><link href="https://reddit.com/r/nigeria/1"/></entry></feed>`;
  const belt = createToolbelt({ lookup: publicLookup,
    fetchImpl: fakeFetch({
      "/hot.json": () => new Response("blocked", { status: 403 }),
      "/hot/.rss": () => text(atom, 200, "application/atom+xml"),
    }),
  });
  const result = await belt.execute("reddit_posts", { subreddit: "nigeria" });
  assert.equal(result.ok, true);
  assert.equal(result.posts[0].title, "Lagos traffic again");
  assert.match(result.text, /reddit.com\/r\/nigeria\/1/);
});

test("a feed read yields entries, and a bad feed read is a tool failure not a throw", async () => {
  const xml = `<?xml version="1.0"?><rss><channel>
    <item><title><![CDATA[Night trains return]]></title><link>https://example.com/a</link>
      <pubDate>Sat, 14 Nov 2026 09:00:00 GMT</pubDate><description>&lt;p&gt;Details here&lt;/p&gt;</description></item>
    <item><title>Second</title><link>https://example.com/b</link></item>
  </channel></rss>`;
  const belt = createToolbelt({ lookup: publicLookup,
    fetchImpl: fakeFetch({ "example.com/feed": () => text(xml, 200, "application/rss+xml") }),
  });
  const result = await belt.execute("read_feed", { url: "https://example.com/feed" });
  assert.equal(result.ok, true);
  assert.equal(result.entries.length, 2);
  assert.equal(result.entries[0].title, "Night trains return");
  assert.equal(result.entries[0].summary, "Details here");

  const broken = await belt.execute("read_feed", { url: "https://example.com/missing" });
  assert.equal(broken.ok, false);
  assert.equal(broken.code, "NOT_FOUND");
});

test("a site check reports status and latency", async () => {
  const belt = createToolbelt({ lookup: publicLookup,
    fetchImpl: fakeFetch({ "example.com/mysite": () => text("<html><title>My Site</title></html>", 200, "text/html") }),
  });
  const result = await belt.execute("check_site", { url: "https://example.com/mysite" });
  assert.equal(result.ok, true);
  assert.equal(result.status, 200);
  assert.match(result.text, /HTTP 200/);
  assert.match(result.text, /Title: My Site/);
});

test("pdf text is extracted from a deflated content stream", async () => {
  const content = "BT /F1 12 Tf (Hello Spectra) Tj 0 -14 Td (Second line) Tj ET";
  const stream = deflateSync(Buffer.from(content, "latin1"));
  const pdf = Buffer.concat([
    Buffer.from("%PDF-1.4\n1 0 obj<</Length " + stream.length + "/Filter/FlateDecode>>stream\n", "latin1"),
    stream,
    Buffer.from("\nendstream endobj\n%%EOF", "latin1"),
  ]);
  const extracted = await extractPdfText(pdf);
  assert.match(extracted, /Hello Spectra/);
  assert.match(extracted, /Second line/);

  const belt = createToolbelt({ lookup: publicLookup,
    fetchImpl: async () => new Response(pdf, { status: 200, headers: { "content-type": "application/pdf" } }),
  });
  const result = await belt.execute("read_pdf", { url: "https://example.com/doc.pdf" });
  assert.equal(result.ok, true);
  assert.match(result.text, /Hello Spectra/);
});

test("a scanned pdf says so instead of pretending to read it", async () => {
  const belt = createToolbelt({ lookup: publicLookup,
    fetchImpl: async () => new Response(Buffer.from("%PDF-1.4 no text here"), { status: 200 }),
  });
  const result = await belt.execute("read_pdf", { url: "https://example.com/scan.pdf" });
  assert.equal(result.ok, false);
  assert.equal(result.code, "NO_TEXT");
});

test("atom feeds and youtube handles resolve through the same reader", async () => {
  const atom = `<feed><entry><title>Ep 12</title><link href="https://youtu.be/x"/>
    <published>2026-11-13T10:00:00Z</published></entry></feed>`;
  assert.equal(parseFeed(atom, 1)[0].link, "https://youtu.be/x");
  const belt = createToolbelt({ lookup: publicLookup,
    fetchImpl: fakeFetch({
      "youtube.com/@someone": () => text('<script>"channelId":"UCabcdefghijklmnopqrstuv"</script>', 200, "text/html"),
      "feeds/videos.xml": () => text(atom, 200, "application/atom+xml"),
    }),
  });
  const result = await belt.execute("youtube_channel", { channel: "@someone" });
  assert.equal(result.ok, true);
  assert.equal(result.channelId, "UCabcdefghijklmnopqrstuv");
  assert.match(result.text, /Ep 12/);
});

test("mastodon and bluesky read public posts", async () => {
  const belt = createToolbelt({ lookup: publicLookup,
    fetchImpl: fakeFetch({
      "mastodon.social/api/v1/timelines/tag": () =>
        json([
          { content: "<p>hello #world</p>", url: "https://mastodon.social/@a/1", created_at: "2026-11-14T10:00:00Z" },
        ]),
      "public.api.bsky.app/xrpc/app.bsky.feed.searchPosts": () =>
        json({
          posts: [{ author: { handle: "a.bsky.social" }, record: { text: "gm", createdAt: "2026-11-14T08:00:00Z" } }],
        }),
    }),
  });
  const mastodon = await belt.execute("mastodon_posts", { tag: "world" });
  assert.equal(mastodon.ok, true);
  assert.match(mastodon.text, /hello #world/);
  const bluesky = await belt.execute("bluesky_posts", { query: "gm" });
  assert.equal(bluesky.ok, true);
  assert.match(bluesky.text, /@a.bsky.social: gm/);
});

test("the agenda reads the local calendar and open reminders", async () => {
  const db = openSpectraDb(":memory:");
  const base = Date.UTC(2026, 10, 14, 9, 0, 0);
  db.prepare("INSERT INTO events(title, starts_at, created_at) VALUES (?, ?, ?)").run(
    "Dentist",
    base + 3_600_000,
    base,
  );
  db.prepare("INSERT INTO reminders(text, due_at, created_at) VALUES (?, ?, ?)").run(
    "Call mum",
    base + 7_200_000,
    base,
  );
  const belt = createToolbelt({ lookup: publicLookup, db, now: () => base, timezone: "Africa/Lagos" });
  const result = await belt.execute("agenda", { days: 2 });
  assert.equal(result.ok, true);
  assert.match(result.text, /Dentist/);
  assert.match(result.text, /reminder: Call mum/);
  const empty = createToolbelt({ lookup: publicLookup, db, now: () => base + 400 * 86_400_000 });
  const none = await empty.execute("agenda", {});
  assert.match(none.text, /Nothing scheduled/);
});

test("bad arguments and unreachable sources come back as data, never as throws", async () => {
  const belt = createToolbelt({ lookup: publicLookup, fetchImpl: async () => new Response("down", { status: 500 }) });
  const bad = await belt.execute("convert_currency", { from: "N", to: "USD" });
  assert.equal(bad.ok, false);
  assert.equal(bad.code, "INVALID_TOOL_ARGS");
  const down = await belt.execute("get_weather", { city: "Lagos" });
  assert.equal(down.ok, false);
  assert.equal(down.code, "HTTP_ERROR");
  const unknown = await belt.execute("make_coffee", {});
  assert.equal(unknown.code, "UNKNOWN_TOOL");
});
