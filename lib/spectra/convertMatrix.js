/**
 * The conversion matrix: every source and target she is asked about, the engine, what survives,
 * what does not, and an honest status. `built` has a tool today, `engine_ready` would have a tested
 * command plan but no tool yet, `not_supported` carries the answer she gives instead of guessing.
 */

const DOC_KEEPS = ["words", "headings in order"];
const DOC_LOSES = ["page layout", "pictures", "columns", "fonts"];
const IMAGE_KEEPS = ["pixels (resized only if asked)"];

const pairs = [];
const add = (from, to, status, engine, keeps, loses, answer) =>
  pairs.push({ from, to, status, engine, keeps, loses, ...(answer ? { answer } : {}) });

// Documents: convert_document reads the words and rebuilds the target.
const DOCUMENT_SOURCES = ["pdf", "docx", "pptx", "epub", "md", "txt"];
const DOCUMENT_TARGETS = ["docx", "pdf", "md", "txt"];
for (const from of DOCUMENT_SOURCES)
  for (const to of DOCUMENT_TARGETS) if (from !== to) add(from, to, "built", "convert_document", DOC_KEEPS, DOC_LOSES);

// Images: convert_image.
const IMAGE_FORMATS = ["png", "jpeg", "webp", "avif"];
for (const from of IMAGE_FORMATS)
  for (const to of IMAGE_FORMATS)
    if (from !== to) add(from, to, "built", "convert_image", IMAGE_KEEPS, from === "png" ? ["transparency when the target has none"] : []);

// SVG drawings become pictures at their own size (or resized); the result is pixels, so it no longer scales.
for (const to of IMAGE_FORMATS) add("svg", to, "built", "convert_image", ["the drawing as it looks"], ["scalability: the result is pixels", ...(to === "jpeg" ? ["transparency"] : [])]);

// Audio and video: ffmpeg, plan tested but no tool registered yet.
const AUDIO = ["mp3", "wav", "ogg", "opus", "m4a"];
for (const from of AUDIO) for (const to of AUDIO) if (from !== to) add(from, to, "built", "convert_media", ["the sound"], ["a little quality when the target is lossy"]);
for (const to of AUDIO) add("mp4", to, "built", "convert_media", ["the soundtrack"], ["the picture"]);
add("mp4", "gif", "built", "convert_media", ["the motion"], ["sound", "colour depth", "size is limited to 480 pixels wide"]);
add("mp4", "webm", "built", "convert_media", ["picture and sound"], ["some quality"]);
add("webm", "mp4", "built", "convert_media", ["picture and sound"], ["some quality"]);

// Data, contacts and calendars: convert_data reads and writes plain text, no outside program needed.
add("xlsx", "csv", "built", "convert_data", ["cell values of the first sheet"], ["other sheets", "formulas (last value kept)", "formatting", "charts", "dates (kept as Excel's number)"]);
add("csv", "xlsx", "built", "convert_data", ["every cell", "plain numbers as numbers"], ["formatting", "formulas", "column widths"]);
add("csv", "json", "built", "convert_data", ["every row and column"], ["types: everything stays text"]);
add("json", "csv", "built", "convert_data", ["every record"], ["nested lists and objects become JSON text"]);
add("vcf", "csv", "built", "convert_data", ["name", "phones", "emails", "organisation", "note"], ["photos", "addresses", "birthdays", "phone types"]);
add("ics", "csv", "built", "convert_data", ["title", "start", "end", "location"], ["repeat rules", "reminders", "attendees", "time zone names"]);

add("srt", "vtt", "built", "convert_data", ["every line with its start and end time"], ["styling", "positions", "speaker notes"]);
add("vtt", "srt", "built", "convert_data", ["every line with its start and end time"], ["styling", "positions", "speaker notes"]);

