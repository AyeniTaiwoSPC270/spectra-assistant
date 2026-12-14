import { randomBytes } from "node:crypto";
import path from "node:path";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import sharp from "sharp";
import { z } from "zod";
import { buildSticker, convertImage, stickerToImage } from "./media.js";

/**
 * The social half of WhatsApp that she had no hand in at all: a sticker in the
 * conversation, a reaction on the message she is answering, a status of his own and
 * the picture on her profile. Each one is an ordinary thing a person does in the app,
 * and each one used to be something she had to say she could not do.
 */

export class SocialError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "SocialError";
    this.code = code;
  }
}

const reactSchema = z.object({ emoji: z.string().trim().min(1).max(8) }).strict();
const stickerSchema = z
  .object({
    source: z.string().trim().max(2000).optional(),
  })
  .strict();
const saveStickerSchema = z.object({ name: z.string().trim().max(60).optional() }).strict();
const statusSchema = z
  .object({
    text: z.string().trim().max(700).optional(),
    // A link to share. It goes under the words, so the post is clickable.
    link: z.string().trim().max(2000).optional(),
    image: z.string().trim().max(2000).optional(),
    // "Post this picture" with no link: the one he tagged or sent last.
    use_picture: z.boolean().optional(),
    caption: z.string().trim().max(700).optional(),
    background: z.string().trim().max(20).optional(),
  })
  .strict();
const channelRefSchema = z.object({ channel: z.string().trim().min(1).max(2000) }).strict();
const createChannelSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    description: z.string().trim().max(500).optional(),
  })
  .strict();
const channelPostSchema = z
  .object({
    channel: z.string().trim().min(1).max(2000),
    text: z.string().trim().max(2000).optional(),
    link: z.string().trim().max(2000).optional(),
    image: z.string().trim().max(2000).optional(),
    use_picture: z.boolean().optional(),
    caption: z.string().trim().max(1000).optional(),
  })
  .strict();
const profileSchema = z
  .object({
    // No source means the picture he tagged or just sent.
    source: z.string().trim().max(2000).optional(),
  })
  .strict();

/** "attached" and "latest" are how a model points at a picture it cannot name. */
const POINTS_AT_A_PICTURE = new Set(["attached", "latest", "this", "the picture", "image"]);

