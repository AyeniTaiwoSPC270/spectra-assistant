import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

/**
 * Turn whatever the voice provider produced into a WhatsApp voice note.
 *
 * WhatsApp renders a voice-note bubble only for ogg/opus. Groq returns wav and the
 * OpenRouter stand-in returns mp3, so the file is converted with ffmpeg. Missing or
 * failing ffmpeg is not fatal: the caller sends the audio as a plain file and says
 * so in the audit log, which is better than a bubble that will not play.
 */

const execFileAsync = promisify(execFile);

export class VoiceFormatError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "VoiceFormatError";
    this.code = code;
  }
}

export function voiceConvertArgs(inputPath, outputPath) {
  return [
    "-y",
    "-hide_banner",
    "-loglevel",
    "error",
    "-i",
    inputPath,
    "-vn",
    "-c:a",
    "libopus",
    "-b:a",
    "32k",
    "-vbr",
    "on",
    "-application",
    "voip",
    outputPath,
  ];
}

/**
 * Returns { path, cleanup } for an ogg/opus copy, or null when conversion is not
 * possible on this host. Never throws: a caller in a reply path must not lose the
 * text answer because a converter is missing.
 */
export async function toVoiceNote(inputPath, { ffmpegPath, run = execFileAsync, timeoutMs = 30_000 } = {}) {
  if (typeof inputPath !== "string" || !inputPath) return null;
  const binary = ffmpegPath || process.env.FFMPEG_PATH || "/usr/bin/ffmpeg";
  let dir;
  try {
    dir = await mkdtemp(path.join(os.tmpdir(), "spectra-voice-"));
    const outputPath = path.join(dir, "voice.ogg");
    await run(binary, voiceConvertArgs(inputPath, outputPath), { timeout: timeoutMs });
    return {
      path: outputPath,
      cleanup: async () => {
        await rm(dir, { recursive: true, force: true }).catch(() => {});
      },
    };
  } catch (error) {
    if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {});
    if (error?.code === "ENOENT" || error?.code === "EACCES") return null;
    return null;
  }
}
