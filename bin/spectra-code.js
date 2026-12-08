#!/usr/bin/env node
import { existsSync } from "node:fs";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createProvider } from "../lib/spectra/providers/index.js";
import { createInterface } from "node:readline/promises";
import { runCli, runRemoteCli } from "../lib/spectra/coding/cli.js";
import { createRemoteClient } from "../lib/spectra/coding/client.js";

const args = process.argv.slice(2);
const flag = (name, fallback = null) => {
  const index = args.indexOf(name);
  if (index < 0) return fallback;
  const value = args[index + 1];
  args.splice(index, value && !value.startsWith("--") ? 2 : 1);
  return value && !value.startsWith("--") ? value : true;
};

const requestedMode = flag("--mode", "manual");
const model = flag("--model", null);
const resume = flag("--resume", null);
const print = flag("--print", null);
const server = flag("--server", process.env.SPECTRA_CODE_SERVER || null);
const token = flag("--token", process.env.SPECTRA_CODE_TOKEN || null);
const target = args[0] && !args[0].startsWith("--") ? args[0] : process.cwd();
const root = path.resolve(target);

// Full auto needs a deliberate marker in the repository or the environment. Without it
// the session starts in auto and says so, rather than granting what nobody asked for.
const bypassAllowed =
  existsSync(path.join(root, ".spectra", "bypass-ok")) || process.env.SPECTRA_CODE_BYPASS === "1";
const mode = requestedMode === "bypassPermissions" && !bypassAllowed ? "auto" : requestedMode;
if (requestedMode === "bypassPermissions" && !bypassAllowed)
  console.warn("bypassPermissions needs .spectra/bypass-ok (or SPECTRA_CODE_BYPASS=1); starting in auto.");

// With a server configured the loop runs there; this process opens no database and builds
// no provider, so it needs nothing but a name and a token.
if (typeof server === "string") {
  if (typeof token !== "string") {
    console.error("--server needs --token (or SPECTRA_CODE_TOKEN).");
    process.exit(1);
  }
  const client = createRemoteClient({ base: server, token });
  const repo = path.basename(root);
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const ask = (question) => rl.question(question);
  let failed = false;
  if (typeof print === "string") {
    failed = !(await runRemoteCli({ client, repo, mode, goal: print, ask })).ok;
  } else {
    for (;;) {
      const line = (await rl.question(`${repo} ${mode}> `).catch(() => "/quit")).trim();
      if (line === "/quit") break;
      if (line) await runRemoteCli({ client, repo, mode, goal: line, ask });
    }
  }
  rl.close();
  process.exit(failed ? 1 : 0);
}

const db = openSpectraDb();
const provider = createProvider({ db });

// The spec's caps: bounded steps, bounded money, bounded minutes. Exported as env so the
// server can loosen or tighten them without a code change.
const caps = {
  maxIterations: Number(process.env.SPECTRA_CODE_MAX_ITERATIONS) || 60,
  costCapUsd: Number(process.env.SPECTRA_CODE_COST_CAP_USD) || 2,
  wallClockMs: Number(process.env.SPECTRA_CODE_WALL_CLOCK_MS) || 20 * 60_000,
};

await runCli({ root, repo: path.basename(root), mode, model, provider, db, caps, resume, print: print === true ? null : print });
