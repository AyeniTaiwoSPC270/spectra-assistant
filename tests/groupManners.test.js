import test from "node:test";
import assert from "node:assert/strict";
import { countOwnGroupReplies, GROUP_REPLY_LIMIT, groupQuietReason } from "../lib/spectra/groupManners.js";

test("she keeps a thread going, then leaves it to the room", () => {
  assert.equal(groupQuietReason({ ownReplies: 0 }), null);
  assert.equal(groupQuietReason({ ownReplies: GROUP_REPLY_LIMIT - 1 }), null);
  assert.equal(groupQuietReason({ ownReplies: GROUP_REPLY_LIMIT }), "already_speaking");
  assert.equal(groupQuietReason({ ownReplies: 40 }), "already_speaking");
});

test("being called by name always gets an answer, however chatty she has been", () => {
  assert.equal(groupQuietReason({ ownReplies: 12, called: true }), null);
});

test("the count reads her own lines in this group inside the window", () => {
  const seen = [];
  const db = {
    prepare(sql) {
      return {
        get(...args) {
          seen.push({ sql, args });
          return { n: 4 };
        },
      };
    },
  };
  const now = 1_700_000_000_000;
  assert.equal(countOwnGroupReplies(db, "123@g.us", { now }), 4);
  assert.match(seen[0].sql, /role = 'spectra'/);
  // chat jid and the cutoff, in that order
  assert.deepEqual(seen[0].args, ["123@g.us", now - 15 * 60_000]);
});

test("a broken read is zero replies, not a silence", () => {
  const db = {
    prepare() {
      throw new Error("no such table");
    },
  };
  assert.equal(countOwnGroupReplies(db, "123@g.us"), 0);
});
