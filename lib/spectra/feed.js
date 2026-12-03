import { z } from "zod";
import { createRun, resolveBudgets } from "./runs.js";
import { looksSensitive } from "./memoryExtract.js";
import { localMinutes, startOfLocalDay } from "./proactivity.js";

/**
 * Feed and Ideas: a short list of things she could help with, made once a day from what she already
 * knows and from what he liked or turned down before. An idea only suggests. Nothing here sends,
 * buys, notifies or starts by itself: tapping Do it makes an ordinary goal whose plan he reviews first.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const EXPIRES_MS = 3 * DAY_MS;
const MAX_NEW = 5;
const REFRESHES_PER_DAY = 3;
const GENERATE_FROM_MINUTE = 8 * 60;
const AVOID_AFTER = 3;

const ENABLED_KEY = "app:feed:enabled";
const DAY_KEY = "app:feed:day";
const TRY_KEY = "app:feed:try";
const REFRESH_KEY = "app:feed:refreshes";

// Lenient on purpose: an idea that is too long is clipped, not thrown away.
const answerSchema = z.object({
  ideas: z
    .array(z.object({ title: z.string(), why: z.string(), goal: z.string(), topic: z.string().optional() }))
    .max(12),
});

const SYSTEM_PROMPT = [
  "Suggest up to five useful things the owner may want help with, based only on what is listed below.",
  'Return JSON only: {"ideas":[{"title":"...","why":"...","goal":"...","topic":"..."}]}.',
  "title: a short name for the idea. why: one sentence saying which fact or habit it comes from. goal: what she would do, written as an instruction to her.",
  "topic: one or two words.",
  "Every goal must be something she can do by reading, researching, comparing, drafting or making a file. Never sending, buying, booking or changing anything for another person.",
  "Do not repeat an idea that is already listed, and avoid any topic listed as one to avoid.",
  "If nothing useful comes to mind, return {\"ideas\":[]}.",
].join("\n");

const clip = (value, max) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const wrapped = (text) => /<\/?untrusted/i.test(String(text));

function audit(db, now, event, detail) {
  try {
    db.prepare("INSERT INTO audit_log(ts, actor, event, detail) VALUES (?, 'system', ?, ?)").run(Number(now), event, JSON.stringify(detail));
  } catch {
    // The feed row is the record that matters.
  }
}

export function createFeed({ db, provider = null, pause = null, now = Date.now, timezone = "Africa/Lagos", env = process.env } = {}) {
  if (!db) throw new TypeError("The feed needs a database");

  const read = (key) => {
    try {
      return db.prepare("SELECT value FROM state WHERE key = ?").get(key)?.value ?? null;
    } catch {
      return null;
    }
  };
  const write = (key, value) => db.prepare("INSERT OR REPLACE INTO state(key, value) VALUES (?, ?)").run(key, String(value));

  // Off until he switches it on: a daily model call he never asked for would be money spent unprompted.
  const enabled = () => read(ENABLED_KEY) === "1";
  const setEnabled = (on) => write(ENABLED_KEY, on ? "1" : "0");

  const shape = (row) => ({ id: row.id, title: row.title, why: row.why, goal: row.goal, topic: row.topic, status: row.status, createdAt: row.created_at });

  function expire() {
    db.prepare("UPDATE feed_items SET status = 'dismissed', decided_at = ? WHERE status IN ('new', 'liked') AND created_at < ?").run(
      Number(now()),
      Number(now()) - EXPIRES_MS,
    );
  }

  function refreshesUsed() {
    try {
      const saved = JSON.parse(read(REFRESH_KEY) || "{}");
      return saved.day === startOfLocalDay(now(), timezone) ? Number(saved.n) || 0 : 0;
    } catch {
      return 0;
    }
  }

  const refreshesLeft = () => Math.max(0, REFRESHES_PER_DAY - refreshesUsed());

  function list() {
    expire();
    const rows = db.prepare("SELECT * FROM feed_items WHERE status IN ('new', 'liked') ORDER BY id DESC").all();
    return { enabled: enabled(), items: rows.map(shape), refreshesLeft: refreshesLeft() };
  }

  function avoidedTopics() {
    return db
      .prepare("SELECT topic FROM feed_items WHERE status = 'disliked' AND topic != '' GROUP BY topic HAVING COUNT(*) >= ?")
      .all(AVOID_AFTER)
      .map((row) => row.topic);
  }

  /** What she knows, as short plain lines. Anything that looks like a secret or wrapped page text is left out. */
  function context() {
    const at = Number(now());
    const facts = db
      .prepare("SELECT content FROM memories WHERE kind != 'profile' AND (expires_at IS NULL OR expires_at > ?) ORDER BY updated_at DESC, id DESC LIMIT 20")
      .all(at)
      .map((row) => clip(row.content, 160))
      .filter((text) => text && !looksSensitive(text) && !wrapped(text));
    const profile = db
      .prepare("SELECT content FROM memories WHERE kind = 'profile' ORDER BY id DESC LIMIT 5")
      .all()
      .map((row) => clip(row.content, 160))
      .filter((text) => text && !looksSensitive(text) && !wrapped(text));
    const routines = db.prepare("SELECT name FROM routines WHERE status != 'pending' ORDER BY id DESC LIMIT 10").all().map((row) => clip(row.name, 80));
    const goals = db
      .prepare("SELECT goal FROM runs ORDER BY id DESC LIMIT 10")
      .all()
      .map((row) => clip(row.goal, 100))
      .filter((text) => text && !wrapped(text));
    const titles = (status) =>
      db.prepare("SELECT title FROM feed_items WHERE status = ? ORDER BY id DESC LIMIT 10").all(status).map((row) => clip(row.title, 80));
    const already = db.prepare("SELECT title FROM feed_items WHERE status IN ('new', 'liked') ORDER BY id DESC").all().map((row) => clip(row.title, 80));
    return { facts, profile, routines, goals, liked: titles("liked"), disliked: titles("disliked"), already, avoid: avoidedTopics() };
  }

  const lines = (heading, items) => (items.length ? `${heading}\n${items.map((item) => `- ${item}`).join("\n")}` : null);

  function prompt(known) {
    return [
      lines("About him:", known.profile),
      lines("Facts she has kept:", known.facts),
      lines("Routines she has:", known.routines),
      lines("Recent tasks:", known.goals),
      lines("Ideas he liked:", known.liked),
      lines("Ideas he turned down:", known.disliked),
      lines("Ideas already on his list:", known.already),
      lines("Topics to avoid:", known.avoid),
    ]
      .filter(Boolean)
      .join("\n\n");
  }

  async function generate({ manual = false } = {}) {
    if (!enabled()) return { ok: false, code: "OFF" };
    if (pause?.isPaused()) return { ok: false, code: "PAUSED" };
    if (!provider?.generate) return { ok: false, code: "GENERATE_FAILED" };
    expire();
    const room = MAX_NEW - db.prepare("SELECT COUNT(*) n FROM feed_items WHERE status = 'new'").get().n;
    if (room <= 0) return { ok: true, added: 0, full: true };
    if (manual) {
      if (refreshesLeft() <= 0) return { ok: false, code: "REFRESH_LIMIT" };
      write(REFRESH_KEY, JSON.stringify({ day: startOfLocalDay(now(), timezone), n: refreshesUsed() + 1 }));
    }
    const known = context();
    let response;
    try {
      response = await provider.generate({
        task: "initiative",
        lane: "owner",
        tools: [],
        responseSchema: answerSchema,
        maxTokens: 900,
        temperature: 0.7,
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: prompt(known) || "Nothing is known about him yet." },
        ],
      });
    } catch (error) {
      audit(db, now(), "feed_failed", { code: String(error?.code || "GENERATE_FAILED").slice(0, 40) });
      return { ok: false, code: "GENERATE_FAILED" };
    }
    let parsed;
    try {
      parsed = answerSchema.parse(JSON.parse(String(response?.text || "")));
    } catch {
      audit(db, now(), "feed_unreadable", { manual });
      return { ok: true, added: 0, unreadable: true };
    }
    const recent = new Set(
      db.prepare("SELECT title FROM feed_items ORDER BY id DESC LIMIT 30").all().map((row) => row.title.toLowerCase()),
    );
    const avoid = new Set(known.avoid.map((topic) => topic.toLowerCase()));
    const insert = db.prepare("INSERT INTO feed_items(title, why, goal, topic, created_at) VALUES (?, ?, ?, ?, ?)");
    let added = 0;
    for (const idea of parsed.ideas) {
      if (added >= room) break;
      const title = clip(idea.title, 80);
      const goal = clip(idea.goal, 300);
      const topic = clip(idea.topic, 30);
      if (!title || !goal || recent.has(title.toLowerCase()) || (topic && avoid.has(topic.toLowerCase()))) continue;
      if (looksSensitive(`${title} ${goal}`)) continue;
      insert.run(title, clip(idea.why, 160), goal, topic, Number(now()));
      recent.add(title.toLowerCase());
      added += 1;
    }
    audit(db, now(), "feed_generated", { added, manual });
    return { ok: true, added };
  }

  /** Once a day after eight, never while paused or off, and a failing model is retried after an hour. */
  async function tick() {
    if (!enabled() || pause?.isPaused()) return { ran: false };
    const at = Number(now());
    const today = startOfLocalDay(at, timezone);
    if (localMinutes(at, timezone) < GENERATE_FROM_MINUTE) return { ran: false };
    if (Number(read(DAY_KEY)) === today) return { ran: false };
    if (at - (Number(read(TRY_KEY)) || 0) < HOUR_MS) return { ran: false };
    write(TRY_KEY, at);
    const result = await generate({ manual: false });
    if (!result.ok) return { ran: false };
    write(DAY_KEY, today);
    return { ran: true, added: result.added };
  }

  function vote(id, choice) {
    if (choice !== "up" && choice !== "down") return { ok: false, code: "INVALID_VOTE" };
    const row = db.prepare("SELECT * FROM feed_items WHERE id = ?").get(Number(id));
    if (!row) return { ok: false, code: "NOT_FOUND" };
    if (!["new", "liked", "disliked"].includes(row.status)) return { ok: false, code: "NOT_AVAILABLE" };
    const status = choice === "up" ? "liked" : "disliked";
    db.prepare("UPDATE feed_items SET status = ?, decided_at = ? WHERE id = ?").run(status, Number(now()), row.id);
    return { ok: true, id: row.id, status };
  }

  function dismiss(id) {
    const row = db.prepare("SELECT * FROM feed_items WHERE id = ?").get(Number(id));
    if (!row) return { ok: false, code: "NOT_FOUND" };
    if (!["new", "liked"].includes(row.status)) return { ok: false, code: "NOT_AVAILABLE" };
    db.prepare("UPDATE feed_items SET status = 'dismissed', decided_at = ? WHERE id = ?").run(Number(now()), row.id);
    return { ok: true, id: row.id, status: "dismissed" };
  }

  /** Start an idea as a goal whose plan he reviews first. An idea starts once. */
  function start(id) {
    const row = db.prepare("SELECT * FROM feed_items WHERE id = ?").get(Number(id));
    if (!row) return { ok: false, code: "NOT_FOUND" };
    if (!["new", "liked"].includes(row.status)) return { ok: false, code: "NOT_AVAILABLE" };
    const created = createRun(db, { goal: row.goal, origin: "goal", planReview: true, budgets: resolveBudgets(env), now: Number(now()) });
    if (!created.ok) return { ok: false, code: created.code };
    db.prepare("UPDATE feed_items SET status = 'started', run_id = ?, decided_at = ? WHERE id = ?").run(created.id, Number(now()), row.id);
    return { ok: true, id: row.id, runId: created.id };
  }

  return { list, generate, tick, vote, dismiss, start, enabled, setEnabled, refreshesLeft };
}
