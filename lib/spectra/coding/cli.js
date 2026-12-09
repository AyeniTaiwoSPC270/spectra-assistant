import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { createCodeSessions } from "./session.js";
import { createCodingTools } from "./tools.js";
import { createCodeLoop } from "./loop.js";
import { createCodeCheckpoints } from "./checkpoints.js";
import { createHeavyQueue } from "./queue.js";
import { buildCodingPrompt } from "./context.js";
import { createCodeMemory } from "./memory.js";
import { gatherPromptInput } from "./gather.js";
import { readRules } from "./permissions.js";
import { createShellTools } from "../shell.js";

const LOCAL_COMMANDS = ["/mode", "/diff", "/tests", "/todo", "/status", "/quit"];

function git(root, args) {
  try {
    return execFileSync("git", args, { cwd: root, stdio: ["ignore", "pipe", "ignore"] }).toString("utf8").trim();
  } catch {
    return "";
  }
}

/** The REPL: one session in one repo, with the owner answering the questions. */
export async function runCli({ root, repo, mode, model, provider, db, caps = {}, resume = null, prompt = "> ", print = null, stream = process.stdout }) {
  const sessions = createCodeSessions({ db });
  const existing = resume ? sessions.get(resume) : sessions.active(repo);
  const session = existing ?? sessions.open({ repo, mode, model }).session;
  const memory = createCodeMemory({ db });
  const tools = createCodingTools({ root, session, sessionStore: sessions, sessionId: session.id, memory });
  const shell = createShellTools({ env: { ...process.env, SPECTRA_WORKSPACE: root } });
  const loop = createCodeLoop({ provider, tools, sessions, shell, db, checkpoints: createCodeCheckpoints({ db }), queue: createHeavyQueue() });
  const rules = readRules(existsSync(path.join(root, ".spectra", "code.json")) ? readFileSync(path.join(root, ".spectra", "code.json"), "utf8") : "");
  const branch = git(root, ["rev-parse", "--abbrev-ref", "HEAD"]);
  let currentMode = session.mode;

  const rl = createInterface({ input: process.stdin, output: stream });
  const approve = async ({ tool, args }) => {
    const answer = await rl.question(`\nAllow ${tool} ${args?.path ?? args?.command ?? ""}? [y/N] `);
    return /^y(es)?$/i.test(answer.trim());
  };

  const once = async (task) => {
    const system = buildCodingPrompt(
      gatherPromptInput({
        root,
        repo,
        branch,
        mode: currentMode,
        goal: task,
        memory,
        todos: sessions.todos(session.id),
        events: sessions.events(session.id).slice(-12),
      }),
    );
    const result = await loop.run({ session, goal: task, system, mode: currentMode, rules, approve, root, ...caps });
    const marker = result.verifyState === "unverified" ? " (unverified)" : "";
    stream.write(`\n${result.text}${marker}\n`);
    const diff = git(root, ["--no-pager", "diff", "--stat"]);
    if (diff) stream.write(`\n${diff}\n`);
    return result;
  };

  if (print) {
    const result = await once(print);
    rl.close();
    return result;
  }

  stream.write(`spectra code — ${repo}${branch ? ` (${branch})` : ""} — mode ${currentMode}\n`);
  for (;;) {
    const line = (await rl.question(`${repo} ${currentMode}${prompt}`)).trim();
    if (!line) continue;
    if (line === "/quit") break;
    if (line === "/mode") {
      currentMode = currentMode === "manual" ? "acceptEdits" : currentMode === "acceptEdits" ? "plan" : "manual";
      sessions.touch(session.id, { mode: currentMode });
      stream.write(`mode ${currentMode}\n`);
      continue;
    }
    if (line === "/diff") {
      stream.write(`${git(root, ["--no-pager", "diff"]) || "no changes"}\n`);
      continue;
    }
    if (line === "/tests") {
      stream.write(`${git(root, ["--no-pager", "diff", "--stat"]) || "no changes"}\n`);
      continue;
    }
    if (line === "/todo") {
      stream.write(`${sessions.todos(session.id).map((todo) => `[${todo.state}] ${todo.text}`).join("\n") || "empty"}\n`);
      continue;
    }
    if (line === "/status") {
      stream.write(`session ${session.id} · ${currentMode} · ${sessions.get(session.id).verifyState}\n`);
      continue;
    }
    if (line.startsWith("/")) {
      stream.write(`commands: ${LOCAL_COMMANDS.join(" ")}\n`);
      continue;
    }
    await once(line);
  }
  rl.close();
  sessions.close(session.id, { status: "done", verifyState: sessions.get(session.id).verifyState });
  return { status: "done" };
}

const describeEvent = (event) => `  ${event.kind}${event.tool ? ` ${event.tool}` : ""}${event.verdict ? ` (${event.verdict})` : ""}${event.resultCode ? ` ${event.resultCode}` : ""}`;

/**
 * The same session, driven over the server API: start it, print what happens as it happens,
 * answer approvals with the same [y/N] question, and say honestly how it ended. Nothing here
 * touches files; the server's runner owns the loop.
 */
export async function runRemoteCli({
  client,
  repo,
  mode,
  goal,
  stream = process.stdout,
  ask = async () => "n",
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  pollMs = 1000,
  maxPolls = Infinity,
}) {
  const started = await client.start({ repo, goal, mode });
  if (!started.ok) {
    stream.write(`That request failed: ${started.message}\n`);
    return { ok: false, code: started.code };
  }
  const id = started.sessionId;
  stream.write(`session ${id} started in ${repo} (${mode ?? "manual"})\n`);
  let seq = 0;
  const answered = new Set();
  for (let polls = 0; polls < maxPolls; polls += 1) {
    const events = await client.events(id, seq);
    if (events.ok) {
      for (const event of events.items) {
        stream.write(`${describeEvent(event)}\n`);
        seq = Math.max(seq, event.seq);
      }
    }
    const detail = await client.session(id);
    if (!detail.ok) {
      stream.write(`That request failed: ${detail.message}\n`);
      return { ok: false, code: detail.code };
    }
    for (const approval of detail.approvals ?? []) {
      if (answered.has(approval.id)) continue;
      answered.add(approval.id);
      const answer = await ask(`\nAllow ${approval.label || approval.tool}? [y/N] `);
      const allow = /^y(es)?$/i.test(String(answer).trim());
      const decided = await client.approve(approval.id, allow);
      if (!decided.ok) stream.write(`${decided.message}\n`);
    }
    if (detail.status !== "active") {
      const marker = detail.verifyState === "unverified" ? " (unverified)" : "";
      stream.write(`\nsession ${id} ${detail.status}${marker}\n`);
      // What the session ended by saying, since nobody was necessarily watching when it said it.
      if (detail.resultText) stream.write(`\n${detail.resultText}\n`);
      return { ok: true, status: detail.status, verifyState: detail.verifyState, text: detail.resultText ?? null };
    }
    await sleep(pollMs);
  }
  return { ok: true, status: "active" };
}
