import { z } from "zod";
import { memoryKey, memorySimilarity } from "./memory.js";

/**
 * Nightly consolidation.
 *
 * Left alone, automatic memories accumulate restatements and slowly drift apart. Once a
 * night she merges the near-duplicates, drops anything past its own date, and asks a
 * cheap model to point out pairs that contradict each other. A contradiction is flagged
 * for the owner, never resolved by overwriting either side: she does not get to decide
 * which of two things he said is true.
 */

const MERGE_AT = 0.92;
const PAIR_MIN_TOKENS = 3;
const PAIR_SIMILARITY = { min: 0.45, max: 0.92 };
const MAX_PAIRS = 5;

const contradictionSchema = z.object({
  contradictions: z
    .array(
      z
        .object({
          a: z.number().int(),
          b: z.number().int(),
          reason: z.string().trim().max(200),
        })
        .strict(),
    )
    .max(10),
});

const CONTRADICTION_PROMPT = [
  "You compare stored facts about the owner and report only pairs that genuinely contradict each other (one says he does X, the other says he stopped or never does X; different values for the same fact).",
  "A restatement is not a contradiction. Being unsure is not a contradiction. Different topics are not a contradiction.",
  'Reply with JSON only: {"contradictions":[{"a":<id>,"b":<id>,"reason":"<short reason>"}]}. Return an empty list when nothing conflicts.',
].join("\n");

function significantTokens(text) {
  return new Set(
    memoryKey(text)
      .split(" ")
      .filter((word) => word.length > 2),
  );
}

function audit(db, now, event, detail) {
  try {
    db.prepare("INSERT INTO audit_log(ts, actor, event, detail) VALUES (?, 'system', ?, ?)").run(
      Number(now),
      event,
      JSON.stringify(detail),
    );
  } catch {
    // The work is already done; a missing log line changes nothing.
  }
}

/** Merge rows that restate the same thing, keeping the earliest id and all tags. */
export function mergeNearDuplicates(db, now) {
  const rows = db
    .prepare("SELECT id, content, tags, updated_at FROM memories WHERE kind = 'fact' ORDER BY id ASC")
    .all();
  const kept = new Map();
  const byId = new Map();
  const tokenIndex = new Map();
  const removed = [];
  const changed = [];

  for (const row of rows) {
    const tokens = significantTokens(row.content);
    const candidates = new Set();
    for (const token of tokens) for (const id of tokenIndex.get(token) || []) candidates.add(id);
    let match = null;
    for (const id of candidates) {
      const other = byId.get(id);
      if (other && memorySimilarity(other.content, row.content) >= MERGE_AT) {
        match = other;
        break;
      }
    }
    if (!match) {
      const entry = { ...row };
      kept.set(row.id, entry);
      byId.set(row.id, entry);
      for (const token of tokens) {
        if (!tokenIndex.has(token)) tokenIndex.set(token, []);
        tokenIndex.get(token).push(row.id);
      }
      continue;
    }
    const tags = new Set(
      [...String(match.tags || "").split(","), ...String(row.tags || "").split(",")]
        .map((tag) => tag.trim())
        .filter(Boolean),
    );
    match.tags = tags.size ? [...tags].join(",") : null;
    match.updated_at = Math.max(Number(match.updated_at) || 0, Number(row.updated_at) || 0);
    removed.push(row.id);
    changed.push(match);
  }

  if (removed.length) {
    db.transaction(() => {
      for (const row of changed)
        db.prepare("UPDATE memories SET tags = ?, updated_at = ? WHERE id = ?").run(row.tags, row.updated_at, row.id);
      for (const id of removed) db.prepare("DELETE FROM memories WHERE id = ?").run(id);
    })();
  }

  audit(db, now, "memories_merged", { removed: removed.length, kept: kept.size });
  return { merged: removed.length, rows: [...kept.values()], removed };
}

