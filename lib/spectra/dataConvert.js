import { findPair, lossReport } from "./convertMatrix.js";
import { ConvertError } from "./mediaConvert.js";

/**
 * Data conversions that need no outside program: csv and json, contacts (vCard) and calendars
 * (iCalendar) into csv. Everything is text in and text out, and every result carries what was kept and lost.
 */

const DEFAULT_MAX_CHARS = 2_000_000;

/** RFC 4180 style: quotes, doubled quotes, delimiters and newlines inside a quoted field. */
export function parseCsv(text, delimiter = ",") {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  let sawAny = false;
  const input = String(text ?? "");
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    sawAny = true;
    if (quoted) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i += 1;
        } else quoted = false;
      } else field += ch;
    } else if (ch === '"' && field === "") quoted = true;
    else if (ch === delimiter) {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && input[i + 1] === "\n") i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      sawAny = false;
    } else field += ch;
  }
  if (sawAny || field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

export function toCsv(rows, delimiter = ",") {
  const cell = (value) => {
    const text = String(value ?? "");
    return text.includes(delimiter) || /["\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return rows.map((row) => `${row.map(cell).join(delimiter)}\n`).join("");
}

function csvToJson(text) {
  const [header, ...body] = parseCsv(text);
  if (!header) throw new ConvertError("EMPTY_FILE", "That file has no rows.");
  const records = body.map((row) => Object.fromEntries(header.map((key, index) => [key, row[index] ?? ""])));
  return {
    text: `${JSON.stringify(records, null, 2)}\n`,
    report: "Kept: every row and column, the first row as the names. Everything is text: numbers and dates stay text, because a csv does not say what they are.",
  };
}

function jsonToCsv(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new ConvertError("INVALID_INPUT", "That is not valid JSON.");
  }
  const isRecord = (item) => item !== null && typeof item === "object" && !Array.isArray(item);
  if (!Array.isArray(data) || !data.every(isRecord)) throw new ConvertError("NOT_A_LIST", "A csv needs a list of records, like [{...}, {...}]. This JSON is not one.");
  const keys = [];
  for (const record of data) for (const key of Object.keys(record)) if (!keys.includes(key)) keys.push(key);
  const show = (value) => (value === null || value === undefined ? "" : typeof value === "object" ? JSON.stringify(value) : String(value));
  const rows = [keys, ...data.map((record) => keys.map((key) => show(record[key])))];
  return {
    text: toCsv(rows),
    report: "Kept: every record, with a column for every name that appears in any of them. Missing values are left empty; nested lists and objects are written as JSON text.",
  };
}

function unfold(text) {
  return String(text).replace(/\r?\n[ \t]/g, "").split(/\r?\n/);
}

function unescapeValue(value) {
  return value.replace(/\\n/gi, "\n").replace(/\\([,;\\])/g, "$1");
}

function parseLine(line) {
  const colon = line.indexOf(":");
  if (colon < 0) return null;
  return { name: line.slice(0, colon).split(";")[0].toUpperCase(), params: line.slice(0, colon).toUpperCase(), value: unescapeValue(line.slice(colon + 1)) };
}

function blocks(lines, kind) {
  const found = [];
  let current = null;
  for (const line of lines) {
    if (line.toUpperCase() === `BEGIN:${kind}`) current = [];
    else if (line.toUpperCase() === `END:${kind}`) {
      if (current) found.push(current);
      current = null;
    } else if (current) {
      const parsed = parseLine(line);
      if (parsed) current.push(parsed);
    }
  }
  return found;
}

function vcfToCsv(text) {
  const cards = blocks(unfold(text), "VCARD");
  if (!cards.length) throw new ConvertError("INVALID_INPUT", "I found no contacts in that file.");
  const rows = [["name", "phone", "email", "organisation", "note"]];
  for (const props of cards) {
    const all = (name) => props.filter((p) => p.name === name).map((p) => p.value);
    const name = all("FN")[0] || (all("N")[0] || "").split(";").filter(Boolean).reverse().join(" ");
    rows.push([name, all("TEL").join("; "), all("EMAIL").join("; "), (all("ORG")[0] || "").replace(/;/g, " "), all("NOTE")[0] || ""]);
  }
  return { text: toCsv(rows), report: "Kept: name, phones, emails, organisation and note. Not carried over: photos, addresses, birthdays and other fields, and which phone is which type." };
}

function icsDate(value) {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(value.trim());
  if (!m) return value;
  const date = `${m[1]}-${m[2]}-${m[3]}`;
  return m[4] ? `${date}T${m[4]}:${m[5]}:${m[6]}${m[7] || ""}` : date;
}

function icsToCsv(text) {
  const events = blocks(unfold(text), "VEVENT");
  if (!events.length) throw new ConvertError("INVALID_INPUT", "I found no events in that file.");
  const rows = [["title", "start", "end", "location"]];
  for (const props of events) {
    const first = (name) => props.find((p) => p.name === name)?.value ?? "";
    rows.push([first("SUMMARY"), icsDate(first("DTSTART")), icsDate(first("DTEND")), first("LOCATION")]);
  }
  return { text: toCsv(rows), report: "Kept: title, start, end and location. Not carried over: repeat rules, reminders, attendees and time zone names (times are written as the file gave them)." };
}

const CUE_TIME = /(\d{1,2}:)?(\d{2}):(\d{2})[.,](\d{1,3})\s*-->\s*(\d{1,2}:)?(\d{2}):(\d{2})[.,](\d{1,3})/;

/** Cues as { start, end, text } with times in milliseconds, from either an srt or a vtt file. */
function parseCues(text) {
  const clock = (h, m, s, ms) => ((Number(h?.replace(":", "") ?? 0) * 60 + Number(m)) * 60 + Number(s)) * 1000 + Number(ms.padEnd(3, "0"));
  const cues = [];
  for (const block of String(text).replace(/^﻿/, "").split(/\r?\n\s*\r?\n/)) {
    const lines = block.split(/\r?\n/);
    const at = lines.findIndex((line) => CUE_TIME.test(line));
    if (at < 0) continue;
    const m = CUE_TIME.exec(lines[at]);
    const body = lines.slice(at + 1).join("\n").trim();
    if (body) cues.push({ start: clock(m[1], m[2], m[3], m[4]), end: clock(m[5], m[6], m[7], m[8]), text: body });
  }
  return cues;
}

function stamp(ms, separator) {
  const pad = (n, width = 2) => String(n).padStart(width, "0");
  return `${pad(Math.floor(ms / 3_600_000))}:${pad(Math.floor(ms / 60_000) % 60)}:${pad(Math.floor(ms / 1000) % 60)}${separator}${pad(ms % 1000, 3)}`;
}

function subtitles(to) {
  return (text) => {
    const cues = parseCues(text);
    if (!cues.length) throw new ConvertError("INVALID_INPUT", "I found no subtitles in that file.");
    const body = cues.map((cue, index) => `${to === "srt" ? `${index + 1}\n` : ""}${stamp(cue.start, to === "srt" ? "," : ".")} --> ${stamp(cue.end, to === "srt" ? "," : ".")}\n${cue.text}\n`);
    return {
      text: to === "srt" ? body.join("\n") : `WEBVTT\n\n${body.join("\n")}`,
      report: "Kept: every line of text with its start and end time. Not carried over: styling, positions and speaker notes.",
    };
  };
}

const CONVERTERS = {
  "csv>json": csvToJson,
  "json>csv": jsonToCsv,
  "vcf>csv": vcfToCsv,
  "ics>csv": icsToCsv,
  "srt>vtt": subtitles("vtt"),
  "vtt>srt": subtitles("srt"),
};

export function convertData({ text, from, to, maxChars = DEFAULT_MAX_CHARS }) {
  const pair = findPair(from, to);
  const convert = CONVERTERS[`${from}>${to}`];
  if (!pair || pair.engine !== "convert_data" || !convert) throw new ConvertError("UNSUPPORTED", lossReport(from, to));
  if (!String(text ?? "").trim()) throw new ConvertError("EMPTY_FILE", "That file is empty.");
  if (String(text).length > maxChars) throw new ConvertError("TOO_LARGE", "That file is too big for me to convert.");
  const out = convert(String(text));
  return { text: out.text, format: to, report: out.report };
}
