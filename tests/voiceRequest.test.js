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
