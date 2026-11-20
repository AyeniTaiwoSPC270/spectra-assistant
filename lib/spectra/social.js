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
    image: z.string().trim().max(2000).optional(),
    // "Post this picture" with no link: the one he tagged or sent last.
    use_picture: z.boolean().optional(),
    caption: z.string().trim().max(700).optional(),
    background: z.string().trim().max(20).optional(),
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
        "Post to his own WhatsApp status for the day: words on a coloured background, a picture from a link, or a picture with a caption. Everyone who can see his status will see it, so only do it when he asks.",
      parameters: {
        type: "object",
        properties: {
          text: { type: "string", description: "The words, for a text status or as a caption." },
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

  async function postStatus(args) {
    const input = statusSchema.parse(args);
    const transport = requireTransport();
    if (!input.text && !input.image)
      throw new SocialError("EMPTY_STATUS", "A status needs words or a picture — give me one of them.");
    const wantsPicture = Boolean(input.use_picture) || (input.image ? POINTS_AT_A_PICTURE.has(input.image.toLowerCase()) : false);
    let content;
    if (input.image || wantsPicture) {
      // The bytes come from the picture this request points at, then sharp resizes them.
      const picture = await pictureBytes(wantsPicture ? "" : input.image);
      const sized = await sharp(picture, { animated: false }).resize({ width: 1080, withoutEnlargement: true }).jpeg({ quality: 90 }).toBuffer();
      content = { image: sized, mimetype: "image/jpeg" };
      const caption = input.caption || input.text;
      if (caption) content.caption = caption;
    } else {
      // WhatsApp colours a text status itself; the background is drawn into the words
      // by the client, so a plain text status is what is actually posted.
      content = { text: input.text };
    }
    const sent = await transport.postStatus(content);
    const withPicture = Boolean(content.image);
    // The audience is recorded: "posted" with nobody in the list is how a status
    // looked successful and stayed invisible.
    audit("status_posted", {
      kind: withPicture ? "image" : "text",
      chars: String(input.text || "").length,
      audience: Number(sent?.audience) || null,
      // How much of that audience WhatsApp addresses by lid rather than by number.
      lid: Number(sent?.audienceLid) || 0,
      // WhatsApp's own id for the post: without one it never left the phone.
      id: sent?.key?.id || null,
    });
    return { ok: true, text: withPicture ? "Posted his picture to his status." : "Posted his words to his status." };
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
        audit(`${name}_failed`, { code: String(error?.code || "TOOL_FAILED").slice(0, 60) });
        return { ok: false, code: "TOOL_FAILED", message: "I couldn't do that in WhatsApp just now." };
      }
    },
  };
}
