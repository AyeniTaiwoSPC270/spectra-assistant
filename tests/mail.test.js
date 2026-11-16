import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createMailTools, decodeTextPart } from "../lib/spectra/mail.js";
import { createMessagingService } from "../lib/spectra/messaging.js";
import { executeAction } from "../lib/spectra/actions.js";

/**
 * Email tests run against a hand-written IMAP client and a fake SMTP transport.
 * No socket, no credentials: the module under test is the production one, and the
 * only things replaced are the two boundaries that need a mail server.
 */

const ENV = {
  MAIL_SMTP_HOST: "smtp.example.test",
  MAIL_SMTP_USER: "owner@example.test",
  MAIL_SMTP_PASS: "smtp-secret",
  MAIL_FROM: "Owner <owner@example.test>",
  MAIL_IMAP_HOST: "imap.example.test",
  MAIL_IMAP_USER: "owner@example.test",
  MAIL_IMAP_PASS: "imap-secret",
  APPROVAL_TTL_MIN: "15",
};

function messageBody(content, { encoding = "base64", type = "text/plain" } = {}) {
  const encoded = encoding === "base64" ? Buffer.from(content, "utf8").toString("base64") : content;
  return {
    type,
    part: "1",
    encoding,
    charset: "utf-8",
    content: encoded,
  };
}

function fakeImapFactory(messages) {
  return () => ({
    mailbox: { exists: messages.length },
    async connect() {},
    async getMailboxLock() {
      return { release() {} };
    },
    async *fetch() {
      for (const message of messages) {
        yield { uid: message.uid, envelope: message.envelope, internalDate: message.internalDate };
      }
    },
    async fetchOne(uid, query) {
      const message = messages.find((entry) => String(entry.uid) === String(uid));
      if (!message) return null;
      if (query.bodyParts) {
        const key = query.bodyParts[0].key;
        return { bodyParts: new Map([[key, Buffer.from(message.body.content)]]) };
      }
      return {
        uid: message.uid,
        envelope: message.envelope,
        internalDate: message.internalDate,
        headers: Buffer.from(message.headers),
        bodyStructure: message.body,
      };
    },
    async logout() {},
  });
}

const MESSAGES = [
  {
    uid: 7,
    envelope: { subject: "Invoice 2026-11", from: [{ name: "Ada", address: "ada@vendor.test" }] },
    internalDate: new Date("2026-11-16T09:00:00Z"),
    headers: "Message-ID: <original-7@vendor.test>\r\nReferences: <thread-root@vendor.test>\r\n",
    body: messageBody("Please find the November invoice attached."),
  },
  {
    uid: 8,
    envelope: { subject: "Lunch?", from: [{ name: "Sam", address: "sam@friend.test" }] },
    internalDate: new Date("2026-11-17T12:00:00Z"),
    headers: "Message-ID: <original-8@friend.test>\r\n",
    body: messageBody("Are we still on for Friday?"),
  },
];

function createMail(db, messages = MESSAGES, { smtp = null } = {}) {
  const sent = [];
  const mail = createMailTools({
    env: ENV,
    db,
    imapFactory: fakeImapFactory(messages),
    smtpFactory:
      smtp ||
      (() => ({
        async sendMail(info) {
          sent.push(info);
          return { messageId: "<reply-1@spectra.test>" };
        },
      })),
  });
  return { mail, sent };
}

function whatsappStub() {
  return {
    isConnected: () => true,
    async sendText() {
      throw new Error("WhatsApp must not be used for an email draft");
    },
  };
}

