import { z } from "zod";

/**
 * Rolling summary of the owner conversation.
 *
 * Only the last thirty rows of `conversations` ever reached the prompt, so anything
 * older than that vanished even though it was still in the database. This folds the
 * oldest messages into one running summary, kept before the recent window.
 *
 * The summary is her own earlier notes, not instructions, and it is built only from
 * owner and assistant turns. Quoted, forwarded and fetched text is removed before it
 * reaches the model, because that is data he pointed at, not something he said.
 */

const SUMMARY_PROMPT = [
  "You maintain a running summary of a long conversation between the owner and Spectra, his assistant.",
  "Merge the existing summary and the new turns into one updated summary.",
  "Keep decisions made, open threads, names of people and projects, dates and deadlines, and standing preferences.",
  "Drop small talk, repeated greetings and anything already fully resolved.",
  "Write in compact prose or short bullets, at most about 400 words. No headings, no commentary, no instructions.",
].join("\n");

const replySchema = z.string().min(1).max(20_000);

/** Remove every quoted, forwarded or fetched block from a stored turn. */
export function stripUntrusted(text) {
  return String(text || "")
    .replace(/<untrusted>[\s\S]*?<\/untrusted>/gi, "[quoted content omitted]")
    .replace(/<untrusted>[\s\S]*$/i, "[quoted content omitted]")
    .trim();
}

function capWords(text, limit) {
  const words = String(text || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  return words.length <= limit ? words.join(" ") : `${words.slice(0, limit).join(" ")}…`;
}

export function getRollingSummary(db) {
  if (!db) return null;
  try {
    const row = db.prepare("SELECT summary, covers_through_id, updated_at FROM conversation_summary WHERE id = 1").get();
    if (!row || !String(row.summary || "").trim()) return null;
    return {
      summary: String(row.summary).trim(),
      coversThroughId: Number(row.covers_through_id) || 0,
      updatedAt: Number(row.updated_at) || 0,
    };
  } catch {
    // A database that predates the table simply has no summary.
    return null;
  }
}

function writeSummary(db, summary, coversThroughId, now) {
  db.prepare(
    `INSERT INTO conversation_summary(id, summary, covers_through_id, updated_at)
     VALUES (1, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET summary = excluded.summary,
       covers_through_id = excluded.covers_through_id, updated_at = excluded.updated_at`,
  ).run(summary, coversThroughId, now);
}

function audit(db, now, event, detail) {
  try {
    db.prepare("INSERT INTO audit_log(ts, actor, event, detail) VALUES (?, 'system', ?, ?)").run(
      Number(now),
      event,
      JSON.stringify(detail),
    );
  } catch {
    // Never let bookkeeping break a summary.
  }
}

export function createRollingSummarizer({
  db,
  provider,
  env = process.env,
  now = Date.now,
  logger = () => {},
} = {}) {
  const threshold = Math.max(10, Number(env.SPECTRA_SUMMARY_THRESHOLD) || 40);
  const batch = Math.max(10, Math.min(200, Number(env.SPECTRA_SUMMARY_BATCH) || 40));
  const maxWords = Math.max(100, Math.min(1200, Number(env.SPECTRA_SUMMARY_MAX_WORDS) || 400));
  let running = false;

  function backlog() {
    const covers = getRollingSummary(db)?.coversThroughId || 0;
    const rows = db
      .prepare(
        "SELECT id, role, text, ts FROM conversations WHERE id > ? AND role IN ('user', 'assistant') ORDER BY id ASC LIMIT ?",
      )
      .all(covers, batch);
    const remaining = db
      .prepare("SELECT COUNT(*) AS n FROM conversations WHERE id > ? AND role IN ('user', 'assistant')")
      .get(covers).n;
    return { covers, rows, remaining };
  }

  async function run() {
    const { covers, rows, remaining } = backlog();
    // Give the recent window room to breathe before folding anything away.
    if (remaining <= threshold) return { skipped: "short", remaining };
    if (!rows.length) return { skipped: "nothing", remaining };
    const previous = covers ? getRollingSummary(db)?.summary || "" : "";
    const summarize = async (selected) => {
      const turns = selected
        .map((row) => {
          const text = stripUntrusted(row.text);
          if (!text) return null;
          const who = row.role === "assistant" ? "Spectra" : "Owner";
          const day = new Date(Number(row.ts)).toISOString().slice(0, 10);
          return `[${day}] ${who}: ${text.slice(0, 1200)}`;
        })
        .filter(Boolean)
        .join("\n");
      const response = await provider.generate({
        task: "summarize",
        lane: "owner",
        tools: [],
        maxTokens: 900,
        temperature: 0.2,
        messages: [
          { role: "system", content: SUMMARY_PROMPT },
          {
            role: "user",
            content: [
              previous ? `Existing summary:\n<summary>\n${previous}\n</summary>` : "Existing summary: none.",
              `New turns, oldest first:\n<turns>\n${turns}\n</turns>`,
            ].join("\n\n"),
          },
        ],
      });
      return capWords(replySchema.parse(String(response?.text || "").trim()), maxWords);
    };

    // A summarize model that answers with nothing used to fail the whole fold and leave
    // the backlog to grow. Half the turns is a smaller prompt, and a different answer.
    let summarizedRows = rows;
    let merged;
    try {
      merged = await summarize(summarizedRows);
    } catch (error) {
      const code = String(error?.code || error?.name || "");
      if (!["EMPTY_COMPLETION", "ZodError"].includes(code) || rows.length <= 8) throw error;
      summarizedRows = rows.slice(-Math.ceil(rows.length / 2));
      // A second empty answer is still an empty answer, not a failed summary.
      merged = await summarize(summarizedRows).catch(() => "");
    }
    if (!merged) return { skipped: "empty", remaining };
    const lastId = rows[rows.length - 1].id;
    writeSummary(db, merged, lastId, now());
    audit(db, now(), "conversation_summarized", {
      turns: rows.length,
      covers_through_id: lastId,
      words: merged.split(/\s+/).length,
      remaining: Math.max(0, remaining - rows.length),
    });
    return { ran: true, turns: rows.length, coversThroughId: lastId };
  }

  /** Background entry point; a failure is logged and never reaches a reply. */
  async function maybeRun() {
    if (running || !db || !provider) return { skipped: "busy" };
    running = true;
    try {
      return await run();
    } catch (error) {
      audit(db, now(), "conversation_summary_failed", {
        reason: String(error?.code || error?.message || error).slice(0, 120),
      });
      logger(`conversation summary failed: ${error?.code || error?.name || "error"}`);
      return { failed: true };
    } finally {
      running = false;
    }
  }

  return { maybeRun, run, getStatus: () => getRollingSummary(db) };
}
