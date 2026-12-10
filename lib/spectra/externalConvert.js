import { spawn } from "node:child_process";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import JSZip from "jszip";
import { ConvertError, extensionOf } from "./mediaConvert.js";

/**
 * Conversions that lean on a program installed beside her: pdftoppm (PDF pages to pictures), tesseract
 * (reading text out of a picture), LibreOffice (an office file to a PDF that keeps its layout) and
 * yt-dlp (fetching a public video or audio link). `run` is injectable so tests never need them. When a
 * program is missing she says which one, instead of failing in a way that looks like a bad file.
 */

const MAX_BYTES = 50 * 1024 * 1024;
const TIMEOUT_MS = 4 * 60_000;
const MAX_PDF_PAGES = 20;
const MAX_OCR_PAGES = 10;

const PROGRAM_NAMES = { pdftoppm: "pdftoppm (poppler-utils)", tesseract: "tesseract-ocr", soffice: "LibreOffice", "yt-dlp": "yt-dlp" };
const OFFICE_TYPES = new Set(["docx", "doc", "pptx", "ppt", "xlsx", "xls", "odt", "odp", "ods", "rtf"]);
const PICTURE_TYPES = new Set(["png", "jpg", "jpeg", "webp", "tif", "tiff", "bmp"]);

export async function runProgram(command, args, { cwd, env, timeoutMs = TIMEOUT_MS } = {}) {
  await new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, env: { ...process.env, ...env }, stdio: "ignore" });
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(Object.assign(new Error(`${command} timed out`), { code: "ETIMEDOUT" }));
    }, timeoutMs);
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      code === 0 ? resolve() : reject(Object.assign(new Error(`${command} exited with code ${code}`), { code: "EEXIT" }));
    });
  });
}

/** Run one program, turning "not installed" and "failed" into answers she can say. */
async function step(run, command, args, options, failure) {
  try {
    await run(command, args, options);
  } catch (error) {
    if (error?.code === "ENOENT")
      throw new ConvertError("PROGRAM_MISSING", `${PROGRAM_NAMES[command] ?? command} is not installed on the machine I run on, so I can't do this yet.`);
    if (error?.code === "ETIMEDOUT") throw new ConvertError("TOO_SLOW", "That took too long, so I stopped it.");
    throw new ConvertError("CONVERSION_FAILED", failure);
  }
}

