/**
 * What is left of each budget, and one warning when something is nearly spent.
 *
 * Counters live in `state` (monthly) and `audit_log` (daily), written by the
 * tools themselves, so this only reads. Nothing here calls the model.
 */

const DEFAULT_CAPS = {
  apify: 200,
  images: 60,
  voice: 100,
};

function monthStamp(now, timezone) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit" })
    .format(new Date(Number(now)))
    .replace("-", "");
}

function dayRange(now, timezone) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  })
    .format(new Date(Number(now)))
    .split("-");
  const [year, month, day] = parts.map(Number);
  // Noon UTC on that local date is inside the same local day for every offset
  // this bot realistically runs in, which keeps the arithmetic dependency-free.
  const midday = Date.UTC(year, month - 1, day, 12);
  const start = midday - 12 * 3600_000;
  return { start, end: start + 86_400_000 };
}

function readState(db, key) {
  try {
    return Number(db.prepare("SELECT value FROM state WHERE key = ?").get(key)?.value) || 0;
  } catch {
    return 0;
  }
}

function countAudit(db, event, from, to) {
  try {
    return (
      db.prepare("SELECT COUNT(*) c FROM audit_log WHERE event = ? AND ts >= ? AND ts < ?").get(event, from, to).c || 0
    );
  } catch {
    return 0;
  }
}

function cap(env, name) {
  const configured = Number(env[`${name.toUpperCase()}_MONTHLY_RUN_CAP`] ?? env[`${name.toUpperCase()}_MONTHLY_CAP`]);
  if (Number.isFinite(configured) && configured > 0) return configured;
  return DEFAULT_CAPS[name];
}

/** Everything countable without a network call. */
export function usageSnapshot({ db, env = process.env, now = Date.now(), timezone = "Africa/Lagos" } = {}) {
  if (!db) throw new TypeError("usageSnapshot requires a database");
  const month = monthStamp(now, timezone);
  const { start, end } = dayRange(now, timezone);
  const voiceCap = Number(env.GROQ_TTS_DAILY_CAP) || DEFAULT_CAPS.voice;

  const items = [
    {
      key: "apify",
      label: "Scrape runs",
      used: readState(db, `apify:runs:${month}`),
      cap: cap(env, "apify"),
      period: "this month",
    },
    {
      key: "images",
      label: "Pictures made",
      used: readState(db, `images:${month}`),
      cap: cap(env, "images"),
      period: "this month",
    },
    {
      key: "voice",
      label: "Voice notes",
      used: countAudit(db, "voice_note_sent", start, end),
      cap: voiceCap,
      period: "today",
    },
    {
      key: "transcribe",
      label: "Voice notes heard",
      used: countAudit(db, "voice_note_transcribed", start, end),
      cap: null,
      period: "today",
    },
  ];

  return { month, dayStart: start, dayEnd: end, items };
}

function lineFor(item) {
  if (!item.cap) return `${item.label}: ${item.used} ${item.period}`;
  const left = Math.max(0, item.cap - item.used);
  return `${item.label}: ${item.used}/${item.cap} ${item.period} (${left} left)`;
}

/**
 * A dollar estimate for one call, when its tokens and a price are both known.
 *
 * `SPECTRA_MODEL_PRICES` is a JSON object of model id (or prefix) to dollars per
 * million input/output tokens: {"openai/gpt-4o-mini": {"in": 0.15, "out": 0.6}}.
 * An unpriced model returns null rather than a made-up number; the run then marks
 * its total as a lower bound instead of pretending the spend is known.
 */
export function estimateCostUsd(model, usage, env = process.env) {
  const prompt = Number(usage?.prompt_tokens ?? usage?.promptTokens);
  const completion = Number(usage?.completion_tokens ?? usage?.completionTokens);
  if (!Number.isFinite(prompt) || !Number.isFinite(completion)) return null;
  let prices;
  try {
    prices = JSON.parse(String(env.SPECTRA_MODEL_PRICES || ""));
  } catch {
    return null;
  }
  if (!prices || typeof prices !== "object") return null;
  const id = String(model || "");
  const keys = Object.keys(prices).filter((key) => id === key || id.startsWith(`${key}:`) || id.startsWith(key));
  // The longest matching prefix wins, so a family entry does not shadow a specific one.
  const key = keys.sort((a, b) => b.length - a.length)[0];
  const price = key ? prices[key] : null;
  const input = Number(price?.in);
  const output = Number(price?.out);
  if (!Number.isFinite(input) || !Number.isFinite(output)) return null;
  return (prompt * input + completion * output) / 1_000_000;
}

/**
 * OpenRouter's own numbers for the key in use. Optional: if the call fails the
 * report simply says so rather than guessing.
 */
export async function openRouterUsage({ env = process.env, fetchImpl = fetch, timeoutMs = 8000 } = {}) {
  const key = String(env.OPENROUTER_API_KEY || "").trim();
  if (!key) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl("https://openrouter.ai/api/v1/key", {
      headers: { Authorization: `Bearer ${key}` },
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const data = (await response.json())?.data;
    if (!data) return null;
    return {
      usage: Number(data.usage) || 0,
      limit: Number.isFinite(Number(data.limit)) && data.limit !== null ? Number(data.limit) : null,
      remaining: Number.isFinite(Number(data.limit_remaining)) ? Number(data.limit_remaining) : null,
      freeTier: Boolean(data.is_free_tier),
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function formatUsage({ snapshot, spend = null }) {
  const lines = snapshot.items.map(lineFor);
  if (spend)
    lines.push(
      `Model spend: $${spend.usage.toFixed(4)} used${spend.limit ? ` of $${spend.limit.toFixed(2)}` : ""}` +
        `${spend.remaining !== null ? ` ($${spend.remaining.toFixed(2)} left)` : ""}`,
    );
  else if (spend === undefined) lines.push("Model spend: unavailable");
  return lines.join("\n");
}

/** Limits at or above 80% of their cap. */
export function nearLimits(snapshot, threshold = 0.8) {
  return snapshot.items.filter((item) => item.cap && item.used / item.cap >= threshold);
}

/**
 * Send at most one warning per limit per month. Returns what it warned about so
 * the scheduler's tick summary stays honest.
 */
export async function warnNearLimits({ db, env = process.env, now = Date.now(), timezone = "Africa/Lagos", sendText }) {
  const snapshot = usageSnapshot({ db, env, now, timezone });
  const warned = [];
  for (const item of nearLimits(snapshot)) {
    const key = `usage:warned:${item.key}:${snapshot.month}`;
    if (db.prepare("SELECT key FROM state WHERE key = ?").get(key)) continue;
    const left = Math.max(0, item.cap - item.used);
    try {
      await sendText(
        `${item.label}: ${item.used}/${item.cap} ${item.period} — ${left} left. I'll say so again next month.`,
        { kind: "usage-warning", limit: item.key },
      );
    } catch {
      // A failed warning is retried on the next tick, since the key is not set.
      continue;
    }
    db.prepare("INSERT OR REPLACE INTO state(key, value) VALUES (?, ?)").run(
      key,
      JSON.stringify({ used: item.used, cap: item.cap, ts: Number(now) }),
    );
    db.prepare("INSERT INTO audit_log(ts, actor, event, detail) VALUES (?, 'system', 'usage_warning', ?)").run(
      Number(now),
      JSON.stringify({ limit: item.key, used: item.used, cap: item.cap }),
    );
    warned.push(item.key);
  }
  return warned;
}
