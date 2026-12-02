/**
 * Her hands on a repository. The rules are hers and not negotiable in a conversation:
 * only a branch she owns, never the default branch, never a forced push, and nothing leaves
 * the machine until he has seen the diff and said go ahead.
 *
 * Every command is built here from validated parts. Nobody types a git command at her
 * through a tool, so no rule can be spelled away with a clever argument.
 */

const ALLOWED_REPO = /^[A-Za-z0-9._-]{1,64}$/;
const BRANCH = /^(?=[A-Za-z0-9._/-]{1,80}$)(?!.*\.\.)(?!.*\/\/)[A-Za-z0-9][A-Za-z0-9._/-]*$/;
const PROTECTED = new Set(["main", "master", "trunk", "develop", "release"]);

export const gitToolDefinitions = [
  {
    type: "function",
    function: {
      name: "git_clone",
      description:
        "Bring a repository into my workspace so I can work on it. Use the https URL. It lands in a folder I can then read, test and change.",
      parameters: {
        type: "object",
        properties: {
          url: { type: "string", description: "The repository URL, https form." },
          folder: { type: "string", description: "Folder name inside the workspace. Defaults to the repository name." },
        },
        required: ["url"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "git_status",
      description: "What is changed, what is untracked, and which branch the repository is on.",
      parameters: {
        type: "object",
        properties: { repo: { type: "string", description: "Folder inside my workspace." } },
        required: ["repo"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "git_diff",
      description: "Read the change I have made, so I can check my own work before offering it.",
      parameters: {
        type: "object",
        properties: {
          repo: { type: "string", description: "Folder inside my workspace." },
          paths: { type: "string", description: "Narrow it to one path or a glob." },
        },
        required: ["repo"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "git_branch",
      description:
        "Start a branch for this piece of work. It must begin with my prefix, and the default branch is never a target.",
      parameters: {
        type: "object",
        properties: {
          repo: { type: "string", description: "Folder inside my workspace." },
          name: { type: "string", description: "Branch name, starting with my prefix, like spectra/fix-login." },
        },
        required: ["repo", "name"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "git_commit",
      description: "Commit the change on my branch, with a message that says why it was made.",
      parameters: {
        type: "object",
        properties: {
          repo: { type: "string", description: "Folder inside my workspace." },
          message: { type: "string", description: "The commit message." },
          paths: { type: "string", description: "Stage only these paths. Everything changed by default." },
        },
        required: ["repo", "message"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "git_push",
      description:
        "Offer my branch to the remote. It never touches the default branch, never forces, and it waits for his go-ahead with the diff in front of him first.",
      parameters: {
        type: "object",
        properties: { repo: { type: "string", description: "Folder inside my workspace." } },
        required: ["repo"],
        additionalProperties: false,
      },
    },
  },
];

export function createGitTools({ env = process.env, shell = null, db = null, now = Date.now } = {}) {
  const enabled = Boolean(shell) && env.SPECTRA_GIT !== "off";
  const token = typeof env.GITHUB_BOT_TOKEN === "string" ? env.GITHUB_BOT_TOKEN.trim() : "";
  const prefix = (env.SPECTRA_GIT_BRANCH_PREFIX || "spectra/").trim();

  function audit(event, detail) {
    if (!db) return;
    try {
      db.prepare("INSERT INTO audit_log(ts, actor, event, detail) VALUES (?, 'owner', ?, ?)").run(
        Number(now()),
        event,
        JSON.stringify(detail),
      );
    } catch {
      // Never let the record of a git action decide whether it happened.
    }
  }

  const redact = (text) => (token ? String(text).split(token).join("***") : String(text));

  function repoDir(repo) {
    const name = String(repo || "").trim();
    if (!ALLOWED_REPO.test(name))
      return { error: "That repository name is not one I keep in my workspace." };
    const dir = shell.resolveInside(name);
    if (!dir) return { error: `There is no repository called ${name} in my workspace yet.` };
    return { dir };
  }

  /**
   * The token travels as an HTTP header in git's own environment config, scoped to
   * github.com, for the one command that needs it. In the URL it ended up in
   * .git/config, and in the command line it ended up in the audit log.
   */
  const authEnv = token
    ? {
        GIT_CONFIG_COUNT: "1",
        GIT_CONFIG_KEY_0: "http.https://github.com/.extraheader",
        GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${token}`).toString("base64")}`,
      }
    : {};

  async function git(dir, args, { auth = false } = {}) {
    const result = await shell.exec(`git ${args}`, dir, auth ? { env: authEnv } : {});
    return {
      ...result,
      stdout: redact(result.stdout),
      stderr: redact(result.stderr),
    };
  }

  /**
   * An ssh remote needs no secret of ours: this machine already has a key the host trusts,
   * which is the difference between "I wrote it" and "I shipped it". An https remote is
   * the one that needs a token, so only that case is refused.
   */
  async function remoteKind(dir) {
    const remote = await git(dir, "remote get-url origin");
    const url = String(remote.stdout || "").trim();
    if (remote.exitCode !== 0 || !url) return { kind: "none", url: "" };
    if (/^git@[^:]+:/.test(url) || /^ssh:\/\//.test(url)) return { kind: "ssh", url };
    if (/^https?:\/\//.test(url)) return { kind: "https", url };
    return { kind: "other", url };
  }

  async function gitClone(args) {
    if (!enabled) return { ok: false, code: "GIT_OFF", message: "I do not have repository access in this setup." };
    const raw = String(args?.url || "").trim();
    let url;
    try {
      url = new URL(raw);
    } catch {
      return { ok: false, code: "BAD_URL", message: "That is not a repository URL." };
    }
    if (url.protocol !== "https:") return { ok: false, code: "BAD_URL", message: "Only https repository URLs work." };
    if (url.hostname !== "github.com" && url.hostname !== "gitlab.com")
      return { ok: false, code: "BAD_HOST", message: "I only clone from github.com or gitlab.com." };
    const folder = String(args?.folder || "").trim() || url.pathname.split("/").filter(Boolean).pop().replace(/\.git$/, "");
    if (!ALLOWED_REPO.test(folder)) return { ok: false, code: "BAD_FOLDER", message: "That folder name will not work." };
    if (shell.resolveInside(folder))
      return { ok: false, code: "ALREADY_THERE", message: `${folder} is already in my workspace.` };
    const workdir = shell.resolveInside(".");
    const result = await shell.exec(
      `git clone --depth 50 ${quote(`https://${url.hostname}${url.pathname}`)} ${quote(folder)}`,
      workdir,
      url.hostname === "github.com" ? { env: authEnv } : {},
    );
    audit("git_clone", { host: url.hostname, folder, ok: result.exitCode === 0 });
    if (result.exitCode !== 0)
      return {
        ok: false,
        code: "CLONE_FAILED",
        message: redact(`The clone failed: ${result.stderr || result.stdout}`).slice(0, 500),
      };
    return { ok: true, folder, message: `Cloned into ${folder}.`, confirmation: `${folder} is in my workspace.` };
  }

  async function gitStatus(args) {
    const { dir, error } = repoDir(args?.repo);
    if (error) return { ok: false, code: "NO_REPO", message: error };
    const result = await git(dir, "--no-pager status --porcelain=v1 -b");
    return { ok: true, repo: args.repo, status: result.stdout || "(clean)", exitCode: result.exitCode };
  }

  async function gitDiff(args) {
    const { dir, error } = repoDir(args?.repo);
    if (error) return { ok: false, code: "NO_REPO", message: error };
    const narrow = args?.paths ? ` -- ${quote(String(args.paths))}` : "";
    const result = await git(dir, `--no-pager diff --stat HEAD${narrow}`);
    const full = await git(dir, `--no-pager diff HEAD${narrow}`);
    // A file she just made is untracked, so it is missing from a diff of tracked changes.
    // Reporting it as "no change" would let her miss her own work.
    const untracked = (await git(dir, "ls-files --others --exclude-standard")).stdout.trim();
    const nothing = "(no change to tracked files)";
    return {
      ok: true,
      repo: args.repo,
      stat: result.stdout || nothing,
      diff: full.stdout || nothing,
      untracked: untracked || null,
    };
  }

  async function currentBranch(dir) {
    const result = await git(dir, "rev-parse --abbrev-ref HEAD");
    return result.exitCode === 0 ? result.stdout.trim() : null;
  }

  async function gitBranch(args) {
    const { dir, error } = repoDir(args?.repo);
    if (error) return { ok: false, code: "NO_REPO", message: error };
    const name = String(args?.name || "").trim();
    if (!BRANCH.test(name)) return { ok: false, code: "BAD_BRANCH", message: "That branch name is not valid." };
    if (PROTECTED.has(name))
      return { ok: false, code: "PROTECTED_BRANCH", message: `${name} is not a branch I work on.` };
    if (!name.startsWith(prefix))
      return {
        ok: false,
        code: "OUTSIDE_PREFIX",
        message: `My branches all start with ${prefix} so my work is always recognisable as mine.`,
      };
    const created = await git(dir, `checkout -b ${quote(name)}`);
    if (created.exitCode !== 0) {
      const switched = await git(dir, `checkout ${quote(name)}`);
      if (switched.exitCode !== 0)
        return { ok: false, code: "BRANCH_FAILED", message: created.stderr || "The branch could not be created." };
    }
    audit("git_branch", { repo: args.repo, branch: name });
    return { ok: true, branch: name, confirmation: `On ${name}.` };
  }

  async function gitCommit(args) {
    const { dir, error } = repoDir(args?.repo);
    if (error) return { ok: false, code: "NO_REPO", message: error };
    const branch = await currentBranch(dir);
    if (!branch) return { ok: false, code: "NO_BRANCH", message: "That folder is not a repository." };
    if (PROTECTED.has(branch) || !branch.startsWith(prefix))
      return {
        ok: false,
        code: "PROTECTED_BRANCH",
        message: `I do not commit on ${branch}. My work goes on a ${prefix} branch, made with git_branch first.`,
      };
    const message = String(args?.message || "").trim().slice(0, 2000);
    if (!message) return { ok: false, code: "EMPTY_MESSAGE", message: "A commit needs a message that says why." };
    const stage = await git(dir, args?.paths ? `add -A -- ${quote(String(args.paths))}` : "add -A");
    if (stage.exitCode !== 0) return { ok: false, code: "STAGE_FAILED", message: stage.stderr || "Nothing staged." };
    const result = await git(dir, `commit -m ${quote(message)}`);
    audit("git_commit", { repo: args.repo, branch, ok: result.exitCode === 0 });
    if (result.exitCode !== 0)
      return { ok: false, code: "COMMIT_FAILED", message: (result.stdout + result.stderr).slice(0, 500) };
    return {
      ok: true,
      branch,
      message,
      confirmation: `Committed on ${branch}.`,
      output: result.stdout,
    };
  }

  async function gitPush(args) {
    const { dir, error } = repoDir(args?.repo);
    if (error) return { ok: false, code: "NO_REPO", message: error };
    let remote = await remoteKind(dir);
    // Clones made before the header change carry the token in their remote URL. It is
    // taken out here, so the file on disk stops holding it from the next push on.
    if (remote.kind === "https" && /\/\/[^/@]+@/.test(remote.url)) {
      const clean = remote.url.trim().replace(/\/\/[^/@]+@/, "//");
      await git(dir, `remote set-url origin ${quote(clean)}`);
      remote = { kind: "https", url: clean };
    }
    if (!token && remote.kind !== "ssh")
      return {
        ok: false,
        code: "NO_TOKEN",
        message:
          remote.kind === "https"
            ? "That remote is https and I have no token of my own, so I cannot push. An ssh remote would use the key this machine already has. Nothing left the machine."
            : "That repository has no origin I can push to. Nothing left the machine.",
      };
    const branch = await currentBranch(dir);
    if (!branch) return { ok: false, code: "NO_BRANCH", message: "That folder is not a repository." };
    if (PROTECTED.has(branch))
      return { ok: false, code: "PROTECTED_BRANCH", message: `Never ${branch}. My work is offered on a branch.` };
    if (!branch.startsWith(prefix))
      return { ok: false, code: "OUTSIDE_PREFIX", message: `Only my own ${prefix} branches are ever pushed.` };
    const stat = await git(dir, `--no-pager diff --stat origin/HEAD..HEAD`);
    const ahead = await git(dir, `--no-pager log --oneline --max-count=10 origin/HEAD..HEAD`);
    // Where it goes is part of what he agrees to: a remote changed since the clone
    // would otherwise be approved without being seen.
    const destination = redact(remote.url).replace(/\/\/[^/@]*@/, "//");
    const asked = shell.requestApproval({
      label: `git push origin ${branch} (${destination})`,
      detail: { repo: args.repo, branch },
      run: async () => {
        const remote = await git(dir, `push origin ${quote(branch)}`, { auth: true });
        audit("git_push", { repo: args.repo, branch, ok: remote.exitCode === 0 });
        return {
          ok: remote.exitCode === 0,
          branch,
          message:
            remote.exitCode === 0
              ? `Pushed ${branch}.`
              : `The push was refused: ${(remote.stderr || remote.stdout).slice(0, 400)}`,
          output: remote.stdout,
          code: remote.exitCode === 0 ? undefined : "PUSH_FAILED",
        };
      },
    });
    return {
      ok: false,
      code: "NEEDS_APPROVAL",
      id: asked.id,
      branch,
      stat: stat.stdout || "(nothing committed yet)",
      commits: ahead.stdout || "(nothing ahead)",
      remote: destination,
      message: `I want to push ${branch} to ${destination}. What he is agreeing to:\n${stat.stdout || "(nothing committed yet)"}\n${ahead.stdout || ""}\nIt is number ${asked.id}: "go ahead ${asked.id}" pushes it, "cancel ${asked.id}" drops it. Until then it stays on this machine.`,
      confirmation: `Push of ${branch} is waiting on his go-ahead, number ${asked.id}.`,
    };
  }

  const handlers = {
    git_clone: gitClone,
    git_status: gitStatus,
    git_diff: gitDiff,
    git_branch: gitBranch,
    git_commit: gitCommit,
    git_push: gitPush,
  };

  return {
    toolDefinitions: gitToolDefinitions,
    handles: (name) => Object.hasOwn(handlers, name),
    enabled,
    prefix,
    hasToken: Boolean(token),
    async execute(name, args) {
      const handler = handlers[name];
      if (!handler) return { ok: false, code: "UNKNOWN_TOOL", message: `There is no tool named ${name}.` };
      try {
        return await handler(args || {});
      } catch (error) {
        return { ok: false, code: "GIT_FAILED", message: redact(`That git step failed: ${error.message}`) };
      }
    },
  };
}

function quote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}
