import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { createCodeSessions } from "./session.js";
import { createCodingTools } from "./tools.js";
import { createCodeLoop } from "./loop.js";
import { buildCodingPrompt, readInstructions } from "./context.js";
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
  const tools = createCodingTools({ root, session, sessionStore: sessions, sessionId: session.id });
  const shell = createShellTools({ env: { ...process.env, SPECTRA_WORKSPACE: root } });
  const loop = createCodeLoop({ provider, tools, sessions, shell, db });
  const rules = readRules(existsSync(path.join(root, ".spectra", "code.json")) ? readFileSync(path.join(root, ".spectra", "code.json"), "utf8") : "");
  const instructions = readInstructions(() => readFileSync(path.join(root, "AGENTS.md"), "utf8"));
  const branch = git(root, ["rev-parse", "--abbrev-ref", "HEAD"]);
  let currentMode = session.mode;

  const rl = createInterface({ input: process.stdin, output: stream });
  const approve = async ({ tool, args }) => {
    const answer = await rl.question(`\nAllow ${tool} ${args?.path ?? args?.command ?? ""}? [y/N] `);
    return /^y(es)?$/i.test(answer.trim());
  };

  const once = async (task) => {
    const system = buildCodingPrompt({
      repo,
      branch,
      mode: currentMode,
      instructions,
      todos: sessions.todos(session.id),
      events: sessions.events(session.id).slice(-10),
    });
    const result = await loop.run({ session, goal: task, system, mode: currentMode, rules, approve, ...caps });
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
