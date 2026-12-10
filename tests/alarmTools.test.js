import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createAlarmEscalation } from "../lib/spectra/alarmEscalation.js";
import { createAlarmTools } from "../lib/spectra/alarmTools.js";
import { NEVER_AUTO, classifyTool } from "../lib/spectra/autonomy.js";

test("the contact tools add one named person, never show a number back, and refuse bad input", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-alarm-tools-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  try {
    const tools = createAlarmTools({ escalation: createAlarmEscalation({ db, ownerMessage: async () => {}, contactMessage: async () => {} }) });
    assert.deepEqual((await tools.execute("alarm_contacts", {})).contacts, []);
    const added = await tools.execute("alarm_contact_authorise", { name: "Ada", to: "+234 801 234 5678", after_minutes: 20 });
    assert.equal(added.ok, true);
    assert.match(added.confirmation, /Ada will be told .* 20 minutes/);
    const listed = await tools.execute("alarm_contacts", {});
    assert.equal(listed.contacts[0].name, "Ada");
    assert.ok(!JSON.stringify(listed).includes("2348012345678"));
    assert.equal((await tools.execute("alarm_contact_authorise", { name: "Bob", to: "12" })).ok, false);
    assert.equal((await tools.execute("alarm_contact_authorise", { name: "Bob", to: "2348012345678", sneaky: 1 })).ok, false);
    assert.equal((await tools.execute("alarm_contact_remove", { name: "Ada" })).ok, true);
    assert.deepEqual((await tools.execute("alarm_contacts", {})).contacts, []);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("adding or removing a person to tell is his decision alone, never done by a run", () => {
  for (const name of ["alarm_contact_authorise", "alarm_contact_remove"]) {
    const { actionClass } = classifyTool(name);
    assert.equal(actionClass, "self_change", name);
    assert.ok(NEVER_AUTO.has(actionClass), `${name} is never auto-approved`);
  }
  assert.equal(classifyTool("alarm_contacts").actionClass, "read");
});
