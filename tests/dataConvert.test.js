import test from "node:test";
import assert from "node:assert/strict";
import { convertData, parseCsv, toCsv } from "../lib/spectra/dataConvert.js";

test("csv reads quotes, commas, doubled quotes and newlines inside a field", () => {
  const rows = parseCsv('name,note\n"Ada, Lovelace","said ""hi""\nthen left"\nBob,plain\n');
  assert.deepEqual(rows, [
    ["name", "note"],
    ["Ada, Lovelace", 'said "hi"\nthen left'],
    ["Bob", "plain"],
  ]);
  assert.deepEqual(parseCsv("a;b\n1;2", ";"), [["a", "b"], ["1", "2"]]);
  assert.deepEqual(parseCsv("a,b\r\n1,2\r\n"), [["a", "b"], ["1", "2"]]);
  assert.deepEqual(parseCsv(""), []);
});

test("csv writes what it can read back, quoting only where it must", () => {
  const rows = [["name", "note"], ["Ada, Lovelace", 'said "hi"'], ["Bob", "line\nbreak"], ["Cy", ""]];
  assert.equal(toCsv(rows), 'name,note\n"Ada, Lovelace","said ""hi"""\nBob,"line\nbreak"\nCy,\n');
  assert.deepEqual(parseCsv(toCsv(rows)), rows);
});

test("csv to json uses the first row as the keys, and json to csv unions the keys", () => {
  const json = convertData({ text: "name,age\nAda,36\nBob,\n", from: "csv", to: "json" });
  assert.deepEqual(JSON.parse(json.text), [{ name: "Ada", age: "36" }, { name: "Bob", age: "" }]);
  assert.match(json.report, /numbers stay text|everything is text/i);
  const csv = convertData({ text: JSON.stringify([{ a: 1, b: "x" }, { a: 2, c: true }]), from: "json", to: "csv" });
  assert.equal(csv.text, "a,b,c\n1,x,\n2,,true\n");
});

test("json that is not a list of flat records is refused with the reason", () => {
  assert.throws(() => convertData({ text: '{"a":1}', from: "json", to: "csv" }), (e) => e.code === "NOT_A_LIST");
  assert.throws(() => convertData({ text: "[1,2]", from: "json", to: "csv" }), (e) => e.code === "NOT_A_LIST");
  assert.throws(() => convertData({ text: "not json", from: "json", to: "csv" }), (e) => e.code === "INVALID_INPUT");
});

test("a vCard file becomes a table of contacts, with folded lines and several phones handled", () => {
  const vcf = [
    "BEGIN:VCARD", "VERSION:3.0", "FN:Ada Lovelace", "N:Lovelace;Ada;;;",
    "TEL;TYPE=CELL:+2348012345678", "TEL;TYPE=HOME:+2341234567",
    "EMAIL:ada@example.com", "ORG:Analytical Engines",
    "NOTE:Met at the long", " conference", "END:VCARD",
    "BEGIN:VCARD", "VERSION:3.0", "FN:Bob", "TEL:+2349000000000", "END:VCARD",
  ].join("\r\n");
  const out = convertData({ text: vcf, from: "vcf", to: "csv" });
  const rows = parseCsv(out.text);
  assert.deepEqual(rows[0], ["name", "phone", "email", "organisation", "note"]);
  assert.deepEqual(rows[1], ["Ada Lovelace", "+2348012345678; +2341234567", "ada@example.com", "Analytical Engines", "Met at the longconference"]);
  assert.deepEqual(rows[2], ["Bob", "+2349000000000", "", "", ""]);
  assert.match(out.report, /photos|only/i);
});

test("an iCalendar file becomes a table of events, with UTC and all-day dates read properly", () => {
  const ics = [
    "BEGIN:VCALENDAR", "VERSION:2.0",
    "BEGIN:VEVENT", "SUMMARY:MTH 301 exam", "DTSTART:20270114T080000Z", "DTEND:20270114T100000Z", "LOCATION:Hall A", "END:VEVENT",
    "BEGIN:VEVENT", "SUMMARY:Holiday", "DTSTART;VALUE=DATE:20270101", "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");
  const rows = parseCsv(convertData({ text: ics, from: "ics", to: "csv" }).text);
  assert.deepEqual(rows[0], ["title", "start", "end", "location"]);
  assert.deepEqual(rows[1], ["MTH 301 exam", "2027-01-14T08:00:00Z", "2027-01-14T10:00:00Z", "Hall A"]);
  assert.deepEqual(rows[2], ["Holiday", "2027-01-01", "", ""]);
});

test("a pair that is not supported is refused with the matrix's words, and empty input is refused", () => {
  assert.throws(() => convertData({ text: "x", from: "csv", to: "mp3" }), (e) => e.code === "UNSUPPORTED");
  assert.throws(() => convertData({ text: "  ", from: "csv", to: "json" }), (e) => e.code === "EMPTY_FILE");
  assert.throws(() => convertData({ text: "x".repeat(10), from: "csv", to: "json", maxChars: 5 }), (e) => e.code === "TOO_LARGE");
});

test("subtitles go between srt and vtt with the times intact", () => {
  const srt = "1\n00:00:01,500 --> 00:00:03,000\nHello there\n\n2\n01:02:03,004 --> 01:02:05,000\nSecond line\nstill second\n";
  const vtt = convertData({ text: srt, from: "srt", to: "vtt" });
  assert.equal(vtt.text, "WEBVTT\n\n00:00:01.500 --> 00:00:03.000\nHello there\n\n01:02:03.004 --> 01:02:05.000\nSecond line\nstill second\n");
  const back = convertData({ text: vtt.text, from: "vtt", to: "srt" });
  assert.equal(back.text, srt);
  assert.match(vtt.report, /Not carried over: styling/);
});

test("a vtt cue with no hour part and a cue id still reads", () => {
  const out = convertData({ text: "WEBVTT\n\nintro\n00:05.250 --> 00:07.000\nShort form\n", from: "vtt", to: "srt" });
  assert.equal(out.text, "1\n00:00:05,250 --> 00:00:07,000\nShort form\n");
});

test("a file with no subtitles is refused plainly", () => {
  assert.throws(() => convertData({ text: "just some words", from: "srt", to: "vtt" }), /no subtitles/);
});
