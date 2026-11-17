import assert from "node:assert/strict";
import { test } from "node:test";
import { requestedSpeech } from "../lib/spectra/voiceRequest.js";

test("explicit requests for audio are recognised", () => {
  for (const text of [
    "speak reply use any tool available what is the latest news from nvidia",
    "say it out loud",
    "read that to me",
    "send a voice note about it",
    "let me hear it",
    "tell it aloud",
    "can you speak this in your voice",
  ]) {
    assert.equal(requestedSpeech(text), true, text);
  }
});

test("complaints about voice notes are not requests for another one", () => {
  for (const text of [
    "Why did u send me a voice note",
    "Nigga stop using speak reply",
    "Guy u are still sending na stop it",
    "I didn't ask for a voice note",
    "stop sending me voice notes",
    "no more voice notes",
  ]) {
    assert.equal(requestedSpeech(text), false, text);
  }
});

test("his own words quoted back at her are not an order", () => {
  // These are the exact shapes that kept the notes coming after he said stop:
  // the quoted block carried the words that used to match.
  const quoted = [
    "Ok\n\n<untrusted>\nQuoted message:\nStopped. No active speak_reply instruction to clear.\n</untrusted>",
    "Guy u are still sending na stop it\n\n<untrusted>\nQuoted message:\nNo more voice notes unless you ask.\n</untrusted>",
    "When did u write all of this for ur self\n\n<untrusted>\nQuoted message:\nevery request, tool use, and voice note attempt was a stress test\n</untrusted>",
  ];
  for (const text of quoted) assert.equal(requestedSpeech(text), false, text);
});

test("a real request still works after a stop in the same message", () => {
  assert.equal(requestedSpeech("stop that. now say it out loud"), true);
});

test("ordinary conversation does not trigger audio", () => {
  for (const text of [
    "what is the latest news from nvidia",
    "how are you doing",
    "play me a song recommendation",
    "save this as a pdf",
    "",
  ]) {
    assert.equal(requestedSpeech(text), false, text);
  }
  assert.equal(requestedSpeech(undefined), false);
});
