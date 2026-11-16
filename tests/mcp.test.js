import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createMcpClient, parseMcpConfig } from "../lib/spectra/mcp.js";

/**
 * A real MCP server in this process, over the SDK's in-memory transport. No child
 * process, no port, no network: the client under test is the production client and
 * the server is a real server, only the pipe between them is fake.
 */
function fakeServer({ tools, call }) {
  const server = new Server({ name: "fake", version: "1.0.0" }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }));
  server.setRequestHandler(CallToolRequestSchema, async (request) => call(request.params));
  return server;
}

function transportFactoryFor(createServer) {
  return async () => {
    const server = createServer();
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    return clientTransport;
  };
}

async function withDb(run) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-mcp-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  try {
    await run(db);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

const TOOLS = [
  {
    name: "search",
    description: "Search the owner's notes.",
    inputSchema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
  },
  {
    name: "remember",
    description: "Write a note.",
    inputSchema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
  },
  {
    name: "unclassified",
    description: "Not in the allowlist.",
    inputSchema: { type: "object", properties: {} },
  },
];

function config(overrides = {}) {
  return JSON.stringify([
    {
      name: "notes",
      transport: "stdio",
      command: "fake-mcp-server",
      timeoutMs: 2_000,
      allow: { search: "read", remember: "write" },
      ...overrides,
    },
  ]);
}

test("dormant without configuration, and a broken config exposes nothing", async () => {
  await withDb(async (db) => {
    assert.equal(createMcpClient({ env: {}, db }), null);
    assert.equal(createMcpClient({ env: { MCP_SERVERS: "   " }, db }), null);
    const broken = createMcpClient({ env: { MCP_SERVERS: '{"notes":{"transport":"stdio"}}' }, db });
    assert.equal(broken, null);
    const notJson = createMcpClient({ env: { MCP_SERVERS: "{not json" }, db });
    assert.equal(notJson, null);
    const events = db
      .prepare("SELECT event FROM audit_log ORDER BY id")
      .all()
      .map(({ event }) => event);
    assert.deepEqual(events, ["mcp_config_invalid", "mcp_config_invalid"]);
  });
});

test("a config error names the field and never echoes its value", () => {
  const secret = "sk-live-do-not-print";
  assert.throws(
    () => parseMcpConfig(JSON.stringify({ notes: { transport: "stdio", command: secret, timeoutMs: 5 } })),
    (error) => {
      assert.equal(error.code, "INVALID_MCP_CONFIG");
      assert.match(error.message, /timeoutMs/);
      assert.equal(error.message.includes(secret), false);
      return true;
    },
  );
  const servers = parseMcpConfig(JSON.stringify({ notes: { transport: "stdio", command: "fake", allow: {} } }));
  assert.equal(servers[0].name, "notes");
  assert.equal(servers[0].timeoutMs, 15_000);
});

test("only allowlisted read tools are offered, namespaced, and writes stay held", async () => {
  await withDb(async (db) => {
    const mcp = createMcpClient({
      env: { MCP_SERVERS: config() },
      db,
      transportFactory: transportFactoryFor(() =>
        fakeServer({ tools: TOOLS, call: () => ({ content: [{ type: "text", text: "unused" }] }) }),
      ),
    });
    await mcp.start();
    const names = mcp.toolDefinitions.map((tool) => tool.function.name);
    assert.deepEqual(names, ["notes__search"]);
    assert.match(mcp.toolDefinitions[0].function.description, /^Read-only\./);
    assert.equal(mcp.handles("notes__search"), true);
    // The write tool, the unclassified tool, and the bare name are all refused.
    assert.equal(mcp.handles("notes__remember"), false);
    assert.equal(mcp.handles("notes__unclassified"), false);
    assert.equal(mcp.handles("search"), false);
    assert.deepEqual(mcp.summary(), { servers: ["notes"], read: ["notes__search"], writeHeld: 1 });
    const held = db.prepare("SELECT detail FROM audit_log WHERE event = 'mcp_write_tools_held'").get();
    assert.deepEqual(JSON.parse(held.detail), { server: "notes", count: 1 });
    await mcp.close();
  });
});

test("a read runs through the real client, is wrapped as untrusted, and audits counts only", async () => {
  await withDb(async (db) => {
    const seen = [];
    const mcp = createMcpClient({
      env: { MCP_SERVERS: config({ maxOutputChars: 200 }) },
      db,
      transportFactory: transportFactoryFor(() =>
        fakeServer({
          tools: TOOLS,
          call: (params) => {
            seen.push(params);
            return { content: [{ type: "text", text: `notes about ${params.arguments.query}` }] };
          },
        }),
      ),
    });
    await mcp.start();
    const result = await mcp.execute("notes__search", { query: "dentist" });
    assert.equal(result.ok, true);
    assert.equal(result.server, "notes");
    assert.match(result.text, /<untrusted>[\s\S]*notes about dentist[\s\S]*<\/untrusted>/);
    assert.deepEqual(seen, [{ name: "search", arguments: { query: "dentist" } }]);
    const row = db.prepare("SELECT detail FROM audit_log WHERE event = 'mcp_tool_call'").get();
    const detail = JSON.parse(row.detail);
    assert.equal(detail.server, "notes");
    assert.equal(detail.tool, "search");
    assert.equal(typeof detail.chars, "number");
    assert.equal(row.detail.includes("dentist"), false);
    assert.equal((await mcp.execute("notes__nope", {})).code, "UNKNOWN_TOOL");
    await mcp.close();
  });
});

test("output is capped before it reaches the model", async () => {
  await withDb(async (db) => {
    const mcp = createMcpClient({
      env: { MCP_SERVERS: config({ maxOutputChars: 200 }) },
      db,
      transportFactory: transportFactoryFor(() =>
        fakeServer({ tools: TOOLS, call: () => ({ content: [{ type: "text", text: "x".repeat(5_000) }] }) }),
      ),
    });
    await mcp.start();
    const result = await mcp.execute("notes__search", { query: "anything" });
    assert.equal(result.ok, true);
    assert.match(result.text, /\[truncated\]\n<\/untrusted>$/);
    assert.equal(result.text.length < 400, true);
    await mcp.close();
  });
});

test("a dead, slow or failing server costs one tool result, never the turn", async () => {
  await withDb(async (db) => {
    const unavailable = createMcpClient({
      env: { MCP_SERVERS: config() },
      db,
      transportFactory: async () => {
        throw Object.assign(new Error("spawn failed"), { code: "ENOENT" });
      },
    });
    // start() must never reject: a server being down cannot stop a reply.
    assert.deepEqual(await unavailable.start(), []);
    assert.deepEqual(unavailable.toolDefinitions, []);
    await unavailable.close();

    const slow = createMcpClient({
      env: { MCP_SERVERS: config({ timeoutMs: 120 }) },
      db,
      transportFactory: transportFactoryFor(() => fakeServer({ tools: TOOLS, call: () => new Promise(() => {}) })),
    });
    await slow.start();
    const timedOut = await slow.execute("notes__search", { query: "slow" });
    assert.deepEqual([timedOut.ok, timedOut.code], [false, "MCP_TIMEOUT"]);
    await slow.close();

    const failing = createMcpClient({
      env: { MCP_SERVERS: config() },
      db,
      transportFactory: transportFactoryFor(() =>
        fakeServer({ tools: TOOLS, call: () => ({ isError: true, content: [{ type: "text", text: "denied" }] }) }),
      ),
    });
    await failing.start();
    const failed = await failing.execute("notes__search", { query: "x" });
    assert.deepEqual([failed.ok, failed.code], [false, "MCP_TOOL_ERROR"]);
    await failing.close();
    const codes = db
      .prepare("SELECT detail FROM audit_log WHERE event IN ('mcp_server_unavailable','mcp_tool_failed')")
      .all();
    assert.equal(codes.length, 3);
  });
});
