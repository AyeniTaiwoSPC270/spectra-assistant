import assert from "node:assert/strict";
import test from "node:test";
import {
  addressedToHer,
  namedOrMentioned,
  asksAboutTaggedMessage,
  isOwnerDirectChat,
  isOwnerSelfChat,
  isOwnerSender,
  ownerPhones,
  phonePart,
} from "../lib/spectra/ownerIdentity.js";

const sock = { user: { id: "2349135302482:3@s.whatsapp.net", lid: "29584456204522:3@lid" } };
const env = { OWNER_WHATSAPP_NUMBERS: "+2348011112222, 2348033334444" };

test("a JID reduces to digits whatever its server or device suffix", () => {
  assert.equal(phonePart("2349135302482:3@s.whatsapp.net"), "2349135302482");
  assert.equal(phonePart("29584456204522@lid"), "29584456204522");
  assert.equal(phonePart("+234 801 111 2222"), "2348011112222");
  assert.equal(phonePart(""), null);
  assert.equal(phonePart(undefined), null);
});

test("the allowlist and the linked account are both owner numbers", () => {
  const phones = ownerPhones(sock, env);
  assert.equal(phones.has("2348011112222"), true);
  assert.equal(phones.has("2348033334444"), true);
  assert.equal(phones.has("2349135302482"), true);
  assert.equal(phones.has("29584456204522"), true);
  assert.equal(phones.has("2349999999999"), false);
  // With no list set, her own account still works.
  assert.equal(ownerPhones(sock, {}).has("2349135302482"), true);
});

test("the self-chat is recognized however WhatsApp addresses it", () => {
  assert.equal(
    isOwnerSelfChat(sock, { key: { fromMe: true, remoteJid: "29584456204522@lid", remoteJidAlt: "2349135302482@s.whatsapp.net" } }),
    true,
  );
  assert.equal(isOwnerSelfChat(sock, { key: { fromMe: true, remoteJid: "2349135302482@s.whatsapp.net" } }), true);
  assert.equal(isOwnerSelfChat(sock, { key: { fromMe: false, remoteJid: "2349135302482@s.whatsapp.net" } }), false);
  assert.equal(isOwnerSelfChat(sock, { key: { fromMe: true, remoteJid: "123@g.us" } }), false);
});

test("another of his numbers counts as the owner, a stranger never does", () => {
  assert.equal(isOwnerSender(sock, { key: { fromMe: false, remoteJid: "2348011112222@s.whatsapp.net" } }, env), true);
  assert.equal(isOwnerSender(sock, { key: { fromMe: false, remoteJid: "2349999999999@s.whatsapp.net" } }, env), false);
  // In a group the sender is the participant, not the chat.
  assert.equal(
    isOwnerSender(sock, { key: { fromMe: false, remoteJid: "120363@g.us", participant: "2348011112222@s.whatsapp.net" } }, env),
    true,
  );
  assert.equal(
    isOwnerSender(sock, { key: { fromMe: false, remoteJid: "120363@g.us", participant: "2349999999999@s.whatsapp.net" } }, env),
    false,
  );
  // Her own number as the chat, with nobody named as sender, is not a second lane.
  assert.equal(isOwnerSender(sock, { key: { fromMe: false, remoteJid: "2349135302482@s.whatsapp.net" } }, env), false);
});

test("a LID-addressed chat still names the owner, using the phone form in the alt field", () => {
  // The live shape: the chat is the sender's LID, the number is only in remoteJidAlt.
  assert.equal(
    isOwnerSender(
      sock,
      { key: { fromMe: false, remoteJid: "13490760749203@lid", remoteJidAlt: "2348011112222@s.whatsapp.net" } },
      env,
    ),
    true,
  );
  assert.equal(
    isOwnerSender(
      sock,
      { key: { fromMe: false, remoteJid: "13490760749204@lid", remoteJidAlt: "2349999999999@s.whatsapp.net" } },
      env,
    ),
    false,
  );
  // A group names the sender as a LID participant, with the number beside it.
  assert.equal(
    isOwnerSender(
      sock,
      {
        key: {
          fromMe: false,
          remoteJid: "120363@g.us",
          participant: "13490760749203@lid",
          participantAlt: "2348011112222@s.whatsapp.net",
        },
      },
      env,
    ),
    true,
  );
  // Baileys may name the phone form `participantPn` instead of `participantAlt`.
  assert.equal(
    isOwnerSender(
      sock,
      {
        key: {
          fromMe: false,
          remoteJid: "120363@g.us",
          participant: "13490760749203@lid",
          participantPn: "2348011112222@s.whatsapp.net",
        },
      },
      env,
    ),
    true,
  );
  // Her own outgoing message is not an inbound owner turn, whoever the chat is with.
  assert.equal(
    isOwnerSender(
      sock,
      { key: { fromMe: true, remoteJid: "13490760749203@lid", remoteJidAlt: "2348011112222@s.whatsapp.net" } },
      env,
    ),
    false,
  );
});

test("a chat with an allowlisted number is not the self-chat", () => {
  // The allowlist contains 2348011112222 even though nothing here reads it: only her
  // own account may back the self-chat lane.
  process.env.OWNER_WHATSAPP_NUMBERS = "2348011112222";
  try {
    assert.equal(
      isOwnerSelfChat(sock, {
        key: { fromMe: true, remoteJid: "13490760749203@lid", remoteJidAlt: "2348011112222@s.whatsapp.net" },
      }),
      false,
    );
  } finally {
    delete process.env.OWNER_WHATSAPP_NUMBERS;
  }
});

