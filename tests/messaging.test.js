import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createMessagingService, resolveRecipient } from "../lib/spectra/messaging.js";
import { executeAction } from "../lib/spectra/actions.js";

async function withDb(run) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-messaging-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  try {
    await run(db);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

function allowChat(db, jid, label = null, canSend = true) {
  db.prepare(
    "INSERT INTO chat_access(jid, label, can_read, can_send, retention_days, updated_at) VALUES (?, ?, 0, ?, 14, ?)",
  ).run(jid, label, Number(canSend), Date.now());
}

function insertDraft(db, jid, { text = "A draft only", expiresAt = Date.now() + 60_000 } = {}) {
  return Number(
    db
      .prepare("INSERT INTO pending_actions(kind, payload, created_at, expires_at) VALUES ('send_message', ?, ?, ?)")
      .run(JSON.stringify({ recipientJid: jid, recipient: "Recipient", text }), Date.now(), expiresAt).lastInsertRowid,
  );
}

test("recipient resolution only matches chats with can_send and reports ambiguity", async () => {
  await withDb((db) => {
    const allowed = "2348000000001@s.whatsapp.net";
    const blocked = "2348000000002@s.whatsapp.net";
    allowChat(db, allowed, null, true);
    allowChat(db, blocked, "Vincent", false);
    const contacts = [
      { id: allowed, name: "Vincent Okoro", notify: "V. Okoro" },
      { id: blocked, name: "Vincent Other" },
    ];
    assert.equal(resolveRecipient(db, "Vincent Other", contacts).status, "not_found");
    assert.deepEqual(resolveRecipient(db, "vincent okoro", contacts), {
      status: "resolved",
      recipient: { jid: allowed, name: "vincent okoro" },
    });
    allowChat(db, "2348000000003@s.whatsapp.net", "Vincent Okoro", true);
    assert.equal(resolveRecipient(db, "Vincent Okoro", contacts).status, "ambiguous");
  });
});

test("draft_message creates an approval only for an allowed recipient and never sends", async () => {
  await withDb((db) => {
    const jid = "2348000000001@s.whatsapp.net";
    allowChat(db, jid, "Vince");
    const result = executeAction({
      db,
      name: "draft_message",
      args: { recipient: "Vince", text: "Running late." },
      contacts: [],
      now: 1000,
    });
    assert.equal(result.ok, true);
    // A draft that reads as a success is how she ends up claiming it was delivered.
    assert.equal(result.sent, false);
    assert.equal(result.delivered, false);
    assert.match(result.message, /Nothing has gone/);
    const row = db.prepare("SELECT status, payload FROM pending_actions WHERE id = ?").get(result.id);
    assert.equal(row.status, "pending");
    assert.deepEqual(JSON.parse(row.payload), { recipient: "vince", recipientJid: jid, text: "Running late." });
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM audit_log WHERE event = 'action_executed'").get().count, 1);

    const notAllowed = executeAction({
      db,
      name: "draft_message",
      args: { recipient: "Unknown", text: "Should not be queued." },
      now: 1001,
    });
    assert.equal(notAllowed.code, "RECIPIENT_NOT_ALLOWED");
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM pending_actions").get().count, 1);
  });
});

test("approval claims atomically, sends once through WhatsApp, and records no body in audit", async () => {
  await withDb(async (db) => {
    const jid = "2348000000001@s.whatsapp.net";
    allowChat(db, jid, "Vince");
    const id = insertDraft(db, jid);
    const sent = [];
    const events = new EventEmitter();
    const observed = [];
    events.on("event", (event) => observed.push(event));
    const service = createMessagingService({
      db,
      events,
      env: { SPECTRA_AI_MARKER: "true" },
      whatsapp: {
        isConnected: () => true,
        async sendText(to, text) {
          sent.push({ to, text });
          return { key: { id: "sent-1" } };
        },
      },
    });

    const result = await service.approve(id, "web");
    assert.deepEqual(result, { ok: true, id, status: "sent", messageId: "sent-1" });
    assert.deepEqual(sent, [{ to: jid, text: "A draft only\n\n— drafted with Spectra" }]);
    assert.equal((await service.approve(id, "telegram")).code, "ALREADY_DECIDED");
    assert.equal(sent.length, 1);
    assert.deepEqual(
      observed.map(({ status }) => status),
      ["approved", "sent"],
    );
    const auditRows = db.prepare("SELECT event, detail FROM audit_log ORDER BY id").all();
    assert.deepEqual(
      auditRows.map(({ event }) => event),
      ["action_approved", "action_sent"],
    );
    assert.equal(
      auditRows.some(({ detail }) => detail.includes("A draft only")),
      false,
    );
  });
});

test("expired or revoked drafts are never sent; edit replaces a draft with a fresh ID", async () => {
  await withDb(async (db) => {
    const jid = "2348000000001@s.whatsapp.net";
    allowChat(db, jid, "Vince");
    let clock = 1000;
    const sent = [];
    const service = createMessagingService({
      db,
      now: () => clock,
      env: { APPROVAL_TTL_MIN: "15" },
      whatsapp: {
        isConnected: () => true,
        async sendText(...args) {
          sent.push(args);
        },
      },
    });
    const id = insertDraft(db, jid, { text: "Original", expiresAt: 50_000 });
    const edited = service.edit(id, "Edited carefully", "telegram");
    assert.equal(edited.ok, true);
    assert.notEqual(edited.id, id);
    assert.equal(db.prepare("SELECT status FROM pending_actions WHERE id = ?").get(id).status, "rejected");
    assert.equal(db.prepare("SELECT status FROM pending_actions WHERE id = ?").get(edited.id).status, "pending");
    assert.equal(
      JSON.parse(db.prepare("SELECT payload FROM pending_actions WHERE id = ?").get(edited.id).payload).text,
      "Edited carefully",
    );

    db.prepare("UPDATE chat_access SET can_send = 0 WHERE jid = ?").run(jid);
    const revoked = await service.approve(edited.id, "web");
    assert.equal(revoked.code, "RECIPIENT_NOT_ALLOWED");
    assert.equal(sent.length, 0);
    assert.equal(db.prepare("SELECT status FROM pending_actions WHERE id = ?").get(edited.id).status, "pending");

    const expiredId = insertDraft(db, jid, { expiresAt: 999 });
    const expired = await service.approve(expiredId, "web");
    assert.equal(expired.code, "EXPIRED");
    assert.equal(db.prepare("SELECT status FROM pending_actions WHERE id = ?").get(expiredId).status, "expired");
    assert.equal(sent.length, 0);
  });
});

test("rejection and disconnected transport fail closed", async () => {
  await withDb(async (db) => {
    const jid = "2348000000001@s.whatsapp.net";
    allowChat(db, jid);
    const id = insertDraft(db, jid);
    const service = createMessagingService({
      db,
      whatsapp: {
        isConnected: () => false,
        async sendText() {
          throw new Error("must not send");
        },
      },
    });
    const unavailable = await service.approve(id, "whatsapp");
    assert.equal(unavailable.code, "TRANSPORT_UNAVAILABLE");
    assert.equal(db.prepare("SELECT status FROM pending_actions WHERE id = ?").get(id).status, "pending");
    assert.equal(service.reject(id, "whatsapp").status, "rejected");
    assert.equal(db.prepare("SELECT status FROM pending_actions WHERE id = ?").get(id).status, "rejected");
  });
});
