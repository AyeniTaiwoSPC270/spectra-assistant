import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { ownerStopIntent, stopIntent } from "../lib/spectra/stopIntent.js";
import { applyOwnerStop } from "../lib/spectra/ownerStop.js";
import { createRun } from "../lib/spectra/runs.js";
import { groupSettings } from "../lib/spectra/groupParticipation.js";
import { initSpectra, onWhatsAppMessage } from "../lib/spectra/index.js";

test("stop is read from his words, in English and in Pidgin", () => {
  for (const said of ["stop", "Stop it.", "stop now", "STOP", "stoppit", "abeg stop", "stop am", "make you stop", "that's enough", "halt"])
    assert.equal(ownerStopIntent(said), "stop", said);
  for (const said of ["continue", "carry on", "carry on.", "resume", "you can talk now"])
    assert.equal(ownerStopIntent(said), "resume", said);
});

test("a sentence that merely contains stop is ordinary speech", () => {
  for (const said of [
    "don't stop",
    "please don't stop the music",
    "I will stop by later",
    "where is the bus stop",
    "did you stop the download?",
    "stop the music",
    "I stopped at the shop on my way in and bought a few things for the house",
    "why did you stop answering me yesterday when I asked about the thing",
  ])
    assert.equal(ownerStopIntent(said), null, said);
});

test("the ways he actually said stop are all a stop, with fillers, Pidgin and a parting shot", () => {
  // Every one of these reached the model in November and was talked over.
  for (const said of [
    "Stop it please",
    "just stop abeg",
    "stop abeg",
    "stop it abeg",
    "please stop it",
    "abeg stop am joor",
    "shut up",
    "Omo just stop abeg ur a disgrace",
    "Shut up abeg",
    "keep quiet",
    "Spectra stop",
    "stop talking abeg",
  ])
    assert.equal(ownerStopIntent(said), "stop", said);
});

test("the looser stop still leaves ordinary sentences alone", () => {
  for (const said of [
    "stop calling me bro",
    "stop the download",
    "stop by the shop",
    "bus stop abeg",
    "don't stop abeg",
    "never stop",
    "did you stop it?",
    "abeg stop?",
    "shut up and listen to this one",
    "I said the bus will stop at the junction",
    "stop the music abeg",
    "he told me to stop",
  ])
    assert.equal(ownerStopIntent(said), null, said);
});

test("a question is never an order", () => {
  assert.equal(stopIntent("stop?"), null);
  assert.equal(stopIntent("Did you stop it?"), null);
});

test("stop cancels the runs that could still act and says how many", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-stop-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  try {
    const run = createRun(db, { goal: "check the prices", autonomy: "act_with_approval" });
    assert.equal(run.ok, true);
    const outcome = applyOwnerStop({
      db,
      intent: "stop",
      origin: "telegram",
      destination: "owner-chat",
      now: 1_800_000_000_000,
    });
    assert.equal(outcome.stopped, 1);
    assert.match(outcome.message, /Stopped 1 run\. Nothing else will start\./);
    assert.equal(db.prepare("SELECT state FROM runs WHERE id = ?").get(run.id).state, "cancelled");
    // Saying it again is honest about there being nothing left to stop.
    const again = applyOwnerStop({ db, intent: "stop", origin: "telegram", destination: "owner-chat", now: 1_800_000_001_000 });
    assert.equal(again.stopped, 0);
    assert.match(again.message, /Nothing else is running\./);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("stop in a group mutes that group, and only his continue unmutes it", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-stop-group-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  const jid = "120363000000@g.us";
  try {
    db.prepare(
      "INSERT INTO chat_access(jid, label, can_read, can_send, updated_at) VALUES (?, ?, 1, 1, 0)",
    ).run(jid, "Lagos crew");
    const stoppedAt = new Map();
    const stop = applyOwnerStop({ db, intent: "stop", origin: "whatsapp", destination: jid, groupName: "Lagos crew", now: 10, stoppedAt });
    assert.equal(stop.muted, true);
    assert.match(stop.message, /stay quiet in Lagos crew/);
    assert.equal(groupSettings(db, jid).muted, true);
    // A "continue" with nothing stopped is a normal sentence, not a command.
    assert.equal(
      applyOwnerStop({ db, intent: "resume", origin: "whatsapp", destination: "other@g.us", now: 11, stoppedAt }),
      null,
    );
    const resumed = applyOwnerStop({ db, intent: "resume", origin: "whatsapp", destination: jid, groupName: "Lagos crew", now: 12, stoppedAt });
    assert.match(resumed.message, /can speak in Lagos crew again/);
    assert.equal(groupSettings(db, jid).muted, false);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a stop reaches her with every provider down, and no model call is spent", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-stop-runtime-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  const sent = [];
  const sock = {
    user: { id: "2348000000000:1@s.whatsapp.net", lid: "999@lid" },
    signalRepository: { lidMapping: { async getPNForLID() { return "2348000000000@s.whatsapp.net"; } } },
    async sendMessage(to, content) {
      sent.push({ to, content });
      return { key: { id: `out-${sent.length}` } };
    },
  };
  let calls = 0;
  const runtime = await initSpectra({
    sock,
    db,
    env: { SPECTRA_ENABLED: "true", TIMEZONE: "Africa/Lagos" },
    provider: {
      async generate() {
        calls += 1;
        const error = new Error("provider is down");
        error.code = "HTTP_503";
        throw error;
      },
    },
  });
  try {
    runtime.whatsapp.setConnected(true);
    await onWhatsAppMessage(sock, {
      key: { id: "stop-1", fromMe: true, remoteJid: "2348000000000@s.whatsapp.net" },
      message: { conversation: "Stop it." },
    });
    assert.equal(calls, 0, "stop must not be sent to a model");
    assert.equal(sent.length, 1);
    assert.match(sent[0].content.text, /Nothing else is running\./);
    const audit = db.prepare("SELECT event FROM audit_log WHERE event = 'owner_stop'").all();
    assert.equal(audit.length, 1);
  } finally {
    await runtime.stop();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
