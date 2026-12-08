import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

export const NAME_PATTERN = /^[a-z][a-z0-9-]{1,30}$/;
export const MAX_SKILL_BODY = 8_000;
const MAX_DESCRIPTION = 200;
const MARKER = "\n…[cut to fit]";

const defaultRead = (file) => readFileSync(file, "utf8");
const defaultReaddir = (dir) => readdirSync(dir);

/** A small YAML subset: `key: value` lines between two `---` fences. No nesting, no lists. */
export function parseFrontmatter(text) {
  const source = String(text ?? "").replace(/\r\n/g, "\n");
  const match = source.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!match) return { data: {}, body: source };
  const data = {};
  for (const line of match[1].split("\n")) {
    const pair = line.match(/^([A-Za-z][A-Za-z0-9_-]*):\s*(.*)$/);
    if (pair) data[pair[1]] = pair[2].trim().replace(/^(['"])(.*)\1$/, "$2");
  }
  return { data, body: match[2] };
}

const cut = (text, max) => (text.length > max ? `${text.slice(0, max - MARKER.length).trimEnd()}${MARKER}` : text);

/** One extension from a file's text, or a warning saying why that one file was left out. */
function describe(kind, file, text) {
  const { data, body } = parseFrontmatter(text);
  if (!data.name) return { warning: `${file}: no name in its frontmatter, so I skipped it.` };
  if (!NAME_PATTERN.test(data.name)) return { warning: `${file}: "${data.name}" is not a valid name (lowercase letters, digits and dashes).` };
  const entry = {
    kind,
    name: data.name,
    description: String(data.description ?? "").replace(/\s+/g, " ").slice(0, MAX_DESCRIPTION),
    body: kind === "skill" ? cut(body.trim(), MAX_SKILL_BODY) : body.trim(),
  };
  if (data.tools !== undefined) entry.tools = String(data.tools).split(",").map((tool) => tool.trim()).filter(Boolean);
  if (data.model) entry.model = String(data.model).trim();
  return { entry };
}

/**
 * Everything under .spectra that the harness can offer. Reading goes through injected functions so
 * tests need no disk. A bad file is reported and skipped; it never disables the rest.
 */
export function listExtensions({ root, read = defaultRead, readdir = defaultReaddir }) {
  const base = path.join(root, ".spectra");
  const out = { skills: [], commands: [], agents: [], warnings: [] };
  const safeList = (dir) => {
    try {
      return readdir(path.join(base, dir)).sort();
    } catch {
      return [];
    }
  };
  const safeRead = (file) => {
    try {
      return read(file);
    } catch {
      return null;
    }
  };
  const take = (kind, bucket, file, text) => {
    const result = describe(kind, path.relative(root, file).split(path.sep).join("/"), text);
    if (result.warning) out.warnings.push(result.warning);
    else if (bucket.some((existing) => existing.name === result.entry.name)) out.warnings.push(`${result.entry.name} appears twice among the ${kind}s; the first one is used.`);
    else bucket.push(result.entry);
  };

  for (const folder of safeList("skills")) {
    const file = path.join(base, "skills", folder, "SKILL.md");
    const text = safeRead(file);
    if (text !== null) take("skill", out.skills, file, text);
  }
  for (const [dir, kind, bucket] of [["commands", "command", out.commands], ["agents", "agent", out.agents]]) {
    for (const entry of safeList(dir).filter((name) => name.endsWith(".md"))) {
      const file = path.join(base, dir, entry);
      const text = safeRead(file);
      if (text !== null) take(kind, bucket, file, text);
    }
  }
  // A name used by both a command and a skill goes to the command, which is the explicit one.
  for (const command of out.commands) {
    const clash = out.skills.findIndex((skill) => skill.name === command.name);
    if (clash >= 0) {
      out.skills.splice(clash, 1);
      out.warnings.push(`${command.name} is both a command and a skill; the command wins.`);
    }
  }
  return out;
}

function loadOne(root, kind, name, { read = defaultRead } = {}) {
  // The name becomes part of a path, so it has to be a plain name before anything is joined.
  if (!NAME_PATTERN.test(String(name ?? ""))) return null;
  const file = kind === "skill" ? path.join(root, ".spectra", "skills", name, "SKILL.md") : path.join(root, ".spectra", `${kind}s`, `${name}.md`);
  let text;
  try {
    text = read(file);
  } catch {
    return null;
  }
  return describe(kind, file, text).entry ?? null;
}

export const loadSkill = (root, name, options) => loadOne(root, "skill", name, options);
export const loadCommand = (root, name, options) => loadOne(root, "command", name, options);
export const loadAgent = (root, name, options) => loadOne(root, "agent", name, options);

/** Names and one-line descriptions only: twenty skills cost twenty short lines, never twenty prompts. */
export function renderSkillList(skills) {
  return skills.map((skill) => `- ${skill.name}${skill.description ? `: ${skill.description}` : ""}`).join("\n");
}