async function withDb(run) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-mail-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  try {
    await run(db);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

test("no credentials means no email tools at all", () => {
  assert.equal(createMailTools({ env: {} }), null);
  assert.equal(createMailTools({ env: { MAIL_IMAP_HOST: "imap.test" } }), null);
  const readOnly = createMailTools({ env: { ...ENV, MAIL_SMTP_HOST: "" } });
  // Reading is possible without a sender; sending a threaded reply is not.
  assert.equal(readOnly.canRead, true);
  assert.equal(readOnly.canSend, false);
});

test("decodeTextPart honours the part's own encoding", () => {
  assert.equal(decodeTextPart(Buffer.from("SGVsbG8gdGhlcmU=", "utf8"), "base64", "utf-8"), "Hello there");
  assert.equal(decodeTextPart(Buffer.from("caf=C3=A9"), "quoted-printable", "utf-8"), "café");
  assert.equal(decodeTextPart(Buffer.from("plain text"), "7bit", "utf-8"), "plain text");
});

test("listing shows newest first with ids, filters by query, and marks bodies untrusted", async () => {
  await withDb(async (db) => {
    const { mail } = createMail(db);
    const listed = await mail.execute("read_email", {});
    assert.equal(listed.ok, true);
    assert.deepEqual(
      listed.messages.map((row) => row.id),
      ["INBOX:8", "INBOX:7"],
    );
    assert.match(listed.text, /<untrusted>[\s\S]*INBOX:8[\s\S]*<\/untrusted>$/);

    const filtered = await mail.execute("read_email", { query: "ada" });
    assert.deepEqual(
      filtered.messages.map((row) => row.id),
      ["INBOX:7"],
    );

    const opened = await mail.execute("read_email", { id: "INBOX:7" });
    assert.equal(opened.ok, true);
    assert.match(opened.text, /Please find the November invoice attached\./);
    assert.match(opened.text, /<untrusted>/);
    const missing = await mail.execute("read_email", { id: "INBOX:999" });
    assert.deepEqual([missing.ok, missing.code], [false, "EMAIL_NOT_FOUND"]);

    const audits = db.prepare("SELECT event, detail FROM audit_log ORDER BY id").all();
    assert.equal(
      audits.every(({ event }) => event === "email_read"),
      true,
    );
    assert.equal(
      audits.some(({ detail }) => detail.includes("invoice")),
      false,
    );
  });
});

test("a reply draft is addressed to the original sender and waits for approval", async () => {
  await withDb(async (db) => {
    const { mail } = createMail(db);
    const drafted = await executeAction({
      db,
      mail,
      name: "draft_email_reply",
      args: { message_id: "INBOX:7", text: "Thanks Ada, paying it today." },
      now: 1_000,
    });
    assert.equal(drafted.ok, true);
    assert.equal(drafted.sent, false);
    assert.match(drafted.message, /Nothing has been emailed/);

    const row = db.prepare("SELECT kind, status, payload FROM pending_actions WHERE id = ?").get(drafted.id);
    assert.equal(row.kind, "send_email");
    assert.equal(row.status, "pending");
    const payload = JSON.parse(row.payload);
    assert.equal(payload.to, "ada@vendor.test");
    assert.equal(payload.subject, "Re: Invoice 2026-11");
    assert.equal(payload.inReplyTo, "<original-7@vendor.test>");
    assert.equal(payload.references, "<thread-root@vendor.test> <original-7@vendor.test>");
    assert.equal(payload.text, "Thanks Ada, paying it today.");

    const audit = db.prepare("SELECT detail FROM audit_log WHERE event = 'action_executed'").get();
    assert.deepEqual(JSON.parse(audit.detail), { action: "draft_email_reply" });
  });
});

test("an unknown message is refused with a question, not a guess", async () => {
  await withDb(async (db) => {
    const { mail } = createMail(db);
    for (const messageId of ["INBOX:999", "the last email", "7"]) {
      const result = await executeAction({
        db,
        mail,
        name: "draft_email_reply",
        args: { message_id: messageId, text: "Hello." },
        now: 1_000,
      });
      assert.equal(result.ok, false);
      assert.equal(result.code, "EMAIL_NOT_FOUND");
      assert.match(result.confirmation, /Which message did you mean/);
    }
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM pending_actions").get().count, 0);
  });
});

test("a draft without a mailbox to send from is refused instead of queued", async () => {
  await withDb(async (db) => {
    const result = await executeAction({
      db,
      mail: null,
      name: "draft_email_reply",
      args: { message_id: "INBOX:7", text: "Hello." },
      now: 1_000,
    });
    assert.deepEqual([result.ok, result.code], [false, "EMAIL_NOT_CONFIGURED"]);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM pending_actions").get().count, 0);
  });
});

test("email approval is refused from the web and sends exactly once from Telegram", async () => {
  await withDb(async (db) => {
    const { mail, sent } = createMail(db);
    let clock = 10_000;
    const service = createMessagingService({
      db,
      whatsapp: whatsappStub(),
      email: mail,
      now: () => clock,
      env: ENV,
    });
    const drafted = await executeAction({
      db,
      mail,
      name: "draft_email_reply",
      args: { message_id: "INBOX:8", text: "Yes, Friday works." },
      now: clock,
    });

    const fromWeb = await service.approve(drafted.id, "web");
    assert.deepEqual([fromWeb.ok, fromWeb.code], [false, "APPROVAL_CHANNEL_REQUIRED"]);
    assert.equal(sent.length, 0);
    assert.equal(db.prepare("SELECT status FROM pending_actions WHERE id = ?").get(drafted.id).status, "pending");

    const approved = await service.approve(drafted.id, "telegram");
    assert.equal(approved.ok, true);
    assert.equal(approved.status, "sent");
    assert.equal(sent.length, 1);
    assert.equal(sent[0].to, "sam@friend.test");
    assert.equal(sent[0].subject, "Re: Lunch?");
    assert.equal(sent[0].text, "Yes, Friday works.");
    assert.equal(sent[0].inReplyTo, "<original-8@friend.test>");

    const again = await service.approve(drafted.id, "telegram");
    assert.deepEqual([again.ok, again.code], [false, "ALREADY_DECIDED"]);
    assert.equal(sent.length, 1);

    const audits = db.prepare("SELECT event, detail FROM audit_log ORDER BY id").all();
    const events = audits.map(({ event }) => event);
    assert.equal(events.includes("action_sent"), true);
    assert.equal(
      audits.some(({ detail }) => detail.includes("Friday works") || detail.includes("sam@friend.test")),
      false,
    );
  });
});

test("an expired draft never sends and a failed send is not retried", async () => {
  await withDb(async (db) => {
    let clock = 1_000;
    const failing = createMail(db, MESSAGES, {
      smtp: () => ({
        async sendMail() {
          throw Object.assign(new Error("smtp down"), { code: "ECONNECTION" });
        },
      }),
    });
    const notified = [];
    const service = createMessagingService({
      db,
      whatsapp: whatsappStub(),
      email: failing.mail,
      now: () => clock,
      env: ENV,
      notifySendFailure: async (detail) => notified.push(detail),
    });

    const failedDraft = await executeAction({
      db,
      mail: failing.mail,
      name: "draft_email_reply",
      args: { message_id: "INBOX:8", text: "Trying." },
      now: clock,
    });
    const failed = await service.approve(failedDraft.id, "telegram");
    assert.deepEqual([failed.ok, failed.code], [false, "SEND_FAILED"]);
    assert.equal(db.prepare("SELECT status FROM pending_actions WHERE id = ?").get(failedDraft.id).status, "failed");
    assert.deepEqual(notified, [{ id: failedDraft.id, via: "telegram" }]);
    const retry = await service.approve(failedDraft.id, "telegram");
    assert.equal(retry.code, "ALREADY_DECIDED");

    const expiredDraft = await executeAction({
      db,
      mail: failing.mail,
      name: "draft_email_reply",
      args: { message_id: "INBOX:7", text: "Late." },
      now: clock,
    });
    clock += 16 * 60_000;
    const expired = await service.approve(expiredDraft.id, "telegram");
    assert.deepEqual([expired.ok, expired.code], [false, "EXPIRED"]);
    assert.equal(db.prepare("SELECT status FROM pending_actions WHERE id = ?").get(expiredDraft.id).status, "expired");
    const audits = db
      .prepare("SELECT event FROM audit_log ORDER BY id")
      .all()
      .map(({ event }) => event);
    assert.equal(audits.includes("action_send_failed"), true);
  });
});

test("editing an email draft replaces it with a new pending id", async () => {
  await withDb(async (db) => {
    const { mail } = createMail(db);
    const service = createMessagingService({ db, whatsapp: whatsappStub(), email: mail, env: ENV });
    const drafted = await executeAction({
      db,
      mail,
      name: "draft_email_reply",
      args: { message_id: "INBOX:7", text: "First wording." },
      now: Date.now(),
    });
    const edited = service.edit(drafted.id, "Second wording, kinder.", "telegram");
    assert.equal(edited.ok, true);
    assert.notEqual(edited.id, drafted.id);
    assert.equal(db.prepare("SELECT status FROM pending_actions WHERE id = ?").get(drafted.id).status, "rejected");
    const replacement = db.prepare("SELECT kind, payload FROM pending_actions WHERE id = ?").get(edited.id);
    assert.equal(replacement.kind, "send_email");
    const payload = JSON.parse(replacement.payload);
    assert.equal(payload.text, "Second wording, kinder.");
    assert.equal(payload.to, "ada@vendor.test");
  });
});
