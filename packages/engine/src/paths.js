import { existsSync, realpathSync } from "node:fs";
import path from "node:path";

const MAX_PATH = 400;

// A patch must never be able to rewrite the rules that judge it, nor reach into a
// dependency tree where nothing it writes would be reviewed.
const WRITE_DENY = /(^|\/)(\.git|\.spectra|node_modules)(\/|$)/i;
// The same secrets shell.js refuses to read, so a file tool cannot be the way round it.
const SECRET_PATH =
  /config\.env|(^|[\s/'"])\.env\b|\.ssh\b|id_rsa|id_ed25519|\/proc\/|\/etc\/(shadow|passwd|sudoers)|session|spectra\.db|baileys_store|store\.db|\.git-credentials|\.netrc|credentials|cookies|browser-profile/i;

// For projects the tool builds: only the files that really hold secrets.
export const GENERAL_SECRET_PATH =
  /(^|\/)\.env(\.(local|production|development|staging))?$|(^|\/)\.ssh(\/|$)|id_rsa|id_ed25519|\.git-credentials|(^|\/)\.netrc$/i;
export { SECRET_PATH };

function inside(root, target) {
  const rel = path.relative(root, target);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

/** Resolve a tool's relative path inside the repo, or say why it cannot. */
export function resolveInside(root, relative, { secretPattern = SECRET_PATH } = {}) {
  if (typeof relative !== "string" || !relative.trim())
    return { ok: false, code: "BAD_PATH", message: "Give a path, relative to the repository root." };
  const raw = relative.trim().replace(/\\/g, "/");
  if (raw.length > MAX_PATH) return { ok: false, code: "BAD_PATH", message: "That path is too long." };
  if (path.isAbsolute(raw) || /^[A-Za-z]:\//.test(raw))
    return { ok: false, code: "OUTSIDE_REPO", message: "Give a path relative to the repository root, not an absolute one." };

  const target = path.resolve(root, raw);
  if (!inside(root, target) && target !== root)
    return { ok: false, code: "OUTSIDE_REPO", message: "That path leaves the repository." };

  // A symlink inside the repo can point outside it; the real path is what counts.
  let existing = target;
  while (!existsSync(existing) && existing !== root) existing = path.dirname(existing);
  try {
    const realRoot = realpathSync(root);
    const realExisting = realpathSync(existing);
    if (realExisting !== realRoot && !inside(realRoot, realExisting))
      return { ok: false, code: "OUTSIDE_REPO", message: "That path leads outside the repository." };
  } catch {
    // The root itself is missing; the caller reports a missing repository.
  }

  const rel = path.relative(root, target).split(path.sep).join("/");
  if (secretPattern.test(rel))
    return { ok: false, code: "SECRET_PATH", message: "That file holds secrets or state, so I will not read or change it." };
  return { ok: true, path: target, relative: rel || "." };
}

/** True when a relative path may be written by a tool. */
export function writablePath(relative, { secretPattern = SECRET_PATH } = {}) {
  const rel = String(relative ?? "").replace(/\\/g, "/");
  if (!rel || rel === ".") return false;
  return !secretPattern.test(rel) && !WRITE_DENY.test(rel);
}
