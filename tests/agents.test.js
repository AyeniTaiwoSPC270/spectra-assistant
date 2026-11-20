import assert from "node:assert/strict";
import test from "node:test";
import { createAgentPool } from "../lib/spectra/agents.js";

const tool = (name) => ({ type: "function", function: { name, description: name, parameters: { type: "object", properties: {} } } });

test("two jobs run at the same time and report back in the order they were asked for", async () => {
  let running = 0;
  let peak = 0;
  const provider = {
    generate: async ({ messages }) => {
      running += 1;
      peak = Math.max(peak, running);
      await new Promise((resolve) => setTimeout(resolve, 30));
      running -= 1;
      return { text: `finished ${messages.at(-1).content}`, toolCalls: [] };
    },
  };
  const pool = createAgentPool({ provider, toolDefinitions: [], executeTool: async () => ({ ok: true }), maxConcurrency: 2 });
  const result = await pool.execute("delegate_tasks", {
    tasks: [
      { title: "first", instructions: "job one" },
      { title: "second", instructions: "job two" },
    ],
  });
  assert.equal(result.finished, 2);
  assert.equal(peak, 2, "both workers were in flight together");
  assert.deepEqual(
    result.reports.map((report) => report.title),
    ["first", "second"],
  );
});

test("a worker uses its tools and reports what it actually did", async () => {
  let round = 0;
  const used = [];
  const provider = {
    generate: async () =>
      round++ === 0
        ? { text: "", toolCalls: [{ name: "web_search", args: { query: "x" } }] }
        : { text: "Found the answer.", toolCalls: [] },
  };
  const pool = createAgentPool({
    provider,
    toolDefinitions: [tool("web_search")],
    executeTool: async (name) => {
      used.push(name);
      return { ok: true, text: "some result" };
    },
  });
  const result = await pool.execute("delegate_tasks", { tasks: [{ title: "look it up", instructions: "search for x" }] });
  assert.deepEqual(used, ["web_search"]);
  assert.match(result.reports[0].text, /Found the answer/);
  assert.deepEqual(result.reports[0].used, ["web_search"]);
});

test("a worker is never offered the delegation tool, so the fan-out stays one level deep", async () => {
  const seen = [];
  const provider = {
    generate: async ({ tools }) => {
      seen.push(tools.map((entry) => entry.function.name));
      return { text: "ok", toolCalls: [] };
    },
  };
  const pool = createAgentPool({
    provider,
    toolDefinitions: [tool("delegate_tasks"), tool("web_search")],
    executeTool: async () => ({ ok: true }),
  });
  await pool.execute("delegate_tasks", { tasks: [{ title: "one", instructions: "do it" }] });
  assert.deepEqual(seen[0], ["web_search"]);
});

test("a worker that never finishes is cut off instead of holding the turn open", async () => {
  let clock = 0;
  const provider = {
    generate: async () => {
      clock += 50_000;
      return { text: "", toolCalls: [{ name: "fetch_url", args: {} }] };
    },
  };
  const pool = createAgentPool({
    provider,
    toolDefinitions: [tool("fetch_url")],
    executeTool: async () => ({ ok: true }),
    deadlineMs: 60_000,
    now: () => clock,
  });
  const result = await pool.execute("delegate_tasks", { tasks: [{ title: "slow", instructions: "keep going" }] });
  assert.equal(result.finished, 0);
  assert.equal(result.reports[0].ok, false);
  assert.match(result.reports[0].text, /time/i);
});
