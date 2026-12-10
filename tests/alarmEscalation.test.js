import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createAlarmEscalation } from "../lib/spectra/alarmEscalation.js";

const MIN = 60_000;

function setup(body) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-escalation-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  let clock = 1_000_000;
  const owner = [];
  const contact = [];
  const audits = [];
  const make = () => createAlarmEscalation({
    db,
    now: () => clock,
    ownerMessage: async (text) => owner.push(text),
    contactMessage: async (c, text) => contact.push({ to: c.to, text }),
    audit: (event, detail) => audits.push([event, detail]),
  });
  return Promise.resolve(body({ esc: make(), make, owner, contact, audits, advance: (m) => (clock += m * MIN), at: () => clock })).finally(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
}

test("an alarm not marked as must-wake-me is never tracked", () =>
  setup(async ({ esc, advance, owner }) => {
    assert.deepEqual(esc.rang({ alarmId: 1, label: "gym", escalate: false }), { ok: true, armed: false });
    advance(60);
    assert.deepEqual(await esc.run(), []);
    assert.deepEqual(owner, []);
  }));

test("not dismissed: he is told on the pinned channel after five minutes, once", () =>
  setup(async ({ esc, advance, owner, at }) => {
    esc.rang({ alarmId: 7, label: "Flight", ringAt: at(), escalate: true });
    advance(4);
    assert.deepEqual(await esc.run(), []);
    advance(2);
    const done = await esc.run();
    assert.deepEqual(done.map((d) => d.type), ["message_owner"]);
    assert.match(owner[0], /"Flight" has been ringing for 6 minutes/);
    advance(10);
    assert.deepEqual(await esc.run(), []);
    assert.equal(owner.length, 1);
  }));

test("dismissing or snoozing from the phone ends everything", () =>
  setup(async ({ esc, advance, owner }) => {
    esc.authoriseContact({ name: "Ada", to: "+234 801 234 5678", afterMin: 15 });
    esc.rang({ alarmId: 3, label: "Exam", escalate: true });
    advance(3);
    assert.deepEqual(esc.settled(3), { ok: true, cleared: true });
    advance(60);
    assert.deepEqual(await esc.run(), []);
    assert.deepEqual(owner, []);
    assert.deepEqual(esc.settled(3), { ok: true, cleared: false });
  }));

test("a contact he authorised is messaged once, with fixed words, and he is told that it happened", () =>
  setup(async ({ esc, advance, owner, contact, audits }) => {
    assert.equal(esc.authoriseContact({ name: "Ada", to: "+234 801 234 5678", afterMin: 15 }).ok, true);
    esc.rang({ alarmId: 9, label: "Exam", escalate: true });
    advance(6);
    await esc.run();
    assert.equal(contact.length, 0, "the contact is not told at the five-minute step");
    advance(10);
    const done = await esc.run();
    assert.deepEqual(done.map((d) => d.type), ["contact"]);
    assert.equal(contact.length, 1);
    assert.equal(contact[0].to, "2348012345678");
    assert.match(contact[0].text, /automatic message/);
    assert.match(contact[0].text, /"Exam"/);
    assert.match(owner.at(-1), /I told Ada/);
    advance(60);
    await esc.run();
    assert.equal(contact.length, 1);
    assert.ok(audits.some(([event]) => event === "alarm_escalated"));
    assert.ok(!JSON.stringify(audits).includes("2348012345678"), "numbers never reach the log");
  }));

test("the list is his: limits, no numbers shown back, removal, and a removed contact is never messaged", () =>
  setup(async ({ esc, advance, contact }) => {
    assert.equal(esc.authoriseContact({ name: "A", to: "123" }).code, "BAD_NUMBER");
    assert.equal(esc.authoriseContact({ name: "A", to: "2348012345678", afterMin: 2 }).code, "BAD_DELAY");
    assert.equal(esc.authoriseContact({ name: "", to: "2348012345678" }).code, "BAD_NAME");
    for (const n of ["A", "B", "C"]) assert.equal(esc.authoriseContact({ name: n, to: "234801234567" + (n === "A" ? "1" : n === "B" ? "2" : "3") }).ok, true);
    assert.equal(esc.authoriseContact({ name: "D", to: "2348012345674" }).code, "TOO_MANY");
    assert.equal(esc.authoriseContact({ name: "a", to: "2348012345679" }).ok, true, "re-authorising a name replaces it");
    assert.ok(esc.contacts().every((c) => !("to" in c)));
    esc.rang({ alarmId: 1, label: "x", escalate: true });
    assert.equal(esc.removeContact("A").ok, true);
    assert.equal(esc.removeContact("nobody").code, "UNKNOWN_CONTACT");
    advance(20);
    await esc.run();
    assert.ok(contact.every((c) => !c.to.endsWith("9")), "the removed contact was not messaged");
  }));

test("a step that is long overdue is skipped, not sent late, and a restart keeps what was pending", () =>
  setup(async ({ esc, make, advance, owner }) => {
    esc.rang({ alarmId: 5, label: "Early", escalate: true });
    const restarted = make();
    advance(5 * 60 + 40);
    const done = await restarted.run();
    assert.deepEqual(done, [{ id: "5", type: "message_owner", skipped: "stale" }]);
    assert.deepEqual(owner, []);
  }));
