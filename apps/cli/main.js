import { statSync } from "node:fs";
import path from "node:path";
import { MODES, createDriver, createFileAudit, createModel, defaultHome, isConfigured, loadConfig, openStore } from "../../packages/engine/src/index.js";
import { createTerminal } from "./terminal.js";
import { runSetup } from "./setup.js";

const HELP = [
  "/help            this list",
  "/mode [name]     show or set the mode (manual, acceptEdits, plan, auto)",
  "/plan            switch to plan mode: it will propose before it changes anything",
  "/undo            put the files back as they were before the last turn (needs a git repo with a commit)",
  "/diff            show what changed in git",
  "/preview         show the running preview and its recent output; /preview stop stops it",
  "/model           show the model; /model <name> to change it for this session",
  "/resume          list recent sessions for this folder",
  "/setup           change provider, model or key",
  "/quit            leave",
].join("\n");

const SAFE_MODES = ["manual", "acceptEdits", "plan", "auto"];

/** Flags that take a value, flags that do not, and the folder: a boolean flag must never swallow the folder. */
function parseArgs(argv) {
  const args = [...argv];
  const value = (name) => {
    const index = args.indexOf(name);
    if (index < 0) return null;
    const next = args[index + 1];
    const has = next !== undefined && !next.startsWith("--");
    args.splice(index, has ? 2 : 1);
    return has ? next : true;
  };
  const boolean = (name) => {
    const index = args.indexOf(name);
    if (index < 0) return false;
    args.splice(index, 1);
    return true;
  };
  const options = { mode: value("--mode"), model: value("--model"), resume: value("--resume"), print: value("--print"), ui: boolean("--ui"), yolo: boolean("--yolo") };
  return { options, target: args.find((arg) => !arg.startsWith("--")) ?? null };
}

/** Why a folder argument cannot be used, in words, or null when it is fine. */
function folderProblem(target) {
  if (/[\r\n\t]/.test(target))
    return "That folder path has a line break or tab in it (it probably wrapped when it was copied). Type it on one line, or cd into the folder and run this without a path.";
  let info;
  try {
    info = statSync(path.resolve(target));
  } catch {
    return `That folder does not exist: ${target}\nCreate it first (for example: mkdir "<folder>"), or cd into an existing folder and run this without a path.`;
  }
  return info.isDirectory() ? null : `That is not a folder: ${target}`;
}

