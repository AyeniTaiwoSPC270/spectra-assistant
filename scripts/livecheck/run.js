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
  for (const tool of live)
    if (!reference.has(tool))
      rows.push({ tool, status: STATUS.UNPROBED, reason: "missing from the reference registry: add its key to ALL_KEYS" });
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

const SECRET_KEY = /KEY|TOKEN|SECRET|PASS|PWD|AUTH|SID|COOKIE|CREDENTIAL|PRIVATE|DSN|SESSION|USER|ID$|_URL$/i;

/**
 * Replaces secret-looking values: env values of 6+ characters under a secret-looking key,
 * plus every extraSecrets value of 8+ characters (whatever its key). Each secret is also
 * hidden in its URL-encoded form.
 */
export function makeRedactor(env, extraSecrets = []) {
  const found = new Set();
  const add = (value) => {
    found.add(value);
    found.add(encodeURIComponent(value));
  };
  for (const [key, value] of Object.entries(env ?? {})) {
    const text = String(value ?? "");
    if (SECRET_KEY.test(key) && text.length >= 6) add(text);
  }
  for (const value of extraSecrets) {
    const text = String(value ?? "");
    if (text.length >= 8) add(text);
  }
  const secrets = [...found].filter((text) => text.length > 0).sort((a, b) => b.length - a.length);
  return (text) => secrets.reduce((out, secret) => out.split(secret).join("[redacted]"), String(text));
}

/** What went wrong, in words that carry no answer body: key names, or a code and a short message. */
function describe(result, redact) {
  if (!result || typeof result !== "object") return "no result object";
  if (result.ok === true) return redact(`expectation not met (ok=true; fields: ${Object.keys(result).join(",")})`);
  const bits = [`ok=${result.ok}`];
  if (result.code) bits.push(`code=${result.code}`);
  if (result.message) bits.push(`message=${redact(String(result.message)).slice(0, 100)}`);
  return redact(`unexpected answer: ${bits.join(" ")}`);
}

const NOT_CONFIGURED = /NOT_CONFIGURED|^NO_\w*_KEY$/;

export async function runRow({ row, kit, timeoutMs = 30_000, redact = (text) => text }) {
  const { probe } = row;
  const limit = probe.timeoutMs ?? timeoutMs;
  const started = performance.now();
  const done = (status, note = "") => ({ tool: row.tool, status, ms: Math.round(performance.now() - started), note });
  let result;
  try {
    result = await withTimeout(
      limit,
      (async () => {
        if (probe.setup) await probe.setup(kit);
        const args = typeof probe.args === "function" ? await probe.args(kit) : (probe.args ?? {});
        return kit.executeTool(row.tool, structuredClone(args));
      })(),
    );
  } catch (error) {
    if (NOT_CONFIGURED.test(String(error?.code ?? ""))) return done(STATUS.SKIPPED, `not configured here: ${error.code}`);
    return done(STATUS.FAIL, redact(`threw ${error?.name || "Error"}: ${String(error?.message)}`).slice(0, 160));
  }
  let passed = false;
  try {
    passed = Boolean(await probe.expect(result));
  } catch {
    passed = false;
  }
  if (!passed && result?.ok === false && NOT_CONFIGURED.test(String(result.code ?? "")))
    return done(STATUS.SKIPPED, `not configured here: ${result.code}`);
  const notes = [];
  let leaked = false;
  if (!passed) notes.push(describe(result, redact));
  let plan = [];
  try {
    plan = probe.cleanup ? await probe.cleanup(result) : [];
  } catch {
    leaked = true;
    notes.push("cleanup plan threw");
  }
  for (const step of plan ?? []) {
    const undone = await withTimeout(limit, Promise.resolve(kit.executeTool(step.tool, step.args))).catch(() => null);
    if (!undone || undone.ok === false) {
      leaked = true;
      notes.push(`cleanup ${step.tool} failed`);
    }
  }
  return done(passed && !leaked ? STATUS.PASS : STATUS.FAIL, notes.join("; "));
}
