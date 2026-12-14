import test from "node:test";
import assert from "node:assert/strict";
import { ALL_KEYS, BASE_ENV, buildAllTools } from "./fixtures/allTools.js";
import { toAnthropicTools } from "../lib/spectra/providers/anthropic.js";
import { RUN_EXCLUDED_TOOLS } from "../lib/spectra/runner.js";
import { classifyTool } from "../lib/spectra/autonomy.js";

/**
 * The whole tool surface at once. Duplicate names were a real outage (Anthropic
 * refuses the request), and every tool a model can name must answer a bad argument
 * with a result the turn can use, never a throw and never a network call.
 */

function withKit(env, fn) {
  const kit = buildAllTools(env);
  return Promise.resolve(fn(kit)).finally(() => kit.close());
}

function namesOf(kit) {
  return kit.definitions().map(({ definition }) => definition.function.name);
}

test("every tool name is unique with no keys and with every key", async () => {
  for (const env of [BASE_ENV, { ...BASE_ENV, ...ALL_KEYS }]) {
    await withKit(env, (kit) => {
      const names = namesOf(kit);
      const seen = new Set();
      const duplicates = names.filter((name) => (seen.has(name) ? true : (seen.add(name), false)));
      assert.deepEqual(duplicates, []);
    });
  }
});

test("every tool schema is one every provider accepts, including the direct Anthropic route", async () => {
  await withKit({ ...BASE_ENV, ...ALL_KEYS }, (kit) => {
    const definitions = kit.definitions();
    assert.ok(definitions.length >= 140, `expected the full surface, got ${definitions.length}`);
    for (const { file, definition } of definitions) {
      const fn = definition.function;
      const where = `${file}:${fn.name}`;
      assert.equal(definition.type, "function", where);
      // Anthropic's own limit on a tool name; OpenRouter and Groq accept a superset.
      assert.match(fn.name, /^[a-zA-Z0-9_-]{1,64}$/, where);
      assert.ok(String(fn.description || "").trim().length >= 10, `${where} has a description`);
      assert.equal(fn.parameters?.type, "object", `${where} parameters are an object`);
      const properties = Object.keys(fn.parameters.properties || {});
      for (const required of fn.parameters.required || [])
        assert.ok(properties.includes(required), `${where} requires ${required}, which it does not define`);
      assert.doesNotThrow(() => JSON.stringify(fn.parameters), where);
    }
    const anthropic = toAnthropicTools(definitions.map(({ definition }) => definition));
    assert.equal(anthropic.length, definitions.length);
    assert.equal(new Set(anthropic.map((tool) => tool.name)).size, anthropic.length);
    for (const tool of anthropic) assert.equal(tool.input_schema.type, "object", tool.name);
  });
});

test("key-gated modules are absent without their key and present with it", async () => {
  await withKit(BASE_ENV, (kit) => {
    const names = new Set(namesOf(kit));
    for (const gated of ["generate_image", "compose_music", "read_email", "apify_run", "calendar_events", "todo_add", "stock_quote", "now_playing", "ocr_read", "uptime_status", "betting_preview"])
      assert.equal(names.has(gated), false, `${gated} is offered with no key`);
    // Keyless reads stay available.
    for (const keyless of ["web_search", "fetch_url", "get_weather", "wikipedia", "make_pdf", "betting_log"])
      assert.equal(names.has(keyless), true, `${keyless} is missing with no key`);
  });
  await withKit({ ...BASE_ENV, ...ALL_KEYS }, (kit) => {
    const names = new Set(namesOf(kit));
    for (const gated of ["generate_image", "compose_music", "read_email", "apify_run", "calendar_events", "todo_add", "stock_quote", "now_playing", "ocr_read", "uptime_status", "betting_preview"])
      assert.equal(names.has(gated), true, `${gated} is missing with its key`);
  });
  // One key at a time brings only its own tools.
  await withKit({ ...BASE_ENV, TODOIST_TOKEN: "test" }, (kit) => {
    const names = new Set(namesOf(kit));
    assert.equal(names.has("todo_list"), true);
    assert.equal(names.has("notion_search"), false);
    assert.equal(names.has("calendar_events"), false);
  });
});

