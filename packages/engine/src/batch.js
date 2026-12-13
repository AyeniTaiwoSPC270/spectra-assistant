import { execFileSync } from "node:child_process";

export const MAX_UNITS = 4;

export const SPLIT_PROMPT = (goal) =>
  `Split this goal into at most ${MAX_UNITS} pieces that can be done independently. Each piece names the files it will touch. Return one JSON object: {"units":[{"title":"","files":[],"instruction":""}]}\nGoal: ${goal}`;

const clean = (text, max) => String(text ?? "").trim().slice(0, max);

/** Reads the model's JSON, validates every unit, and refuses what it cannot make sense of. */
export function parseUnits(text) {
  const match = String(text ?? "").match(/\{[\s\S]*\}/);
  let parsed;
  try {
    parsed = JSON.parse(match?.[0] ?? "");
  } catch {
    return { ok: false, code: "BAD_SPLIT", message: "The split was not valid JSON." };
  }
  const raw = Array.isArray(parsed?.units) ? parsed.units : null;
  if (!raw || !raw.length) return { ok: false, code: "BAD_SPLIT", message: "The split had no units." };
  if (raw.length > MAX_UNITS) return { ok: false, code: "TOO_MANY_UNITS", message: `A batch holds at most ${MAX_UNITS} units.` };
  const units = [];
  for (const unit of raw) {
    const files = Array.isArray(unit?.files) ? [...new Set(unit.files.map((file) => clean(file, 300)).filter(Boolean))] : [];
    const instruction = clean(unit?.instruction, 2000);
    if (!files.length || !instruction) return { ok: false, code: "BAD_UNIT", message: "Every unit needs files and an instruction." };
    units.push({ title: clean(unit?.title, 80) || instruction.slice(0, 60), files, instruction });
  }
  return { ok: true, units };
}

/**
 * Two agents in one file is a conflict with extra steps, so units that share a file become one
 * unit. The result has disjoint file sets, in the order the first member appeared.
 */
export function mergeOverlaps(units) {
  const groups = [];
  for (const unit of units) {
    const touching = groups.filter((group) => group.files.some((file) => unit.files.includes(file)));
    if (!touching.length) {
      groups.push({ ...unit, files: [...unit.files] });
      continue;
    }
    const [first, ...others] = touching;
    first.title = [first.title, unit.title].join(" + ").slice(0, 80);
    first.instruction = `${first.instruction}\n${unit.instruction}`;
    first.files = [...new Set([...first.files, ...unit.files])];
    for (const other of others) {
      first.title = [first.title, other.title].join(" + ").slice(0, 80);
      first.instruction = `${first.instruction}\n${other.instruction}`;
      first.files = [...new Set([...first.files, ...other.files])];
      groups.splice(groups.indexOf(other), 1);
    }
  }
  return groups;
}

/** The normalised units a batch will run, each with the name its worktree and branch use. */
export function planBatch({ goal, units }) {
  return mergeOverlaps(units).map((unit, index) => ({ ...unit, slug: `u${index + 1}`, goal }));
}

const git = (cwd, args) =>
  execFileSync("git", args, { cwd, stdio: ["ignore", "pipe", "pipe"], maxBuffer: 16 * 1024 * 1024 }).toString("utf8").trim();

/** Commit whatever a unit changed in its worktree, so there is something to merge. */
export function commitUnit({ path: worktreePath, message }) {
  if (!git(worktreePath, ["status", "--porcelain"])) return { ok: true, changed: false };
  git(worktreePath, ["add", "-A"]);
  git(worktreePath, ["-c", "user.name=Spectra", "-c", "user.email=spectra@localhost", "commit", "-qm", message]);
  return { ok: true, changed: true };
}

/**
 * Merge a unit's branch into the checked-out branch, only when that checkout is clean. A conflict
 * is aborted and reported by path; the worktree and its branch are kept for the owner to look at.
 */
