import { execFile } from "node:child_process";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { ytDlpBinary, downloadSettingsFor } from "../yt.js";
import { fetchPublic } from "./web.js";

/**
 * Send the owner a real audio file, not a link to one.
 *
 * Four kinds of link resolve to bytes: a direct audio URL, an archive.org
 * details page, a podcast feed, and a YouTube or SoundCloud page handled by
 * yt-dlp. The bytes are held here and never returned to the model — a tool
 * result carrying fifty megabytes of base64 would break the conversation.
 */

const execFileAsync = promisify(execFile);

const MAX_BYTES = 50 * 1024 * 1024;
const TIMEOUT_MS = 180_000;
const AUDIO_EXTENSION = /\.(mp3|m4a|m4b|aac|ogg|oga|opus|wav|flac|webm|mp4)$/i;
const AUDIO_TYPE = /^audio\/|application\/ogg|application\/x-flac|video\/mp4/i;
const FEED_TYPE = /rss|atom|xml/i;

export class AudioError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "AudioError";
    this.code = code;
  }
}

const audioSchema = z
  .object({
    url: z.string().trim().min(8).max(2000),
    title: z.string().trim().max(200).optional(),
    performer: z.string().trim().max(200).optional(),
  })
  .strict();

export const audioToolDefinitions = [
  {
    type: "function",
    function: {
      name: "send_audio",
      description:
        "Send him an actual audio file in the chat — a song, a podcast episode, a recording or a sound clip. Give the http(s) link: an audio file, an archive.org details page, or a podcast feed. YouTube and SoundCloud depend on my server being allowed to download them, which is often refused, so I never promise one before it has actually worked. He gets the file itself, so never paste the link as a substitute.",
      parameters: {
        type: "object",
        properties: {
          url: {
            type: "string",
            description: "The link to the audio, page, feed or video. Must start with http:// or https://.",
          },
          title: { type: "string", description: "Title to show on the file, if you know it." },
          performer: { type: "string", description: "Artist or speaker to show on the file, if you know it." },
        },
        required: ["url"],
        additionalProperties: false,
      },
    },
  },
];

