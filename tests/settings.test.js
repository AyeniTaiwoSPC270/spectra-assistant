import assert from "node:assert/strict";
import test from "node:test";
import { openSpectraDb } from "../lib/spectra/db.js";
import {
  createSettingsTools,
  decideSettingProposal,
  getSetting,
  listSettings,
  loadSettingOverrides,
  pendingSettingProposal,
  proposeSetting,
} from "../lib/spectra/settings.js";

function fresh() {
  const db = openSpectraDb(":memory:");
  const env = { SPECTRA_ROUTE_CHAT: "openrouter/one", SPECTRA_MORNING: "07:30" };
  return { db, env };
}

test("a proposed setting changes nothing until it is approved", () => {
  const { db, env } = fresh();
  const proposed = proposeSetting({ db, env, key: "model.chat", value: "anthropic/claude-haiku-5.5" });
  assert.equal(proposed.ok, true);
  assert.match(proposed.message, /Nothing has changed yet/);
  assert.equal(getSetting({ db, env, key: "model.chat" }).value, "openrouter/one", "still the old chain");

  const applied = decideSettingProposal({ db, env, id: proposed.id, approve: true });
  assert.equal(applied.ok, true);
  assert.match(applied.message, /is now anthropic\/claude-haiku-5\.5/);
  assert.equal(getSetting({ db, env, key: "model.chat" }).value, "anthropic/claude-haiku-5.5");
});

test("refusing a proposal leaves the setting exactly as it was", () => {
  const { db, env } = fresh();
  const proposed = proposeSetting({ db, env, key: "model.chat", value: "backup/model" });
  const refused = decideSettingProposal({ db, env, id: proposed.id, approve: false });
  assert.equal(refused.ok, true);
  assert.equal(refused.rejected, true);
  assert.equal(getSetting({ db, env, key: "model.chat" }).value, "openrouter/one");
  assert.equal(pendingSettingProposal(db), null, "a decided proposal is no longer pending");
});

test("a model reset clears the stored route so the configured chain returns", () => {
  const { db, env } = fresh();
  const proposed = proposeSetting({ db, env, key: "model.chat", value: "anthropic/claude-haiku-5.5" });
  decideSettingProposal({ db, env, id: proposed.id, approve: true });
  const reset = proposeSetting({ db, env, key: "model.chat", value: "reset" });
  decideSettingProposal({ db, env, id: reset.id, approve: true });
  assert.equal(getSetting({ db, env, key: "model.chat" }).value, "openrouter/one");
});

test("a bad value is refused before anything is stored", () => {
  const { db, env } = fresh();
  const badModel = proposeSetting({ db, env, key: "model.chat", value: "not-a-model" });
  assert.equal(badModel.ok, false);
  assert.equal(badModel.code, "BAD_VALUE");
  const badTime = proposeSetting({ db, env, key: "schedule.checkin_morning", value: "25:99" });
  assert.equal(badTime.ok, false);
  assert.equal(pendingSettingProposal(db), null);
});

test("the news briefing can be scheduled, retargeted and turned off", () => {
  const { db, env } = fresh();
  for (const [key, value] of [
    ["schedule.news_briefing", "07:00"],
    ["schedule.news_topic", "technology"],
    ["schedule.news_country", "gh"],
  ]) {
    const proposed = proposeSetting({ db, env, key, value });
    assert.equal(proposed.ok, true, `${key}: ${proposed.message}`);
    assert.equal(decideSettingProposal({ db, env, id: proposed.id, approve: true }).ok, true);
  }
  assert.equal(getSetting({ db, env, key: "schedule.news_briefing" }).value, "07:00");
  assert.equal(getSetting({ db, env, key: "schedule.news_topic" }).value, "technology");
  assert.equal(getSetting({ db, env, key: "schedule.news_country" }).value, "GH");

  const off = proposeSetting({ db, env, key: "schedule.news_briefing", value: "off" });
  decideSettingProposal({ db, env, id: off.id, approve: true });
  assert.equal(getSetting({ db, env, key: "schedule.news_briefing" }).value, "off");
});

test("a budget change applies to the running process and survives a restart", () => {
  const { db, env } = fresh();
  const proposed = proposeSetting({ db, env, key: "budget.images", value: "12" });
  assert.equal(decideSettingProposal({ db, env, id: proposed.id, approve: true }).ok, true);
  assert.equal(env.IMAGE_MONTHLY_CAP, "12", "the live process reads the new cap");

  const restarted = {};
  loadSettingOverrides(db, restarted);
  assert.equal(restarted.IMAGE_MONTHLY_CAP, "12", "the stored value is reapplied at boot");
});

