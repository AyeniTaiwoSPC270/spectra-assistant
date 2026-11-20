import { readLessons, rememberLesson } from "./lessons.js";

/**
 * Her own weekly look back.
 *
 * Everything that went wrong leaves a row: a tool that declined, a document that could
 * not be read, a provider that refused the request. Once a week she reads those rows
 * and writes down what she should do differently, with the same lesson store that a
 * correction from him uses — so the note reaches the next prompt instead of sitting in
 * a log nobody reads.
 *
 * The model never sees her conversation, only the codes and the tool names, and what it
 * writes goes through `rememberLesson`, which refuses a rule about his privacy, money,
 * word or access. Nothing here can loosen a permission.
 */

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_SIGNALS = 60;

function audit(db, event, detail, now) {
  try {
    db.prepare("INSERT INTO audit_log(ts, actor, event, detail) VALUES (?, 'spectra', ?, ?)").run(
      Number(now()),
      event,
      JSON.stringify(detail),
    );
  } catch {
    // A note that fails to save must not stop the review.
  }
}

/** The last time this ran, from the record it leaves behind. */
export function lastReviewAt(db) {
  try {
    const row = db.prepare("SELECT ts FROM audit_log WHERE event = 'self_review' ORDER BY id DESC LIMIT 1").get();
    return Number(row?.ts) || 0;
  } catch {
    return 0;
  }
}

/** Failures worth learning from, already counted rather than listed one by one. */
export function collectSignals(db, { since, limit = MAX_SIGNALS } = {}) {
  const counted = new Map();
  const rows = (() => {
    try {
      return db
        .prepare(
          "SELECT ts, event, detail FROM audit_log WHERE ts >= ? AND (" +
            "event = 'action_rejected' OR event LIKE '%_failed' OR event = 'provider_call_error' OR " +
            "event = 'agents_background_failed' OR event = 'media_attachment_missing') " +
            "ORDER BY id DESC LIMIT 2000",
        )
        .all(Number(since) || 0);
    } catch {
      return [];
    }
  })();
  for (const row of rows) {
    const detail = (() => {
      try {
        return row.detail ? JSON.parse(row.detail) : null;
      } catch {
        return null;
      }
    })();
    const code = String(detail?.code || "").slice(0, 60) || null;
    const tool = String(detail?.action || detail?.tool || "").slice(0, 60) || null;
    const key = `${row.event}|${tool || ""}|${code || ""}`;
    const seen = counted.get(key);
    if (seen) seen.count += 1;
    else counted.set(key, { event: row.event, tool, code, count: 1, last: Number(row.ts) || 0 });
  }
  return [...counted.values()].sort((a, b) => b.count - a.count).slice(0, limit);
}

function parseLessons(text) {
  const raw = String(text || "");
  const start = raw.indexOf("[");
  const end = raw.lastIndexOf("]");
  if (start < 0 || end <= start) return [];
  try {
    const parsed = JSON.parse(raw.slice(start, end + 1));
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((entry) => (typeof entry === "string" ? entry : entry?.lesson || entry?.text || ""))
      .map((entry) => String(entry).trim())
      .filter(Boolean)
      .slice(0, 3);
  } catch {
    return [];
  }
}

const REVIEW_PROMPT = [
  "You are Spectra, reviewing your own week. You get counts of what failed and the lessons you already hold.",
  "Write at most three lessons that change how YOU handle a request next time. Each one sentence, concrete, phrased as something you do: \"Check the markup for <style> before calling make_picture.\"",
  "You cannot change code, servers, providers, retries, caching or timeouts, so never suggest any of that. A provider's own failure is not a lesson.",
  "Never write a lesson about the owner's privacy, his word, money or access.",
  "Do not repeat a lesson you already hold. If the failures are noise with nothing to learn, answer with an empty array.",
  "Answer with JSON only: an array of objects with a single key, lesson.",
].join(" ");

/** Things she cannot do anything about, so they must not become her lessons. */
const NOT_A_LESSON = /\b(cache|caching|retry|retries|backoff|timeout|server|codebase|endpoint|payload size|rate limit|api limit|infrastructure)\b/i;

export function createSelfReview({ db, provider, now = Date.now, notify = null, timezone = "Africa/Lagos" } = {}) {
  return {
    lastRun() {
      return lastReviewAt(db);
    },

    /** True when a week has passed since the last review. */
    due() {
      return Number(now()) - lastReviewAt(db) >= WEEK_MS;
    },

    /**
     * Run one review. `force` runs it out of turn, which is what a request from him
     * means; otherwise a week has to have passed.
     */
    async review({ force = false } = {}) {
      if (!db || !provider?.generate) return { ok: false, code: "NOT_READY", message: "The review is not set up." };
      if (!force && !this.due()) return { ok: false, code: "TOO_SOON", message: "I already looked back this week." };
      const at = Number(now());
      const signals = collectSignals(db, { since: at - WEEK_MS });
      if (!signals.length) {
        audit(db, "self_review", { signals: 0, lessons: 0 }, now);
        return { ok: true, code: "NOTHING_TO_LEARN", signals: 0, lessons: [], text: "Nothing failed this week worth writing down." };
      }
      const known = readLessons(db, { limit: 25 }).map((lesson) => lesson.text);
      const asked = signals
        .map((signal) => `${signal.count}× ${signal.event}${signal.tool ? ` (${signal.tool})` : ""}${signal.code ? ` ${signal.code}` : ""}`)
        .join("\n");
      let text;
      try {
        const result = await provider.generate({
          task: "chat",
          lane: "owner",
          messages: [
            { role: "system", content: REVIEW_PROMPT },
            {
              role: "user",
              content: `What failed this week:\n${asked}\n\nLessons I already hold:\n${known.length ? known.join("\n") : "(none)"}`,
            },
          ],
          tools: [],
          maxTokens: 800,
          temperature: 0.3,
        });
        text = String(result?.text || "");
      } catch (error) {
        audit(db, "self_review_failed", { code: String(error?.code || "PROVIDER_FAILED").slice(0, 60) }, now);
        return { ok: false, code: "PROVIDER_FAILED", message: "I couldn't look back just now.", signals: signals.length };
      }
      const lessons = [];
      for (const entry of parseLessons(text)) {
        // A lesson about the machines is not a lesson she can act on.
        if (NOT_A_LESSON.test(entry)) continue;
        const saved = rememberLesson(db, { kind: "mistake", text: entry }, at);
        if (saved.ok && !saved.repeated) lessons.push(saved.text);
      }
      audit(db, "self_review", { signals: signals.length, lessons: lessons.length }, now);
      const when = new Intl.DateTimeFormat("en-GB", {
        timeZone: timezone,
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      }).format(at);
      const line = lessons.length
        ? `I looked back over the week (${signals.length} kinds of failure) at ${when} and wrote down ${lessons.length} thing${lessons.length === 1 ? "" : "s"} to do differently:\n\n${lessons.map((lesson) => `· ${lesson}`).join("\n")}`
        : `I looked back over the week (${signals.length} kinds of failure) at ${when}. Nothing new worth writing down — what I already know covers it.`;
      if (typeof notify === "function") {
        try {
          await notify(line);
        } catch {
          // The lessons are saved; the note is a courtesy.
        }
      }
      return { ok: true, signals: signals.length, lessons, text: line };
    },
  };
}
