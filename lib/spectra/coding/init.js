import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const CANDIDATES = ["AGENTS.md", "CLAUDE.md", path.join(".spectra", "instructions.md")];

/** The file the harness reads for a repo's conventions: the first that exists, else AGENTS.md. */
export function instructionsPath(root, exists = existsSync) {
  return CANDIDATES.find((name) => exists(path.join(root, name))) ?? "AGENTS.md";
}

/**
 * A draft written from what the repo declares. A command that was not detected is said to be
 * undetected, never guessed, because a wrong test command is worse than none.
 */
export function renderInstructions({ repoName, description = "", commands = {}, map = "" }) {
  const lines = [`# ${repoName}`, ""];
  if (description) lines.push(description, "");
  lines.push("## Commands", "");
  const detected = Object.entries(commands);
  if (detected.length) for (const [name, command] of detected) lines.push(`- ${name}: \`${command}\``);
  else lines.push("- Commands were not detected from the manifests. Add the ones that matter here.");
  lines.push("", "## Layout", "", map ? map : "(No folders were found.)", "");
  lines.push("## Conventions", "", "<!-- Fill this in: naming, style, what must never change, how you want commits written. -->", "");
  return lines.join("\n");
}

/** Never overwrites a file someone wrote unless told to. */
export function writeInstructions({ root, content, force = false, exists = existsSync, write = writeFileSync }) {
  const name = instructionsPath(root, exists);
  const target = path.join(root, name);
  if (exists(target) && !force) return { ok: false, code: "EXISTS", path: target, message: `${name} already exists. Use /code init --force to replace it.` };
  mkdirSync(path.dirname(target), { recursive: true });
  write(target, content);
  return { ok: true, path: target };
}
