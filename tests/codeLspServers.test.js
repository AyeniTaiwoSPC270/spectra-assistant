import test from "node:test";
import assert from "node:assert/strict";
import { IDLE_MS, createServerManager, detect, onPath } from "../lib/spectra/coding/lsp/servers.js";

const has = (...binaries) => (binary) => binaries.includes(binary);

test("a language is detected only when its manifest and its binary are both there", () => {
  const ts = detect({ files: ["tsconfig.json", "src/a.ts"], which: has("typescript-language-server") });
  assert.deepEqual(ts, { language: "typescript", command: "typescript-language-server", args: ["--stdio"] });
  assert.equal(detect({ files: ["tsconfig.json"], which: has() }), null, "a manifest with no binary means no server");
  assert.equal(detect({ files: ["src/a.ts"], which: has("typescript-language-server") }), null, "a binary with no manifest means none either");
  assert.equal(detect({ files: ["package.json"], readFile: () => JSON.stringify({ devDependencies: { typescript: "5" } }), which: has("typescript-language-server") }).language, "typescript");
  assert.equal(detect({ files: ["package.json"], readFile: () => JSON.stringify({ name: "plain js" }), which: has("typescript-language-server") }), null);
});

test("python prefers pyright and falls back to pylsp; go and rust have one binary each", () => {
  assert.equal(detect({ files: ["pyproject.toml"], which: has("pyright-langserver", "pylsp") }).command, "pyright-langserver");
  assert.equal(detect({ files: ["pyproject.toml"], which: has("pylsp") }).command, "pylsp");
  assert.equal(detect({ files: ["go.mod"], which: has("gopls") }).language, "go");
  assert.equal(detect({ files: ["Cargo.toml"], which: has("rust-analyzer") }).language, "rust");
  assert.equal(detect({ files: ["lib/go.mod"], which: has("gopls") }), null, "only a manifest at the root counts");
});

test("a per-language override in code.json wins, if its binary exists", () => {
  const overrides = { typescript: { command: "my-ts-server", args: ["--stdio", "--config", "x.json"] } };
  assert.deepEqual(detect({ files: ["tsconfig.json"], which: has("my-ts-server", "typescript-language-server"), overrides }), {
    language: "typescript", command: "my-ts-server", args: ["--stdio", "--config", "x.json"],
  });
  assert.equal(detect({ files: ["tsconfig.json"], which: has("typescript-language-server"), overrides }).command, "typescript-language-server", "a missing override falls back");
});

test("onPath looks in PATH only and installs nothing", () => {
  const seen = [];
  const exists = (file) => (seen.push(file), file.endsWith("gopls") || file.endsWith("gopls.exe"));
  assert.equal(onPath("gopls", { PATH: ["/usr/bin", "/opt/go/bin"].join(process.platform === "win32" ? ";" : ":") }, exists), true);
  assert.equal(onPath("nothing-here", { PATH: "/usr/bin" }, () => false), false);
  assert.equal(onPath("gopls", {}, () => true), false, "no PATH, no binary");
});

function fakeClient() {
  const made = [];
  const createClient = (options) => {
    const client = {
      options,
      closed: false,
      initialize: async () => ({ ok: true }),
      close: async () => {
        client.closed = true;
      },
    };
    made.push(client);
    return client;
  };
  return { made, createClient };
}

test("a manager that is switched off never spawns anything", async () => {
  const { made, createClient } = fakeClient();
  const manager = createServerManager({ enabled: false, root: "/repo", files: ["tsconfig.json"], which: has("typescript-language-server"), createClient });
  assert.equal(manager.available, false);
  assert.deepEqual(await manager.ensure(), { ok: false, code: "LSP_OFF" });
  assert.equal(made.length, 0);
  await manager.close();
  assert.equal(manager.status().enabled, false);
});

test("the first ensure spawns once, later ones reuse it, and idleness closes it", async () => {
  const { made, createClient } = fakeClient();
  let now = 1_000;
  const manager = createServerManager({ enabled: true, root: "/repo", files: ["go.mod"], which: has("gopls"), createClient, clock: () => now, idleMs: 5_000 });
  assert.equal(manager.available, true);
  const [first, second] = await Promise.all([manager.ensure(), manager.ensure()]);
  assert.equal(made.length, 1, "two callers at once share one start");
  assert.equal(first.client, second.client);
  assert.equal(manager.status().running, true);

  now += 4_000;
  assert.equal(await manager.sweep(), false, "not idle long enough");
  assert.equal((await manager.ensure()).client, first.client, "using it resets the idle clock");
  now += 5_000;
  assert.equal(await manager.sweep(), true);
  assert.equal(made[0].closed, true);
  assert.equal(manager.status().running, false);

  const again = await manager.ensure();
  assert.equal(made.length, 2, "the next request starts a new one");
  assert.notEqual(again.client, first.client);
  assert.equal(made[1].options.command, "gopls");
  assert.match(made[1].options.rootUri, /^file:\/\//);
  await manager.close();
  assert.equal(made[1].closed, true);
});

test("a server that dies is replaced, one that will not initialize is reported, and restart forgets it", async () => {
  const { made, createClient } = fakeClient();
  const manager = createServerManager({ enabled: true, root: "/repo", files: ["Cargo.toml"], which: has("rust-analyzer"), createClient });
  await manager.ensure();
  made[0].closed = true;
  await manager.ensure();
  assert.equal(made.length, 2, "a closed client is replaced");
  await manager.restart();
  assert.equal(made[1].closed, true);
  assert.equal(manager.status().running, false);

  const broken = createServerManager({
    enabled: true, root: "/repo", files: ["go.mod"], which: has("gopls"),
    createClient: () => ({ closed: false, initialize: async () => ({ ok: false, code: "LSP_TIMEOUT" }), close: async () => {} }),
  });
  assert.deepEqual(await broken.ensure(), { ok: false, code: "LSP_TIMEOUT" });
  assert.equal(broken.status().running, false);
  assert.equal(IDLE_MS, 600_000);
});

test("closing a manager that never started is a no-op", async () => {
  const { createClient } = fakeClient();
  const manager = createServerManager({ enabled: true, root: "/repo", files: ["go.mod"], which: has("gopls"), createClient });
  await manager.close();
  await manager.sweep();
  assert.equal(manager.status().running, false);
});
