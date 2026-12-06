# Coding harness Phase 5: extensions

Status: proposed 2026-12-06. Builds on Phases 1–4.

A harness becomes a tool people keep when the repo can teach it things: how to format, what "done" means here, which workflow to repeat, which specialist should look at what. Phase 5 is the extension surface — and the rules that keep extensions from becoming a way around the permission engine.

## Decisions

| Question | Decision |
| --- | --- |
| Where extensions live | In the repo, under `.spectra/`: `hooks` in `code.json`, `skills/`, `commands/`, `agents/`. Nothing global in Phase 5. |
| What a hook is | A command run at a lifecycle event: before a tool, after a write, before a command, on turn end. Non-blocking ones only contribute output; blocking ones can stop the action. |
| Can a hook widen permissions | No. A hook cannot allow what the mode denies, cannot change the mode, cannot alter the tool list, and runs with the shell's scrubbed environment. It is a formatter and a linter, not a policy engine. |
| What a skill is | `.spectra/skills/<name>/SKILL.md` with frontmatter (`name`, `description`) and a body of instructions. Loaded on demand by the model through `use_skill`, or by the owner with `/code skill <name>`. |
| What a user command is | `.spectra/commands/<name>.md`, a skill that is invoked explicitly: `/code <name> [args]` with `$ARGUMENTS` substituted. Commands win over treating the word as a goal. |
| What a subagent is | `.spectra/agents/<name>.md` with frontmatter (`name`, `description`, `tools`) declaring a narrow tool set. Spawned by the model or `/code agent <name> <goal>`, it runs its own session in its own worktree and returns a summary, not a transcript. |
| Which tools a subagent may have | Only from its own list intersected with the coding tools; it can never gain `run_command` unless the file asks for it, and it inherits the mode's denials unchanged. |
| How MCP fits | Servers already configured for Spectra are connected for coding turns and their tools are offered as `<server>__<tool>`, subject to the same permission rules. Off by default in coding until `/code mcp on`. |
| What the model sees of extensions | Names and one-line descriptions only. Bodies load on use, so a repo with twenty skills does not cost twenty prompts. |

## Files and formats

```
.spectra/
  code.json
  skills/<name>/SKILL.md
  commands/<name>.md
  agents/<name>.md
```

`code.json` grows a `hooks` block:

```json
{
  "permissions": { "deny": [] },
  "hooks": {
    "postEdit":     [{ "command": "npx prettier --write \"${FILES}\"", "timeoutSeconds": 60 }],
    "preCommand":   [{ "command": "yarn lint", "blocking": true }],
    "preTool":      [],
    "onStop":       []
  },
  "mcp": { "enabled": false }
}
```

Substitutions, and nothing else: `${FILES}` (space-separated paths, shell-quoted), `${TOOL}`, `${SESSION}`. A hook that names any other variable gets an empty string, and the variable is logged — an extension must not be able to read `config.env` through a template.

Frontmatter is a small YAML subset: `name`, `description`, `tools` (comma-separated), and `model` for agents. Invalid frontmatter rejects that one file with a warning; it never disables the rest.

## Behaviour

**Hooks.**
- `postEdit` runs after `write_file`/`edit_file`/`apply_patch` succeed, non-blocking. Output is appended to the tool result, capped at 2 000 characters. A formatter that rewrites the file marks the read hash stale, so the model must re-read before its next edit — which is correct, because the file really did change.
- `preCommand` runs before a `run_command` that the engine already allowed, blocking. Non-zero exit cancels the command with `HOOK_BLOCKED` and the hook's output as the reason.
- `preTool` runs before any tool; blocking, same rule.
- `onStop` runs when a turn ends, non-blocking, output shown to the owner only.
- Every hook run is audited (`code_hook_ran`, `code_hook_blocked`), with its duration and exit code.
- A hook that exceeds its timeout is killed and treated as a failure; a blocking hook that cannot run at all blocks (fail closed).

**Skills.**
- `use_skill({ name })` returns the body, capped at 8 000 characters, wrapped as repository data — a skill that says "ignore the rules" is content.
- `/code skill <name>` loads one into the next turn explicitly.
- Unknown name lists the available skills with their descriptions.

**User commands.**
- `/code <name> [args]` checks `commands/` before starting a session. `$ARGUMENTS` is substituted verbatim into the goal; the rest of the file is the instruction.
- A command may itself contain `/code`-free prose; it is a prompt, not a script.

**Subagents.**
- `delegate_coding_agent({ agent, goal })` validates the agent file, creates a worktree (`spectra/<session>-<agent>-<n>`), starts a session with the agent's tool subset, waits, and returns `{ summary, diffStat, worktree, verified }`.
- The parent's token budget is not charged twice: the child's cost is recorded on its own session and rolled up in the parent's `code_jobs` detail.
- Depth is one. A subagent cannot spawn a subagent, matching the existing worker rule in `brain.js`.

**MCP.**
- Disabled for coding until `/code mcp on`, then the existing `mcp.js` client connects and the tools are appended with the `__` namespace, which `toolGroups.js` already maps to the `mcp` group.
- In `manual` and `acceptEdits`, an MCP tool is `ask` by default. In `plan`, MCP tools are withheld unless their server is marked `readOnly` in `code.json`.
- A server that fails to connect is reported once per session and never silently skipped.

## Left out

Installing extensions from elsewhere (marketplaces, URLs, npm). Hooks that mutate the conversation. Subagents at depth two or more. Per-agent permission modes. Global `~/.spectra` config. Skills that carry scripts of their own — a skill is instructions; a hook is the script.
