// tests/livecheckManual.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseChecklists, walk } from "../scripts/livecheck/manual.js";

const owner = `# Checks only the owner can run

## 1. WhatsApp delivery of each kind

| # | say | expected on the phone | expected in audit log |
|---|---|---|---|
| 1.1 | "Make me a 2 page PDF" | One PDF, 2 pages | \`document_attachment_sent\` |
| 1.2 | "Make 3 slides on X" | One .pptx | \`document_attachment_sent\` |
`;
const phone = `## Checklist for the phone

### Pairing

- [ ] Installs and opens without a crash.
- [ ] **(must refuse)** A file over 15 MB is refused before anything is sent.
`;

test("parseChecklists reads the owner table and the phone checklist", () => {
  const steps = parseChecklists({ ownerChecks: owner, phoneReadme: phone });
  assert.deepEqual(
    steps.map((s) => s.id),
    ["owner-1.1", "owner-1.2", "phone-1", "phone-2"],
  );
  assert.equal(steps[0].step, '"Make me a 2 page PDF"');
  assert.equal(steps[0].expected, "One PDF, 2 pages");
  assert.equal(steps[0].group, "1. WhatsApp delivery of each kind");
  assert.equal(steps[3].mustRefuse, true);
  assert.equal(steps[2].group, "Pairing");
});

test("the real checklists parse into many steps with unique ids", () => {
  const steps = parseChecklists({
    ownerChecks: readFileSync("docs/audit/NEEDS-OWNER.md", "utf8"),
    phoneReadme: readFileSync("android/README.md", "utf8"),
  });
  assert.ok(steps.filter((s) => s.source === "owner").length >= 30);
  assert.ok(steps.filter((s) => s.source === "phone").length >= 30);
  assert.equal(new Set(steps.map((s) => s.id)).size, steps.length);
});

test("walk records pass, fail with a note, and skip", async () => {
  const steps = parseChecklists({ ownerChecks: owner, phoneReadme: phone }).slice(0, 3);
  const answers = ["p", "f", "s"];
  const notes = ["arrived twice"]; // a note is only asked for on a fail
  const ask = async (question) => (/note/i.test(question) ? notes.shift() ?? "" : answers.shift());
  const rows = await walk({ steps, ask, log: () => {} });
  assert.deepEqual(rows.map((r) => r.status), ["PASS", "FAIL", "SKIPPED"]);
  assert.equal(rows[1].note, "arrived twice");
  assert.equal(rows[0].tool, "manual:owner-1.1");
  assert.equal(rows[0].tier, 3);
});
