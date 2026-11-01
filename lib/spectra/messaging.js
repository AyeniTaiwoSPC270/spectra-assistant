const ALLOWED_JID = /^(?:[0-9]{5,25}@(s[.]whatsapp[.]net|lid)|[0-9]{5,25}(?:-[0-9]{5,25})?@g[.]us)$/i;

function contactAliases(contact) {
  return [contact?.name, contact?.notify, contact?.verified_name].filter(
    (value) => typeof value === "string" && value.trim(),
  );
}

export function resolveRecipient(db, query, contacts = []) {
  const normalizedQuery = String(query || "")
    .trim()
    .toLocaleLowerCase();
  if (!normalizedQuery) return { status: "not_found", candidates: [] };
  const allowed = db.prepare("SELECT jid, label FROM chat_access WHERE can_send = 1").all();
  const aliasesByJid = new Map();
  for (const row of allowed) {
    if (!ALLOWED_JID.test(row.jid)) continue;
    const aliases = aliasesByJid.get(row.jid) || new Set();
    aliases.add(row.jid.toLocaleLowerCase());
    if (row.label) aliases.add(String(row.label).trim().toLocaleLowerCase());
    aliasesByJid.set(row.jid, aliases);
  }
  for (const contact of contacts || []) {
    const jid = String(contact?.id || contact?.jid || "");
    if (!aliasesByJid.has(jid)) continue;
    const aliases = aliasesByJid.get(jid);
    for (const alias of contactAliases(contact)) aliases.add(alias.trim().toLocaleLowerCase());
  }

  const matches = [];
  for (const [jid, aliases] of aliasesByJid) {
    if ([...aliases].some((alias) => alias === normalizedQuery || alias.includes(normalizedQuery))) {
      const aliasList = [...aliases];
      const name =
        aliasList.find((alias) => alias === normalizedQuery) ||
        aliasList.find((alias) => alias !== jid.toLocaleLowerCase()) ||
        jid;
      matches.push({ jid, name });
    }
  }
  if (!matches.length) return { status: "not_found", candidates: [] };
  if (matches.length > 1) return { status: "ambiguous", candidates: matches };
  return { status: "resolved", recipient: matches[0] };
}

function audit(db, now, actor, event, detail) {
  db.prepare("INSERT INTO audit_log(ts, actor, event, detail) VALUES (?, ?, ?, ?)").run(
    now,
    actor,
    event,
    JSON.stringify(detail),
  );
}

function emit(events, detail) {
  events?.emit("event", { type: "pending_action", ts: Date.now(), ...detail });
}

function parsePayload(row) {
  try {
    return JSON.parse(row.payload);
  } catch {
    return null;
  }
}