add("zip", "tar.gz", "built", "convert_data", ["every file and folder, names and contents"], ["permissions", "owners", "file dates", "any entry whose name reaches outside its folder"]);
add("tar.gz", "zip", "built", "convert_data", ["every file and folder, names and contents"], ["permissions", "owners", "file dates", "links and special files", "any entry whose name reaches outside its folder"]);

// Known gaps, with the answer she gives.
const gap = (from, to, answer) => add(from, to, "not_supported", "none", [], [], answer);
gap("heic", "png", "I can't open HEIC pictures here: the image library on this server reads AVIF but not HEIC, and a HEIC decoder is not installed. On an iPhone, Settings > Camera > Formats > Most Compatible saves JPEG; or share the picture as JPEG.");
gap("mobi", "epub", "MOBI and AZW are not supported, and writing an EPUB is not supported either: there is no ebook program on this server. Send the book as EPUB and I can make a PDF, Word file or plain text from it.");
gap("pdf", "epub", "Writing an EPUB is not supported: there is no ebook program on this server. I can make a PDF, Word file or plain text from an EPUB.");
gap("zip", "7z", "I can turn a zip into tar.gz and back, but not into 7z or rar: there is no 7-Zip program on this server.");
// Through convert_special, which needs pdftoppm and tesseract installed beside her.
add("pdf", "png", "built", "convert_special", ["each page as a picture, the first 20 in a zip"], ["selectable text", "links", "pages after the 20th"]);
for (const from of ["png", "jpeg", "webp"]) add(from, "txt", "built", "convert_special", ["the words she can read in it"], ["layout", "handwriting she cannot read", "accuracy: check names and numbers"]);

export const CONVERT_MATRIX = pairs;

export function findPair(from, to) {
  return pairs.find((pair) => pair.from === from && pair.to === to) ?? null;
}

/** The loss report every conversion ends with. */
export function lossReport(from, to) {
  const pair = findPair(from, to);
  if (!pair) return `Converting ${from} to ${to} is not supported.`;
  if (pair.status === "not_supported") return pair.answer;
  const kept = pair.keeps.length ? `Kept: ${pair.keeps.join(", ")}.` : "";
  const lost = pair.loses.length ? ` Not carried over: ${pair.loses.join(", ")}.` : " Nothing known to be lost.";
  return `${kept}${lost}`.trim();
}

const AUDIO_ARGS = {
  mp3: ["-vn", "-codec:a", "libmp3lame", "-q:a", "2"],
  wav: ["-vn", "-codec:a", "pcm_s16le"],
  ogg: ["-vn", "-codec:a", "libvorbis", "-q:a", "4"],
  opus: ["-vn", "-codec:a", "libopus", "-b:a", "64k"],
  m4a: ["-vn", "-codec:a", "aac", "-b:a", "128k"],
};
const VIDEO_SOURCES = new Set(["mp4", "webm"]);

/** The ffmpeg arguments for a supported audio or video conversion, or null. */
export function ffmpegPlan(from, to) {
  const known = new Set([...AUDIO, "mp4", "webm"]);
  if (!known.has(from)) return null;
  if (AUDIO_ARGS[to]) return { args: AUDIO_ARGS[to], ext: to };
  if (to === "gif" && VIDEO_SOURCES.has(from)) return { args: ["-vf", "fps=12,scale=480:-1:flags=lanczos", "-loop", "0"], ext: "gif" };
  if (to === "webm" && from === "mp4") return { args: ["-c:v", "libvpx-vp9", "-c:a", "libopus"], ext: "webm" };
  if (to === "mp4" && from === "webm") return { args: ["-c:v", "libx264", "-c:a", "aac"], ext: "mp4" };
  return null;
}

export function renderMatrix() {
  const rows = pairs.map((pair) => `| ${pair.from} | ${pair.to} | ${pair.status} | ${pair.engine} | ${pair.keeps.join("; ")} | ${pair.loses.join("; ")} |`);
  return ["| from | to | status | engine | keeps | loses |", "|---|---|---|---|---|---|", ...rows].join("\n");
}