test("autonomy is a readable switch, and off sets the kill flag", () => {
  const { db, env } = fresh();
  assert.equal(getSetting({ db, env, key: "autonomy.enabled" }).value, "on");
  const proposed = proposeSetting({ db, env, key: "autonomy.enabled", value: "off" });
  decideSettingProposal({ db, env, id: proposed.id, approve: true });
  assert.equal(env.SPECTRA_AUTONOMY_KILL, "1");
  assert.equal(getSetting({ db, env, key: "autonomy.enabled" }).value, "off");
});

test("voice replies are a real instruction, not a stored flag", () => {
  const { db, env } = fresh();
  const proposed = proposeSetting({ db, env, key: "reply.voice", value: "on" });
  decideSettingProposal({ db, env, id: proposed.id, approve: true });
  assert.equal(getSetting({ db, env, key: "reply.voice" }).value, "on");
  const off = proposeSetting({ db, env, key: "reply.voice", value: "off" });
  decideSettingProposal({ db, env, id: off.id, approve: true });
  assert.equal(getSetting({ db, env, key: "reply.voice" }).value, "off");
});

test("group access needs a known chat and a real mode", () => {
  const { db, env } = fresh();
  const missing = proposeSetting({ db, env, key: "access.group", value: "120363000000000000@g.us both" });
  assert.equal(decideSettingProposal({ db, env, id: missing.id, approve: true }).code, "NOT_FOUND");
  const bad = proposeSetting({ db, env, key: "access.group", value: "not-a-jid both" });
  assert.equal(bad.ok, false);
});

test("the tool surface lists, reads and proposes without applying", async () => {
  const { db, env } = fresh();
  const tools = createSettingsTools({ db, env });
  const listed = await tools.execute("settings_list", {});
  assert.equal(listed.ok, true);
  assert.ok(listed.settings.some((entry) => entry.key === "model.chat"));
  const one = await tools.execute("settings_get", { key: "budget.images" });
  assert.equal(one.value, "60");
  const proposed = await tools.execute("settings_propose", { key: "budget.images", value: "9" });
  assert.equal(proposed.ok, true);
  assert.equal(getSetting({ db, env, key: "budget.images" }).value, "60");
  const unknown = await tools.execute("settings_get", { key: "nope" });
  assert.equal(unknown.code, "UNKNOWN_SETTING");
  assert.ok(listSettings({ db, env }).length > 10);
});

test("her Fish voice changes by name or id, survives a restart, and refuses nonsense", () => {
  const { db, env } = fresh();
  assert.equal(getSetting({ db, env, key: "voice.fish" }).value, "default");
  const bad = proposeSetting({ db, env, key: "voice.fish", value: "robot-9" });
  assert.equal(bad.ok, false);
  const proposed = proposeSetting({ db, env, key: "voice.fish", value: "Sarah" });
  decideSettingProposal({ db, env, id: proposed.id, approve: true });
  assert.equal(env.FISH_TTS_VOICE, "933563129e564b19a115bedd57b7406a");
  assert.equal(getSetting({ db, env, key: "voice.fish" }).value, "sarah");
  // A restart starts from a clean environment and the stored choice comes back.
  const rebooted = {};
  loadSettingOverrides(db, rebooted);
  assert.equal(rebooted.FISH_TTS_VOICE, "933563129e564b19a115bedd57b7406a");
  const back = proposeSetting({ db, env, key: "voice.fish", value: "default" });
  decideSettingProposal({ db, env, id: back.id, approve: true });
  assert.equal(env.FISH_TTS_VOICE, "");
});

test("trying several voices leaves one proposal, and a stray yes cannot apply a stale one", () => {
  const { db, env } = fresh();
  const natasha = proposeSetting({ db, env, key: "voice.fish", value: "natasha" });
  const hannah = proposeSetting({ db, env, key: "voice.fish", value: "hannah" });
  assert.equal(db.prepare("SELECT status FROM settings_proposals WHERE id = ?").get(natasha.id).status, "rejected");
  // Only the newest is waiting, so a bare yes means Hannah.
  assert.equal(pendingSettingProposal(db).id, hannah.id);
  decideSettingProposal({ db, env, id: hannah.id, approve: true });
  assert.equal(pendingSettingProposal(db), null, "nothing is left over for a later yes");

  // A proposal nobody answered for an hour is not an answer to a later yes.
  const old = proposeSetting({ db, env, key: "voice.fish", value: "paula", now: Date.now() - 60 * 60_000 });
  assert.equal(pendingSettingProposal(db), null);
  assert.equal(old.ok, true);
});
