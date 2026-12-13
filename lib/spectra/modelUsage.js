/**
 * Tokens and spend for every model route, kept per day, provider and model.
 *
 * Only numbers are stored, never a prompt or a reply. Spend is the provider's own
 * figure when it reports one, otherwise an estimate from SPECTRA_MODEL_PRICES; a
 * call with neither counts as unpriced so the total reads as a lower bound.
 */

import { estimateCostUsd } from "./usage.js";

const PREFIXES = ["groq", "anthropic", "freemodel"];

/** "groq:openai/gpt-oss-120b" -> { provider: "groq", model: "openai/gpt-oss-120b" }. */
export function splitRoute(route) {
  const text = String(route || "");
  const prefix = PREFIXES.find((name) => text.startsWith(`${name}:`));
  if (prefix) return { provider: prefix, model: text.slice(prefix.length + 1) };
  return { provider: "openrouter", model: text };
}

function dayStamp(now, timezone) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(
    new Date(Number(now)),
  );
}

function whole(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.round(number) : 0;
}

/** Add one model call to today's row. Never throws: a failed count must not fail a reply. */
export function recordModelCall(
  db,
  { route, result = null, ok = true, now = Date.now(), env = process.env, timezone = "Africa/Lagos", audioSeconds = 0, chars = 0, purpose = "chat", provider: providerName = null },
) {
  if (!db) return;
  try {
    const split = splitRoute(route);
    const provider = providerName || split.provider;
    const model = split.model;
    const usage = result?.usage || null;
    const tokensIn = whole(usage?.prompt_tokens ?? usage?.promptTokens);
    const tokensOut = whole(usage?.completion_tokens ?? usage?.completionTokens);
    const reported = Number(result?.costUsd ?? usage?.cost);
    const cost = Number.isFinite(reported) ? reported : estimateCostUsd(model, usage, env);
    const priced = ok && cost !== null && Number.isFinite(cost);
    db.prepare(
      `INSERT INTO model_usage (day, provider, model, calls, failed_calls, tokens_in, tokens_out, cost_usd, priced_calls, audio_seconds, chars)
       VALUES (@day, @provider, @model, @calls, @failed, @tokensIn, @tokensOut, @cost, @priced, @audioSeconds, @chars)
       ON CONFLICT (day, provider, model) DO UPDATE SET
         calls = calls + @calls, failed_calls = failed_calls + @failed,
         tokens_in = tokens_in + @tokensIn, tokens_out = tokens_out + @tokensOut,
         cost_usd = cost_usd + @cost, priced_calls = priced_calls + @priced,
         audio_seconds = audio_seconds + @audioSeconds, chars = chars + @chars`,
    ).run({
      audioSeconds: ok && Number.isFinite(Number(audioSeconds)) && Number(audioSeconds) > 0 ? Number(audioSeconds) : 0,
      chars: ok ? whole(chars) : 0,
      day: dayStamp(now, timezone),
      provider,
      model,
      calls: ok ? 1 : 0,
      failed: ok ? 0 : 1,
      tokensIn,
      tokensOut,
      cost: priced ? cost : 0,
      priced: priced ? 1 : 0,
    });
    db.prepare(
      `INSERT INTO model_usage_log (at, provider, model, purpose, ok, tokens_in, tokens_out, cost_usd, audio_seconds, chars)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      Number(now),
      provider,
      model,
      String(purpose || "chat").slice(0, 24),
      ok ? 1 : 0,
      tokensIn,
      tokensOut,
      priced ? cost : 0,
      ok && Number(audioSeconds) > 0 ? Number(audioSeconds) : 0,
      ok ? whole(chars) : 0,
    );
    // Keep a month of single requests; the daily totals above are the long record.
    if (Math.random() < 0.01) db.prepare("DELETE FROM model_usage_log WHERE at < ?").run(Number(now) - 30 * 86_400_000);
  } catch {
    // Counting is best effort.
  }
}

/**
 * Totals per provider and model over the last `days` days (today included), plus a
 * grand total. `spendKnown` is false when some successful calls had no price.
 */
export function modelUsageReport(db, { days = 30, now = Date.now(), timezone = "Africa/Lagos" } = {}) {
  const span = Math.max(1, Math.min(366, Math.floor(Number(days)) || 30));
  const from = dayStamp(Number(now) - (span - 1) * 86_400_000, timezone);
  const rows = db
    .prepare(
      `SELECT provider, model, SUM(calls) calls, SUM(failed_calls) failed, SUM(tokens_in) tokensIn,
              SUM(tokens_out) tokensOut, SUM(cost_usd) costUsd, SUM(priced_calls) priced,
              SUM(audio_seconds) audioSeconds, SUM(chars) chars
       FROM model_usage WHERE day >= ? GROUP BY provider, model ORDER BY tokensIn + tokensOut DESC, model`,
    )
    .all(from)
    .map((row) => ({
      provider: row.provider,
      model: row.model,
      calls: row.calls,
      failed: row.failed,
      tokensIn: row.tokensIn,
      tokensOut: row.tokensOut,
      audioSeconds: Math.round(row.audioSeconds || 0),
      chars: row.chars || 0,
      costUsd: row.costUsd,
      spendKnown: row.priced >= row.calls,
    }));
  const total = rows.reduce(
    (sum, row) => ({
      calls: sum.calls + row.calls,
      failed: sum.failed + row.failed,
      tokensIn: sum.tokensIn + row.tokensIn,
      tokensOut: sum.tokensOut + row.tokensOut,
      audioSeconds: sum.audioSeconds + row.audioSeconds,
      chars: sum.chars + row.chars,
      costUsd: sum.costUsd + row.costUsd,
      spendKnown: sum.spendKnown && row.spendKnown,
    }),
    { calls: 0, failed: 0, tokensIn: 0, tokensOut: 0, audioSeconds: 0, chars: 0, costUsd: 0, spendKnown: true },
  );
  return { days: span, from, items: rows, total };
}

function compact(number) {
  if (number >= 1_000_000) return `${(number / 1_000_000).toFixed(2)}M`;
  if (number >= 1_000) return `${(number / 1_000).toFixed(1)}k`;
  return String(number);
}

export function formatModelUsage(report) {
  if (!report.items.length) return `Models, last ${report.days} days: nothing used yet.`;
  // A voice model is counted in what it heard or said, a chat model in tokens.
  const amount = (row) =>
    row.audioSeconds > 0
      ? `${row.audioSeconds}s of audio heard`
      : row.chars > 0
        ? `${compact(row.chars)} characters spoken`
        : `${compact(row.tokensIn)} in, ${compact(row.tokensOut)} out`;
  const lines = report.items.map(
    (row) =>
      `${row.provider} ${row.model}: ${amount(row)}, ` +
      `${row.spendKnown ? "" : "at least "}$${row.costUsd.toFixed(4)}` +
      `${row.failed ? ` (${row.failed} failed)` : ""}`,
  );
  const t = report.total;
  const voice = [t.audioSeconds > 0 ? `${t.audioSeconds}s heard` : "", t.chars > 0 ? `${compact(t.chars)} characters spoken` : ""].filter(Boolean).join(", ");
  lines.push(
    `Total, last ${report.days} days: ${compact(t.tokensIn)} in, ${compact(t.tokensOut)} out${voice ? `, ${voice}` : ""}, ${t.spendKnown ? "" : "at least "}$${t.costUsd.toFixed(4)}`,
  );
  return lines.join("\n");
}

/** "2m59.56s", "1h2m3s", "45s" or "250ms" -> milliseconds, or null when it cannot be read. */
export function parseResetDuration(text) {
  const raw = String(text || "").trim();
  if (!raw) return null;
  let total = 0;
  let matched = false;
  for (const [, amount, unit] of raw.matchAll(/(\d+(?:\.\d+)?)(ms|h|m|s|d)/g)) {
    matched = true;
    total += Number(amount) * { ms: 1, s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 }[unit];
  }
  return matched ? Math.round(total) : null;
}

/** Keep the newest quota a provider reported in its response headers. Best effort, never throws. */
export function recordProviderLimits(db, provider, headers, now = Date.now()) {
  if (!db || !headers?.get) return;
  try {
    const int = (name) => {
      const value = Number.parseInt(headers.get(name), 10);
      return Number.isFinite(value) ? value : null;
    };
    const limitRequests = int("x-ratelimit-limit-requests");
    const limitTokens = int("x-ratelimit-limit-tokens");
    if (limitRequests === null && limitTokens === null) return;
    const resetReq = parseResetDuration(headers.get("x-ratelimit-reset-requests"));
    const resetTok = parseResetDuration(headers.get("x-ratelimit-reset-tokens"));
    db.prepare(
      `INSERT INTO provider_limits (provider, limit_requests, remaining_requests, reset_requests_at, limit_tokens, remaining_tokens, reset_tokens_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (provider) DO UPDATE SET
         limit_requests = excluded.limit_requests, remaining_requests = excluded.remaining_requests,
         reset_requests_at = excluded.reset_requests_at, limit_tokens = excluded.limit_tokens,
         remaining_tokens = excluded.remaining_tokens, reset_tokens_at = excluded.reset_tokens_at,
         updated_at = excluded.updated_at`,
    ).run(
      provider,
      limitRequests,
      int("x-ratelimit-remaining-requests"),
      resetReq === null ? null : Number(now) + resetReq,
      limitTokens,
      int("x-ratelimit-remaining-tokens"),
      resetTok === null ? null : Number(now) + resetTok,
      Number(now),
    );
  } catch {
    // Quota is a nicety.
  }
}

/**
 * Per provider: totals for the window, plus the provider's own quota when it has told us one.
 * A quota whose reset time has already passed is dropped, because it describes a window that is over.
 */
export function providerUsageReport(db, { days = 30, now = Date.now(), timezone = "Africa/Lagos" } = {}) {
  const report = modelUsageReport(db, { days, now, timezone });
  const limits = new Map(db.prepare("SELECT * FROM provider_limits").all().map((row) => [row.provider, row]));
  const byProvider = new Map();
  for (const row of report.items) {
    const entry = byProvider.get(row.provider) || { provider: row.provider, calls: 0, failed: 0, tokensIn: 0, tokensOut: 0, costUsd: 0, spendKnown: true, models: [] };
    entry.calls += row.calls;
    entry.failed += row.failed;
    entry.tokensIn += row.tokensIn;
    entry.tokensOut += row.tokensOut;
    entry.costUsd += row.costUsd;
    entry.spendKnown = entry.spendKnown && row.spendKnown;
    entry.models.push(row);
    byProvider.set(row.provider, entry);
  }
  const providers = [...byProvider.values()].map((entry) => {
    const l = limits.get(entry.provider);
    let quota = null;
    if (l && l.limit_requests && l.reset_requests_at && Number(l.reset_requests_at) > Number(now)) {
      const used = Math.max(0, l.limit_requests - (l.remaining_requests ?? l.limit_requests));
      quota = { unit: "requests", limit: l.limit_requests, used, percent: Math.min(100, Math.round((used / l.limit_requests) * 100)), resetsAt: Number(l.reset_requests_at), asOf: Number(l.updated_at) };
    }
    return { ...entry, quota };
  });
  providers.sort((a, b) => b.tokensIn + b.tokensOut - (a.tokensIn + a.tokensOut) || a.provider.localeCompare(b.provider));
  return { days: report.days, from: report.from, providers, total: report.total };
}

/** The newest single requests for one model, newest first. Labels and numbers only. */
export function modelRequestLog(db, { provider, model, limit = 50 } = {}) {
  const cap = Math.max(1, Math.min(200, Math.floor(Number(limit)) || 50));
  return db
    .prepare(
      `SELECT at, purpose, ok, tokens_in tokensIn, tokens_out tokensOut, cost_usd costUsd, audio_seconds audioSeconds, chars
       FROM model_usage_log WHERE provider = ? AND model = ? ORDER BY at DESC, id DESC LIMIT ?`,
    )
    .all(String(provider || ""), String(model || ""), cap)
    .map((row) => ({ ...row, ok: Boolean(row.ok) }));
}
