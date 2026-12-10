import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ffmpegPlan, lossReport } from "./convertMatrix.js";

const DEFAULT_MAX_BYTES = 50 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 5 * 60_000;

export class ConvertError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "ConvertError";
    this.code = code;
  }
}

export function extensionOf(name) {
  return String(name || "").toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? null;
}

/** Run the real ffmpeg on a temporary copy of the file; the temp folder is always removed. */
export async function runFfmpeg({ buffer, args, inputExt, outputExt, timeoutMs = DEFAULT_TIMEOUT_MS }) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "spectra-media-"));
  try {
    const input = path.join(dir, `in.${inputExt}`);
    const output = path.join(dir, `out.${outputExt}`);
    await writeFile(input, buffer);
    await new Promise((resolve, reject) => {
      const child = spawn("ffmpeg", ["-y", "-i", input, ...args, output], { stdio: "ignore" });
      const timer = setTimeout(() => {
        child.kill("SIGKILL");
        reject(new Error("ffmpeg timed out"));
      }, timeoutMs);
      child.on("error", (error) => {
        clearTimeout(timer);
        reject(error);
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        code === 0 ? resolve() : reject(new Error(`ffmpeg exited with code ${code}`));
      });
    });
    return await readFile(output);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * Convert an audio or video file. `run` is injectable so tests never need ffmpeg. Every successful
 * conversion carries the matrix's loss report.
 */
export async function convertMedia({ buffer, name, to, run = runFfmpeg, maxBytes = DEFAULT_MAX_BYTES }) {
  if (!buffer?.length) throw new ConvertError("EMPTY_FILE", "That file is empty.");
  if (buffer.length > maxBytes) throw new ConvertError("TOO_LARGE", "That file is too big for me to convert.");
  const from = extensionOf(name);
  if (!from) throw new ConvertError("UNKNOWN_FORMAT", "I can't tell what format that file is; its name has no extension.");
  const plan = ffmpegPlan(from, to);
  if (!plan) throw new ConvertError("UNSUPPORTED", lossReport(from, to));
  let output;
  try {
    output = await run({ buffer, args: plan.args, inputExt: from, outputExt: plan.ext });
  } catch (error) {
    if (error?.code === "ENOENT") throw new ConvertError("FFMPEG_MISSING", "ffmpeg is not installed on the machine I run on, so I can't convert audio or video yet.");
    throw new ConvertError("CONVERSION_FAILED", "That file could not be converted; it may be damaged or in a format I can't read.");
  }
  const base = String(name).replace(/\.[a-z0-9]+$/i, "");
  return { buffer: output, format: plan.ext, fileName: `${base}.${plan.ext}`, report: lossReport(from, to) };
}
