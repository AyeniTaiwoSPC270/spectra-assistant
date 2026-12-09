import { DEFERRED, NEVER_RUN, gate } from "./safety.js";

export const STATUS = Object.freeze({
  PASS: "PASS",
  FAIL: "FAIL",
  SKIPPED: "SKIPPED",
  UNPROBED: "UNPROBED",
  STALE: "STALE",
});

/** Decide, for every registered tool, whether it runs, is skipped (with a reason) or is missing a probe. */
export function plan({ reference, live, probes, writes }) {
  const byTool = new Map(probes.map((probe) => [probe.tool, probe]));
  const rows = [];
  for (const tool of reference) {
    if (NEVER_RUN.has(tool)) {
      rows.push({ tool, status: STATUS.SKIPPED, reason: `never run: ${NEVER_RUN.get(tool)}` });
      continue;
    }
    if (DEFERRED.has(tool)) {
      rows.push({ tool, status: STATUS.SKIPPED, reason: DEFERRED.get(tool) });
      continue;
    }
    const probe = byTool.get(tool);
    if (!probe) {
      rows.push({ tool, status: STATUS.UNPROBED, reason: "no probe" });
      continue;
    }
    if (!live.has(tool)) {
      rows.push({ tool, status: STATUS.SKIPPED, reason: "not registered with the keys set here" });
      continue;
    }
    const verdict = gate({ probe, writes });
    rows.push(verdict.run ? { tool, probe } : { tool, status: STATUS.SKIPPED, reason: verdict.reason });
  }
  for (const probe of probes)
    if (!reference.has(probe.tool))
      rows.push({ tool: probe.tool, status: STATUS.STALE, reason: "probe names a tool that is not registered" });
  return rows;
}

export function withTimeout(ms, promise) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`no answer within ${ms} ms`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

/** Replaces any secret-looking environment value (6+ characters) in a string. */
export function makeRedactor(env) {
  const secrets = Object.entries(env)
    .filter(([key, value]) => /KEY|TOKEN|SECRET|PASS|USER|ID$/i.test(key) && String(value ?? "").length >= 6)
    .map(([, value]) => String(value))
    .sort((a, b) => b.length - a.length);
  return (text) => secrets.reduce((out, secret) => out.split(secret).join("[redacted]"), String(text));
}

/** What went wrong, in words that carry no answer body: the code and a short message only. */
function describe(result, redact) {
  if (!result || typeof result !== "object") return "no result object";
  const bits = [`ok=${result.ok}`];
  if (result.code) bits.push(`code=${result.code}`);
  if (result.message) bits.push(`message=${String(result.message).slice(0, 100)}`);
  return redact(`unexpected answer: ${bits.join(" ")}`);
}

export async function runRow({ row, kit, timeoutMs = 30_000, redact = (text) => text }) {
  const { probe } = row;
  const limit = probe.timeoutMs ?? timeoutMs;
  const started = performance.now();
  const done = (status, note = "") => ({ tool: row.tool, status, ms: Math.round(performance.now() - started), note });
  let result;
  try {
    if (probe.setup) await probe.setup(kit);
    const args = typeof probe.args === "function" ? await probe.args(kit) : (probe.args ?? {});
    result = await withTimeout(limit, Promise.resolve(kit.executeTool(row.tool, structuredClone(args))));
  } catch (error) {
    return done(STATUS.FAIL, redact(`threw ${error?.name || "Error"}: ${String(error?.message).slice(0, 100)}`));
  }
  let passed = false;
  try {
    passed = Boolean(probe.expect(result));
  } catch {
    passed = false;
  }
  const notes = [];
  if (!passed) notes.push(describe(result, redact));
  for (const step of probe.cleanup ? probe.cleanup(result) : []) {
    const undone = await withTimeout(limit, Promise.resolve(kit.executeTool(step.tool, step.args))).catch(() => null);
    if (!undone || undone.ok === false) notes.push(`cleanup ${step.tool} failed`);
  }
  return done(passed ? STATUS.PASS : STATUS.FAIL, notes.join("; "));
}
