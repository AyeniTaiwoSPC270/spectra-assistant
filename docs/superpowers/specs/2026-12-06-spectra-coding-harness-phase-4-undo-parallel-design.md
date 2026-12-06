# Coding harness Phase 4: undo and parallelism

Status: proposed 2026-12-06. Builds on Phases 1–3.

An agent that can edit twenty files in a minute needs one command that puts them back, and a machine with one core needs a queue rather than enthusiasm. Phase 4 is about reversibility and honest concurrency.

## Decisions

| Question | Decision |
| --- | --- |
| What a checkpoint is | A commit object holding the whole working tree (tracked and untracked, gitignored files excluded) on a private ref `refs/spectra/<session>/<seq>`. Built with a temporary index, so `HEAD`, the branch and the working tree are untouched. |
| When one is taken | Before the first write of every turn, and again after a turn that changed files. A turn that changed nothing adds nothing. |
| What `/code undo` restores | The files, exactly: tracked files are restored from the checkpoint tree and files created since are deleted. `HEAD` does not move, so no commit is rewritten and nothing is pushed by accident. |
| What undo does to the conversation | Appends a `rollback` event and a line to the next prompt. It does not delete history: the event log is the record of what happened, including the mistake and the undo. |
| How a parallel task gets its own files | A git worktree per task under `.spectra/worktrees/<slug>` on branch `spectra/<session>-<n>`. Worktrees are removed when the task ends clean, and at most three exist at once. |
| How many things run at once | Two sessions, one heavy command. Every build, install and test suite goes through one FIFO queue, so a second session waits rather than making the first one lie about its timings. |
| What batch mode is | `/code batch <goal>` asks the model to split the goal into at most four independent units, each in its own worktree, run one at a time, merged in order into the session's branch when clean. A conflict stops the batch and reports which unit could not merge. |
| What happens if the machine dies mid-batch | Units that finished stay in `code_jobs` as `done`; the running one is closed as `failed` on recovery, exactly like a session. |

## Data

Migration 043:

- `code_checkpoints(id INTEGER PK, session_id INTEGER, seq INTEGER, commit_sha TEXT, created_at INTEGER, label TEXT)`. Unique on `(session_id, seq)`.
- `code_jobs(id INTEGER PK, session_id INTEGER, kind TEXT, state TEXT, detail TEXT, created_at INTEGER, started_at INTEGER, finished_at INTEGER)`. `kind` is `batch`, `unit` or `command`; `state` is `queued`, `running`, `done`, `failed`, `cancelled`.

## Checkpoint mechanics

`git stash create` writes no ref and ignores untracked files, and `git commit` needs `HEAD` to move or a `-m` on a detached state. So the checkpoint is built explicitly:

```
GIT_INDEX_FILE=<tmp> git add -A
GIT_INDEX_FILE=<tmp> git write-tree
git commit-tree <tree> -p HEAD -m "spectra checkpoint <seq>"
git update-ref refs/spectra/<session>/<seq> <commit>
```

`GIT_INDEX_FILE` keeps the real index untouched, so a checkpoint can be taken while the owner has staged work without disturbing it. A repo with no commits yet has no `HEAD` to parent from, and the checkpoint is refused with `NO_COMMITS` — the tool tells the model to make the first commit rather than pretending.

Restore:

1. `git ls-tree -r --name-only <sha>` gives the files that should exist.
2. `git checkout <sha> -- .` restores their contents.
3. Files listed by `git ls-files -o --exclude-standard` that are not in that set are deleted — they were created after the checkpoint.
4. Deletions between the checkpoint and now are restored by step 2.

Checked before acting: the repo must be the session's repo, the checkpoint must belong to that session, and the working tree must not be mid-merge (`MERGE_HEAD` present means stop).

## The heavy-command queue

`lib/spectra/coding/queue.js` is a single FIFO with `run(label, fn)` returning a promise, `depth()`, and `current()`. Every `run_command` whose `shell.classify` verdict is not `run`, plus any `npm|yarn|pnpm test`, goes through it. A queued command emits `code_event` with `kind: "queued"` and its position, so the app can show "waiting behind a test run" instead of a spinner that explains nothing.

The queue is per process, so it is per server — which is the right scope, because the contention is the CPU.

## Worktrees

`add({ repoRoot, branch, slug })` runs `git worktree add <path> -b <branch>` and returns the new root. `remove({ repoRoot, path, force })` refuses to remove a dirty worktree unless forced, and always runs `git worktree prune` after. Branch names follow the existing `git.js` rules: never a protected branch, always `spectra/…`.

Disk: a worktree shares the object store but duplicates a checkout; three at once is bounded deliberately, because 31 GB is not infinite and `node_modules` is not shared.

## Batch mode

1. One model call splits the goal into units: `{ units: [{ title, files, instruction }] }`, at most four, each naming the files it expects to touch.
2. Units whose file sets overlap are merged into one unit — two agents in one file is a conflict with extra steps.
3. Each unit gets a worktree, a session row (same `code_session` parent, `worktree` set) and a job row.
4. They run **one at a time**. Parallelism here is about isolation from the owner's working tree, not about CPU, which there is one of.
5. Merging: the base branch is merged forward only if the parent worktree is clean. On conflict the batch stops, keeps the worktree, and reports the conflicting paths so the owner can look.

## Commands

| Command | Does |
| --- | --- |
| `/code checkpoints` | The last five with their sequence numbers and labels. |
| `/code undo [n]` | Restores the `n`th most recent checkpoint (default 1) and says what changed. |
| `/code bg <goal>` | Starts a session and returns at once, as `/code` does but with an explicit "it runs while you do other things" reply. |
| `/code queue` | What is running, what is waiting, and for how long. |
| `/code batch <goal>` | The split-and-merge flow above. |
| `/code jobs` | Recent batch units and their states. |

## Left out

Parallel *execution* on one core (queued, not simultaneous, and said so). Automatic conflict resolution. Rebasing or rewriting history. Undo across a merge. Remote worktrees.
