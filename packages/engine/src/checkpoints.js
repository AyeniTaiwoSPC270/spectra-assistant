import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

// commit-tree refuses to run without an identity, and a checkpoint should not depend on the owner having set one.
const IDENTITY = {
  GIT_AUTHOR_NAME: "Spectra",
  GIT_AUTHOR_EMAIL: "spectra@localhost",
  GIT_COMMITTER_NAME: "Spectra",
  GIT_COMMITTER_EMAIL: "spectra@localhost",
};

const git = (root, args, env = {}) =>
  execFileSync("git", args, { cwd: root, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"], maxBuffer: 32 * 1024 * 1024 })
    .toString("utf8")
    .trim();

const lines = (text) => text.split("\n").filter(Boolean);

export function createCodeCheckpoints({ db, now = Date.now }) {
  return {
    /**
     * A commit holding the whole working tree (tracked and untracked, ignored files left out),
     * built with a temporary index so the real index, HEAD and the branch are not touched.
     */
    create({ root, sessionId, seq, label = null }) {
      const scratch = mkdtempSync(path.join(os.tmpdir(), "spectra-index-"));
      const tmpIndex = path.join(scratch, "index");
      try {
        try {
          git(root, ["rev-parse", "--verify", "HEAD"]);
        } catch {
          return { ok: false, code: "NO_COMMITS", message: "This repository has no commits yet, so there is nothing to check back to." };
        }
        git(root, ["add", "-A"], { GIT_INDEX_FILE: tmpIndex });
        const tree = git(root, ["write-tree"], { GIT_INDEX_FILE: tmpIndex });
        const commit = git(root, ["commit-tree", tree, "-p", "HEAD", "-m", `spectra checkpoint ${seq}`], IDENTITY);
        git(root, ["update-ref", `refs/spectra/${sessionId}/${seq}`, commit]);
        db.prepare("INSERT OR REPLACE INTO code_checkpoints(session_id, seq, commit_sha, created_at, label) VALUES (?, ?, ?, ?, ?)").run(
          sessionId,
          seq,
          commit,
          now(),
          label,
        );
        return { ok: true, sha: commit, seq };
      } catch (error) {
        return { ok: false, code: "CHECKPOINT_FAILED", message: `I could not take a checkpoint: ${String(error?.stderr || error?.message || error).slice(0, 160)}` };
      } finally {
        rmSync(scratch, { recursive: true, force: true });
      }
    },

    list(sessionId, limit = 5) {
      return db.prepare("SELECT * FROM code_checkpoints WHERE session_id = ? ORDER BY seq DESC LIMIT ?").all(sessionId, limit);
    },

    /** The nth most recent checkpoint, counting from 1. */
    nth(sessionId, n = 1) {
      return this.list(sessionId, Math.max(1, Number(n) || 1)).at(Math.max(1, Number(n) || 1) - 1) ?? null;
    },

    /**
     * Put the working tree back to a checkpoint without moving HEAD or the branch, and without
     * staging anything: files are restored, and files created since are deleted.
     */
    restore({ root, sessionId, sha }) {
      const row = db.prepare("SELECT * FROM code_checkpoints WHERE session_id = ? AND commit_sha = ?").get(sessionId, sha);
      if (!row) return { ok: false, code: "NO_SUCH_CHECKPOINT", message: "That checkpoint does not belong to this session." };
      try {
        git(root, ["rev-parse", "--verify", "MERGE_HEAD"]);
        return { ok: false, code: "MID_MERGE", message: "A merge is in progress, so I will not rewrite the working tree." };
      } catch {
        // No merge in progress is the normal path.
      }
      try {
        const wanted = new Set(lines(git(root, ["ls-tree", "-r", "--name-only", sha])));
        git(root, ["restore", `--source=${sha}`, "--worktree", "--", "."]);
        // Anything present now that the checkpoint did not have was made after it.
        const present = [...lines(git(root, ["ls-files", "--others", "--exclude-standard"])), ...lines(git(root, ["ls-files"]))];
        const removed = [];
        for (const file of new Set(present)) {
          if (wanted.has(file)) continue;
          rmSync(path.join(root, file), { force: true });
          removed.push(file);
        }
        return { ok: true, files: wanted.size, removed, head: git(root, ["rev-parse", "HEAD"]) };
      } catch (error) {
        return { ok: false, code: "RESTORE_FAILED", message: `I could not restore it: ${String(error?.stderr || error?.message || error).slice(0, 160)}` };
      }
    },
  };
}
