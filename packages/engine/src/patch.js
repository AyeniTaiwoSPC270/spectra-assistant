const MAX_FILES = 20;
const MAX_BYTES = 512 * 1024;
const HEADER = /^\*\*\* (Add|Update|Delete) File: (.+)$/;

/**
 * A patch is data, not commands: every section is parsed here into an intent, and nothing
 * is applied until the whole plan can be built. That is what makes one patch one revert.
 */
export function parsePatch(text) {
  const lines = String(text ?? "").split(/\r?\n/);
  const files = [];
  let current = null;
  let begun = false;
  for (const line of lines) {
    if (!line.trim() || line === "*** End Patch") continue;
    if (line === "*** Begin Patch") {
      begun = true;
      continue;
    }
    const header = line.match(HEADER);
    if (header && !begun) return { ok: false, code: "PATCH_FORMAT", message: "A patch starts with *** Begin Patch, then a file section." };
    if (header) {
      current = { action: header[1].toLowerCase(), path: header[2].trim(), lines: [] };
      files.push(current);
      continue;
    }
    if (!begun || !current) return { ok: false, code: "PATCH_FORMAT", message: "A patch starts with *** Begin Patch, then a file section." };
    if (line.startsWith("@@") || /^[+ -]/.test(line)) current.lines.push(line);
    else return { ok: false, code: "PATCH_FORMAT", message: `I cannot read this patch line: ${line.slice(0, 60)}` };
  }
  if (!files.length) return { ok: false, code: "PATCH_FORMAT", message: "That patch has no files in it." };
  if (files.length > MAX_FILES) return { ok: false, code: "PATCH_TOO_LARGE", message: `A patch holds at most ${MAX_FILES} files.` };
  const seen = new Set();
  for (const file of files) {
    if (!file.path) return { ok: false, code: "PATCH_FORMAT", message: "A file section needs a path." };
    if (seen.has(file.path)) return { ok: false, code: "PATCH_DUPLICATE", message: `${file.path} appears twice in the patch.` };
    seen.add(file.path);
    if (file.action === "update" && !file.lines.some((line) => line.startsWith("-") || line.startsWith("+")))
      return { ok: false, code: "PATCH_FORMAT", message: `The update to ${file.path} changes no lines.` };
  }
  if (files.reduce((total, file) => total + file.lines.join("\n").length, 0) > MAX_BYTES)
    return { ok: false, code: "PATCH_TOO_LARGE", message: "That patch is larger than half a megabyte." };
  return { ok: true, files };
}

function hunks(file) {
  const out = [];
  let hunk = [];
  for (const line of file.lines) {
    if (line.startsWith("@@")) {
      if (hunk.length) out.push(hunk);
      hunk = [];
      continue;
    }
    hunk.push(line);
  }
  if (hunk.length) out.push(hunk);
  return out;
}

const block = (hunk, prefixes) =>
  hunk.filter((line) => prefixes.includes(line[0])).map((line) => line.slice(1)).join("\n");

/** Build every file's new contents in memory, or explain why none of it can be applied. */
export function planPatch(files, read) {
  const changes = new Map();
  const current = (name) => (changes.has(name) ? changes.get(name) : read(name));

  for (const file of files) {
    const before = current(file.path);
    if (file.action === "add") {
      if (before !== null) return { ok: false, code: "PATCH_EXISTS", message: `${file.path} already exists.` };
      changes.set(file.path, `${block(file.lines, ["+", " "] )}\n`);
      continue;
    }
    if (file.action === "delete") {
      if (before === null) return { ok: false, code: "PATCH_MISSING", message: `${file.path} does not exist.` };
      changes.set(file.path, null);
      continue;
    }
    if (before === null) return { ok: false, code: "PATCH_MISSING", message: `${file.path} does not exist.` };
    let content = before;
    for (const hunk of hunks(file)) {
      const oldBlock = block(hunk, [" ", "-"]);
      const newBlock = block(hunk, [" ", "+"]);
      if (!oldBlock) {
        content = `${newBlock}\n${content}`;
        continue;
      }
      const at = content.indexOf(oldBlock);
      if (at < 0)
        return { ok: false, code: "PATCH_HUNK_FAILED", message: `Those lines are not in ${file.path} exactly as written. Read it again and copy them from the file.` };
      if (content.indexOf(oldBlock, at + 1) >= 0)
        return { ok: false, code: "PATCH_HUNK_AMBIGUOUS", message: `Those lines appear more than once in ${file.path}. Include more surrounding lines.` };
      content = content.slice(0, at) + newBlock + content.slice(at + oldBlock.length);
    }
    changes.set(file.path, content);
  }
  return { ok: true, changes };
}

/** What a reviewer needs: how many files, lines added and removed. */
export function patchStats(changes, read) {
  let added = 0;
  let removed = 0;
  let files = 0;
  for (const [name, after] of changes) {
    files += 1;
    const before = read(name) ?? "";
    const lineList = (text) => (text ? text.replace(/\n$/, "").split("\n") : []);
    const oldLines = lineList(before);
    const newLines = lineList(after);
    removed += oldLines.filter((line) => !newLines.includes(line)).length;
    added += newLines.filter((line) => !oldLines.includes(line)).length;
  }
  return { files, added, removed };
}
