import assert from "node:assert/strict";
import test from "node:test";
import { parseToolArguments } from "../lib/spectra/providers/toolArgs.js";

test("valid arguments parse exactly as written", () => {
  assert.deepEqual(parseToolArguments('{"html":"<p>hi</p>"}'), { html: "<p>hi</p>" });
});

test("a page of HTML with real newlines is repaired instead of losing the turn", () => {
  // What a model actually emits when it pastes a design into one string.
  const raw = '{"html":"<div style=\\"color: red\\">\n  <h1>Hello</h1>\n  <p>World</p>\n</div>","width":1080}';
  const parsed = parseToolArguments(raw);
  assert.equal(parsed.width, 1080);
  assert.match(parsed.html, /<h1>Hello<\/h1>/);
  assert.match(parsed.html, /\n {2}<p>World<\/p>/);
});

test("a trailing comma before a closing brace is tolerated", () => {
  assert.deepEqual(parseToolArguments('{"format":"pdf",}'), { format: "pdf" });
});

test("empty arguments are an empty object, not a crash", () => {
  assert.deepEqual(parseToolArguments(""), {});
});

test("arguments that are not JSON at all still fail loudly", () => {
  assert.throws(() => parseToolArguments("this is not json"));
});
