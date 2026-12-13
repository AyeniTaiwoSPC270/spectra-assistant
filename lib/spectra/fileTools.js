import { z } from "zod";
import { runHandler } from "./invalidArgs.js";

/**
 * What she has made or been sent, and sending any of it to him again whenever he asks.
 *
 * Everything lives in the Library (the same list the app shows). These tools only read that list and
 * name one file to deliver; the file goes to him alone, on the app he is writing from, and is never
 * rewritten on the way.
 */

const KINDS = ["image", "document", "audio", "other"];
const listSchema = z
  .object({
    kind: z.enum(KINDS).optional(),
    query: z.string().trim().min(1).max(80).optional(),
    source: z.enum(["made", "sent"]).optional(),
    limit: z.number().int().min(1).max(20).optional(),
  })
  .strict();
const sendSchema = z
  .object({
    id: z.number().int().min(1).optional(),
    name: z.string().trim().min(1).max(120).optional(),
    kind: z.enum(KINDS).optional(),
    latest: z.boolean().optional(),
  })
  .strict();

const fn = (name, description, properties = {}, required = []) => ({
  type: "function",
  function: { name, description, parameters: { type: "object", properties, required, additionalProperties: false } },
});

const definitions = [
  fn(
    "my_files",
    "List the files I made for him (pictures, documents, slides, PDFs, music) and the ones he sent me, newest first, with an id for each. Use it when he asks what I have made, or before sending one. Never say I cannot find or send a file without looking here first.",
    {
      kind: { type: "string", enum: KINDS },
      query: { type: "string" },
      source: { type: "string", enum: ["made", "sent"] },
      limit: { type: "number" },
    },
  ),
  fn(
    "send_file",
    "Send him a file I made earlier or one he sent me, as the file itself, in the chat he is writing from. Name it by its id from my_files, or by part of its name, or ask for the latest picture or document with latest true and a kind. Say which file was sent.",
    { id: { type: "number" }, name: { type: "string" }, kind: { type: "string", enum: KINDS }, latest: { type: "boolean" } },
  ),
];

const matches = (item, query) => {
  const needle = query.toLowerCase();
  return `${item.name} ${item.summary || ""}`.toLowerCase().includes(needle);
};

const KIND_GROUP = { image: ["image"], document: ["document", "sheet", "deck"], audio: ["audio"], other: ["file", "other"] };

export function createFileTools({ library, now = Date.now }) {
  const pool = () => library.list({ limit: 100 }).items;
  const inKind = (item, kind) => !kind || KIND_GROUP[kind].includes(item.kind);
  const describe = (item) => ({
    id: item.id,
    name: item.name,
    kind: item.kind,
    sizeKb: Math.max(1, Math.round(item.size / 1024)),
    made: item.source === "made",
    from: item.channel,
    about: item.summary ? String(item.summary).slice(0, 100) : undefined,
    createdAt: item.createdAt,
  });

  const handlers = {
    my_files(args) {
      const input = listSchema.parse(args || {});
      const items = pool()
        .filter((item) => inKind(item, input.kind))
        .filter((item) => !input.source || (input.source === "made") === (item.source === "made"))
        .filter((item) => !input.query || matches(item, input.query));
      const shown = items.slice(0, input.limit || 10);
      return {
        ok: true,
        total: items.length,
        files: shown.map(describe),
        text: shown.length
          ? `${shown.length} of ${items.length} file${items.length === 1 ? "" : "s"}, newest first.`
          : "There are no files like that yet.",
      };
    },

    send_file(args) {
      const input = sendSchema.parse(args || {});
      if (!input.id && !input.name && !input.latest)
        return { ok: false, code: "NO_FILE_NAMED", message: "Say which file: an id from my_files, part of its name, or the latest picture or document." };
      let item = null;
      if (input.id) item = library.get(input.id);
      else {
        const candidates = pool().filter((entry) => inKind(entry, input.kind));
        item = input.name ? candidates.find((entry) => matches(entry, input.name)) : candidates[0];
      }
      if (!item) return { ok: false, code: "FILE_NOT_FOUND", message: "I could not find that file. my_files lists what I have." };
      return {
        ok: true,
        fileId: item.fileId,
        id: item.id,
        name: item.name,
        kind: item.kind,
        confirmation: `Sending ${item.name}.`,
        at: Number(now()),
      };
    },
  };

  return {
    toolDefinitions: definitions,
    handles: (name) => Object.hasOwn(handlers, name),
    execute: (name, args) => runHandler(handlers, name, args),
  };
}
