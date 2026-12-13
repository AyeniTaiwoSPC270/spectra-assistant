import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createVoiceTools, nextSegment } from "../lib/spectra/voiceTools.js";
import { actsOutward, bringsUntrustedText } from "../lib/spectra/taint.js";
import { classifyTool } from "../lib/spectra/autonomy.js";
import { chat } from "../lib/spectra/brain.js";

function setup({ transcriber = null, now = () => 1_000_000 } = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-voicetools-"));
  const incoming = path.join(dir, "incoming");
  mkdirSync(incoming);
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  return { dir, incoming, db, tools: createVoiceTools({ db, transcriber, incomingRoot: incoming, now }) };
}

const sentences = (count) => Array.from({ length: count }, (_, i) => `This is sentence number ${i + 1} of the reading.`).join(" ");

test("a long text is cut at the end of a sentence, and nothing is lost between parts", () => {
  const text = sentences(80);
  let offset = 0;
  const parts = [];
  while (offset < text.length) {
    const { segment, end } = nextSegment(text, offset);
    assert.ok(segment.length <= 1100, "a part is never longer than one voice note");
    assert.match(segment, /[.!?]$/, "a part ends where a sentence ends");
    parts.push(segment);
    offset = end;
  }
  assert.ok(parts.length > 1);
  assert.equal(parts.join(" ").replace(/\s+/g, " "), text);
});

test("reading aloud gives the first part, keeps the rest, and continue gives the next without the text again", async () => {
  const { tools, db } = setup();
  const first = await tools.execute("read_aloud", { text: sentences(80), title: "Notes" });
  assert.equal(first.ok, true);
  assert.equal(first.spoken, true);
  assert.equal(first.part, 1);
  assert.equal(first.more, true);
  assert.ok(first.parts > 2);
  assert.match(first.text, /^This is sentence number 1 /);
  assert.match(first.confirmation, /Reading part 1 of about/);

  const second = await tools.execute("read_aloud", { continue: true });
  assert.equal(second.part, 2);
  assert.ok(second.text.length > 0 && second.text !== first.text);

  let last = second;
  let guard = 0;
  while (last.more && guard++ < 20) last = await tools.execute("read_aloud", { continue: true });
  assert.equal(last.more, false);
  assert.match(last.confirmation, /last part/);
  const after = await tools.execute("read_aloud", { continue: true });
  assert.equal(after.ok, false);
  assert.equal(after.code, "NOTHING_TO_CONTINUE");
  assert.ok(db);
});

test("a reading left for a day is not picked up again, and an empty text is refused", async () => {
  let clock = 1_000_000;
  const { tools } = setup({ now: () => clock });
  await tools.execute("read_aloud", { text: sentences(80) });
  clock += 7 * 3_600_000;
  assert.equal((await tools.execute("read_aloud", { continue: true })).code, "READING_EXPIRED");
  assert.equal((await tools.execute("read_aloud", { text: "   " })).code, "NOTHING_TO_READ");
  assert.equal((await tools.execute("read_aloud", { continue: true })).code, "NOTHING_TO_CONTINUE");
});

test("a text file he sent can be read aloud, HTML tags are not spoken, and nothing outside the incoming folder opens", async () => {
  const { tools, incoming, dir } = setup();
  writeFileSync(path.join(incoming, "a.html"), "<html><style>p{}</style><body><p>Hello &amp; welcome.</p></body></html>");
  writeFileSync(path.join(dir, "secret.txt"), "not for her to read");
  const read = await tools.execute("read_aloud", { path: path.join(incoming, "a.html") });
  assert.equal(read.ok, true);
  assert.equal(read.text, "Hello & welcome.");
  assert.equal((await tools.execute("read_aloud", { path: path.join(dir, "secret.txt") })).code, "FILE_NOT_FOUND");
  assert.equal((await tools.execute("read_aloud", { path: "../secret.txt" })).code, "FILE_NOT_FOUND");
  writeFileSync(path.join(incoming, "b.exe"), "x");
  assert.equal((await tools.execute("read_aloud", { path: "b.exe" })).code, "NOT_READABLE");
});

