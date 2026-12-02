import test from "node:test";
import assert from "node:assert/strict";
import { ALL_KEYS, BASE_ENV, buildAllTools } from "./fixtures/allTools.js";

/**
 * Every tool, with arguments its own schema accepts, against every way an upstream can
 * fail: a 500, a 404, an empty body, a timeout and an oversized answer. Each call must
 * come back as a result the turn can use, in bounded time, without a throw. Nothing
 * reaches the network: fetch is a fake for the whole file and no name is resolved.
 */

const FAULTS = {
  http500: () => new Response("upstream broke", { status: 500 }),
  http404: () => new Response("nope", { status: 404 }),
  empty: () => new Response("", { status: 200, headers: { "content-type": "application/json" } }),
  timeout: () => Promise.reject(Object.assign(new Error("The operation was aborted"), { name: "AbortError" })),
  oversized: () =>
    new Response("x".repeat(64 * 1024), {
      status: 200,
      headers: { "content-type": "text/html", "content-length": String(500 * 1024 * 1024) },
    }),
};

// Tools that cannot be called with a fake upstream: their failure modes are covered by
// their own suites (a real local shell / git repo / Chromium service / mail server).
const OWN_SUITE = new Set(["run_command", "git_clone", "git_status", "git_diff", "git_branch", "git_commit", "git_push"]);

/** A value the JSON schema accepts, built from the schema itself. */
function sample(schema = {}, name = "") {
  if (Array.isArray(schema.enum) && schema.enum.length) return schema.enum[0];
  const type = Array.isArray(schema.type) ? schema.type[0] : schema.type;
  if (type === "integer" || type === "number") return Math.max(Number(schema.minimum ?? schema.exclusiveMinimum ?? 0) + (schema.exclusiveMinimum !== undefined ? 1 : 0), 1);
  if (type === "boolean") return true;
  if (type === "array") return Array.from({ length: Math.max(1, Number(schema.minItems) || 1) }, () => sample(schema.items || { type: "string" }, name));
  if (type === "object" || schema.properties) {
    const out = {};
    for (const key of schema.required || []) out[key] = sample(schema.properties?.[key] || {}, key);
    return out;
  }
  const key = String(name).toLowerCase();
  if (/url|link|source|feed/.test(key)) return "https://example.com/item";
  if (/_local$|when/.test(key)) return "2026-12-02T08:00";
  if (/date/.test(key)) return "2026-12-01";
  if (/^at$|time/.test(key)) return "08:00";
  if (/symbol/.test(key)) return "AAPL";
  if (/from|to|currency|vs/.test(key)) return "USD";
  const text = "test";
  return schema.minLength && text.length < schema.minLength ? text.padEnd(schema.minLength, "x") : text;
}

function within(ms, promise) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`no answer within ${ms} ms`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

test("every tool answers every upstream failure with a usable result, in bounded time", { timeout: 600_000 }, async () => {
  const realFetch = globalThis.fetch;
  let fault = FAULTS.http500;
  let fetched = 0;
  globalThis.fetch = async () => {
    fetched += 1;
    return fault();
  };
  const kit = buildAllTools({ ...BASE_ENV, ...ALL_KEYS });
  const problems = [];
  const reached = new Set();
  try {
    for (const { source } of kit.sources) {
      if (!source?.execute) continue;
      for (const definition of source.toolDefinitions || []) {
        const name = definition.function.name;
        if (OWN_SUITE.has(name)) continue;
        const args = sample(definition.function.parameters, name);
        for (const [label, make] of Object.entries(FAULTS)) {
          fault = make;
          const before = fetched;
          let result;
          try {
            result = await within(20_000, Promise.resolve(source.execute(name, structuredClone(args))));
          } catch (error) {
            problems.push(`${name} / ${label}: ${error?.name || "error"}: ${String(error?.message).slice(0, 80)}`);
            continue;
          }
          if (fetched > before) reached.add(name);
          if (!result || typeof result !== "object" || typeof result.ok !== "boolean")
            problems.push(`${name} / ${label}: not a { ok } result`);
          else if (result.ok === false && /ZodError|TypeError|at \w+ \(|undefined is not/.test(String(result.message || "")))
            problems.push(`${name} / ${label}: internal wording "${String(result.message).slice(0, 60)}"`);
        }
      }
    }
  } finally {
    globalThis.fetch = realFetch;
    kit.close();
  }
  assert.deepEqual(problems, []);
  // The fake upstream was really in play for the network tools, not just refused early.
  assert.ok(reached.size >= 40, `only ${reached.size} tools reached the fake upstream: ${[...reached].join(" ")}`);
});
