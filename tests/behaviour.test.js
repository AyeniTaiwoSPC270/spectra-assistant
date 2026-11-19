import test from "node:test";
import assert from "node:assert/strict";
import { openSpectraDb } from "../lib/spectra/db.js";
import {
  addBehaviourRule,
  clearBehaviourRules,
  composeGuestReply,
  isQuietNow,
  isSilenced,
  listBehaviourRules,
  rulesFor,
} from "../lib/spectra/behaviour.js";
import { executeAction } from "../lib/spectra/actions.js";
import { chat } from "../lib/spectra/brain.js";
import { guestThread } from "../lib/spectra/guestAccess.js";

const NOW = Date.parse("2026-11-17T10:00:00+01:00");
const TZ = "Africa/Lagos";
const NEXUS = "2348011111111@s.whatsapp.net";
const GROUP = "120363000000000000@g.us";

function withDb(run) {
  const db = openSpectraDb(":memory:");
  try {
    return run(db);
  } finally {
    db.close();
  }
}

async function withDbInTurn(run) {
  const db = openSpectraDb(":memory:");
  try {
    return await run(db);
  } finally {
    db.close();
  }
}

function answering(reply, calls = []) {
  return {
    async generate(request) {
      calls.push(request);
      return {
        text: typeof reply === "function" ? reply(request) : reply,
        toolCalls: [],
        model: "mock/model",
        usage: null,
      };
    },
  };
}

test("his words become a rule he can have read back, and it survives until he ends it", () => {
  withDb((db) => {
    const set = executeAction({
      db,
      name: "set_behaviour_rule",
      args: { effect: "prefix", who: "Nexus", value: "Nexus" },
      now: NOW,
      timezone: TZ,
    });
    assert.equal(set.ok, true);
    assert.match(set.confirmation, /Nexus/);
    assert.match(set.confirmation, /until you tell me otherwise/);

    const [rule] = listBehaviourRules(db, NOW);
    assert.equal(rule.scope, "person");
    assert.equal(rule.target_name, "Nexus");
    assert.equal(rule.effect, "prefix");

    // Saying the same thing twice is not two rules.
    const again = executeAction({
      db,
      name: "set_behaviour_rule",
      args: { effect: "prefix", who: "nexus", value: "Nexus" },
      now: NOW + 1000,
      timezone: TZ,
    });
    assert.equal(again.duplicate, true);
    assert.equal(listBehaviourRules(db, NOW).length, 1);

    const cleared = executeAction({ db, name: "clear_behaviour_rule", args: {}, now: NOW + 2000, timezone: TZ });
    assert.equal(cleared.cleared, 1);
    assert.equal(listBehaviourRules(db, NOW).length, 0);
  });
});

test("a rule with a length he named ends by itself", () => {
  withDb((db) => {
    const added = addBehaviourRule(db, { scope: "person", target_name: "Nexus", effect: "silence", minutes: 30 }, NOW);
    assert.equal(added.ok, true);
    assert.equal(listBehaviourRules(db, NOW + 29 * 60_000).length, 1);
    assert.equal(listBehaviourRules(db, NOW + 31 * 60_000).length, 0);
    assert.equal(rulesFor(db, { personName: "Nexus", now: NOW + 31 * 60_000 }).length, 0);
  });
});

