#!/usr/bin/env node
/**
 * Replays the anonymised shapes of the 23–27 November 2026 failures through the
 * deterministic code that now decides them. No database, no provider, no network:
 * each case is a message or a reply that was mishandled, and the expectation is
 * what the owner should have got.
 *
 * Usage: node scripts/replay-incidents.js
 * Exit code is non-zero when any case no longer behaves as documented.
 */
import { ownerStopIntent } from "../lib/spectra/stopIntent.js";
import { statusKind } from "../lib/spectra/statuses.js";
import { removeFabricatedLinks } from "../lib/spectra/sources.js";
import { stripMarkdown } from "../lib/spectra/textStyle.js";

const cases = [
  {
    id: "stop is obeyed",
    incident: "she kept posting after he said stop",
    check: () => ownerStopIntent("stop it"),
    expect: "stop",
  },
  {
    id: "stop in ordinary speech is not an order",
    incident: "stop was not a keyword before, and a closed list must not overreach",
    check: () => ownerStopIntent("I'll stop by later"),
    expect: null,
  },
  {
    id: "a question is not a stop",
    incident: "did you stop? is a question",
    check: () => ownerStopIntent("are you going to stop?"),
    expect: null,
  },
  {
    id: "don't stop is not a stop",
    incident: "negation was being read as the order",
    check: () => ownerStopIntent("don't stop"),
    expect: null,
  },
  // The words he actually used. Each one returned null from the closed list and
  // went to the model, which kept talking.
  ...[
    "Stop it please",
    "just stop abeg",
    "stop abeg",
    "stop it abeg",
    "please stop it",
    "abeg stop am joor",
    "shut up",
    "Omo just stop abeg ur a disgrace",
  ].map((said) => ({
    id: `"${said}" is a stop`,
    incident: "a real stop of his reached the model instead of stopping her",
    check: () => ownerStopIntent(said),
    expect: "stop",
  })),
  {
    id: "a stop with a question mark is a question",
    incident: "the guard stripped the ? before checking for it",
    check: () => ownerStopIntent("abeg stop?"),
    expect: null,
  },
  {
    id: "stop with an object is a sentence",
    incident: "a looser matcher must not swallow ordinary requests",
    check: () => ownerStopIntent("stop calling me bro"),
    expect: null,
  },
  {
    id: "resume only applies when something stopped",
    incident: "carry on after normal chat",
    check: () => ownerStopIntent("carry on"),
    expect: "resume",
  },
  {
    id: "a sticker status is kept",
    incident: "status saves refused as UNSUPPORTED",
    check: () => statusKind({ key: {}, message: { stickerMessage: { mimetype: "image/webp" } } }),
    expect: "sticker",
  },
  {
    id: "a location status is kept",
    incident: "status saves refused as UNSUPPORTED",
    check: () => statusKind({ message: { locationMessage: { name: "National Theatre" } } }),
    expect: "location",
  },
  {
    id: "a poll status is kept",
    incident: "status saves refused as UNSUPPORTED",
    check: () => statusKind({ message: { pollCreationMessageV3: { name: "Where?" } } }),
    expect: "poll",
  },
  {
    id: "an invented link is removed",
    incident: "here is the source, pointing at a page that was never read",
    check: () => {
      const allowed = new Set(["https://example.com/real"]);
      return removeFabricatedLinks("See https://example.com/real and https://example.com/made-up", allowed).text;
    },
    expect: "See https://example.com/real and",
  },
  {
    id: "a markdown table reads as lines",
    incident: "he received pipes and dashes in WhatsApp",
    check: () => stripMarkdown("| Team | Points |\n| --- | --- |\n| Reds | 12 |"),
    expect: "Team — Points\nReds — 12",
  },
];

let failed = 0;
for (const item of cases) {
  let actual;
  try {
    actual = item.check();
  } catch (error) {
    actual = `threw ${error?.message || error}`;
  }
  const pass = Object.is(actual, item.expect) || (item.expect === null && actual === null);
  if (!pass) failed += 1;
  console.log(`${pass ? "PASS" : "FAIL"}  ${item.id}`);
  console.log(`      incident: ${item.incident}`);
  console.log(`      expected: ${JSON.stringify(item.expect)}`);
  console.log(`      actual:   ${JSON.stringify(actual)}`);
}
console.log(`\n${cases.length - failed}/${cases.length} incident shapes behave as documented.`);
process.exitCode = failed ? 1 : 0;