async function inTempDir(work) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "spectra-ext-"));
  try {
    return await work(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const guard = (buffer) => {
  if (!buffer?.length) throw new ConvertError("EMPTY_FILE", "That file is empty.");
  if (buffer.length > MAX_BYTES) throw new ConvertError("TOO_LARGE", "That file is too big for me to convert.");
};

const baseName = (name) => String(name || "file").replace(/\.[a-z0-9]+$/i, "") || "file";

/** The first pages of a PDF as pictures, in one zip. */
export async function pdfToImages({ buffer, name, run = runProgram, maxPages = MAX_PDF_PAGES }) {
  guard(buffer);
  if (extensionOf(name) !== "pdf") throw new ConvertError("UNSUPPORTED", "That is not a PDF.");
  return inTempDir(async (dir) => {
    await writeFile(path.join(dir, "in.pdf"), buffer);
    await step(run, "pdftoppm", ["-png", "-r", "110", "-l", String(maxPages), path.join(dir, "in.pdf"), path.join(dir, "page")], { cwd: dir }, "That PDF could not be turned into pictures; it may be damaged or locked.");
    const pages = (await readdir(dir)).filter((file) => /^page-\d+\.png$/.test(file)).sort();
    if (!pages.length) throw new ConvertError("CONVERSION_FAILED", "That PDF gave no pages.");
    const zip = new JSZip();
    for (const [index, file] of pages.entries()) zip.file(`${baseName(name)}-page-${index + 1}.png`, await readFile(path.join(dir, file)));
    return {
      buffer: await zip.generateAsync({ type: "nodebuffer", compression: "STORE" }),
      format: "zip",
      fileName: `${baseName(name)}-pages.zip`,
      pages: pages.length,
      report: `Kept: each page as a picture (${pages.length}, at most ${maxPages}). Not carried over: selectable text, links and anything past page ${maxPages}.`,
    };
  });
}

const LANGUAGE = /^[a-z]{3}(\+[a-z]{3}){0,2}$/;

/** Read the words in a picture (or a scanned PDF) into text, or into a PDF with a hidden text layer. */
export async function ocr({ buffer, name, to = "txt", language = "eng", run = runProgram }) {
  guard(buffer);
  if (!LANGUAGE.test(language)) throw new ConvertError("BAD_LANGUAGE", "I can only read with a language code like eng or eng+fra.");
  const from = extensionOf(name);
  const isPdf = from === "pdf";
  if (!isPdf && !PICTURE_TYPES.has(from)) throw new ConvertError("UNSUPPORTED", "I can read the words in a picture (png, jpeg, webp, tiff) or a scanned PDF.");
  if (to !== "txt" && to !== "pdf") throw new ConvertError("UNSUPPORTED", "I can write what I read as text or as a searchable PDF.");
  if (isPdf && to === "pdf") throw new ConvertError("UNSUPPORTED", "A searchable PDF can be made from a picture, not from a PDF. Ask for text instead.");
  return inTempDir(async (dir) => {
    const fail = "I couldn't read any words from that; it may be too blurry or not contain text.";
    const reading = async (input, out) => step(run, "tesseract", [input, out, "-l", language, ...(to === "pdf" ? ["pdf"] : [])], { cwd: dir }, fail);
    if (!isPdf) {
      const input = path.join(dir, `in.${from}`);
      await writeFile(input, buffer);
      await reading(input, path.join(dir, "out"));
    } else {
      await writeFile(path.join(dir, "in.pdf"), buffer);
      await step(run, "pdftoppm", ["-png", "-r", "200", "-l", String(MAX_OCR_PAGES), path.join(dir, "in.pdf"), path.join(dir, "page")], { cwd: dir }, "That PDF could not be opened.");
      const pages = (await readdir(dir)).filter((file) => /^page-\d+\.png$/.test(file)).sort();
      if (!pages.length) throw new ConvertError("CONVERSION_FAILED", "That PDF gave no pages.");
      for (const [index, file] of pages.entries()) await reading(path.join(dir, file), path.join(dir, `text-${String(index).padStart(3, "0")}`));
    }
    const note = "Accuracy depends on the picture: check names, numbers and anything important against the original.";
    if (to === "pdf") {
      const out = await readFile(path.join(dir, "out.pdf"));
      return { buffer: out, format: "pdf", fileName: `${baseName(name)}-searchable.pdf`, report: `Kept: the picture, with the words I read laid under it so they can be searched and copied. ${note}` };
    }
    const parts = isPdf
      ? await Promise.all((await readdir(dir)).filter((file) => /^text-\d+\.txt$/.test(file)).sort().map((file) => readFile(path.join(dir, file), "utf8")))
      : [await readFile(path.join(dir, "out.txt"), "utf8")];
    const text = parts.map((part) => part.trim()).filter(Boolean).join("\n\n");
    if (!text) throw new ConvertError("NO_TEXT", "I couldn't find any words in that.");
    return { buffer: Buffer.from(`${text}\n`, "utf8"), format: "txt", fileName: `${baseName(name)}.txt`, report: `Kept: the words, page by page${isPdf ? ` (the first ${MAX_OCR_PAGES} pages at most)` : ""}. Not carried over: layout, pictures and fonts. ${note}` };
  });
}

/** An office file to a PDF that keeps its layout, through LibreOffice. */
export async function officeToPdf({ buffer, name, run = runProgram }) {
  guard(buffer);
  const from = extensionOf(name);
  if (!OFFICE_TYPES.has(from)) throw new ConvertError("UNSUPPORTED", "I can turn Word, PowerPoint, Excel and OpenDocument files into a PDF that keeps their layout.");
  return inTempDir(async (dir) => {
    const input = path.join(dir, `in.${from}`);
    await writeFile(input, buffer);
    // A private home folder, so a second conversion never waits on another one's profile lock.
    await step(run, "soffice", ["--headless", "--norestore", "--convert-to", "pdf", "--outdir", dir, input], { cwd: dir, env: { HOME: dir } }, "That file could not be turned into a PDF; it may be damaged or password protected.");
    const out = await readFile(path.join(dir, "in.pdf")).catch(() => null);
    if (!out?.length) throw new ConvertError("CONVERSION_FAILED", "That file gave no PDF.");
    return { buffer: out, format: "pdf", fileName: `${baseName(name)}.pdf`, report: "Kept: the pages as the office program lays them out, with pictures, columns and fonts that are installed here. Fonts that are not installed here are swapped for a close one." };
  });
}

const PRIVATE_HOST = /^(localhost|.*\.localhost|.*\.local|.*\.internal|.*\.ts\.net)$/i;

/** True for a link that points at this machine or a private network, which she never fetches for a link request. */
export function isPrivateHost(hostname) {
  const host = String(hostname).replace(/^\[|\]$/g, "").toLowerCase();
  if (PRIVATE_HOST.test(host) || host === "::1" || host.startsWith("fc") || host.startsWith("fd") || host.startsWith("fe80")) return true;
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(host);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
}

/** Fetch a public video or audio link with yt-dlp, as the video or just its sound. */
export async function downloadLink({ url, audioOnly = false, run = runProgram }) {
  let link;
  try {
    link = new URL(String(url));
  } catch {
    throw new ConvertError("BAD_LINK", "That is not a link I can open.");
  }
  if (!["http:", "https:"].includes(link.protocol)) throw new ConvertError("BAD_LINK", "Only http and https links work.");
  if (isPrivateHost(link.hostname)) throw new ConvertError("BAD_LINK", "I only fetch public links, not addresses inside a private network.");
  return inTempDir(async (dir) => {
    const args = ["--no-playlist", "--no-progress", "--max-filesize", "50M", "-o", path.join(dir, "download.%(ext)s"), ...(audioOnly ? ["-x", "--audio-format", "mp3"] : []), link.href];
    await step(run, "yt-dlp", args, { cwd: dir }, "I couldn't download that. The link may be private, removed or not a video.");
    const files = (await readdir(dir)).filter((file) => file.startsWith("download."));
    if (files.length !== 1) throw new ConvertError("CONVERSION_FAILED", "That link gave no single file.");
    const out = await readFile(path.join(dir, files[0]));
    if (!out.length) throw new ConvertError("CONVERSION_FAILED", "That link gave an empty file.");
    if (out.length > MAX_BYTES) throw new ConvertError("TOO_LARGE", "That download is too big for me to keep.");
    const ext = extensionOf(files[0]) ?? "mp4";
    return { buffer: out, format: ext, fileName: `download.${ext}`, report: `Kept: ${audioOnly ? "the sound only, as mp3" : "the video as the site serves it"}. Only content you are allowed to keep should be fetched this way.` };
  });
}
