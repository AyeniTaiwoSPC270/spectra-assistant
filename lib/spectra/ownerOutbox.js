import { randomBytes } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * Replies to the owner, kept until they are out.
 *
 * Before this, a reply whose send timed out was reported and gone: an image caption
 * or a long answer simply never arrived. Each reply is now a row that moves
 * queued -> sending -> sent, or to failed after its attempts run out, at which point
 * the other channel is told. A restart finds rows a crash left mid-send and tries
 * them again.
 *
 * A retry must not become a second message. A timed-out send may already be in the
 * chat, so the WhatsApp message id is chosen when the row is written and reused on
 * every attempt: the same id twice is the same message to WhatsApp, not two.
 */

const DEFAULT_MAX_ATTEMPTS = 4;
const DEFAULT_BASE_DELAY_MS = 15_000;
// A reply that could not go out for this long is stale; he is told instead.
const DEFAULT_MAX_AGE_MS = 6 * 60 * 60_000;

/** The shape WhatsApp clients use for their own ids, so ours never stands out. */
export function newMessageId() {
  return `3EB0${randomBytes(10).toString("hex").toUpperCase()}`;
}

export function createOwnerOutbox({
  db,
  send,
  notifyFailure = async () => {},
  now = Date.now,
  maxAttempts = DEFAULT_MAX_ATTEMPTS,
  baseDelayMs = DEFAULT_BASE_DELAY_MS,
  maxAgeMs = DEFAULT_MAX_AGE_MS,
  log = () => {},
  // Whether any owner transport is up. A sweep while both are down would spend the
  // attempts of every waiting reply on a reconnect that takes a minute.
  ready = () => true,
  // Where files waiting for a retry are kept. Only needed when media is queued.
  mediaDir = null,
} = {}) {
  if (!db) throw new TypeError("The owner outbox needs a database");
  if (typeof send !== "function") throw new TypeError("The owner outbox needs send(row)");
  const clock = () => Number(now());
  const inFlight = new Set();

  function audit(event, detail) {
    try {
      db.prepare("INSERT INTO audit_log(ts, actor, event, detail) VALUES (?, 'system', ?, ?)").run(clock(), event, JSON.stringify(detail));
    } catch {
      // The row in owner_outbox is the record that matters.
    }
  }

  function row(id) {
    return db.prepare("SELECT * FROM owner_outbox WHERE id = ?").get(Number(id)) || null;
  }

  /** A file that failed to go out is kept on disk until it does; only the row points at it. */
  function keepFile(buffer) {
    if (!mediaDir) throw new TypeError("The owner outbox has no folder for files");
    mkdirSync(mediaDir, { recursive: true });
    const file = path.join(mediaDir, `${Date.now().toString(36)}-${randomBytes(6).toString("hex")}.bin`);
    writeFileSync(file, buffer, { mode: 0o600 });
    return file;
  }

  function dropFile(current) {
    if (!current?.media_path) return;
    try {
      rmSync(current.media_path, { force: true });
    } catch {
      // A file left behind costs disk, not a message.
    }
    db.prepare("UPDATE owner_outbox SET media_path = NULL WHERE id = ?").run(current.id);
  }

  function enqueue({ origin, destination = null, kind = "reply", text, media = null, delayMs = 0, attempts = 0 }) {
    const body = String(text ?? "");
    const filePath = media?.buffer ? keepFile(media.buffer) : null;
    const meta = media ? JSON.stringify({ ...media, buffer: undefined }) : null;
    const info = db
      .prepare(
        "INSERT INTO owner_outbox(created_at, origin, destination, kind, text, msg_id, state, attempts, next_attempt_at, media_path, media_meta) VALUES (?, ?, ?, ?, ?, ?, 'queued', ?, ?, ?, ?)",
      )
      .run(clock(), String(origin), destination === null || destination === undefined ? null : String(destination), String(kind), body, newMessageId(), Number(attempts), clock() + Number(delayMs), filePath, meta);
    return Number(info.lastInsertRowid);
  }

  /**
   * A file whose first send already failed on every transport: written down and tried
   * again on the sweep, counting that first failure as attempt one.
   */
  function queueRetry(message) {
    const id = enqueue({ ...message, attempts: 1, delayMs: baseDelayMs });
    audit("owner_reply_retry_scheduled", { id, kind: message.kind || "media", attempts: 1, inMs: baseDelayMs });
    return id;
  }

  async function fail(current, reason) {
    db.prepare("UPDATE owner_outbox SET state = 'failed', last_error = ?, next_attempt_at = NULL WHERE id = ?").run(String(reason).slice(0, 120), current.id);
    dropFile(current);
    audit("owner_reply_failed", { id: current.id, kind: current.kind, origin: current.origin, attempts: current.attempts, reason: String(reason).slice(0, 60) });
    if (reason === "stopped") return;
    try {
      await notifyFailure({ ...current, last_error: reason });
    } catch {
      // Both channels down: the failed row and its audit line are what is left.
    }
  }

  /** One attempt. Resolves with the transport result, or rejects with the send error. */
  async function attempt(id) {
    const current = row(id);
    if (!current || current.state === "sent" || current.state === "failed") return current?.state === "sent" ? { ok: true, duplicate: true } : null;
    if (inFlight.has(current.id)) return null;
    if (clock() - Number(current.created_at) > maxAgeMs) {
      await fail(current, "expired");
      return null;
    }
    inFlight.add(current.id);
    db.prepare("UPDATE owner_outbox SET state = 'sending', attempts = attempts + 1 WHERE id = ?").run(current.id);
    const attempts = Number(current.attempts) + 1;
    try {
      const result = await send({ ...current, attempts });
      db.prepare(
        "UPDATE owner_outbox SET state = 'sent', sent_at = ?, transport = ?, text = '', last_error = NULL, next_attempt_at = NULL WHERE id = ?",
      ).run(clock(), result?.transport ? String(result.transport) : null, current.id);
      dropFile(current);
      return result;
    } catch (error) {
      const reason = String(error?.code || error?.message || "SEND_FAILED");
      if (attempts >= maxAttempts) {
        await fail({ ...current, attempts }, reason);
      } else {
        const delay = baseDelayMs * 2 ** (attempts - 1);
        db.prepare("UPDATE owner_outbox SET state = 'queued', last_error = ?, next_attempt_at = ? WHERE id = ?").run(reason.slice(0, 120), clock() + delay, current.id);
        audit("owner_reply_retry_scheduled", { id: current.id, kind: current.kind, attempts, inMs: delay });
      }
      throw error;
    } finally {
      inFlight.delete(current.id);
    }
  }

  /** Write the reply down, then try it once now. Rejects like a plain send would. */
  async function deliver(message) {
    const id = enqueue(message);
    return attempt(id);
  }

  /**
   * Retry what is due. At start-up this also picks up rows a crash left in `sending`:
   * the id is unchanged, so trying them again cannot double the message.
   */
  async function sweep() {
    if (!ready()) return { due: 0, sent: 0, waiting: true };
    const at = clock();
    db.prepare("UPDATE owner_outbox SET state = 'queued', next_attempt_at = ? WHERE state = 'sending' AND id NOT IN (SELECT value FROM json_each(?))").run(
      at,
      JSON.stringify([...inFlight]),
    );
    const due = db
      .prepare("SELECT id FROM owner_outbox WHERE state = 'queued' AND (next_attempt_at IS NULL OR next_attempt_at <= ?) ORDER BY id LIMIT 20")
      .all(at);
    let sent = 0;
    for (const { id } of due) {
      try {
        if (await attempt(id)) sent += 1;
      } catch (error) {
        log(`owner reply retry failed: ${error?.code || error?.message || "error"}`);
      }
    }
    return { due: due.length, sent };
  }

  /** He said stop: nothing still waiting for that chat may arrive afterwards. */
  function cancelPending(destination = null) {
    const rows = db
      .prepare("SELECT * FROM owner_outbox WHERE state IN ('queued', 'sending') AND (? IS NULL OR destination = ?)")
      .all(destination, destination);
    for (const current of rows) {
      if (inFlight.has(current.id)) continue;
      db.prepare("UPDATE owner_outbox SET state = 'failed', last_error = 'stopped', next_attempt_at = NULL, text = '' WHERE id = ?").run(current.id);
      dropFile(current);
    }
    if (rows.length) audit("owner_reply_cancelled", { count: rows.length });
    return rows.length;
  }

  /** WhatsApp said the phone has it (3) or he has read it (4). */
  function markDelivered(msgId, status = 3) {
    if (!msgId || Number(status) < 3) return false;
    const info = db
      .prepare("UPDATE owner_outbox SET delivered_at = COALESCE(delivered_at, ?) WHERE msg_id = ? AND state = 'sent'")
      .run(clock(), String(msgId));
    return info.changes > 0;
  }

  /** Sent rows older than a week go; their text was already cleared. */
  function prune(olderThanMs = 7 * 86_400_000) {
    for (const old of db.prepare("SELECT id, media_path FROM owner_outbox WHERE state IN ('sent', 'failed') AND created_at < ? AND media_path IS NOT NULL").all(clock() - olderThanMs))
      dropFile(old);
    return db.prepare("DELETE FROM owner_outbox WHERE state IN ('sent', 'failed') AND created_at < ?").run(clock() - olderThanMs).changes;
  }

  return { enqueue, queueRetry, attempt, deliver, sweep, cancelPending, markDelivered, prune, row };
}