export function createMessagingService({
  db,
  whatsapp,
  events,
  env = process.env,
  now = Date.now,
  notifySendFailure,
} = {}) {
  if (!db || !whatsapp) throw new TypeError("Messaging service requires a database and WhatsApp transport");

  function updateExpired(id, timestamp, via) {
    const result = db
      .prepare(
        "UPDATE pending_actions SET status = 'expired', decided_at = ?, decided_via = ? WHERE id = ? AND status = 'pending' AND expires_at <= ?",
      )
      .run(timestamp, via, id, timestamp);
    if (result.changes) {
      audit(db, timestamp, via === "system" ? "system" : "owner", "action_expired", { id, via });
      emit(events, { id, status: "expired" });
    }
    return result.changes === 1;
  }

  async function approve(id, via = "web") {
    const timestamp = Number(now());
    const row = db.prepare("SELECT id, kind, payload, status, expires_at FROM pending_actions WHERE id = ?").get(id);
    if (!row) return { ok: false, status: 404, code: "NOT_FOUND" };
    if (row.status !== "pending") return { ok: false, status: 409, code: "ALREADY_DECIDED" };
    if (row.expires_at <= timestamp) {
      updateExpired(id, timestamp, via);
      return { ok: false, status: 409, code: "EXPIRED" };
    }
    if (row.kind !== "send_message") return { ok: false, status: 409, code: "UNSUPPORTED_ACTION" };
    const payload = parsePayload(row);
    if (!payload || typeof payload.text !== "string" || !ALLOWED_JID.test(String(payload.recipientJid || "")))
      return { ok: false, status: 409, code: "INVALID_DRAFT" };
    const permission = db.prepare("SELECT can_send FROM chat_access WHERE jid = ?").get(payload.recipientJid);
    if (!permission?.can_send) return { ok: false, status: 403, code: "RECIPIENT_NOT_ALLOWED" };
    if (!whatsapp.isConnected()) return { ok: false, status: 503, code: "TRANSPORT_UNAVAILABLE" };

    const claim = db.transaction(() => {
      const result = db
        .prepare(
          "UPDATE pending_actions SET status = 'approved', decided_at = ?, decided_via = ? WHERE id = ? AND status = 'pending' AND expires_at > ?",
        )
        .run(timestamp, via, id, timestamp);
      if (!result.changes) return false;
      audit(db, timestamp, "owner", "action_approved", { id, via });
      return true;
    })();
    if (!claim) {
      const current = db.prepare("SELECT status, expires_at FROM pending_actions WHERE id = ?").get(id);
      if (current?.status === "pending" && current.expires_at <= timestamp) updateExpired(id, timestamp, via);
      return { ok: false, status: 409, code: current?.status === "pending" ? "EXPIRED" : "ALREADY_DECIDED" };
    }
    emit(events, { id, status: "approved" });

    const text = env.SPECTRA_AI_MARKER === "true" ? `${payload.text}\n\n— drafted with Spectra` : payload.text;
    try {
      const sent = await whatsapp.sendText(payload.recipientJid, text);
      const finishedAt = Number(now());
      db.transaction(() => {
        db.prepare("UPDATE pending_actions SET status = 'sent' WHERE id = ? AND status = 'approved'").run(id);
        audit(db, finishedAt, "system", "action_sent", { id, via, transport: "whatsapp" });
      })();
      emit(events, { id, status: "sent" });
      return { ok: true, id, status: "sent", messageId: sent?.key?.id || sent?.message_id || null };
    } catch (error) {
      const failedAt = Number(now());
      db.transaction(() => {
        db.prepare("UPDATE pending_actions SET status = 'failed' WHERE id = ? AND status = 'approved'").run(id);
        audit(db, failedAt, "system", "action_send_failed", {
          id,
          via,
          code: String(error?.code || "SEND_FAILED").slice(0, 60),
        });
      })();
      emit(events, { id, status: "failed" });
      try {
        await notifySendFailure?.({ id, via });
      } catch {
        // Owner notification is best-effort; the failed state and audit entry are durable.
      }
      return { ok: false, status: 502, code: "SEND_FAILED" };
    }
  }

  function reject(id, via = "web") {
    const timestamp = Number(now());
    const row = db.prepare("SELECT id, status, expires_at FROM pending_actions WHERE id = ?").get(id);
    if (!row) return { ok: false, status: 404, code: "NOT_FOUND" };
    if (row.status !== "pending") return { ok: false, status: 409, code: "ALREADY_DECIDED" };
    if (row.expires_at <= timestamp) {
      updateExpired(id, timestamp, via);
      return { ok: false, status: 409, code: "EXPIRED" };
    }
    const result = db
      .prepare(
        "UPDATE pending_actions SET status = 'rejected', decided_at = ?, decided_via = ? WHERE id = ? AND status = 'pending' AND expires_at > ?",
      )
      .run(timestamp, via, id, timestamp);
    if (!result.changes) return { ok: false, status: 409, code: "ALREADY_DECIDED" };
    audit(db, timestamp, "owner", "action_rejected", { id, via });
    emit(events, { id, status: "rejected" });
    return { ok: true, id, status: "rejected" };
  }

  function edit(id, text, via = "web") {
    const timestamp = Number(now());
    if (typeof text !== "string" || !text.trim() || text.length > 4000)
      return { ok: false, status: 400, code: "INVALID_TEXT" };
    const row = db.prepare("SELECT id, kind, payload, status, expires_at FROM pending_actions WHERE id = ?").get(id);
    if (!row) return { ok: false, status: 404, code: "NOT_FOUND" };
    if (row.status !== "pending") return { ok: false, status: 409, code: "ALREADY_DECIDED" };
    if (row.expires_at <= timestamp) {
      updateExpired(id, timestamp, via);
      return { ok: false, status: 409, code: "EXPIRED" };
    }
    const payload = parsePayload(row);
    if (row.kind !== "send_message" || !payload || typeof payload.recipientJid !== "string")
      return { ok: false, status: 409, code: "UNSUPPORTED_ACTION" };
    const ttl = Math.max(1, Number.parseInt(env.APPROVAL_TTL_MIN || "15", 10) || 15);
    const result = db.transaction(() => {
      const decided = db
        .prepare(
          "UPDATE pending_actions SET status = 'rejected', decided_at = ?, decided_via = ? WHERE id = ? AND status = 'pending' AND expires_at > ?",
        )
        .run(timestamp, via, id, timestamp);
      if (!decided.changes) return null;
      const inserted = db
        .prepare("INSERT INTO pending_actions(kind, payload, created_at, expires_at) VALUES ('send_message', ?, ?, ?)")
        .run(JSON.stringify({ ...payload, text: text.trim() }), timestamp, timestamp + ttl * 60_000);
      const newId = Number(inserted.lastInsertRowid);
      audit(db, timestamp, "owner", "action_edited", { id, newId, via });
      return newId;
    })();
    if (!result) return { ok: false, status: 409, code: "ALREADY_DECIDED" };
    emit(events, { id, status: "rejected", replacementId: result });
    emit(events, { id: result, status: "pending" });
    return { ok: true, id: result, status: "pending" };
  }

  return { approve, reject, edit };
}