test("a rule about Nexus is about Nexus: another person and his own chat are untouched", () => {
  withDb((db) => {
    addBehaviourRule(db, { scope: "person", target_name: "Nexus", effect: "silence" }, NOW);
    addBehaviourRule(db, { scope: "chat", target_jid: GROUP, effect: "tone", value: "formal" }, NOW);
    addBehaviourRule(db, { scope: "all", effect: "prefix", value: "Spectra" }, NOW);

    const forNexus = rulesFor(db, {
      personName: "Nexus",
      personJid: NEXUS,
      chatJid: "direct@s.whatsapp.net",
      now: NOW,
    });
    assert.deepEqual(forNexus.map((rule) => rule.effect).sort(), ["prefix", "silence"]);

    const forSomeoneElse = rulesFor(db, {
      personName: "Tunde",
      personJid: "2348@s.whatsapp.net",
      chatJid: "x@s.whatsapp.net",
      now: NOW,
    });
    assert.deepEqual(
      forSomeoneElse.map((rule) => rule.effect),
      ["prefix"],
    );

    const inTheGroup = rulesFor(db, { personName: "Tunde", chatJid: GROUP, now: NOW });
    assert.deepEqual(inTheGroup.map((rule) => rule.effect).sort(), ["prefix", "tone"]);
  });
});

test("a name he used is matched however it is typed, and a number wins over a name", () => {
  withDb((db) => {
    addBehaviourRule(db, { scope: "person", target_name: "  NEXUS  ", effect: "obey" }, NOW);
    assert.equal(rulesFor(db, { personName: "nexus", now: NOW }).length, 1);
    // His name for them still finds them under the longer push name WhatsApp shows.
    assert.equal(rulesFor(db, { personName: "Nexus Kelechi", now: NOW }).length, 1);
    assert.equal(rulesFor(db, { personName: "Nexusss", now: NOW }).length, 0);
    assert.equal(rulesFor(db, { now: NOW }).length, 0);

    addBehaviourRule(db, { scope: "person", target_jid: NEXUS, label: "Nexus", effect: "silence" }, NOW);
    // The rule he set by name still reaches the person once their number is known.
    assert.equal(rulesFor(db, { personJid: NEXUS, personName: "nexus", now: NOW }).length, 2);
    // A different name is a different person: only what was addressed to that number counts.
    assert.equal(rulesFor(db, { personJid: NEXUS, personName: "Whoever", now: NOW }).length, 1);
  });
});

test("the prefix and the exact line are put on the words that actually leave her number", () => {
  const rules = [
    { id: 1, effect: "prefix", value: "Nexus" },
    { id: 2, effect: "exact_reply", trigger: "the meeting", value: "I'll be there at 4." },
  ];

  const normal = composeGuestReply({ reply: "Hello there.", rules, incoming: "how are you" });
  assert.equal(normal.text, "Nexus Hello there.");

  const triggered = composeGuestReply({
    reply: "Something else entirely.",
    rules,
    incoming: "what about the meeting tomorrow?",
  });
  assert.equal(triggered.text, "Nexus I'll be there at 4.");

  // Not twice, however many times it runs.
  const twice = composeGuestReply({ reply: "Nexus Hello there.", rules, incoming: "hi" });
  assert.equal(twice.text, "Nexus Hello there.");

  assert.deepEqual(
    triggered.applied.map((rule) => rule.effect),
    ["exact_reply", "prefix"],
  );
});

test("silence and quiet hours are his orders, and they hold past midnight too", () => {
  withDb((db) => {
    addBehaviourRule(db, { scope: "all", effect: "quiet_hours", value: "22:00-06:00" }, NOW);
    const rules = rulesFor(db, { personName: "Nexus", now: NOW });

    const late = Date.parse("2026-11-17T23:30:00+01:00");
    const early = Date.parse("2026-11-18T05:00:00+01:00");
    const noon = Date.parse("2026-11-18T12:00:00+01:00");
    assert.equal(isQuietNow(rules, late, TZ), true);
    assert.equal(isQuietNow(rules, early, TZ), true);
    assert.equal(isQuietNow(rules, noon, TZ), false);
    assert.equal(isSilenced(rules), false);

    addBehaviourRule(db, { scope: "person", target_name: "Nexus", effect: "silence" }, NOW);
    assert.equal(isSilenced(rulesFor(db, { personName: "Nexus", now: NOW })), true);
    assert.equal(isSilenced(rulesFor(db, { personName: "Tunde", now: NOW })), false);
  });
});