export const socialToolDefinitions = [
  {
    type: "function",
    function: {
      name: "react_to_message",
      description:
        "Put an emoji reaction on the message he just sent, or on the message he tagged. Pass an empty-ish emoji to take a reaction back. Use it when a reaction is the natural answer — a joke, a thank you, a compliment.",
      parameters: {
        type: "object",
        properties: {
          emoji: { type: "string", description: "One emoji, e.g. 😂 or ❤️. An empty string removes my reaction." },
        },
        required: ["emoji"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "send_sticker",
      description:
        "Send a real WhatsApp sticker, made from a picture. Leave `source` out to use the picture he just sent; give a public link to use that. The sticker arrives in the chat automatically.",
      parameters: {
        type: "object",
        properties: {
          source: { type: "string", description: "Public http(s) link to a picture. Leave it out for the one he just sent." },
        },
        required: [],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "save_sticker",
      description:
        "Turn a sticker he sent into a normal picture and send it back, and keep it so it can be sent again. Use when he wants a sticker saved or converted, or asks what a sticker is.",
      parameters: {
        type: "object",
        properties: {
          name: { type: "string", description: "What to call the saved picture, optional." },
        },
        required: [],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "post_status",
      description:
        "Post to her WhatsApp status for the day: words, a link, a picture from a link, or a picture with a caption. Everyone who can see the status will see it, so only do it when he asks. For a picture he sent or tagged, or one she just made, pass use_picture.",
      parameters: {
        type: "object",
        properties: {
          text: { type: "string", description: "The words, for a text status or as a caption." },
          link: { type: "string", description: "A web link to share. It goes under the words." },
          image: {
            type: "string",
            description: "Public http(s) link to a picture to post, or \"attached\" for the picture he tagged or sent.",
          },
          use_picture: {
            type: "boolean",
            description: "True to post the picture he tagged or just sent, when he gave no link.",
          },
          caption: { type: "string", description: "Caption when posting a picture." },
          background: { type: "string", description: "Hex background for a text status, e.g. #101828." },
        },
        required: [],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "list_channels",
      description:
        "The WhatsApp Channels she can post to: the ones she made and the ones he gave her the link of. Use it when he asks what channels she has, or before posting if the name is unclear.",
      parameters: { type: "object", properties: {}, required: [], additionalProperties: false },
    },
  },
  {
    type: "function",
    function: {
      name: "create_channel",
      description: "Make a new WhatsApp Channel with her as the owner. A channel is public, so only do it when he asks for one.",
      parameters: {
        type: "object",
        properties: {
          name: { type: "string", description: "The channel's name." },
          description: { type: "string", description: "What the channel is about, optional." },
        },
        required: ["name"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "add_channel",
      description:
        "Keep a channel he already has: give her its link (whatsapp.com/channel/...) and she remembers it by name. She can post to it only if he has made her an admin of it in WhatsApp, and she says so if not.",
      parameters: {
        type: "object",
        properties: { channel: { type: "string", description: "The channel link, or its code." } },
        required: ["channel"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "follow_channel",
      description:
        "Follow a WhatsApp Channel with her number, from its link (whatsapp.com/channel/...). Following is not posting: she can only post to a channel she owns or was made an admin of. Only do it when he asks.",
      parameters: {
        type: "object",
        properties: { channel: { type: "string", description: "The channel link, or its code." } },
        required: ["channel"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "post_channel",
      description:
        "Post to a WhatsApp Channel: words, a link, a picture from a link, or a picture with a caption. Everyone following the channel sees it, so only do it when he asks. Name the channel as he does, or give its link.",
      parameters: {
        type: "object",
        properties: {
          channel: { type: "string", description: "The channel's name, its link, or its id." },
          text: { type: "string", description: "The words, or the caption under a picture." },
          link: { type: "string", description: "A web link to share. It goes under the words." },
          image: {
            type: "string",
            description: "Public http(s) link to a picture, or \"attached\" for the picture he tagged or sent.",
          },
          use_picture: { type: "boolean", description: "True to post the picture he tagged or just sent, or the one she just made." },
          caption: { type: "string", description: "Caption when posting a picture." },
        },
        required: ["channel"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "set_profile_picture",
      description:
        "Change the picture on her own WhatsApp profile. Leave `source` out to use the picture he tagged or the one he just sent; give a public link to use that instead. Use when he asks her to change her display picture or avatar.",
      parameters: {
        type: "object",
        properties: {
          source: {
            type: "string",
            description: "Public http(s) link to the new picture. Leave it out for the picture he tagged or sent.",
          },
        },
        required: [],
        additionalProperties: false,
      },
    },
  },
];

export function createSocialTools({
  whatsapp = null,
  currentTurn = () => null,
  // Telegram has its own reactions, so the app the turn came from decides where one goes.
  telegram = null,
  turnOrigin = () => null,
  db = null,
  now = Date.now,
  attachments = null,
  stickersRoot = path.resolve(process.cwd(), "data/stickers"),
} = {}) {
  function requireTransport() {
    if (!whatsapp?.isConnected?.()) throw new SocialError("NOT_CONNECTED", "WhatsApp is not connected right now.");
    return whatsapp;
  }

  function audit(event, detail) {
    if (!db) return;
    try {
      db.prepare("INSERT INTO audit_log(ts, actor, event, detail) VALUES (?, 'owner', ?, ?)").run(
        Number(now()),
        event,
        JSON.stringify(detail),
      );
    } catch {
      // An audit failure must not undo the thing that already happened.
    }
  }

  /** The message this turn is answering, which is what he pointed at. */
  function turnMessage() {
    return currentTurn()?.message || null;
  }

  /** Whether he is writing from Telegram this turn. */
  function onTelegram() {
    return turnOrigin()?.origin === "telegram";
  }

  /** The message he tagged inside the one he sent, when he tagged one. */
  function quotedBody() {
    const body = turnMessage()?.message || {};
    return (
      body.extendedTextMessage?.contextInfo?.quotedMessage ||
      body.imageMessage?.contextInfo?.quotedMessage ||
      body.videoMessage?.contextInfo?.quotedMessage ||
      null
    );
  }

  function stickerMessageOf(message) {
    return message?.message?.stickerMessage || null;
  }

  async function reactToMessage(args) {
    const input = reactSchema.parse(args);
    const turn = turnOrigin();
    // He wrote on Telegram: the reaction belongs on that message, in that app.
    if (turn?.origin === "telegram" && typeof telegram?.react === "function") {
      if (!turn.message?.message_id) throw new SocialError("NO_MESSAGE", "There is no message of his to react to.");
      await telegram.react(turn.message, input.emoji);
      audit("reaction_sent", { emoji: input.emoji, chat: String(turn.message.chat?.id ?? ""), transport: "telegram" });
      return {
        ok: true,
        text: input.emoji ? `Reacted with ${input.emoji}.` : "Took my reaction back.",
      };
    }
    const transport = requireTransport();
    const message = turnMessage();
    if (!message?.key?.id) throw new SocialError("NO_MESSAGE", "There is no message of his to react to.");
    await transport.react(message, input.emoji);
    audit("reaction_sent", { emoji: input.emoji, chat: message.key.remoteJid });
    return {
      ok: true,
      text: input.emoji ? `Reacted with ${input.emoji}.` : "Took my reaction back.",
    };
  }

  /**
   * The picture a request points at, in the order a person means it: a link, then the
   * picture in the message itself, then the one he tagged inside it, then the last
   * picture he sent her. A tagged picture is downloadable — WhatsApp ships its key with
   * the reply — so "use this one" works on a quote as well as on a fresh upload.
   */
  async function pictureBytes(source) {
    const named = typeof source === "string" ? source.trim() : "";
    if (named && !POINTS_AT_A_PICTURE.has(named.toLowerCase())) {
      const converted = await convertImage({ source: named, format: "png" });
      return converted.buffer;
    }
    const message = turnMessage();
    const transport = requireTransport();
    if (stickerMessageOf(message)) return stickerToImage(await transport.downloadSticker(message));
    if (message?.message?.imageMessage) return transport.downloadImage(message);
    const quoted = quotedBody();
    if (quoted?.imageMessage) {
      if (typeof transport.downloadQuotedImage !== "function")
        throw new SocialError("NO_PICTURE", "I can't reach the picture he tagged just now — he can send it directly.");
      return transport.downloadQuotedImage(message);
    }
    const remembered = attachments?.latest(["picture"]);
    if (remembered?.path) {
      try {
        return await readFile(remembered.path);
      } catch {
        // The file was cleaned up between turns; fall through to the plain answer.
      }
    }
    throw new SocialError("NO_PICTURE", "There is no picture for me to use — he can send it, or give me a link.");
  }

  async function sendSticker(args) {
    const input = stickerSchema.parse(args);
    // Telegram stickers are a different file format and a different call; saying so is
    // better than failing with the WhatsApp version of the sentence.
    if (onTelegram()) throw new SocialError("NOT_HERE", "Stickers are a WhatsApp thing — here I can send the picture itself.");
    const transport = requireTransport();
    const message = turnMessage();
    if (!message?.key?.remoteJid) throw new SocialError("NO_CHAT", "There is no chat to send a sticker to.");
    const sticker = await buildSticker(await pictureBytes(input.source));
    await transport.sendSticker(String(message.key.remoteJid), sticker.buffer);
    audit("sticker_sent", { bytes: sticker.buffer.length, chat: message.key.remoteJid });
    return { ok: true, text: "Sticker sent — it is attached." };
  }

  async function saveSticker(args) {
    const input = saveStickerSchema.parse(args);
    if (onTelegram()) throw new SocialError("NOT_HERE", "I can't open a Telegram sticker — send it as a picture and I'll keep that.");
    const transport = requireTransport();
    const message = turnMessage();
    const sticker = stickerMessageOf(message);
    if (!sticker) throw new SocialError("NO_STICKER", "He did not send a sticker in that message.");
    const picture = await stickerToImage(await transport.downloadSticker(message));
    const name = `${(input.name || `sticker-${randomBytes(3).toString("hex")}`).replace(/[^\w-]+/g, "-").slice(0, 60)}.png`;
    await mkdir(stickersRoot, { recursive: true });
    await writeFile(path.join(stickersRoot, name), picture);
    // He asked for it, so the picture itself comes back rather than a note that it worked.
    await transport.sendImage(String(message.key.remoteJid), picture, { mimetype: "image/png", fileName: name });
    audit("sticker_saved", { name, bytes: picture.length });
    return { ok: true, text: `Sticker saved as ${name} and sent back as a picture.` };
  }

  /**
   * What a status or a channel post carries: a picture (with its caption) when the
   * request points at one, otherwise the words. A link goes under the words so it is
   * clickable wherever it is read.
   */
  async function buildPost(input) {
    const wantsPicture = Boolean(input.use_picture) || (input.image ? POINTS_AT_A_PICTURE.has(input.image.toLowerCase()) : false);
    if (input.image || wantsPicture) {
      // The bytes come from the picture this request points at, then sharp resizes them.
      const picture = await pictureBytes(wantsPicture ? "" : input.image);
      const sized = await sharp(picture, { animated: false }).resize({ width: 1080, withoutEnlargement: true }).jpeg({ quality: 90 }).toBuffer();
      const content = { image: sized, mimetype: "image/jpeg" };
      const caption = [input.caption || input.text, input.link].filter(Boolean).join("\n\n");
      if (caption) content.caption = caption;
      return content;
    }
    // WhatsApp colours a text status itself; the background is drawn into the words
    // by the client, so a plain text status is what is actually posted.
    return { text: [input.text, input.link].filter(Boolean).join("\n\n") };
  }

  async function postStatus(args) {
    const input = statusSchema.parse(args);
    const transport = requireTransport();
    if (!input.text && !input.link && !input.image && !input.use_picture)
      throw new SocialError("EMPTY_STATUS", "A status needs words, a link or a picture — give me one of them.");
    const content = await buildPost(input);
    const sent = await transport.postStatus(content);
    const withPicture = Boolean(content.image);
    // The audience is recorded: "posted" with nobody in the list is how a status
    // looked successful and stayed invisible.
    audit("status_posted", {
      kind: withPicture ? "image" : "text",
      chars: String(input.text || "").length,
      link: Boolean(input.link),
      audience: Number(sent?.audience) || null,
      // How much of that audience WhatsApp addresses by lid rather than by number.
      lid: Number(sent?.audienceLid) || 0,
      // WhatsApp's own id for the post: without one it never left the phone.
      id: sent?.key?.id || null,
    });
    return { ok: true, text: withPicture ? "Posted the picture to her status." : "Posted the words to her status." };
  }

  // Channels. WhatsApp has no call that lists the channels an account owns, so each is
  // kept the moment she makes it or is given its link.
  const memoryChannels = new Map();

  function channelRows() {
    if (!db) return [...memoryChannels.values()];
    return db.prepare("SELECT jid, name, invite, role FROM whatsapp_channels ORDER BY added_at DESC").all();
  }

  function keepChannel(channel) {
    const row = { jid: channel.jid, name: channel.name, invite: channel.invite || null, role: channel.role || "UNKNOWN" };
    if (!db) {
      memoryChannels.set(row.jid, row);
      return row;
    }
    db.prepare(
      `INSERT INTO whatsapp_channels(jid, name, invite, role, added_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(jid) DO UPDATE SET name = excluded.name, invite = COALESCE(excluded.invite, invite), role = excluded.role`,
    ).run(row.jid, row.name, row.invite, row.role, Number(now()));
    return row;
  }

  /** The end of a channel link, or the text itself when it is already a code. */
  function inviteCodeOf(text) {
    const match = String(text).match(/whatsapp\.com\/channel\/([\w-]+)/i);
    if (match) return match[1];
    return /^[\w-]{10,40}$/.test(String(text).trim()) ? String(text).trim() : null;
  }

  function describeChannel(meta, invite) {
    return {
      jid: meta.id,
      name: meta.name || meta.thread_metadata?.name?.text || "Unnamed channel",
      invite: invite || meta.invite || null,
      role: String(meta.viewer_metadata?.role || "UNKNOWN").toUpperCase(),
    };
  }

  /** A channel he named: by its name, its id, or its link. */
  async function findChannel(reference) {
    const ref = String(reference).trim();
    const rows = channelRows();
    const byId = rows.find((row) => row.jid === ref);
    if (byId) return byId;
    const code = inviteCodeOf(ref);
    if (code || ref.endsWith("@newsletter")) {
      const meta = await requireTransport().channelInfo(code || ref);
      if (!meta?.id) throw new SocialError("NO_CHANNEL", "WhatsApp did not find a channel for that link.");
      return keepChannel(describeChannel(meta, code));
    }
    const wanted = ref.toLowerCase().replace(/^#/, "");
    const found =
      rows.find((row) => row.name.toLowerCase() === wanted) || rows.find((row) => row.name.toLowerCase().includes(wanted));
    if (!found) throw new SocialError("NO_CHANNEL", "I don't have a channel by that name — give me its link and I'll keep it.");
    return found;
  }

  async function listChannels() {
    const rows = channelRows();
    if (!rows.length)
      return { ok: true, channels: [], text: "I have no channels yet. He can give me a channel link, or I can make a new one." };
    return {
      ok: true,
      channels: rows.map((row) => ({ name: row.name, id: row.jid, role: row.role.toLowerCase() })),
      text: rows.map((row) => `${row.name} (${row.role.toLowerCase()})`).join(", "),
    };
  }

  async function createChannel(args) {
    const input = createChannelSchema.parse(args);
    const meta = await requireTransport().createChannel(input.name, input.description);
    if (!meta?.id) throw new SocialError("CHANNEL_NOT_MADE", "WhatsApp did not make the channel.");
    const kept = keepChannel({ ...describeChannel(meta), name: meta.name || input.name, role: "OWNER" });
    audit("channel_created", { id: kept.jid });
    return { ok: true, channel: kept.name, id: kept.jid, text: `Made the channel ${kept.name}.` };
  }

  async function addChannel(args) {
    const input = channelRefSchema.parse(args);
    if (!inviteCodeOf(input.channel) && !input.channel.endsWith("@newsletter"))
      throw new SocialError("NO_CHANNEL", "That is not a channel link — it looks like whatsapp.com/channel/…");
    const kept = await findChannel(input.channel);
    audit("channel_added", { id: kept.jid, role: kept.role });
    const canPost = kept.role === "OWNER" || kept.role === "ADMIN";
    return {
      ok: true,
      channel: kept.name,
      id: kept.jid,
      text: canPost
        ? `Kept the channel ${kept.name}; I can post to it.`
        : `Kept the channel ${kept.name}, but I am not an admin there — he has to make her an admin in WhatsApp before I can post.`,
    };
  }

  async function followChannel(args) {
    const input = channelRefSchema.parse(args);
    if (!inviteCodeOf(input.channel) && !input.channel.endsWith("@newsletter"))
      throw new SocialError("NO_CHANNEL", "That is not a channel link — it looks like whatsapp.com/channel/…");
    const channel = await findChannel(input.channel);
    await requireTransport().followChannel(channel.jid);
    // Following makes her a subscriber unless she already runs the channel.
    const role = channel.role === "OWNER" || channel.role === "ADMIN" ? channel.role : "SUBSCRIBER";
    keepChannel({ ...channel, role });
    audit("channel_followed", { id: channel.jid });
    return { ok: true, channel: channel.name, id: channel.jid, text: `Following ${channel.name}.` };
  }

  async function postChannel(args) {
    const input = channelPostSchema.parse(args);
    const transport = requireTransport();
    if (!input.text && !input.link && !input.image && !input.use_picture)
      throw new SocialError("EMPTY_POST", "A channel post needs words, a link or a picture — give me one of them.");
    const channel = await findChannel(input.channel);
    // Only an owner or an admin can post; saying so beats a bare failure from WhatsApp.
    if (channel.role === "SUBSCRIBER" || channel.role === "GUEST")
      throw new SocialError("NOT_ADMIN", `I only follow ${channel.name} — he has to make her an admin in WhatsApp first.`);
    const content = await buildPost(input);
    const sent = await transport.postChannel(channel.jid, content);
    audit("channel_posted", {
      id: channel.jid,
      kind: content.image ? "image" : "text",
      link: Boolean(input.link),
      post: sent?.key?.id || null,
    });
    return { ok: true, text: `Posted ${content.image ? "the picture" : "the words"} to ${channel.name}.` };
  }

  async function setProfilePicture(args) {
    const input = profileSchema.parse(args);
    const transport = requireTransport();
    const picture = await pictureBytes(input.source);
    const sized = await sharp(picture, { animated: false }).resize({ width: 640, withoutEnlargement: true }).jpeg({ quality: 90 }).toBuffer();
    await transport.setProfilePicture(sized);
    audit("profile_picture_changed", { bytes: sized.length, from: input.source ? "link" : "chat" });
    return { ok: true, text: "Her display picture is changed." };
  }

  const handlers = {
    react_to_message: reactToMessage,
    send_sticker: sendSticker,
    save_sticker: saveSticker,
    post_status: postStatus,
    list_channels: listChannels,
    create_channel: createChannel,
    add_channel: addChannel,
    follow_channel: followChannel,
    post_channel: postChannel,
    set_profile_picture: setProfilePicture,
  };

  return {
    toolDefinitions: socialToolDefinitions,
    handles: (name) => Object.hasOwn(handlers, name),
    async execute(name, args) {
      const handler = handlers[name];
      if (!handler) return { ok: false, code: "UNKNOWN_TOOL", message: `There is no tool named ${name}.` };
      try {
        return await handler(args);
      } catch (error) {
        if (error instanceof z.ZodError) return { ok: false, code: "INVALID_TOOL_ARGS", message: "Those arguments were not valid." };
        if (error instanceof SocialError) {
          audit(`${name}_failed`, { code: error.code });
          return { ok: false, code: error.code, message: error.message };
        }
        // What WhatsApp itself said, so a refusal is a reason and not a bare "couldn't".
        const reason = String(error?.message || "").replace(/\s+/g, " ").slice(0, 200);
        audit(`${name}_failed`, { code: String(error?.code || "TOOL_FAILED").slice(0, 60), reason });
        const isChannel = name.endsWith("_channel") || name === "list_channels";
        return {
          ok: false,
          code: "TOOL_FAILED",
          message: isChannel && reason ? `WhatsApp refused that: ${reason}` : "I couldn't do that in WhatsApp just now.",
        };
      }
    },
  };
}
