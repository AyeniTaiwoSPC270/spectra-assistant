import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { startWebServer } from "../server.js";

function fakeDriver(front, calls) {
  return {
    mode: "manual",
    label: "fake:model",
    session: { id: 1 },
    sessions: { events: () => [] },
    pending: () => null,
    send: async (text, options) => {
      calls.push({ text, options });
      front.onEvent?.({ sessionId: 1, seq: 1, kind: "tool_call", tool: "write_file", verdict: "run", args: { path: "a.js" } });
      front.onText?.("hello");
      return { status: "done", text: "hello", verifyState: "none", flow: "edit" };
    },
    stop() { calls.push("stop"); },
    setMode(mode) { this.mode = mode; calls.push(`mode:${mode}`); },
    diffStat: () => " a.js | 1 +",
    preview: {
      state: { state: "ready", url: "http://127.0.0.1:5173", kind: "dev-script", reason: "" },
      snapshot() { return this.state; },
      logTail: () => ["ready in 300 ms"],
      stop() { calls.push("preview-stop"); this.state = { state: "stopped", url: null, kind: null, reason: "" }; return { ok: true }; },
    },
    close() {},
  };
}

async function boot() {
  const root = mkdtempSync(path.join(os.tmpdir(), "web-root-"));
  mkdirSync(path.join(root, "src"));
  writeFileSync(path.join(root, "src", "a.js"), "export const a = 1;\n");
  writeFileSync(path.join(root, ".env"), "SECRET=1\n");
  const calls = [];
  let front;
  const server = await startWebServer({ root, driverFactory: (f) => { front = f; return fakeDriver(f, calls); } });
  const call = (pathname, { method = "GET", body, headers = {} } = {}) =>
    fetch(`${server.url}${pathname}`, { method, headers: { "x-spectra-token": server.token, ...(body ? { "content-type": "application/json" } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  // Raw requests, so a test can set Host and Origin the way a hostile web page's browser would.
  const raw = (pathname, { method = "GET", headers = {}, body = "" } = {}) =>
    new Promise((resolve, reject) => {
      const req = http.request({ host: "127.0.0.1", port: server.port, path: pathname, method, headers: { "x-spectra-token": server.token, ...headers } }, (res) => {
        res.resume();
        res.on("end", () => resolve(res.statusCode));
      });
      req.on("error", reject);
      req.end(body);
    });
  return { root, calls, server, call, raw, front: () => front, cleanup: async () => { await server.close(); rmSync(root, { recursive: true, force: true }); } };
}

test("the page loads without a token but the API refuses without one", async () => {
  const t = await boot();
  try {
    assert.equal((await fetch(`${t.server.url}/`)).status, 200);
    assert.equal((await fetch(`${t.server.url}/api/state`)).status, 403);
    assert.equal((await fetch(`${t.server.url}/api/state`, { headers: { "x-spectra-token": "wrong" } })).status, 403);
    assert.equal((await t.call("/api/state")).status, 200);
  } finally {
    await t.cleanup();
  }
});

test("a request with a foreign Host or Origin is refused, so another web page cannot drive it", async () => {
  const t = await boot();
  try {
    assert.equal(await t.raw("/api/state", { headers: { host: "evil.example" } }), 403);
    assert.equal(await t.raw("/api/message", { method: "POST", headers: { origin: "http://evil.example", "content-type": "application/json" }, body: JSON.stringify({ text: "x" }) }), 403);
    assert.equal(t.calls.length, 0);
  } finally {
    await t.cleanup();
  }
});

test("POST /api/message runs a turn and reports it done", async () => {
  const t = await boot();
  try {
    assert.equal((await t.call("/api/message", { method: "POST", body: { text: "build a thing", yolo: true } })).status, 202);
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.deepEqual(t.calls[0], { text: "build a thing", options: { yolo: true } });
    assert.equal((await t.call("/api/message", { method: "POST", body: { text: "" } })).status, 400);
  } finally {
    await t.cleanup();
  }
});

test("a question becomes a prompt the browser answers, and the answer reaches the driver", async () => {
  const t = await boot();
  try {
    const asking = t.front().ask([{ question: "Stack?", options: [{ label: "a" }, { label: "b" }] }]);
    const state = await (await t.call("/api/state")).json();
    assert.equal(state.prompt.type, "question");
    const answered = await t.call(`/api/prompt/${state.prompt.id}`, { method: "POST", body: { answers: [{ question: "Stack?", answer: "a" }] } });
    assert.equal(answered.status, 200);
    assert.deepEqual(await asking, [{ question: "Stack?", answer: "a" }]);
    assert.equal((await (await t.call("/api/state")).json()).prompt, null);
    assert.equal((await t.call(`/api/prompt/${state.prompt.id}`, { method: "POST", body: { answers: [] } })).status, 404);
  } finally {
    await t.cleanup();
  }
});

test("plan and approval prompts map the browser's choice to the driver's values", async () => {
  const t = await boot();
  try {
    const plan = t.front().reviewPlan({ summary: "s", stack: "x", files: [], commands: [], done: "d" });
    let state = await (await t.call("/api/state")).json();
    await t.call(`/api/prompt/${state.prompt.id}`, { method: "POST", body: { decision: "edit", feedback: "use Next" } });
    assert.deepEqual(await plan, { decision: "edit", feedback: "use Next" });

    const approval = t.front().approve({ tool: "run_command", args: { command: "npm install" } });
    state = await (await t.call("/api/state")).json();
    assert.equal(state.prompt.type, "approval");
    await t.call(`/api/prompt/${state.prompt.id}`, { method: "POST", body: { allow: "always" } });
    assert.equal(await approval, "always");
  } finally {
    await t.cleanup();
  }
});

test("file reads stay inside the folder, refuse secrets, and the listing hides them", async () => {
  const t = await boot();
  try {
    const ok = await (await t.call("/api/file?path=src/a.js")).json();
    assert.match(ok.text, /export const a/);
    assert.equal((await t.call("/api/file?path=../outside.txt")).status, 400);
    assert.equal((await t.call("/api/file?path=.env")).status, 400);
    const files = (await (await t.call("/api/files")).json()).files;
    assert.ok(files.includes("src/a.js"));
    assert.ok(!files.includes(".env"));
  } finally {
    await t.cleanup();
  }
});

test("stop and mode are forwarded, and an unknown mode is refused", async () => {
  const t = await boot();
  try {
    await t.call("/api/stop", { method: "POST", body: {} });
    await t.call("/api/mode", { method: "POST", body: { mode: "plan" } });
    assert.equal((await t.call("/api/mode", { method: "POST", body: { mode: "bypassPermissions" } })).status, 400);
    assert.deepEqual(t.calls, ["stop", "mode:plan"]);
  } finally {
    await t.cleanup();
  }
});

test("the SSE stream delivers events and text to a listening browser", async () => {
  const t = await boot();
  try {
    const response = await t.call("/api/events");
    assert.equal(response.headers.get("content-type"), "text/event-stream");
    const reader = response.body.getReader();
    await t.call("/api/message", { method: "POST", body: { text: "go" } });
    let seen = "";
    const decoder = new TextDecoder();
    while (!seen.includes("turn_done")) {
      const { value, done } = await reader.read();
      if (done) break;
      seen += decoder.decode(value);
    }
    assert.match(seen, /"type":"event"/);
    assert.match(seen, /"type":"text"/);
    assert.match(seen, /"type":"turn_done"/);
    await reader.cancel();
  } finally {
    await t.cleanup();
  }
});

test("the event stream also accepts the token in the query, because a browser EventSource cannot set headers", async () => {
  const t = await boot();
  try {
    const response = await fetch(`${t.server.url}/api/events?token=${t.server.token}`);
    assert.equal(response.status, 200);
    await response.body.cancel();
    assert.equal((await fetch(`${t.server.url}/api/events?token=nope`)).status, 403);
    assert.equal((await fetch(`${t.server.url}/api/state?token=${t.server.token}`)).status, 403);
  } finally {
    await t.cleanup();
  }
});

test("state carries the preview, and /api/preview returns it with the log", async () => {
  const t = await boot();
  try {
    const state = await (await t.call("/api/state")).json();
    assert.equal(state.preview.state, "ready");
    assert.equal(state.preview.url, "http://127.0.0.1:5173");
    const detail = await (await t.call("/api/preview")).json();
    assert.deepEqual(detail.log, ["ready in 300 ms"]);
  } finally {
    await t.cleanup();
  }
});

test("POST /api/preview/stop stops it, and needs the token", async () => {
  const t = await boot();
  try {
    assert.deepEqual(await (await t.call("/api/preview/stop", { method: "POST", body: {} })).json(), { ok: true });
    assert.ok(t.calls.includes("preview-stop"));
    const noToken = await fetch(`${t.server.url}/api/preview/stop`, { method: "POST" });
    assert.equal(noToken.status, 403);
  } finally {
    await t.cleanup();
  }
});

test("preview events pass through the event stream like any other event", async () => {
  const t = await boot();
  try {
    const seen = new Promise((resolve) => {
      const req = http.get({ host: "127.0.0.1", port: t.server.port, path: `/api/events?token=${t.server.token}` }, (res) => {
        let text = "";
        res.on("data", (chunk) => {
          text += chunk;
          if (text.includes('"kind":"preview"')) {
            req.destroy();
            resolve(text);
          }
        });
      });
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    t.front().onEvent({ sessionId: 1, seq: 9, kind: "preview", resultCode: "ready", args: { url: "http://127.0.0.1:5173" } });
    assert.match(await seen, /"resultCode":"ready"/);
  } finally {
    await t.cleanup();
  }
});
