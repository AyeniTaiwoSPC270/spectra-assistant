import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync as defaultExists, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";

export const MAX_WORKTREES = 3;
const PROTECTED = new Set(["main", "master", "trunk", "develop", "release"]);
const PREFIX = "spectra/";
const EXCLUDE_LINE = ".spectra/worktrees/";

export const defaultGit = (root, args) =>
  execFileSync("git", args, { cwd: root, stdio: ["ignore", "pipe", "pipe"], maxBuffer: 16 * 1024 * 1024 }).toString("utf8").trim();

/** Keep the worktrees out of the main checkout's own status and out of every checkpoint of it. */
function ignoreWorktrees(git, repoRoot) {
  try {
    const file = path.resolve(repoRoot, git(repoRoot, ["rev-parse", "--git-path", "info/exclude"]));
    const current = defaultExists(file) ? readFileSync(file, "utf8") : "";
    if (current.split("\n").includes(EXCLUDE_LINE)) return;
    mkdirSync(path.dirname(file), { recursive: true });
    appendFileSync(file, `${current && !current.endsWith("\n") ? "\n" : ""}${EXCLUDE_LINE}\n`);
  } catch {
    // Without the exclude line the worktree still works; it only shows up in status.
  }
}

/** A worktree per parallel task: its own files and branch, the same object store. */
export function createWorktrees({ git = defaultGit, existsSync = defaultExists } = {}) {
  return {
    add({ repoRoot, branch, slug }) {
      if (!/^[A-Za-z0-9._-]{1,40}$/.test(String(slug))) return { ok: false, code: "BAD_SLUG", message: "A worktree name is letters, digits, dot, dash or underscore." };
      if (PROTECTED.has(branch)) return { ok: false, code: "PROTECTED_BRANCH", message: "I do not work on the default branch." };
      if (!String(branch).startsWith(PREFIX)) return { ok: false, code: "BAD_BRANCH", message: `Task branches start with ${PREFIX}.` };
      try {
        const listed = git(repoRoot, ["worktree", "list", "--porcelain"]).split("\n").filter((line) => line.startsWith("worktree "));
        if (listed.length - 1 >= MAX_WORKTREES) return { ok: false, code: "TOO_MANY_WORKTREES", message: `At most ${MAX_WORKTREES} worktrees at once.` };
        const target = path.join(repoRoot, ".spectra", "worktrees", slug);
        if (existsSync(target)) return { ok: false, code: "EXISTS", message: "A worktree with that name already exists." };
        ignoreWorktrees(git, repoRoot);
        git(repoRoot, ["worktree", "add", target, "-b", branch]);
        return { ok: true, path: target, branch };
      } catch (error) {
        return { ok: false, code: "WORKTREE_FAILED", message: `I could not make the worktree: ${String(error?.stderr || error?.message || error).slice(0, 160)}` };
      }
    },

    remove({ repoRoot, path: target, force = false }) {
      try {
        const dirty = git(target, ["status", "--porcelain"]);
        if (dirty && !force) return { ok: false, code: "DIRTY", message: "That worktree still has changes." };
        git(repoRoot, ["worktree", "remove", ...(force ? ["--force"] : []), target]);
        git(repoRoot, ["worktree", "prune"]);
        return { ok: true };
      } catch (error) {
        return { ok: false, code: "WORKTREE_FAILED", message: `I could not remove it: ${String(error?.stderr || error?.message || error).slice(0, 160)}` };
      }
    },

    /** The worktrees git knows about, excluding the main checkout. */
    list({ repoRoot }) {
      try {
        return git(repoRoot, ["worktree", "list", "--porcelain"])
          .split("\n\n")
          .map((block) => ({
            path: block.match(/^worktree (.+)$/m)?.[1] ?? "",
            branch: (block.match(/^branch (.+)$/m)?.[1] ?? "").replace("refs/heads/", ""),
          }))
          .slice(1)
          .filter((entry) => entry.path);
      } catch {
        return [];
      }
    },
  };
}
