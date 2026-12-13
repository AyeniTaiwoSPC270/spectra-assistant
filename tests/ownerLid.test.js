import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { configureOwnerLidStore, isOwnerGroupMessage, isOwnerSender, knownOwnerLids, resetOwnerLids } from "../lib/spectra/ownerIdentity.js";

const env = { OWNER_WHATSAPP_NUMBERS: "+2348011112222" };
const sock = { user: { id: "2349135302482:7@s.whatsapp.net", lid: "99887766554433@lid" } };
const OWNER_LID = "13490760749203@lid";
const GROUP = "120363000000000001@g.us";
const inGroup = (key) => ({ key: { remoteJid: GROUP, fromMe: false, ...key } });

afterEach(() => resetOwnerLids());

test("a group message from his LID alone is not his until WhatsApp has paired that LID with his number", () => {
  assert.equal(isOwnerGroupMessage(sock, inGroup({ participant: OWNER_LID }), env), false);
});

test("once a message pairs his LID with his number, his later messages with no phone are still his", () => {
  const paired = inGroup({ participant: OWNER_LID, participantAlt: "2348011112222@s.whatsapp.net" });
  assert.equal(isOwnerGroupMessage(sock, paired, env), true);
  assert.deepEqual([...knownOwnerLids()], ["13490760749203"]);
  assert.equal(isOwnerGroupMessage(sock, inGroup({ participant: OWNER_LID }), env), true);
  // Anyone else's LID is still a stranger's.
  assert.equal(isOwnerGroupMessage(sock, inGroup({ participant: "55555555555555@lid" }), env), false);
});

test("his direct chat teaches the same LID, so the groups know him too", () => {
  const dm = { key: { remoteJid: OWNER_LID, remoteJidAlt: "2348011112222@s.whatsapp.net", fromMe: false } };
  assert.equal(isOwnerSender(sock, dm, env), true);
  assert.equal(isOwnerGroupMessage(sock, inGroup({ participant: OWNER_LID }), env), true);
});

test("what was learned is kept and loaded again after a restart", () => {
  let kept = [];
  configureOwnerLidStore({ load: () => kept, save: (list) => (kept = list) });
  isOwnerGroupMessage(sock, inGroup({ participant: OWNER_LID, participantAlt: "2348011112222@s.whatsapp.net" }), env);
  assert.deepEqual(kept, ["13490760749203"]);
  resetOwnerLids();
  assert.equal(isOwnerGroupMessage(sock, inGroup({ participant: OWNER_LID }), env), false);
  configureOwnerLidStore({ load: () => kept, save: () => {} });
  assert.equal(isOwnerGroupMessage(sock, inGroup({ participant: OWNER_LID }), env), true);
});

test("a stranger who merely sits in the same group never becomes the owner", () => {
  const stranger = inGroup({ participant: "55555555555555@lid", participantAlt: "2348099998888@s.whatsapp.net" });
  assert.equal(isOwnerGroupMessage(sock, stranger, env), false);
  assert.deepEqual([...knownOwnerLids()], []);
});
