import assert from "node:assert/strict";
import { test } from "node:test";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createApifyTools, apifyToolDefinitions, summarizeItems } from "../lib/spectra/apify.js";

const ENV = { APIFY_TOKEN: "apify_api_test_token" };

function fakeFetch(items, status = 200) {
  const calls = [];
  const impl = async (url, init) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify(items), {
      status,
      headers: { "content-type": "application/json" },
    });
  };
  impl.calls = calls;
  return impl;
}

test("without a token there are no apify tools at all", () => {
  assert.equal(createApifyTools({ env: {} }), null);
  assert.equal(createApifyTools({ env: { APIFY_TOKEN: "   " } }), null);
  assert.ok(apifyToolDefinitions.length >= 5);
});

test("instagram reads go through the right actor and come back readable", async () => {
  const fetchImpl = fakeFetch([
    { ownerUsername: "someone", caption: "new drop friday", url: "https://instagram.com/p/1", likesCount: 812 },
  ]);
  const apify = createApifyTools({ env: ENV, fetchImpl, now: () => Date.UTC(2026, 10, 14) });
  const result = await apify.execute("instagram_posts", { username: "@someone", limit: 3 });
  assert.equal(result.ok, true);
  assert.match(result.text, /@someone: new drop friday/);
  assert.match(result.text, /812 likes/);
  assert.match(result.text, /<untrusted>/);
  const call = fetchImpl.calls[0];
  assert.match(call.url, /acts\/apify~instagram-scraper\/run-sync-get-dataset-items/);
  assert.equal(JSON.parse(call.init.body).directUrls[0], "https://www.instagram.com/someone/");
  assert.match(call.init.headers.Authorization, /^Bearer apify_api_test_token$/);
});

test("tiktok hashtags and maps searches map their own input shapes", async () => {
  const fetchImpl = fakeFetch([{ text: "ok", webVideoUrl: "https://tiktok.com/1", playCount: 9000 }]);
  const apify = createApifyTools({ env: ENV, fetchImpl, now: () => Date.UTC(2026, 10, 14) });
  await apify.execute("tiktok_posts", { hashtag: "#lagos", limit: 2 });
  assert.deepEqual(JSON.parse(fetchImpl.calls[0].init.body).hashtags, ["lagos"]);

  fetchImpl.calls.length = 0;
  await apify.execute("maps_places", { query: "tailors", location: "Lekki", limit: 2 });
  assert.deepEqual(JSON.parse(fetchImpl.calls[0].init.body).searchStringsArray, ["tailors in Lekki"]);
});

test("the monthly cap refuses to spend, and the rejection is not a crash", async () => {
  const db = openSpectraDb(":memory:");
  const fetchImpl = fakeFetch([{ text: "post" }]);
  const apify = createApifyTools({
    env: { ...ENV, APIFY_MONTHLY_RUN_CAP: "2" },
    db,
    fetchImpl,
    now: () => Date.UTC(2026, 10, 14),
  });
  assert.equal((await apify.execute("x_posts", { query: "lagos" })).ok, true);
  assert.equal((await apify.execute("x_posts", { query: "lagos" })).ok, true);
  const blocked = await apify.execute("x_posts", { query: "lagos" });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.code, "APIFY_CAP");
  assert.equal(fetchImpl.calls.length, 2);
  assert.deepEqual(apify.runsThisMonth(), { used: 2, cap: 2 });
  const audit = db.prepare("SELECT event FROM audit_log WHERE event = 'apify_run'").all();
  assert.equal(audit.length, 2);
});

test("billing, auth and slow runs each say something useful", async () => {
  const billing = createApifyTools({ env: ENV, fetchImpl: fakeFetch([], 402), now: () => 1 });
  assert.equal((await billing.execute("x_posts", { query: "a" })).code, "APIFY_BILLING");

  const auth = createApifyTools({ env: ENV, fetchImpl: fakeFetch([], 401), now: () => 1 });
  assert.equal((await auth.execute("x_posts", { query: "a" })).code, "APIFY_AUTH");

  const slow = createApifyTools({ env: ENV, fetchImpl: fakeFetch([], 408), now: () => 1 });
  const error = await slow.execute("x_posts", { query: "a" });
  assert.equal(error.code, "APIFY_SLOW");
  assert.match(error.message, /Narrow it down/);

  const empty = createApifyTools({ env: ENV, fetchImpl: fakeFetch([]), now: () => 1 });
  assert.equal((await empty.execute("x_posts", { query: "a" })).code, "APIFY_EMPTY");
});

test("the generic actor tool passes input through untouched", async () => {
  const fetchImpl = fakeFetch([{ title: "Result row" }]);
  const apify = createApifyTools({ env: ENV, fetchImpl, now: () => 1 });
  const result = await apify.execute("apify_run", {
    actor: "someone/custom-actor",
    input: { urls: ["https://example.com"], depth: 2 },
    limit: 1,
  });
  assert.equal(result.ok, true);
  assert.deepEqual(JSON.parse(fetchImpl.calls[0].init.body), { urls: ["https://example.com"], depth: 2 });
  assert.match(fetchImpl.calls[0].url, /acts\/someone~custom-actor\//);
});

test("summaries keep the useful fields and drop the noise", () => {
  const [row] = summarizeItems([
    {
      caption: "  a   very\nlong   caption ",
      ownerUsername: "x",
      url: "https://example.com/1",
      address: "12 Admiralty Way",
      phone: "+234 801 234 5678",
      rating: 4.6,
      images: ["huge", "array", "of", "junk"],
    },
  ]);
  assert.equal(row.text, "a very long caption");
  assert.equal(row.author, "x");
  assert.match(row.extra, /12 Admiralty Way/);
  assert.match(row.extra, /rating 4\.6/);
});
