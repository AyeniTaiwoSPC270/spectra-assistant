import test from "node:test";
import assert from "node:assert/strict";
import { describeReplyFailure } from "../lib/spectra/replyError.js";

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

test("unknown failures keep the safe generic wording", () => {
  assert.equal(
    describeReplyFailure(new Error("boom")),
    "Spectra could not safely prepare a reply. Please try again later.",
  );
  assert.equal(describeReplyFailure(undefined), "Spectra could not safely prepare a reply. Please try again later.");
});
