// scripts/livecheck/probes/tier2.js
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { cleanAnswer, gotFile, okResult } from "../expect.js";

/**
 * Tools that change state. They run against a temp database and a temp workspace that are
 * deleted at the end, so nothing here can reach live data. Anything that delivers to a chat
 * is on the never-run list, not here.
 */
const write = (tool, args, expect = okResult, extra = {}) => ({ tool, tier: 2, args, expect, ...extra });
const undoWith = (tool, argsFrom) => (result) => (result?.ok ? [{ tool, args: argsFrom(result) }] : []);

function seedRepo(kit) {
  const dir = path.join(kit.workspace, "livecheck-repo");
  if (existsSync(path.join(dir, ".git"))) return;
  mkdirSync(dir, { recursive: true });
  const git = (...args) => execFileSync("git", args, { cwd: dir, stdio: "ignore" });
  git("init");
  git("config", "user.email", "livecheck@example.invalid");
  git("config", "user.name", "livecheck");
  writeFileSync(path.join(dir, "a.txt"), "one\n");
  git("add", ".");
  git("commit", "-m", "seed");
  writeFileSync(path.join(dir, "a.txt"), "two\n");
}

// draft_message only resolves a name that is an allowed-to-send chat, so seed one in the temp DB.
function seedRecipient(kit) {
  kit.db
    .prepare("INSERT OR IGNORE INTO chat_access(jid, label, can_read, can_send, updated_at) VALUES (?, ?, 0, 1, ?)")
    .run("2340000000001@s.whatsapp.net", "Livecheck", Date.now());
}

export const tier2 = [
  // Memory, goals, reminders: each is undone by its own undo tool, which tests that tool too.
  write("remember", { content: "livecheck marker memory" }, okResult, {
    cleanup: () => [{ tool: "forget_memory", args: { match: "livecheck marker memory" } }],
  }),
  write("add_goal", { title: "livecheck goal" }, okResult, { cleanup: undoWith("drop_goal", (r) => ({ id: r.id })) }),
  write("add_reminder", { text: "livecheck reminder", due_local: "2099-01-01T09:00" }, okResult, {
    cleanup: undoWith("cancel_reminder", (r) => ({ id: r.id })),
  }),
  write("add_event", { title: "livecheck event", start_local: "2099-01-01T09:00" }),
  write("add_win", { text: "livecheck win" }),
  write("update_profile", { fact: "livecheck profile fact" }),
  write("set_instruction", { text: "livecheck instruction" }, okResult, { cleanup: undoWith("clear_instruction", (r) => ({ id: r.id })) }),
  write("remember_lesson", { kind: "worked", text: "livecheck lesson" }, okResult, { cleanup: undoWith("drop_lesson", (r) => ({ id: r.id })) }),
  write("remember_person_fact", { person: "Livecheck Person", fact: "likes tests" }, cleanAnswer),
  write("note_choice", { choice: "livecheck choice" }),
  write("set_emotion", { label: "happy", intensity: 0.5 }),
  write("set_mood", { mood: "calm", intensity: 3 }),
  write("draft_message", { recipient: "Livecheck", text: "hello from the live check" }, okResult, { setup: seedRecipient }),
  write("schedule_task", { title: "livecheck task", instruction: "do nothing", timing: "once", when_local: "2099-01-01T09:00", output: "silent" }, okResult, {
    cleanup: undoWith("manage_task", (r) => ({ id: r.id, action: "cancel" })),
  }),

  // Files built locally.
  write("make_pdf", { title: "livecheck", pages: [{ html: "<h1>Livecheck</h1><p>It works.</p>" }] }, gotFile("pdf")),
  write("make_picture", { svg: '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="red"/></svg>', format: "png" }, okResult),

  // One paid call each, at most.
  write("generate_image", { prompt: "a small red square on white", aspect: "square" }, okResult, { timeoutMs: 90_000 }),
  write("compose_music", { prompt: "a two second soft chime", length: "short" }, okResult, { timeoutMs: 120_000 }),

  // Shell and git, in the scratch workspace only. The shell command is fixed and harmless.
  write("run_command", { command: "echo livecheck" }, (r) => r?.ok === true && JSON.stringify(r).includes("livecheck")),
  write("git_clone", { url: "https://github.com/octocat/Hello-World.git", folder: "livecheck-clone" }, okResult, { timeoutMs: 60_000 }),
  write("git_status", { repo: "livecheck-repo" }, okResult, { setup: seedRepo }),
  write("git_diff", { repo: "livecheck-repo" }, okResult, { setup: seedRepo, timeoutMs: 60_000 }),
  write("git_branch", { repo: "livecheck-repo", name: "spectra/livecheck-branch" }, okResult, { setup: seedRepo, timeoutMs: 60_000 }),
  write("git_commit", { repo: "livecheck-repo", message: "livecheck commit" }, okResult, { setup: seedRepo, timeoutMs: 60_000 }),

  // Undo partners, probed directly with ids that do not exist. A clean refusal is the right answer.
  write("forget_memory", { id: 999999 }, cleanAnswer),
  write("complete_goal", { id: 999999 }, cleanAnswer),
  write("drop_goal", { id: 999999 }, cleanAnswer),
  write("cancel_reminder", { id: 999999 }, cleanAnswer),
  write("clear_instruction", { id: 999999 }, cleanAnswer),
  write("drop_lesson", { id: 999999 }, cleanAnswer),
  write("manage_task", { id: 999999, action: "cancel" }, cleanAnswer),
  write("remove_watcher", { id: 999999 }, cleanAnswer),
  write("clear_behaviour_rule", { id: 999999 }, cleanAnswer),
  write("drop_agent", { name: "livecheck-nobody" }, cleanAnswer),
  write("betting_settle", { id: 999999, result: "won" }, cleanAnswer),

  // Safe against the temp database, each undone by its partner where there is one.
  write("set_behaviour_rule", { effect: "tone", value: "calm and short", who: "Livecheck" }, okResult, {
    cleanup: () => [{ tool: "clear_behaviour_rule", args: { who: "Livecheck" } }],
  }),
  write("create_agent", { name: "livecheck-agent", role: "A throwaway agent made by the live check.", tools: ["web"] }, okResult, {
    cleanup: () => [{ tool: "drop_agent", args: { name: "livecheck-agent" } }],
  }),
  write("add_watcher", { kind: "web", target: "https://example.com", label: "livecheck watcher" }, okResult, {
    cleanup: undoWith("remove_watcher", (r) => ({ id: r.id })),
  }),
  // Mail is not configured in the kit, so this must refuse with EMAIL_NOT_CONFIGURED and draft nothing.
  write("draft_email_reply", { message_id: "<livecheck-none@invalid>", text: "livecheck" }, cleanAnswer),
  write("settings_propose", { key: "model.chat", value: "livecheck/none" }, cleanAnswer),
  write("betting_log", { selection: "livecheck selection", odds: 2, units: 1, match: "A v B", market: "1X2" }),
  write("choose_nickname", { name: "Livecheck" }),
  write("make_slides", { title: "Livecheck", slides: [{ title: "One", bullets: ["It works"] }] }, okResult),

  write("research_brief", { topic: "what the node:test runner is" }, okResult, { timeoutMs: 90_000 }),
];