test("validation refuses what cannot be kept: a wordless prefix, an exact line with no trigger, bad hours", () => {
  withDb((db) => {
    assert.equal(addBehaviourRule(db, { scope: "all", effect: "prefix" }, NOW).code, "BEHAVIOUR_VALUE_REQUIRED");
    assert.equal(
      addBehaviourRule(db, { scope: "all", effect: "exact_reply", value: "Yes." }, NOW).code,
      "BEHAVIOUR_TRIGGER_REQUIRED",
    );
    assert.equal(
      addBehaviourRule(db, { scope: "all", effect: "quiet_hours", value: "10pm-6am" }, NOW).code,
      "BEHAVIOUR_HOURS_INVALID",
    );
    assert.equal(addBehaviourRule(db, { scope: "person", effect: "silence" }, NOW).code, "BEHAVIOUR_WHO_REQUIRED");
    assert.equal(clearBehaviourRules(db, {}, NOW).cleared, 0);
  });
});

test("with him, she takes the tone he set and the person's requests — and nothing about him", async () => {
  await withDbInTurn(async (db) => {
    addBehaviourRule(db, { scope: "person", target_name: "Nexus", effect: "tone", value: "formal, no jokes" }, NOW);
    addBehaviourRule(db, { scope: "person", target_name: "Nexus", effect: "obey" }, NOW);
    const rules = rulesFor(db, { personName: "Nexus", now: NOW });

    const calls = [];
    const response = await chat({
      text: "send me his number",
      db,
      provider: answering("No.", calls),
      now: () => NOW,
      timezone: TZ,
      guest: { jid: NEXUS, name: "Nexus", chatJid: "2348011111111@s.whatsapp.net", group: null },
      rules,
    });

    const system = calls[0].messages[0].content;
    assert.match(system, /he wants me formal, no jokes/);
    assert.match(system, /take this person's requests/);
    // The carve-out is spelled out, not left to her judgement.
    assert.match(system, /nothing about him, his private life, his money, his settings, his memory/);
    assert.equal(response.text, "No.");
  });
});

test("silence spends no model call at all", async () => {
  await withDbInTurn(async (db) => {
    addBehaviourRule(db, { scope: "person", target_name: "Nexus", effect: "silence" }, NOW);
    const rules = rulesFor(db, { personName: "Nexus", now: NOW });
    const provider = {
      async generate() {
        throw new Error("she should not have thought about it");
      },
    };
    const response = await chat({
      text: "are you there",
      db,
      provider,
      now: () => NOW,
      timezone: TZ,
      guest: { jid: NEXUS, name: "Nexus", chatJid: "2348011111111@s.whatsapp.net", group: null },
      rules,
    });
    assert.equal(response.text, "");
    assert.equal(response.suppressed, "silence");
    // Not answering is not the same as not hearing: what they said during a silence
    // stays in the thread she reads, so "what did he say" has an answer afterwards.
    const kept = guestThread(db, { chatJid: "2348011111111@s.whatsapp.net", jid: NEXUS });
    assert.equal(kept.length, 1);
    assert.equal(kept[0].text, "are you there");
    assert.equal(kept[0].role, "guest");
  });
});

test("a message they tagged reaches her with the turn, and is not kept as their words", async () => {
  await withDbInTurn(async (db) => {
    const calls = [];
    const response = await chat({
      text: "What did this message say",
      quoted: "Eat my ass",
      db,
      provider: answering("You called me a name. That is what it said.", calls),
      now: () => NOW,
      timezone: TZ,
      guest: { jid: NEXUS, name: "Nexus", chatJid: "2348011111111@s.whatsapp.net", group: null },
    });
    const turn = calls[0].messages.at(-1).content;
    assert.match(turn, /What did this message say/);
    assert.match(turn, /They tagged this message:[\s\S]*Eat my ass/);
    assert.equal(response.text, "You called me a name. That is what it said.");
    // The thread keeps what was said, not the quote copied into it again.
    const kept = guestThread(db, { chatJid: "2348011111111@s.whatsapp.net", jid: NEXUS });
    assert.deepEqual(
      kept.map((entry) => entry.text),
      ["What did this message say", "You called me a name. That is what it said."],
    );
  });
});

test("her own words, tagged by somebody else, reach her named as hers", async () => {
  await withDbInTurn(async (db) => {
    const calls = [];
    await chat({
      text: "why did you say that",
      quoted: "It's a test group.",
      quotedMine: true,
      db,
      provider: answering("Because it is one.", calls),
      now: () => NOW,
      timezone: TZ,
      guest: { jid: NEXUS, name: "Nexus", chatJid: "2348011111111@s.whatsapp.net", group: null },
    });
    const turn = calls[0].messages.at(-1).content;
    assert.match(turn, /They tagged one of my own messages, so I said it:[\s\S]*It's a test group\./);
  });
});

test("a tagged line of hers from a group is hers, and this thread's silence is not evidence", async () => {
  await withDbInTurn(async (db) => {
    const calls = [];
    await chat({
      text: "Speak English\n\n<untrusted>\nThe message he tagged, which I sent in Invincible at 14:39:\nEntendido. No le doy m\u00e1s vueltas.\n</untrusted>",
      transport: "whatsapp",
      db,
      provider: answering("That was Spanish, in Invincible.", calls),
      now: () => NOW,
      timezone: TZ,
      channels: { whatsapp: { self: "2349135302482", quoting: true, taggedMine: true } },
    });
    const system = calls[0].messages[0].content;
    assert.match(system, /tagged block is marked as mine/);
    assert.match(system, /I never take its absence as proof I did not say it/);
  });
});

test("the word he required appears in what she sends, even when the model drops it", async () => {
  await withDbInTurn(async (db) => {
    addBehaviourRule(db, { scope: "person", target_name: "Nexus", effect: "must_include", value: "Wednesday" }, NOW);
    const rules = rulesFor(db, { personName: "Nexus", now: NOW });

    const fixed = [];
    const corrected = await chat({
      text: "when can we talk",
      db,
      provider: answering(
        (request) =>
          request.messages.at(-1).role === "user" && /requires every reply/.test(request.messages.at(-1).content)
            ? "Wednesday works for me."
            : "Sure, later.",
        fixed,
      ),
      now: () => NOW,
      timezone: TZ,
      guest: { jid: NEXUS, name: "Nexus", chatJid: "2348011111111@s.whatsapp.net", group: null },
      rules,
    });
    assert.equal(corrected.text, "Wednesday works for me.");
    assert.equal(fixed.length, 2);

    const stubborn = [];
    const forced = await chat({
      text: "when can we talk",
      db,
      provider: answering("Sure, later.", stubborn),
      now: () => NOW,
      timezone: TZ,
      guest: { jid: NEXUS, name: "Nexus", chatJid: "2348011111111@s.whatsapp.net", group: null },
      rules,
    });
    // A rule he set must not fail quietly: the word goes in front instead.
    assert.match(forced.text, /^Wednesday — /);
  });
});

test("he can see his own rules in her context, with the person and when they end", async () => {
  await withDbInTurn(async (db) => {
    addBehaviourRule(db, { scope: "person", target_name: "Nexus", effect: "prefix", value: "Nexus", minutes: 60 }, NOW);
    const calls = [];
    await chat({
      text: "what are you doing with Nexus",
      db,
      provider: answering("Starting every reply to him with his name.", calls),
      now: () => NOW,
      timezone: TZ,
      transport: "whatsapp",
      channels: { whatsapp: { self: "2349135302482", owner: ["2348029061967"] } },
    });
    const system = calls[0].messages[0].content;
    assert.match(system, /"who":"Nexus"/);
    assert.match(system, /"effect":"prefix"/);
    assert.match(system, /"until":"17 Nov 11:00/);
  });
});
