import assert from "node:assert/strict";
import { test } from "node:test";
import { openSpectraDb } from "../lib/spectra/db.js";
import { usageSnapshot, formatUsage, nearLimits, warnNearLimits, openRouterUsage } from "../lib/spectra/usage.js";

const NOW = Date.UTC(2026, 10, 14, 12); // 13:00 in Lagos
const TZ = "Africa/Lagos";

function seed(db, key, value) {
  db.prepare("INSERT OR REPLACE INTO state(key, value) VALUES (?, ?)").run(key, String(value));
}

test("counters are read per month and per day, with their caps", () => {
  const db = openSpectraDb(":memory:");
  seed(db, "apify:runs:202611", 4);
  seed(db, "images:202611", 2);
  // One voice note inside today, one long ago.
  db.prepare("INSERT INTO audit_log(ts, actor, event, detail) VALUES (?, 'owner', 'voice_note_sent', '{}')").run(
    NOW - 60_000,
  );
  db.prepare("INSERT INTO audit_log(ts, actor, event, detail) VALUES (?, 'owner', 'voice_note_sent', '{}')").run(
    NOW - 5 * 86_400_000,
  );

  const snapshot = usageSnapshot({ db, env: { APIFY_MONTHLY_RUN_CAP: "10" }, now: NOW, timezone: TZ });
  const byKey = Object.fromEntries(snapshot.items.map((item) => [item.key, item]));
  assert.equal(byKey.apify.used, 4);
  assert.equal(byKey.apify.cap, 10);
  assert.equal(byKey.images.used, 2);
  assert.equal(byKey.images.cap, 60);
  assert.equal(byKey.voice.used, 1, "only today's voice note counts");
  assert.equal(byKey.voice.cap, 100);
});

test("the report reads like a person wrote it", () => {
  const db = openSpectraDb(":memory:");
  seed(db, "apify:runs:202611", 150);
  const snapshot = usageSnapshot({ db, now: NOW, timezone: TZ });
  const text = formatUsage({ snapshot, spend: { usage: 0.0031, limit: 5, remaining: 4.9969 } });
  assert.match(text, /Scrape runs: 150\/200 this month \(50 left\)/);
  assert.match(text, /Model spend: \$0\.0031 used of \$5\.00 \(\$5\.00 left\)/);
  assert.doesNotMatch(text, /unavailable/);
});

test("eighty percent is the warning line, not ninety-nine", () => {
  const db = openSpectraDb(":memory:");
  seed(db, "apify:runs:202611", 19);
  seed(db, "images:202611", 48);
  const at = usageSnapshot({
    db,
    env: { APIFY_MONTHLY_RUN_CAP: "20", IMAGES_MONTHLY_CAP: "60" },
    now: NOW,
    timezone: TZ,
  });
  assert.deepEqual(
    nearLimits(at).map((i) => i.key),
    ["apify", "images"],
  );

  seed(db, "apify:runs:202611", 15);
  const below = usageSnapshot({ db, env: { APIFY_MONTHLY_RUN_CAP: "20" }, now: NOW, timezone: TZ });
  assert.deepEqual(
    nearLimits(below).map((i) => i.key),
    ["images"],
  );
});

test("a warning is sent once, and not again for the same month", async () => {
  const db = openSpectraDb(":memory:");
  seed(db, "apify:runs:202611", 170);
  const sent = [];
  const sendText = async (text, metadata) => sent.push({ text, metadata });

  const first = await warnNearLimits({ db, env: { APIFY_MONTHLY_RUN_CAP: "200" }, now: NOW, timezone: TZ, sendText });
  assert.deepEqual(first, ["apify"]);
  assert.match(sent[0].text, /170\/200 this month — 30 left/);

  const second = await warnNearLimits({ db, env: { APIFY_MONTHLY_RUN_CAP: "200" }, now: NOW, timezone: TZ, sendText });
  assert.deepEqual(second, []);
  assert.equal(sent.length, 1);
  assert.equal(db.prepare("SELECT COUNT(*) c FROM audit_log WHERE event = 'usage_warning'").get().c, 1);
});

test("a failed warning is retried rather than silently dropped", async () => {
  const db = openSpectraDb(":memory:");
  seed(db, "images:202611", 55);
  let attempts = 0;
  const sendText = async () => {
    attempts += 1;
    if (attempts === 1) throw new Error("telegram down");
  };
  const failed = await warnNearLimits({ db, now: NOW, timezone: TZ, sendText });
  assert.deepEqual(failed, []);
  const retried = await warnNearLimits({ db, now: NOW, timezone: TZ, sendText });
  assert.deepEqual(retried, ["images"]);
  assert.equal(attempts, 2);
});

test("model spend comes from OpenRouter, and says nothing when unavailable", async () => {
  const ok = await openRouterUsage({
    env: { OPENROUTER_API_KEY: "k" },
    fetchImpl: async () =>
      new Response(JSON.stringify({ data: { usage: 1.5, limit: 10, limit_remaining: 8.5 } }), { status: 200 }),
  });
  assert.equal(ok.usage, 1.5);
  assert.equal(ok.remaining, 8.5);

  const down = await openRouterUsage({
    env: { OPENROUTER_API_KEY: "k" },
    fetchImpl: async () => new Response("nope", { status: 500 }),
  });
  assert.equal(down, null);
  assert.equal(await openRouterUsage({ env: {} }), null);
});