const YOUTUBE_RE = /(?:^|\.)(?:youtube\.com|youtu\.be|music\.youtube\.com)$|soundcloud\.com$/i;
const ARCHIVE_DETAILS_RE = /^https?:\/\/archive\.org\/details\/([^/?#]+)/i;

function safeFileName(value, fallback = "audio.mp3") {
  const base = String(value || "")
    .replace(/[\\/:*?"<>|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 90);
  return base || fallback;
}

/** A feed's newest episode, read from its enclosure rather than from the page. */
export function newestEnclosure(xml) {
  const items = String(xml)
    .split(/<item[\s>]/i)
    .slice(1);
  if (!items.length) throw new AudioError("AUDIO_FEED_EMPTY", "That feed has no episodes in it.");
  const enclosure = items[0].match(/<enclosure[^>]*url=["']([^"']+)["'][^>]*>/i);
  if (!enclosure) throw new AudioError("AUDIO_FEED_NO_AUDIO", "That feed's newest item has no audio file.");
  const title = items[0].match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1];
  return {
    url: enclosure[1].replace(/&amp;/g, "&"),
    title: title ? title.replace(/<!\[CDATA\[|\]\]>/g, "").trim() : undefined,
  };
}

function extensionFor(mimetype, url) {
  const fromUrl = String(url || "").match(AUDIO_EXTENSION)?.[1];
  if (fromUrl) return fromUrl.toLowerCase();
  if (/mpeg|mp3/i.test(mimetype)) return "mp3";
  if (/mp4|m4a|aac/i.test(mimetype)) return "m4a";
  if (/ogg|opus/i.test(mimetype)) return "ogg";
  if (/wav/i.test(mimetype)) return "wav";
  if (/flac/i.test(mimetype)) return "flac";
  return "mp3";
}

export function createAudioSender({ fetchImpl = globalThis.fetch, execFileImpl = execFileAsync, now = Date.now, lookup = undefined } = {}) {
  const pending = new Map();
  let sequence = 0;
  let inFlight = false;

  async function fetchBytes(url, { timeoutMs = TIMEOUT_MS } = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      let response;
      let finalUrl = url;
      try {
        // A link from a feed or a model is checked hop by hop like any other: the file
        // comes back to him as audio, so an inside address would be read out to the chat.
        const fetched = await fetchPublic(url, {
          fetchImpl,
          ...(lookup ? { lookup } : {}),
          init: { signal: controller.signal, headers: { Accept: "audio/*,application/ogg,video/mp4;q=0.5,*/*;q=0.1" } },
        });
        response = fetched.response;
        finalUrl = fetched.url.toString();
      } catch (error) {
        if (error?.code === "URL_NOT_ALLOWED" || error?.code === "TOO_MANY_REDIRECTS" || error?.code === "HOST_NOT_FOUND")
          throw new AudioError("AUDIO_BAD_URL", "That link points somewhere I won't fetch from.");
        if (controller.signal.aborted || error?.name === "AbortError")
          throw new AudioError("AUDIO_SLOW", "That file took too long to download.");
        throw new AudioError("AUDIO_UNREACHABLE", "I couldn't reach that link.");
      }
      if (response.status === 404) throw new AudioError("AUDIO_NOT_FOUND", "That link went nowhere.");
      if (!response.ok) throw new AudioError("AUDIO_HTTP", `That link answered with HTTP ${response.status}.`);
      const declared = Number(response.headers?.get?.("content-length") || 0);
      if (declared > MAX_BYTES)
        throw new AudioError("AUDIO_TOO_LARGE", "That file is over 50 MB, which is more than I can send.");
      const buffer = Buffer.from(await response.arrayBuffer());
      if (!buffer.length) throw new AudioError("AUDIO_EMPTY", "That link returned an empty file.");
      if (buffer.length > MAX_BYTES)
        throw new AudioError("AUDIO_TOO_LARGE", "That file is over 50 MB, which is more than I can send.");
      return {
        buffer,
        mimetype: (response.headers?.get?.("content-type") || "").split(";")[0].trim().toLowerCase(),
        finalUrl,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  /** archive.org hands out a metadata document; the first playable file in it is the audio. */
  async function fromArchive(identifier) {
    let payload;
    try {
      const response = await fetchImpl(`https://archive.org/metadata/${encodeURIComponent(identifier)}`, {
        signal: AbortSignal.timeout(30_000),
      });
      if (!response.ok) throw new Error(String(response.status));
      payload = await response.json();
    } catch {
      throw new AudioError("AUDIO_ARCHIVE_FAILED", "Archive.org didn't answer for that item.");
    }
    const files = Array.isArray(payload?.files) ? payload.files : [];
    const playable = files.filter(
      (file) =>
        AUDIO_EXTENSION.test(
          `.${String(file?.name || "")
            .split(".")
            .pop()}`,
        ) && file?.name,
    );
    if (!playable.length) throw new AudioError("AUDIO_ARCHIVE_EMPTY", "That archive item has no audio file.");
    const preferred = playable.find((file) => /vbr mp3|mp3/i.test(String(file.format || ""))) || playable[0];
    return {
      url: `https://archive.org/download/${encodeURIComponent(identifier)}/${encodeURI(preferred.name)}`,
      title: payload?.metadata?.title ? String(payload.metadata.title) : undefined,
      performer: payload?.metadata?.creator ? String(payload.metadata.creator) : undefined,
    };
  }

  /** yt-dlp is the only honest way to get a real file out of YouTube or SoundCloud. */
  async function fromExtractor(url) {
    const dir = await mkdtemp(path.join(os.tmpdir(), "spectra-audio-"));
    try {
      try {
        await execFileImpl(
          ytDlpBinary,
          [
            ...downloadSettingsFor(url),
            "--no-playlist",
            "--no-warnings",
            "-x",
            "--audio-format",
            "mp3",
            "--audio-quality",
            "5",
            "--max-filesize",
            "50M",
            "-o",
            path.join(dir, "%(title).90s.%(ext)s"),
            url,
          ],
          { timeout: TIMEOUT_MS, maxBuffer: 1024 * 1024 * 8 },
        );
      } catch (error) {
        if (error?.code === "ENOENT")
          throw new AudioError(
            "AUDIO_EXTRACTOR_MISSING",
            "I can't pull audio off YouTube or SoundCloud yet — the downloader isn't installed on my server.",
          );
        throw new AudioError("AUDIO_EXTRACT_FAILED", "That video wouldn't give up its audio.");
      }
      const files = (await readdir(dir)).filter((name) => AUDIO_EXTENSION.test(name));
      if (!files.length) throw new AudioError("AUDIO_EXTRACT_EMPTY", "The download finished but produced no audio.");
      const file = files[0];
      const buffer = await readFile(path.join(dir, file));
      if (buffer.length > MAX_BYTES)
        throw new AudioError("AUDIO_TOO_LARGE", "That file is over 50 MB, which is more than I can send.");
      return {
        buffer,
        mimetype: "audio/mpeg",
        title: file.replace(AUDIO_EXTENSION, ""),
        fileName: `${safeFileName(file.replace(AUDIO_EXTENSION, ""))}.mp3`,
      };
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }

  async function resolve({ url, title, performer }) {
    const target = String(url || "").trim();
    if (!/^https?:\/\//i.test(target))
      throw new AudioError("AUDIO_BAD_URL", "That isn't a link I can fetch — it needs to start with http.");

    let host;
    try {
      host = new URL(target).hostname;
    } catch {
      throw new AudioError("AUDIO_BAD_URL", "That link isn't a real address.");
    }

    if (YOUTUBE_RE.test(host)) {
      const found = await fromExtractor(target);
      return { ...found, title: title || found.title, performer, source: "extractor" };
    }

    const archiveId = target.match(ARCHIVE_DETAILS_RE)?.[1];
    if (archiveId) {
      const found = await fromArchive(archiveId);
      const bytes = await fetchBytes(found.url);
      return {
        buffer: bytes.buffer,
        mimetype: bytes.mimetype.startsWith("audio/") ? bytes.mimetype : "audio/mpeg",
        title: title || found.title,
        performer: performer || found.performer,
        source: "archive",
      };
    }

    const first = await fetchBytes(target);
    const looksLikeFeed =
      FEED_TYPE.test(first.mimetype) ||
      /^\s*<\?xml|^\s*<rss|^\s*<feed/i.test(first.buffer.slice(0, 200).toString("utf8"));

    if (looksLikeFeed) {
      const episodeUrl = newestEnclosure(first.buffer.toString("utf8"));
      const bytes = await fetchBytes(episodeUrl.url);
      return {
        buffer: bytes.buffer,
        mimetype: bytes.mimetype.startsWith("audio/") ? bytes.mimetype : "audio/mpeg",
        title: title || episodeUrl.title,
        performer,
        source: "feed",
      };
    }

    // A page served from a URL ending in .mp3 is still a page, not a song.
    const isHtml = first.mimetype.includes("text/html");
    const playable =
      !isHtml && (AUDIO_TYPE.test(first.mimetype) || AUDIO_EXTENSION.test(new URL(first.finalUrl).pathname));
    if (!playable) {
      if (isHtml)
        throw new AudioError(
          "AUDIO_NOT_A_FILE",
          "That link is a web page, not the audio file itself. Give me the direct file, a podcast feed, or a YouTube or archive.org link.",
        );
      throw new AudioError("AUDIO_NOT_AUDIO", "That link isn't audio — it looks like something else.");
    }

    return {
      buffer: first.buffer,
      mimetype: first.mimetype.startsWith("audio/") ? first.mimetype : "audio/mpeg",
      title,
      performer,
      source: "direct",
      finalUrl: first.finalUrl,
    };
  }

  async function sendAudio(args) {
    const input = audioSchema.parse(args);
    if (inFlight)
      throw new AudioError("AUDIO_BUSY", "One at a time — I'm still sending the last one. Ask me again in a moment.");
    inFlight = true;
    try {
      const found = await resolve(input);
      const extension = extensionFor(found.mimetype, found.finalUrl || input.url);
      const fileName = `${safeFileName(found.title || input.title || "audio", "audio")}.${extension}`;
      const id = `audio-${now()}-${(sequence += 1)}`;
      pending.set(id, {
        buffer: found.buffer,
        mimetype: found.mimetype,
        fileName,
        title: found.title || input.title || null,
        performer: found.performer || input.performer || null,
      });
      while (pending.size > 4) pending.delete(pending.keys().next().value);
      return {
        ok: true,
        id,
        title: found.title || input.title || null,
        performer: found.performer || input.performer || null,
        bytes: found.buffer.length,
        source: found.source,
      };
    } finally {
      inFlight = false;
    }
  }

  return {
    toolDefinitions: audioToolDefinitions,
    handles: (name) => name === "send_audio",
    /** Hand over the bytes for a download, once. */
    take(id) {
      const entry = pending.get(id);
      if (!entry) return null;
      pending.delete(id);
      return entry;
    },
    async execute(name, args) {
      if (name !== "send_audio") return { ok: false, code: "UNKNOWN_TOOL", message: `There is no tool named ${name}.` };
      try {
        return await sendAudio(args);
      } catch (error) {
        if (error instanceof z.ZodError)
          return { ok: false, code: "INVALID_TOOL_ARGS", message: "Those arguments were not valid." };
        if (error instanceof AudioError) return { ok: false, code: error.code, message: error.message };
        return { ok: false, code: "AUDIO_FAILED", message: "That audio couldn't be fetched safely." };
      }
    },
  };
}
