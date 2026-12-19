import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { bareAnswerNote } from "../lib/spectra/brain.js";
import { createShellTools } from "../lib/spectra/shell.js";

const NOW = 1_800_000_000_000;
const open = () => openSpectraDb(path.join(mkdtempSync(path.join(os.tmpdir(), "spectra-yes-")), "spectra.db"));
const said = (db, role, text, ts) =>
  db.prepare("INSERT INTO conversations (role, text, transport, ts) VALUES (?, ?, 'whatsapp', ?)").run(role, text, ts);

test("a bare yes is tied to what she said last, so she cannot ask 'yes to what?'", () => {
  const db = open();
  said(db, "assistant", "I'm ready to set a one-time alarm for 10:30 today. Say yes and I'll set it.", NOW - 60_000);
  const note = bareAnswerNote(db, "Yes set the alarm", NOW);
  assert.match(note, /one-time alarm for 10:30/);
  assert.match(note, /That is his yes/);
  assert.match(bareAnswerNote(db, "Yes", NOW), /That is his yes/);
  assert.match(bareAnswerNote(db, "send it", NOW), /That is his yes/);
  assert.match(bareAnswerNote(db, "No need", NOW), /That is his no/);
});

test("anything that is not a bare answer, or is stale, gets no note", () => {
  const db = open();
  said(db, "assistant", "Want me to send it?", NOW - 60_000);
  assert.equal(bareAnswerNote(db, "Yes but make it shorter", NOW), null);
  assert.equal(bareAnswerNote(db, "What time is it", NOW), null);
  // He already swiped her line, so the tag is in the message.
  assert.equal(bareAnswerNote(db, "Yes\n\n[The message he tagged, which I sent:\nWant me to send it?]", NOW), null);
  // An hour later a yes is about something else.
  assert.equal(bareAnswerNote(db, "Yes", NOW + 60 * 60_000), null);
  assert.equal(bareAnswerNote(open(), "Yes", NOW), null);
});

test("asking for the same held command twice is one number, not two", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-shell-yes-"));
  const tools = createShellTools({ env: { SPECTRA_WORKSPACE: dir } });
  const first = await tools.holdForApproval({ command: "cat package.json" });
  const again = await tools.holdForApproval({ command: "cat package.json" });
  const other = await tools.holdForApproval({ command: "ls -la" });
  assert.equal(first.code, "NEEDS_APPROVAL");
  assert.equal(again.id, first.id);
  assert.notEqual(other.id, first.id);
  assert.deepEqual(tools.listPending().map((entry) => entry.id), [first.id, other.id]);
  // A held command, once approved, runs exactly that line.
  const ran = await tools.approve(other.id);
  assert.equal(ran.approved, true);
  assert.equal(ran.exitCode, 0);
});

test("a command that is never allowed is refused even when it is only being held", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-shell-never-"));
  const tools = createShellTools({ env: { SPECTRA_WORKSPACE: dir } });
  const result = await tools.holdForApproval({ command: "rm -rf /" });
  assert.equal(result.code, "REFUSED_UNSAFE");
  assert.deepEqual(tools.listPending(), []);
});

test("a waiting PC step is named to the model with its id, so a yes approves it instead of starting over", async () => {
  const { chat } = await import("../lib/spectra/brain.js");
  const db = open();
  let system = "";
  const provider = {
    async generate(request) {
      system = request.messages.filter((m) => m.role === "system").map((m) => m.content).join("\n");
      return { text: "Okay.", toolCalls: [], model: "mock/model", usage: null };
    },
  };
  const pcAgent = {
    enabled: true,
    toolDefinitions: [],
    handles: () => false,
    execute: async () => ({ ok: false }),
    pending: () => ({ status: "needs_approval", approvalId: "pc7", summary: 'click "Save" in "Notepad"', task: "save the note", steps: 1 }),
  };
  await chat({ text: "Yes", db, provider, pcAgent, now: () => NOW, timezone: "Africa/Lagos" });
  assert.match(system, /waiting for his yes: click "Save" in "Notepad"/);
  assert.match(system, /pc_approve with id pc7/);
  assert.match(system, /Do not call pc_do/);
});

test("she is told not to say a setup already works because of how a sentence could be read", async () => {
  const { chat } = await import("../lib/spectra/brain.js");
  const db = open();
  let system = "";
  const provider = {
    async generate(request) {
      system = request.messages.filter((m) => m.role === "system").map((m) => m.content).join("\n");
      return { text: "Okay.", toolCalls: [], model: "mock/model", usage: null };
    },
  };
  await chat({ text: "Serious with space desk I can view it", db, provider, now: () => NOW, timezone: "Africa/Lagos" });
  assert.match(system, /installed, connected, running or showing on his phone, PC, accounts or screens/);
  assert.match(system, /I ask which instead of picking one/);
  assert.match(system, /When he says 'I didn't say that', I stop/);
});
