import test from "node:test";
import assert from "node:assert/strict";
import { stripMarkdown, stripStamps } from "../lib/spectra/textStyle.js";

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

test("an emoji she wrote is kept, exactly as written", () => {
  assert.equal(stripMarkdown("Fair point. 😂"), "Fair point. 😂");
  assert.equal(stripMarkdown("Real talk 🔥 no cap"), "Real talk 🔥 no cap");
  assert.equal(stripMarkdown("ok ✅"), "ok ✅");
  // A joined emoji is several code points; taking any of them apart breaks it.
  assert.equal(stripMarkdown("family 👨‍👩‍👧 time"), "family 👨‍👩‍👧 time");
});

test("the hour a line was said never leaks into her reply", () => {
  // What the server actually built: the stamps compound every turn.
  assert.equal(stripStamps("[17 Nov 10:05] Yes, that works."), "Yes, that works.");
  assert.equal(
    stripStamps("[17 Nov 10:07] [17 Nov 10:07] [17 Nov 10:07] That combination doesn't exist."),
    "That combination doesn't exist.",
  );
  assert.equal(stripStamps("So, [17 Nov 10:04] like I said, [17 Nov 10:04] it holds."), "So, like I said, it holds.");
  assert.equal(stripStamps("line one\n[17 Nov 10:05] line two"), "line one\nline two");
});

test("a time she says on purpose is still allowed", () => {
  assert.equal(stripStamps("I replied at 10:04."), "I replied at 10:04.");
  assert.equal(stripStamps("On 17 Nov, at 10:04, I sent it."), "On 17 Nov, at 10:04, I sent it.");
  assert.equal(stripStamps(""), "");
  assert.equal(stripStamps(null), "");
});

test("a markdown table becomes plain lines instead of pipes", () => {
  const table = "Here are the scores:\n\n| Team | Points |\n| --- | --- |\n| Reds | 12 |\n| Blues | 9 |\n";
  const plain = stripMarkdown(table);
  assert.doesNotMatch(plain, /\|/);
  assert.doesNotMatch(plain, /---/);
  assert.match(plain, /Team — Points/);
  assert.match(plain, /Reds — 12/);
  assert.match(plain, /Blues — 9/);
});
