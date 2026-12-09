// scripts/livecheck/manual.js
const clean = (text) => text.trim();

/** Steps from the owner-only table (rows start with a number like 1.1) and the phone checklist (- [ ] lines). */
export function parseChecklists({ ownerChecks, phoneReadme }) {
  const steps = [];
  let group = "";
  for (const line of ownerChecks.split(/\r?\n/)) {
    const heading = line.match(/^#{2,3}\s+(.*)$/);
    if (heading) {
      group = clean(heading[1]);
      continue;
    }
    if (!/^\|\s*\d+\.\d+\s*\|/.test(line)) continue;
    const cells = line.split("|").slice(1, -1).map(clean);
    steps.push({ id: `owner-${cells[0]}`, source: "owner", group, step: cells[1] ?? "", expected: cells[2] ?? "", mustRefuse: false });
  }
  group = "";
  let n = 0;
  let inChecklist = false;
  for (const line of phoneReadme.split(/\r?\n/)) {
    const heading = line.match(/^(#{2,3})\s+(.*)$/);
    if (heading) {
      if (/^Checklist for the phone/i.test(clean(heading[2]))) inChecklist = true;
      group = clean(heading[2]);
      continue;
    }
    const item = line.match(/^- \[ \]\s+(.*)$/);
    if (!inChecklist || !item) continue;
    n += 1;
    steps.push({
      id: `phone-${n}`,
      source: "phone",
      group,
      step: clean(item[1].replace(/\*\*\(must refuse\)\*\*\s*/, "")),
      expected: "",
      mustRefuse: /\*\*\(must refuse\)\*\*/.test(item[1]),
    });
  }
  return steps;
}

const ANSWERS = new Map([
  ["p", "PASS"], ["pass", "PASS"],
  ["f", "FAIL"], ["fail", "FAIL"],
  ["s", "SKIPPED"], ["skip", "SKIPPED"], ["", "SKIPPED"],
]);
const MAX_REASKS = 3;

/** One step at a time: p/pass, f/fail (asks for a note, which is redacted), s/skip/empty line. */
export async function walk({ steps, ask, log, redact = (text) => text }) {
  const rows = [];
  for (const [index, step] of steps.entries()) {
    log(`
[${index + 1}/${steps.length}] ${step.id}  (${step.group})`);
    log(step.step);
    if (step.expected) log(`Expected: ${step.expected}`);
    if (step.mustRefuse) log("This one must be REFUSED. If it works, that is a fail.");
    let status = null;
    for (let attempt = 0; attempt <= MAX_REASKS && !status; attempt += 1) {
      const answer = String(await ask("p = pass, f = fail, s = skip: ")).trim().toLowerCase();
      status = ANSWERS.get(answer) ?? null;
      if (!status && attempt < MAX_REASKS) log(`Did not understand "${redact(answer).slice(0, 20)}". Use p, f or s.`);
    }
    let note = "";
    if (!status) {
      status = "SKIPPED";
      note = "no clear answer";
    } else if (status === "FAIL") note = redact(String(await ask("Note (what happened): ")).trim());
    rows.push({ tool: `manual:${step.id}`, module: step.source, tier: 3, status, ms: 0, note });
  }
  return rows;
}
