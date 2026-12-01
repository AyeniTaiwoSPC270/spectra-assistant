import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createOwnerOutbox } from "../lib/spectra/ownerOutbox.js";

function withDb(run) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-outbox-test-"));
  const file = path.join(dir, "spectra.db");
  const db = openSpectraDb(file);
  return Promise.resolve(run(db, file)).finally(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
}

const timedOut = () => Object.assign(new Error("Timed Out"), { code: "TIMEOUT" });

test("a reply that goes out is marked sent and its text is not kept twice", async () => {
  await withDb(async (db) => {
    const sent = [];
    const outbox = createOwnerOutbox({ db, now: () => 1000, send: async (row) => (sent.push(row), { transport: "whatsapp" }) });
    await outbox.deliver({ origin: "whatsapp", destination: "self", text: "Here is the answer." });
    const row = db.prepare("SELECT * FROM owner_outbox").get();
    assert.equal(row.state, "sent");
    assert.equal(row.transport, "whatsapp");
    assert.equal(row.text, "");
    assert.equal(sent[0].text, "Here is the answer.");
    assert.match(sent[0].msg_id, /^3EB0[0-9A-F]{20}$/);
  });
});

test("a timed-out reply is retried with backoff and the same message id, then lands once", async () => {
  await withDb(async (db) => {
    let clock = 1000;
    const tries = [];
    const outbox = createOwnerOutbox({
      db,
      now: () => clock,
      baseDelayMs: 10_000,
      send: async (row) => {
        tries.push(row.msg_id);
        if (tries.length < 3) throw timedOut();
        return { transport: "whatsapp" };
      },
    });
    await assert.rejects(outbox.deliver({ origin: "whatsapp", destination: "self", text: "Long answer" }), /Timed Out/);
    assert.equal(db.prepare("SELECT state FROM owner_outbox").get().state, "queued");
    assert.equal((await outbox.sweep()).due, 0, "not before its time");
    clock += 10_000;
    await outbox.sweep();
    clock += 20_000;
    await outbox.sweep();
    const row = db.prepare("SELECT * FROM owner_outbox").get();
    assert.equal(row.state, "sent");
    assert.equal(row.attempts, 3);
    assert.equal(new Set(tries).size, 1, "every attempt reused one id");
  });
});

test("a reply that never gets out is failed after its attempts and the other channel is told once", async () => {
  await withDb(async (db) => {
    let clock = 0;
    const notices = [];
    const outbox = createOwnerOutbox({
      db,
      now: () => clock,
      maxAttempts: 2,
      baseDelayMs: 1,
      send: async () => {
        throw new Error("No owner transport is available");
      },
      notifyFailure: async (row) => notices.push(row),
    });
    await assert.rejects(outbox.deliver({ origin: "telegram", destination: "1", kind: "reply", text: "x" }));
    clock += 5;
    await outbox.sweep();
    await outbox.sweep();
    assert.equal(db.prepare("SELECT state FROM owner_outbox").get().state, "failed");
    assert.equal(notices.length, 1);
    assert.equal(notices[0].origin, "telegram");
  });
});

test("a restart finds a reply a crash left mid-send and sends it with the id it already had", async () => {
  await withDb(async (db, file) => {
    const first = createOwnerOutbox({ db, now: () => 1000, send: async () => ({}) });
    const id = first.enqueue({ origin: "whatsapp", destination: "self", text: "Interrupted" });
    db.prepare("UPDATE owner_outbox SET state = 'sending', attempts = 1 WHERE id = ?").run(id);
    const originalId = db.prepare("SELECT msg_id FROM owner_outbox WHERE id = ?").get(id).msg_id;
    // A fresh process over the same database.
    const reopened = openSpectraDb(file);
    const seen = [];
    const after = createOwnerOutbox({ db: reopened, now: () => 5000, send: async (row) => (seen.push(row.msg_id), { transport: "whatsapp" }) });
    await after.sweep();
    assert.deepEqual(seen, [originalId]);
    assert.equal(reopened.prepare("SELECT state FROM owner_outbox WHERE id = ?").get(id).state, "sent");
    reopened.close();
  });
});

test("a reply too old to be useful is not sent late; he is told instead", async () => {
  await withDb(async (db) => {
    let clock = 0;
    const notices = [];
    let sends = 0;
    const outbox = createOwnerOutbox({
      db,
      now: () => clock,
      maxAgeMs: 60_000,
      send: async () => {
        sends += 1;
        throw new Error("down");
      },
      notifyFailure: async (row) => notices.push(row.last_error),
    });
    await assert.rejects(outbox.deliver({ origin: "whatsapp", destination: "self", text: "x" }));
    clock = 120_000;
    await outbox.sweep();
    assert.equal(sends, 1);
    assert.deepEqual(notices, ["expired"]);
  });
});

test("a stop cancels what was still waiting for that chat, without a failure notice", async () => {
  await withDb(async (db) => {
    const notices = [];
    const outbox = createOwnerOutbox({ db, now: () => 0, send: async () => ({}), notifyFailure: async (row) => notices.push(row) });
    outbox.enqueue({ origin: "whatsapp", destination: "self", text: "the answer he stopped" });
    outbox.enqueue({ origin: "whatsapp", destination: "other", text: "unrelated" });
    assert.equal(outbox.cancelPending("self"), 1);
    const states = db.prepare("SELECT destination, state, text FROM owner_outbox ORDER BY id").all();
    assert.deepEqual(states[0], { destination: "self", state: "failed", text: "" });
    assert.equal(states[1].state, "queued");
    await outbox.sweep();
    assert.equal(notices.length, 0);
  });
});

test("a WhatsApp delivery receipt marks the reply delivered; a server ack alone does not", async () => {
  await withDb(async (db) => {
    const outbox = createOwnerOutbox({ db, now: () => 7, send: async () => ({ transport: "whatsapp" }) });
    await outbox.deliver({ origin: "whatsapp", destination: "self", text: "x" });
    const { msg_id: msgId } = db.prepare("SELECT msg_id FROM owner_outbox").get();
    assert.equal(outbox.markDelivered(msgId, 2), false);
    assert.equal(outbox.markDelivered(msgId, 3), true);
    assert.equal(db.prepare("SELECT delivered_at FROM owner_outbox").get().delivered_at, 7);
    assert.equal(outbox.markDelivered("unknown-id", 4), false);
  });
});
