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
  { route, result = null, ok = true, now = Date.now(), env = process.env, timezone = "Africa/Lagos", audioSeconds = 0, chars = 0 },
) {
  if (!db) return;
  try {
    const { provider, model } = splitRoute(route);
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
