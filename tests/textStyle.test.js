import test from "node:test";
import assert from "node:assert/strict";
import { stripMarkdown } from "../lib/spectra/textStyle.js";

test("bold and italic markers are removed and the words kept", () => {
  assert.equal(stripMarkdown("that was **bold** of you"), "that was bold of you");
  assert.equal(stripMarkdown("a __quiet__ win"), "a quiet win");
  assert.equal(stripMarkdown("so _tired_ today"), "so tired today");
  assert.equal(stripMarkdown("*one* thing"), "one thing");
});

test("heading and bullet markers are removed without touching the text", () => {
  assert.equal(stripMarkdown("# Plans\n- call mum\n* buy milk"), "Plans\ncall mum\nbuy milk");
  assert.equal(stripMarkdown("  - indented item"), "  indented item");
});

test("inline backticks are removed and code fences are left exactly as written", () => {
  assert.equal(stripMarkdown("run `node --test` now"), "run node --test now");
  const fenced = "here you go:\n```js\nconst a = **not bold**;\n# not a heading\n```\ndone";
  assert.equal(stripMarkdown(fenced), fenced);
});

test("urls, numbers and line breaks survive unchanged", () => {
  const text = "see https://example.com/a_b?x=1\n**42** wins\nline three";
  assert.equal(stripMarkdown(text), "see https://example.com/a_b?x=1\n42 wins\nline three");
});

test("snake_case words are not mistaken for emphasis", () => {
  assert.equal(stripMarkdown("the file_name_here field"), "the file_name_here field");
  assert.equal(stripMarkdown("2 * 3 = 6"), "2 * 3 = 6");
});

test("plain text and empty input come back unchanged", () => {
  assert.equal(stripMarkdown("nothing to strip here."), "nothing to strip here.");
  assert.equal(stripMarkdown(""), "");
  assert.equal(stripMarkdown(null), "");
});

test("emoji never reach the chat, and the gap they leave closes behind them", () => {
  assert.equal(stripMarkdown("Fair point. 😂"), "Fair point.");
  assert.equal(stripMarkdown("Real talk 🔥🔥 no cap"), "Real talk no cap");
  assert.equal(stripMarkdown("ok ✅"), "ok");
});