/** Pairs that might conflict: enough shared words to be about the same thing, but not restatements. */
export function contradictionCandidates(rows) {
  const index = new Map();
  rows.forEach((row, at) => {
    for (const token of significantTokens(row.content)) {
      if (!index.has(token)) index.set(token, []);
      index.get(token).push(at);
    }
  });
  const seen = new Set();
  const pairs = [];
  rows.forEach((row, at) => {
    const counts = new Map();
    for (const token of significantTokens(row.content)) {
      for (const other of index.get(token) || []) {
        if (other <= at) continue;
        counts.set(other, (counts.get(other) || 0) + 1);
      }
    }
    for (const [other, shared] of counts) {
      if (shared < PAIR_MIN_TOKENS) continue;
      const key = `${at}:${other}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const similarity = memorySimilarity(row.content, rows[other].content);
      if (similarity < PAIR_SIMILARITY.min || similarity >= PAIR_SIMILARITY.max) continue;
      pairs.push({ a: row.id, b: rows[other].id, similarity });
    }
  });
  return pairs.sort((left, right) => right.similarity - left.similarity).slice(0, MAX_PAIRS);
}

async function findContradictions({ db, provider, now, rows }) {
  if (!provider || typeof provider.generate !== "function") return { skipped: "no_provider", flagged: [] };
  const pairs = contradictionCandidates(rows);
  if (!pairs.length) return { skipped: "no_pairs", flagged: [] };
  try {
    const response = await provider.generate({
      task: "summarize",
      lane: "owner",
      tools: [],
      responseSchema: contradictionSchema,
      maxTokens: 700,
      temperature: 0.1,
      messages: [
        { role: "system", content: CONTRADICTION_PROMPT },
        {
          role: "user",
          content: JSON.stringify(
            pairs.map((pair) => ({
              a: pair.a,
              b: pair.b,
              fact_a: rows.find((row) => row.id === pair.a)?.content || "",
              fact_b: rows.find((row) => row.id === pair.b)?.content || "",
            })),
          ),
        },
      ],
    });
    const parsed = contradictionSchema.parse(JSON.parse(String(response?.text || "")));
    const allowed = new Set(pairs.map((pair) => `${pair.a}:${pair.b}`));
    const flagged = parsed.contradictions
      .filter((item) => allowed.has(`${item.a}:${item.b}`) || allowed.has(`${item.b}:${item.a}`))
      .slice(0, MAX_PAIRS);
    for (const item of flagged) audit(db, now, "memory_contradiction", { a: item.a, b: item.b, reason: item.reason });
    return { skipped: null, flagged };
  } catch (error) {
    audit(db, now, "memory_contradiction_check_failed", {
      reason: String(error?.code || error?.message || error).slice(0, 120),
    });
    return { skipped: "failed", flagged: [] };
  }
}

/**
 * One consolidation pass. Every step is independent and caught: a failure in the model
 * check still leaves the merge and the expiry done.
 */
export async function consolidateMemories({ db, provider = null, now = Date.now(), env = process.env } = {}) {
  const timestamp = Number(now);
  let merged = 0;
  let rows = [];
  try {
    const result = mergeNearDuplicates(db, timestamp);
    merged = result.merged;
    rows = result.rows;
  } catch (error) {
    audit(db, timestamp, "memory_consolidate_failed", { step: "merge", reason: String(error?.message || error).slice(0, 120) });
  }

  let expired = 0;
  try {
    expired = db.prepare("DELETE FROM memories WHERE expires_at IS NOT NULL AND expires_at <= ?").run(timestamp).changes;
  } catch (error) {
    audit(db, timestamp, "memory_consolidate_failed", { step: "expire", reason: String(error?.message || error).slice(0, 120) });
  }

  const contradictions = await findContradictions({ db, provider, now: timestamp, rows });
  const remaining = db.prepare("SELECT COUNT(*) AS n FROM memories WHERE kind = 'fact'").get().n;

  // The digest carries counts and ids, never the facts themselves.
  const digest = {
    merged,
    expired,
    contradictions: contradictions.flagged.length,
    flagged: contradictions.flagged.map((item) => [item.a, item.b]),
    remaining,
    ...(env?.SPECTRA_MEMORY_CONSOLIDATE === "off" ? { disabled: true } : {}),
  };
  audit(db, timestamp, "memory_digest", digest);
  return { ...digest, check: contradictions.skipped };
}

/**
 * Scheduler-facing wrapper: at most once per local day, after the configured hour. The
 * state key is the date, so a restart at noon does not run it twice.
 */
export function createMemoryConsolidator({ db, provider = null, env = process.env, timezone = "Africa/Lagos", now = Date.now } = {}) {
  const at = env.SPECTRA_MEMORY_CONSOLIDATE_AT || "04:00";
  const enabled = String(env.SPECTRA_MEMORY_CONSOLIDATE || "on").toLowerCase() !== "off";

  async function maybeRun(timestamp = Number(now())) {
    if (!enabled) return { skipped: "disabled" };
    const day = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(
      timestamp,
    );
    const [hour, minute] = String(at).split(":").map(Number);
    if (!Number.isFinite(hour) || !Number.isFinite(minute)) return { skipped: "bad_time" };
    const local = new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone,
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(timestamp);
    const [localHour, localMinute] = local.split(":").map(Number);
    if (localHour * 60 + localMinute < hour * 60 + minute) return { skipped: "too_early" };
    const key = `memory:consolidate:${day}`;
    if (db.prepare("SELECT key FROM state WHERE key = ?").get(key)) return { skipped: "already_done" };
    db.prepare("INSERT OR REPLACE INTO state(key, value) VALUES (?, ?)").run(key, String(timestamp));
    const result = await consolidateMemories({ db, provider, now: timestamp, env });
    return { ran: true, ...result };
  }

  return { maybeRun };
}