export async function main(argv, { input = process.stdin, output = process.stdout, env = process.env, home = defaultHome(env), cwd = process.cwd(), createModelImpl = createModel } = {}) {
  const { options, target } = parseArgs(argv);
  const root = path.resolve(target ?? cwd);
  const terminal = createTerminal({ input, output });
  const say = (text) => terminal.write(text);

  const problem = target === null ? null : folderProblem(target);
  if (problem) {
    say(problem);
    terminal.close();
    return 1;
  }

  let config = loadConfig({ home, env });
  if (typeof options.model === "string") config = { ...config, model: options.model };
  if (!isConfigured(config)) {
    if (typeof options.print === "string" || !input.isTTY) {
      say("spectra-code is not set up yet. Run it in a terminal to choose a provider (setup), or set SPECTRA_CODE_PROVIDER, SPECTRA_CODE_MODEL and SPECTRA_CODE_API_KEY.");
      terminal.close();
      return 1;
    }
    config = await runSetup({ terminal, home, existing: config });
  }

  if (options.ui) {
    terminal.close();
    const { runWeb } = await import("../web/run.js");
    return runWeb({ root, home, config, createModelImpl, output });
  }

  const store = openStore(path.join(home, "sessions.db"));
  const audit = createFileAudit(path.join(home, "audit.log"));
  let model = createModelImpl(config);
  let streamedAny = false;
  const base = terminal.front();
  const front = {
    ...base,
    onText: (delta) => {
      streamedAny = true;
      base.onText(delta);
    },
  };
  const driver = createDriver({
    root,
    store,
    // Read live, so /model and /setup take effect on the next turn.
    model: { get label() { return model.label; }, generate: (request) => model.generate(request) },
    front,
    config,
    auditFn: audit,
    resumeId: typeof options.resume === "string" ? Number(options.resume) : null,
  });
  if (typeof options.mode === "string" && SAFE_MODES.includes(options.mode)) driver.setMode(options.mode);

  const finish = (code) => {
    driver.close();
    store.close();
    terminal.close();
    return code;
  };

  let running = false;
  let lastInterrupt = 0;
  terminal.onInterrupt(() => {
    if (running) {
      driver.stop();
      terminal.abortPrompt();
      say("\nstopping after the current step…");
      return;
    }
    if (Date.now() - lastInterrupt < 2000) {
      finish(130);
      process.exit(130);
    }
    lastInterrupt = Date.now();
    say("\n(press Ctrl-C again to exit)");
  });

  const turn = async (message) => {
    running = true;
    streamedAny = false;
    try {
      const result = await driver.send(message, { yolo: options.yolo });
      // Words that streamed are already on screen; a failed turn never streamed, so say it now.
      if (streamedAny && result.status !== "failed") output.write("\n");
      else say(result.text);
      const marker = result.verifyState === "unverified" ? " (unverified: no passing check after the last change)" : result.verifyState === "verified" ? " (verified)" : "";
      const stat = driver.diffStat();
      if (stat) say(`\n${stat}`);
      say(`${model.label} · ${driver.mode} · ${result.status}${marker}`);
      return result;
    } finally {
      running = false;
    }
  };

  if (typeof options.print === "string") {
    const result = await turn(options.print);
    return finish(result.status === "failed" ? 1 : 0);
  }

  say(`spectra code — ${path.basename(root)} — ${model.label} — mode ${driver.mode}. Type an idea, or /help.`);
  const waiting = driver.pending();
  if (waiting) {
    say("\nThere is a question from your last session that was never answered:");
    const answers = await front.ask(waiting.questions);
    if (answers) await turn(`Here are my answers to your earlier questions: ${JSON.stringify(answers)}. Continue from there.`);
  }

  for (;;) {
    const line = await terminal.prompt(`\n${path.basename(root)} ${driver.mode}> `);
    if (line === null) return finish(0);
    const text = line.trim();
    if (!text) continue;
    if (text === "/quit" || text === "/exit") return finish(0);
    if (text === "/help") { say(HELP); continue; }
    if (text === "/plan") { driver.setMode("plan"); say("mode plan"); continue; }
    if (text === "/mode" || text.startsWith("/mode ")) {
      const wanted = text.slice(5).trim();
      if (!wanted) { say(`mode ${driver.mode} (options: ${SAFE_MODES.join(", ")})`); continue; }
      if (!SAFE_MODES.includes(wanted) || !MODES.includes(wanted)) { say(`unknown mode "${wanted}". Options: ${SAFE_MODES.join(", ")}`); continue; }
      driver.setMode(wanted);
      say(`mode ${wanted}`);
      continue;
    }
    if (text === "/diff") { say(driver.diffStat() || "no changes (git diff is empty or this is not a git repository)"); continue; }
    if (text === "/preview" || text === "/preview stop") {
      const preview = driver.preview;
      const shot = preview.snapshot();
      if (text === "/preview stop") {
        if (shot.state === "ready" || shot.state === "starting" || shot.state === "failed") {
          preview.stop();
          say("preview stopped");
        } else say("nothing to stop");
        continue;
      }
      if (shot.state === "idle" || shot.state === "stopped") say("no preview is running. Ask for a web app, or have it start one.");
      else say([`preview ${shot.state}${shot.url ? `: ${shot.url}` : ""}${shot.reason ? ` (${shot.reason})` : ""}`, ...preview.logTail(20)].join("\n"));
      continue;
    }
    if (text === "/undo") {
      const undone = driver.undo();
      say(undone.ok ? `put ${undone.files} files back${undone.removed?.length ? `, removed ${undone.removed.length} new ones` : ""}` : `${undone.message || "could not undo"} (undo needs a git repository with at least one commit)`);
      continue;
    }
    if (text === "/resume") {
      const rows = driver.recent(5);
      say(rows.length ? `${rows.map((row) => `#${row.id} ${row.status} ${row.goal ?? ""}`).join("\n")}\nStart one again with: spectra-code --resume <id>` : "no earlier sessions here");
      continue;
    }
    if (text === "/model" || text.startsWith("/model ")) {
      const name = text.slice(6).trim();
      if (name) {
        config = { ...config, model: name };
        model = createModelImpl(config);
        say(`model ${model.label} (this session only; /setup saves a default)`);
      } else say(`model ${model.label}`);
      continue;
    }
    if (text === "/setup") {
      config = await runSetup({ terminal, home, existing: config });
      model = createModelImpl(config);
      say(`model ${model.label}`);
      continue;
    }
    if (text.startsWith("/")) { say("unknown command. /help lists them."); continue; }
    await turn(text);
  }
}