test("listening to a recording sends the bytes to the transcriber and returns the words", async () => {
  let asked;
  const transcriber = {
    async transcribe(bytes, options) {
      asked = { size: bytes.length, ...options };
      return { ok: true, text: "We agreed to meet on Friday.", durationSeconds: 42, model: "fish-audio/transcribe-2-pro:free" };
    },
  };
  const { tools, incoming } = setup({ transcriber });
  writeFileSync(path.join(incoming, "meeting.m4a"), Buffer.alloc(2000, 1));
  const heard = await tools.execute("transcribe_audio", { path: path.join(incoming, "meeting.m4a") });
  assert.equal(heard.ok, true);
  assert.equal(heard.text, "We agreed to meet on Friday.");
  assert.equal(heard.seconds, 42);
  assert.deepEqual(asked, { size: 2000, filename: "meeting.m4a", mimetype: "audio/mp4" });
  // A bare file name is looked up in the incoming folder.
  assert.equal((await tools.execute("transcribe_audio", { path: "meeting.m4a" })).ok, true);
});

test("listening refuses what it should: other folders, other kinds of file, nothing set up, and a failure is said plainly", async () => {
  const failing = { transcribe: async () => { throw Object.assign(new Error("The transcription quota is used up for now."), { code: "TRANSCRIBE_QUOTA" }); } };
  const { tools, incoming, dir } = setup({ transcriber: failing });
  writeFileSync(path.join(dir, "outside.mp3"), Buffer.alloc(100));
  writeFileSync(path.join(incoming, "notes.txt"), "hi");
  writeFileSync(path.join(incoming, "ok.mp3"), Buffer.alloc(100));
  assert.equal((await tools.execute("transcribe_audio", { path: path.join(dir, "outside.mp3") })).code, "FILE_NOT_FOUND");
  assert.equal((await tools.execute("transcribe_audio", { path: "notes.txt" })).code, "NOT_AUDIO");
  const quota = await tools.execute("transcribe_audio", { path: "ok.mp3" });
  assert.deepEqual([quota.ok, quota.code], [false, "TRANSCRIBE_QUOTA"]);
  const none = setup().tools;
  assert.equal((await none.execute("transcribe_audio", { path: "ok.mp3" })).code, "STT_NOT_CONFIGURED");
  assert.equal((await tools.execute("transcribe_audio", {})).code, "INVALID_TOOL_ARGS");
});

test("what a recording says is outside text, and the two tools are known to the autonomy rules", () => {
  assert.equal(bringsUntrustedText("transcribe_audio"), true);
  assert.equal(actsOutward("read_aloud"), false);
  assert.equal(classifyTool("read_aloud", {}).actionClass, "internal");
  assert.equal(classifyTool("transcribe_audio", {}).actionClass, "read");
});

test("the brain offers the voice and alarm tools and runs them: a full turn reads the first part and the alarm list answers", async () => {
  const { db, tools } = setup();
  const alarms = {
    toolDefinitions: [{ type: "function", function: { name: "alarm_contacts", description: "x", parameters: { type: "object", properties: {}, additionalProperties: false } } }],
    handles: (name) => name === "alarm_contacts",
    execute: async () => ({ ok: true, contacts: [] }),
  };
  const run = async (name, args) => {
    const seen = [];
    let calls = 0;
    const provider = {
      async generate(request) {
        seen.push(request.tools.map((tool) => tool.function.name));
        calls += 1;
        return calls === 1
          ? { text: "", toolCalls: [{ id: "c1", name, args }], model: "mock/model", usage: null }
          : { text: "Done.", toolCalls: [], model: "mock/model", usage: null };
      },
    };
    const result = await chat({ text: "do it", db, provider, voice: tools, alarms, now: () => 2_000_000, timezone: "Africa/Lagos" });
    return { offered: seen[0], result };
  };
  const reading = await run("read_aloud", { text: sentences(10) });
  assert.ok(reading.offered.includes("read_aloud") && reading.offered.includes("transcribe_audio") && reading.offered.includes("alarm_contacts"));
  const read = reading.result.actions.find((action) => action.name === "read_aloud");
  assert.equal(read.result.ok, true);
  assert.match(read.result.text, /^This is sentence number 1 /);
  const listed = await run("alarm_contacts", {});
  assert.deepEqual(listed.result.actions.find((action) => action.name === "alarm_contacts").result, { ok: true, contacts: [] });
});
