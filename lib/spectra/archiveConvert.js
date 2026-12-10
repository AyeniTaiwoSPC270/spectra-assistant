import { gunzipSync, gzipSync } from "node:zlib";
import JSZip from "jszip";
import { ConvertError } from "./mediaConvert.js";

/**
 * Archives between zip and tar.gz, with no outside program. Every entry name is checked (nothing may
 * climb out with "..", start at a root or carry a drive), and the unpacked total is capped so a small
 * file cannot swell into a huge one.
 */

const MAX_UNPACKED = 200 * 1024 * 1024;
const MAX_ENTRIES = 5000;

/** A safe relative name, or null when the entry should be refused. */
export function safeName(raw) {
  const name = String(raw).replace(/\\/g, "/").replace(/^\.\//, "");
  if (!name || name.startsWith("/") || /^[a-zA-Z]:/.test(name) || name.includes("\0")) return null;
  return name.split("/").includes("..") ? null : name;
}

function octal(value, width) {
  return `${value.toString(8).padStart(width - 1, "0")}\0`;
}

export function tarHeader(name, size, isDir, mtime) {
  const header = Buffer.alloc(512);
  let prefix = "";
  let base = name;
  if (Buffer.byteLength(base) > 100) {
    const cut = base.lastIndexOf("/", 155);
    if (cut < 1 || Buffer.byteLength(base.slice(cut + 1)) > 100) throw new ConvertError("NAME_TOO_LONG", `The name "${name.slice(0, 60)}…" is too long for a tar file.`);
    prefix = base.slice(0, cut);
    base = base.slice(cut + 1);
  }
  header.write(base, 0, 100);
  header.write(octal(isDir ? 0o755 : 0o644, 8), 100);
  header.write(octal(0, 8), 108);
  header.write(octal(0, 8), 116);
  header.write(octal(isDir ? 0 : size, 12), 124);
  header.write(octal(mtime, 12), 136);
  header.write("        ", 148);
  header.write(isDir ? "5" : "0", 156);
  header.write("ustar\0" + "00", 257);
  header.write(prefix, 345, 155);
  let sum = 0;
  for (const byte of header) sum += byte;
  header.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148);
  return header;
}

function field(buffer, start, length) {
  const slice = buffer.subarray(start, start + length);
  const end = slice.indexOf(0);
  return slice.subarray(0, end < 0 ? slice.length : end).toString("utf8");
}

/** Entries of a tar as { name, dir, data }. Links and special files are left out and counted. */
function readTar(buffer) {
  const entries = [];
  let skipped = 0;
  let total = 0;
  let at = 0;
  while (at + 512 <= buffer.length) {
    const header = buffer.subarray(at, at + 512);
    if (header.every((byte) => byte === 0)) break;
    const size = parseInt(field(header, 124, 12).trim() || "0", 8);
    if (!Number.isFinite(size)) throw new ConvertError("INVALID_INPUT", "That tar file is damaged.");
    const type = String.fromCharCode(header[156] || 48);
    const prefix = field(header, 345, 155);
    const name = prefix ? `${prefix}/${field(header, 0, 100)}` : field(header, 0, 100);
    at += 512;
    if (type === "0" || type === "5") {
      total += size;
      if (total > MAX_UNPACKED) throw new ConvertError("TOO_LARGE", "That archive unpacks to far more than I will handle.");
      if (entries.length >= MAX_ENTRIES) throw new ConvertError("TOO_LARGE", "That archive holds too many files for me to convert.");
      entries.push({ name, dir: type === "5", data: buffer.subarray(at, at + size) });
    } else skipped += 1;
    at += Math.ceil(size / 512) * 512;
  }
  return { entries, skipped };
}

async function zipToTarGz(buffer) {
  const zip = await JSZip.loadAsync(buffer).catch(() => {
    throw new ConvertError("INVALID_INPUT", "That is not a zip file I can read.");
  });
  const files = Object.values(zip.files);
  if (files.length > MAX_ENTRIES) throw new ConvertError("TOO_LARGE", "That archive holds too many files for me to convert.");
  const parts = [];
  let total = 0;
  let refused = 0;
  for (const entry of files) {
    const name = safeName(entry.name);
    if (!name) {
      refused += 1;
      continue;
    }
    const data = entry.dir ? Buffer.alloc(0) : await entry.async("nodebuffer");
    total += data.length;
    if (total > MAX_UNPACKED) throw new ConvertError("TOO_LARGE", "That archive unpacks to far more than I will handle.");
    const mtime = Math.floor((entry.date?.getTime() ?? 0) / 1000);
    parts.push(tarHeader(entry.dir ? name.replace(/\/?$/, "/") : name, data.length, entry.dir, mtime));
    if (!entry.dir) parts.push(data, Buffer.alloc((512 - (data.length % 512)) % 512));
  }
  if (!parts.length) throw new ConvertError("EMPTY_FILE", "That archive has nothing safe to convert.");
  parts.push(Buffer.alloc(1024));
  return { buffer: gzipSync(Buffer.concat(parts)), format: "tar.gz", refused, skipped: 0 };
}

async function tarGzToZip(buffer) {
  let tar;
  try {
    tar = buffer[0] === 0x1f && buffer[1] === 0x8b ? gunzipSync(buffer, { maxOutputLength: MAX_UNPACKED + 1024 * 1024 }) : buffer;
  } catch (error) {
    if (error?.code === "ERR_BUFFER_TOO_LARGE") throw new ConvertError("TOO_LARGE", "That archive unpacks to far more than I will handle.");
    throw new ConvertError("INVALID_INPUT", "That is not a tar.gz file I can read.");
  }
  const { entries, skipped } = readTar(tar);
  const zip = new JSZip();
  let refused = 0;
  let kept = 0;
  for (const entry of entries) {
    const name = safeName(entry.name);
    if (!name) {
      refused += 1;
      continue;
    }
    if (entry.dir) zip.folder(name);
    else zip.file(name, entry.data);
    kept += 1;
  }
  if (!kept) throw new ConvertError("EMPTY_FILE", "That archive has nothing safe to convert.");
  return { buffer: await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" }), format: "zip", refused, skipped };
}

const CONVERTERS = { "zip>tar.gz": zipToTarGz, "tar.gz>zip": tarGzToZip };

export async function convertArchive({ buffer, from, to }) {
  const convert = CONVERTERS[`${from}>${to}`];
  if (!convert) throw new ConvertError("UNSUPPORTED", `Converting ${from} to ${to} is not supported. I can do zip and tar.gz into each other.`);
  if (!buffer?.length) throw new ConvertError("EMPTY_FILE", "That file is empty.");
  const out = await convert(buffer);
  const notes = [];
  if (out.refused) notes.push(`${out.refused} entr${out.refused === 1 ? "y" : "ies"} left out because the name tried to reach outside the folder`);
  if (out.skipped) notes.push(`${out.skipped} link${out.skipped === 1 ? "" : "s"} or special file${out.skipped === 1 ? "" : "s"} left out`);
  const report = `Kept: every file and folder with its name and contents. Not carried over: permissions, owners and file dates (tar.gz and zip store them differently).${notes.length ? ` ${notes.join("; ")}.` : ""}`;
  return { buffer: out.buffer, format: out.format, report };
}
