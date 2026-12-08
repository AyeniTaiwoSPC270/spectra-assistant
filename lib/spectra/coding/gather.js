import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { readInstructions } from "./context.js";
import { instructionsPath } from "./init.js";
import { buildRepoMap, describeRepo } from "./repoMap.js";
import { listExtensions } from "./extensions.js";

/** Tracked and untracked files without the ignored ones; an empty list when git is not available. */
export function gitFiles(root) {
  try {
    return execFileSync("git", ["ls-files", "-co", "--exclude-standard", "-z"], { cwd: root, timeout: 10_000, maxBuffer: 8 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] })
      .toString("utf8")
      .split("\0")
      .filter(Boolean)
      .slice(0, 20_000);
  } catch {
    return [];
  }
}

/**
 * Everything the prompt builder needs about a repo for one turn: its own instructions, the
 * notes that match the goal, a map made from a file listing and manifests, and the checklist.
 */
export function gatherPromptInput({
  root,
  repo,
  branch = "",
  mode,
  goal = "",
  memory = null,
  todos = [],
  events = [],
  lsFiles = gitFiles,
  readFile = (file) => readFileSync(file, "utf8"),
  exists = existsSync,
}) {
  const instructions = readInstructions(() => readFile(path.join(root, instructionsPath(root, exists))));
  let repoMap = "";
  try {
    repoMap = buildRepoMap(describeRepo({ root, lsFiles, readFile, branch }));
  } catch {
    // A repo that cannot be mapped is still a repo she can work in.
  }
  const notes = memory ? memory.list({ repo: root, query: goal, limit: 8 }) : [];
  let skills = [];
  let agents = [];
  try {
    const found = listExtensions({ root });
    skills = found.skills.map(({ name, description }) => ({ name, description }));
    agents = found.agents.map(({ name, description }) => ({ name, description }));
  } catch {
    // A repo with unreadable extensions is still a repo she can work in.
  }
  return { repo, branch, mode, instructions, memory: notes, repoMap, todos, events, skills, agents };
}
