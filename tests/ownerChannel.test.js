import assert from "node:assert/strict";
import test from "node:test";
import { openSpectraDb } from "../lib/spectra/db.js";
import { readOwnerChannel, recordOwnerChannel, resolveProactiveChannel } from "../lib/spectra/ownerChannel.js";

function withDb(run) {
  const db = openSpectraDb(":memory:");
  try {
    return run(db);
  } finally {
    db.close();
  }
}

const both = { telegram: true, whatsapp: true };
const connected = (map) => (channel) => Boolean(map[channel]);

test("with no history a reminder goes to the configured primary", () => {
  withDb((db) => {
    const chosen = resolveProactiveChannel({ db, primary: "telegram", isConnected: connected(both), bootAt: 100 });
    assert.equal(chosen.channel, "telegram");
    assert.equal(chosen.reason, "no_preference");
  });
});

test("the channel he last spoke on is the one that gets the reminder", () => {
  withDb((db) => {
    recordOwnerChannel(db, "whatsapp", 5_000);
    const chosen = resolveProactiveChannel({ db, primary: "telegram", isConnected: connected(both), bootAt: 1_000 });
    assert.equal(chosen.channel, "whatsapp");
    assert.equal(chosen.reason, "last_used");
  });
});

test("the preference survives a restart and is written on every message", () => {
  withDb((db) => {
    recordOwnerChannel(db, "telegram", 1_000);
    recordOwnerChannel(db, "whatsapp", 2_000);
    assert.deepEqual(readOwnerChannel(db), { channel: "whatsapp", ts: 2_000 });
  });
});

test("a preference from before this boot is treated as no preference", () => {
  withDb((db) => {
    recordOwnerChannel(db, "whatsapp", 1_000);
    const chosen = resolveProactiveChannel({ db, primary: "telegram", isConnected: connected(both), bootAt: 9_000 });
    assert.equal(chosen.channel, "telegram");
    assert.equal(chosen.reason, "no_preference");
  });
});

test("a disconnected channel falls back to the other one instead of dropping the reminder", () => {
  withDb((db) => {
    recordOwnerChannel(db, "whatsapp", 5_000);
    const chosen = resolveProactiveChannel({
      db,
      primary: "telegram",
      isConnected: connected({ telegram: true, whatsapp: false }),
      bootAt: 1_000,
    });
    assert.equal(chosen.channel, "telegram");
    assert.equal(chosen.reason, "disconnected_fallback");
    assert.equal(chosen.preferred, "whatsapp");
  });
});

test("with nothing connected it still names one channel rather than failing", () => {
  withDb((db) => {
    recordOwnerChannel(db, "whatsapp", 5_000);
    const chosen = resolveProactiveChannel({
      db,
      primary: "telegram",
      isConnected: connected({ telegram: false, whatsapp: false }),
      bootAt: 1_000,
    });
    assert.equal(chosen.channel, "telegram");
    assert.equal(chosen.reason, "no_channel_connected");
  });
});

test("a corrupt preference counts as no preference instead of throwing", () => {
  withDb((db) => {
    db.prepare("INSERT INTO state(key, value) VALUES (?, ?)").run("active:owner_channel", "{not json");
    assert.equal(readOwnerChannel(db), null);
    const chosen = resolveProactiveChannel({ db, primary: "telegram", isConnected: connected(both), bootAt: 1 });
    assert.equal(chosen.channel, "telegram");
  });
});

test("an unknown channel is never recorded", () => {
  withDb((db) => {
    assert.equal(recordOwnerChannel(db, "email", 1_000), false);
    assert.equal(readOwnerChannel(db), null);
  });
});