test("she is only addressed when named, mentioned or replied to", () => {
  const wrapper = (contextInfo, text) => ({ message: { extendedTextMessage: { text, contextInfo } } });
  assert.equal(addressedToHer(sock, wrapper({ mentionedJid: ["29584456204522@lid"] }, "look")), true);
  assert.equal(addressedToHer(sock, wrapper({ participant: "2349135302482@s.whatsapp.net" }, "look")), true);
  assert.equal(addressedToHer(sock, wrapper({}, "Spectra, what do you think")), true);
  // Specstar is the owner's own handle, not her name: people talking about him do not call her.
  assert.equal(addressedToHer(sock, wrapper({}, "ask Specstar")), false);
  assert.equal(addressedToHer(sock, wrapper({ mentionedJid: ["2349999999999@s.whatsapp.net"] }, "hey you")), false);
  assert.equal(addressedToHer(sock, wrapper({}, "just talking amongst ourselves")), false);
});

test("a guest replying to one of his messages is not talking to her", () => {
  const wrapper = (contextInfo, text) => ({ message: { extendedTextMessage: { text, contextInfo } } });
  process.env.OWNER_WHATSAPP_NUMBERS = "2348011112222";
  try {
    // His number is on the allowlist, so replying to him used to summon her in a group.
    assert.equal(addressedToHer(sock, wrapper({ participant: "2348011112222@s.whatsapp.net" }, "exactly")), false);
    assert.equal(namedOrMentioned(sock, wrapper({ participant: "2348011112222@s.whatsapp.net" }, "exactly")), false);
  } finally {
    delete process.env.OWNER_WHATSAPP_NUMBERS;
  }
});

test("a tag or her name is a call, a reply to her line alone is not", () => {
  const wrapper = (contextInfo, text) => ({ message: { extendedTextMessage: { text, contextInfo } } });
  assert.equal(namedOrMentioned(sock, wrapper({ mentionedJid: ["29584456204522@lid"] }, "look")), true);
  assert.equal(namedOrMentioned(sock, wrapper({}, "Spectra, what do you think")), true);
  assert.equal(namedOrMentioned(sock, wrapper({}, "talk amongst yourselves")), false);
  assert.equal(namedOrMentioned(sock, wrapper({ participant: "2349135302482@s.whatsapp.net" }, "what")), false);
});

test("a question about the message he tagged is aimed at her, without her name in it", () => {
  const tagged = {
    message: {
      extendedTextMessage: {
        text: "What did it say",
        contextInfo: { stanzaId: "A1", participant: "2349999999999@s.whatsapp.net", quotedMessage: { conversation: "lol" } },
      },
    },
  };
  assert.equal(asksAboutTaggedMessage(tagged, "What did it say"), true);
  assert.equal(asksAboutTaggedMessage({ ...tagged, message: { extendedTextMessage: { ...tagged.message.extendedTextMessage, text: "Wetin be this" } } }, "Wetin be this"), true);
  assert.equal(asksAboutTaggedMessage({ ...tagged, message: { extendedTextMessage: { ...tagged.message.extendedTextMessage, text: "What does this mean" } } }, "What does this mean"), true);
  // A reply of his to somebody else, with nothing asked, is still a conversation she is not in.
  assert.equal(asksAboutTaggedMessage({ ...tagged, message: { extendedTextMessage: { ...tagged.message.extendedTextMessage, text: "No." } } }, "No."), false);
  // Nothing tagged at all.
  assert.equal(asksAboutTaggedMessage({ message: { extendedTextMessage: { text: "What did it say" } } }, "What did it say"), false);
  // A tagged picture is still a tagged message.
  assert.equal(
    asksAboutTaggedMessage(
      { message: { imageMessage: { contextInfo: { stanzaId: "A2", quotedMessage: { imageMessage: {} } } } } },
      "what is this",
    ),
    true,
  );
});

test("a direct chat from the owner's own number is an owner chat, whichever address it uses", () => {
  // The chat WhatsApp addresses by the owner's LID; his number is only in remoteJidAlt.
  assert.equal(
    isOwnerDirectChat(
      sock,
      { key: { fromMe: false, remoteJid: "13490760749203@lid", remoteJidAlt: "2348011112222@s.whatsapp.net" } },
      env,
    ),
    true,
  );
  // His own self-chat, still addressed by LID.
  assert.equal(
    isOwnerDirectChat(sock, { key: { fromMe: true, remoteJid: "29584456204522@lid" } }, env),
    true,
  );
  // A stranger in a private chat is not an owner chat, whatever the address form.
  assert.equal(
    isOwnerDirectChat(sock, { key: { fromMe: false, remoteJid: "2349999999999@lid", remoteJidAlt: "2349999999999@s.whatsapp.net" } }, env),
    false,
  );
  // A group is never a direct chat, even when he is the one speaking.
  assert.equal(
    isOwnerDirectChat(sock, { key: { fromMe: false, remoteJid: "120363@g.us", participant: "2348011112222@s.whatsapp.net" } }, env),
    false,
  );
});