export function mergeBranch({ repoRoot, branch }) {
  if (git(repoRoot, ["status", "--porcelain"]))
    return { ok: false, code: "PARENT_DIRTY", message: "The repository has uncommitted changes, so I did not merge into it." };
  try {
    git(repoRoot, ["-c", "user.name=Spectra", "-c", "user.email=spectra@localhost", "merge", "--no-ff", "-m", `Merge ${branch}`, branch]);
    return { ok: true };
  } catch {
    let paths = [];
    try {
      paths = git(repoRoot, ["diff", "--name-only", "--diff-filter=U"]).split("\n").filter(Boolean);
    } catch {
      // The list of conflicting paths is a courtesy; the abort below is what matters.
    }
    try {
      git(repoRoot, ["merge", "--abort"]);
    } catch {
      // Nothing to abort when the merge never started.
    }
    return { ok: false, code: "CONFLICT", paths, message: `It conflicts in ${paths.join(", ") || "some files"}.` };
  }
}

/**
 * Runs the units one at a time, each in its own worktree: the isolation is from the owner's
 * checkout, not from each other for speed. It stops at the first unit that fails or cannot merge
 * and leaves the rest queued, so the state it reports is the state on disk.
 */
export async function runBatch({ db, parentId, repoRoot, units, worktrees, runner, merge = mergeBranch, commit = commitUnit, repo, mode = "auto", origin = "chat", now = Date.now }) {
  const insert = db.prepare("INSERT INTO code_jobs(session_id, kind, state, detail, created_at) VALUES (?, 'unit', 'queued', ?, ?)");
  const jobs = units.map((unit) => ({ unit, id: Number(insert.run(parentId, unit.title, now()).lastInsertRowid) }));
  const set = (id, state, detail = null) => {
    const ts = now();
    db.prepare("UPDATE code_jobs SET state = ?, detail = COALESCE(?, detail), started_at = CASE WHEN ? = 'running' THEN ? ELSE started_at END, finished_at = CASE WHEN ? IN ('done','failed','cancelled') THEN ? ELSE finished_at END WHERE id = ?").run(state, detail, state, ts, state, ts, id);
  };
  const report = [];
  for (const { unit, id } of jobs) {
    set(id, "running");
    const branch = `spectra/${parentId}-${unit.slug}`;
    const tree = worktrees.add({ repoRoot, branch, slug: `${parentId}-${unit.slug}` });
    if (!tree.ok) {
      set(id, "failed", `${unit.title}: ${tree.message ?? tree.code}`);
      report.push({ unit: unit.title, state: "failed", reason: tree.code });
      return { ok: false, stoppedAt: unit.title, report };
    }
    const started = runner.start({ repoPath: tree.path, repo, mode, goal: unit.instruction, origin, worktree: `${parentId}-${unit.slug}` });
    if (!started.ok) {
      set(id, "failed", `${unit.title}: ${started.message ?? started.code}`);
      report.push({ unit: unit.title, state: "failed", reason: started.code });
      return { ok: false, stoppedAt: unit.title, report };
    }
    await runner.settled(started.sessionId);
    const outcome = runner.state(started.sessionId);
    if (outcome.status !== "done") {
      set(id, "failed", `${unit.title}: the session ended ${outcome.status}`);
      report.push({ unit: unit.title, state: "failed", reason: outcome.status });
      return { ok: false, stoppedAt: unit.title, report };
    }
    const committed = commit({ path: tree.path, message: `spectra: ${unit.title}` });
    const merged = committed.changed ? merge({ repoRoot, branch }) : { ok: true };
    if (!merged.ok) {
      set(id, "failed", `${unit.title}: ${merged.message ?? merged.code}`);
      report.push({ unit: unit.title, state: "failed", reason: merged.code, paths: merged.paths ?? [], kept: tree.path });
      return { ok: false, stoppedAt: unit.title, report };
    }
    worktrees.remove({ repoRoot, path: tree.path, force: true });
    set(id, "done");
    report.push({ unit: unit.title, state: "done", verifyState: outcome.verifyState });
  }
  return { ok: true, report };
}