test("a bad argument set comes back as a plain refusal, without a throw or a network call", async () => {
  const realFetch = globalThis.fetch;
  const fetched = [];
  globalThis.fetch = async (url) => {
    fetched.push(String(url));
    throw Object.assign(new Error("network disabled in tests"), { code: "ECONNREFUSED" });
  };
  try {
    await withKit({ ...BASE_ENV, ...ALL_KEYS }, async (kit) => {
      const failures = [];
      for (const { source } of kit.sources) {
        if (!source?.execute) continue;
        for (const definition of source.toolDefinitions || []) {
          const name = definition.function.name;
          // Tools that take no arguments may ignore an extra one; everything else must refuse it.
          const takesArguments = Object.keys(definition.function.parameters?.properties || {}).length > 0;
          if (!takesArguments) continue;
          const before = fetched.length;
          let result;
          try {
            result = await source.execute(name, { __not_a_field: 1 });
          } catch (error) {
            failures.push(`${name} threw ${error?.name || "error"}`);
            continue;
          }
          if (result?.ok !== false) failures.push(`${name} accepted an unknown argument`);
          if (/ZodError|invalid_type|\bat [\w.]+ \(/.test(String(result?.message || ""))) failures.push(`${name} leaked internal wording`);
          if (fetched.length !== before && !["browse_screenshot", "hide_desktop"].includes(name))
            failures.push(`${name} reached the network with arguments it should have refused`);
        }
      }
      assert.deepEqual(failures, []);
    });
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("every tool a goal run is denied is a tool that exists", async () => {
  await withKit({ ...BASE_ENV, ...ALL_KEYS }, (kit) => {
    const names = new Set(namesOf(kit));
    const phantom = [...RUN_EXCLUDED_TOOLS].filter((name) => !names.has(name));
    assert.deepEqual(phantom, [], "a denied name that does not exist leaves the real tool allowed");
    // Routines that start, change or remove routines are owner conversations.
    for (const name of ["create_routine", "delete_routine", "run_routine"]) assert.ok(RUN_EXCLUDED_TOOLS.has(name), name);
  });
});

test("a read-only tool is classified as a read, so a goal run does not stop to ask about it", async () => {
  const reads = [
    "wikipedia", "define_word", "hacker_news", "arxiv_search", "find_book", "world_news", "news_headlines",
    "github_repo", "npm_package", "calendar_events", "inbox_unread", "inbox_recent", "search_mail", "todo_list",
    "notion_search", "notion_page", "stock_quote", "stock_history", "competition_fixtures", "football_table",
    "football_live", "football_odds", "now_playing", "ocr_read", "uptime_status", "football_fixtures",
    "football_results", "betting_preview", "betting_analyse", "betting_slip", "betting_live", "betting_bets",
    "settings_list", "settings_get", "list_routines", "list_watchers", "lookup_toolbook", "usage_status", "memory_stats",
  ];
  // Scrapes spend paid Apify credits: a run must keep asking before it uses them.
  for (const paid of ["instagram_posts", "tiktok_posts", "x_posts", "maps_places", "apify_run"])
    assert.notEqual(classifyTool(paid).actionClass, "read", paid);
  const wrong = reads.filter((name) => classifyTool(name).actionClass !== "read");
  assert.deepEqual(wrong, []);
  // Writes stay writes: the fallback for an unknown name is still an external write.
  assert.equal(classifyTool("todo_add").actionClass === "read", false);
  assert.equal(classifyTool("betting_log").actionClass === "read", false);
  assert.equal(classifyTool("betting_settle").actionClass === "read", false);
  assert.equal(classifyTool("some_new_tool").actionClass, "external_mcp_write");
});
