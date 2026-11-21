import test from "node:test";
import assert from "node:assert/strict";
import { describeReplyFailure, describeVoiceFailure } from "../lib/spectra/replyError.js";

test("a rate limit explains the daily cap instead of failing vaguely", () => {
  const message = describeReplyFailure({ code: "HTTP_429", status: 429 });
  assert.match(message, /request limit for today/);
  assert.match(message, /midnight UTC/);
});

test("status alone is enough to recognise a rate limit", () => {
  assert.match(describeReplyFailure({ status: 429 }), /request limit for today/);
});

test("missing model, bad key and provider outage each get their own message", () => {
  assert.match(describeReplyFailure({ code: "NO_MODEL_CONFIGURED" }), /SPECTRA_ROUTE_CHAT/);
  assert.match(describeReplyFailure({ code: "HTTP_401", status: 401 }), /API key was rejected/);
  assert.match(describeReplyFailure({ code: "TIMEOUT" }), /took too long/);
  assert.match(describeReplyFailure({ code: "NETWORK_ERROR" }), /couldn't reach/);
  assert.match(describeReplyFailure({ status: 503, code: "HTTP_503" }), /provider is having trouble/);
});

test("a voice note that failed is reported as unsent, never as sent", () => {
  assert.match(describeVoiceFailure("TTS_QUOTA"), /rate-limited/);
  assert.match(describeVoiceFailure("TTS_QUOTA"), /The text above is my reply\./);
  assert.match(describeVoiceFailure("TTS_TIMEOUT"), /didn't answer in time/);
  assert.match(describeVoiceFailure("TTS_NOT_CONFIGURED"), /isn't set up correctly/);
  const unknown = describeVoiceFailure("TTS_FAILED");
  assert.match(unknown, /couldn't make the voice note/);
  assert.doesNotMatch(unknown, /sent/i);
});

test("an empty or fumbled model answer says what happened, not that it was unsafe", () => {
  const empty = describeReplyFailure({ code: "EMPTY_COMPLETION" });
  assert.match(empty, /answered with nothing/);
  assert.doesNotMatch(empty, /safely/);
  const fumbled = describeReplyFailure({ code: "INVALID_TOOL_ARGUMENTS" });
  assert.match(fumbled, /fumbled the details/);
  assert.match(describeReplyFailure({ code: "INVALID_PROVIDER_RESPONSE" }), /fumbled the details/);
});

test("unknown failures keep the safe generic wording", () => {
  assert.equal(
    describeReplyFailure(new Error("boom")),
    "Spectra could not safely prepare a reply. Please try again later.",
  );
  assert.equal(describeReplyFailure(undefined), "Spectra could not safely prepare a reply. Please try again later.");
});
