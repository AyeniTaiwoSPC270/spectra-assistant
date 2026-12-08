import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createRemoteClient } from "../lib/spectra/coding/client.js";

async function withStub(handler, run) {
  const seen = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      seen.push({ method: req.method, url: req.url, auth: req.headers.authorization, body });
      const answer = handler(req) ?? { status: 200, json: {} };
      res.writeHead(answer.status, { "content-type": "application/json" });
      res.end(JSON.stringify(answer.json));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    await run({ base: `http://127.0.0.1:${server.address().port}/`, seen });
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
}

test("a started session returns its id and the token travels as a bearer header", async () => {
  await withStub(
    (req) => (req.method === "POST" && req.url === "/api/code/sessions" ? { status: 202, json: { sessionId: 12 } } : null),
    async ({ base, seen }) => {
      const client = createRemoteClient({ base, token: "tok" });
      const started = await client.start({ repo: "demo", goal: "fix", mode: "plan" });
      assert.deepEqual(started, { ok: true, sessionId: 12 });
      assert.equal(seen[0].auth, "Bearer tok");
      assert.deepEqual(JSON.parse(seen[0].body), { repo: "demo", goal: "fix", mode: "plan" });
    },
  );
});

test("an error body becomes a result, not an exception", async () => {
  await withStub(
    () => ({ status: 404, json: { error: { code: "NO_SUCH_REPO", message: "That is not a repository." } } }),
    async ({ base }) => {
      const client = createRemoteClient({ base, token: "tok" });
      assert.deepEqual(await client.start({ repo: "x", goal: "y" }), { ok: false, code: "NO_SUCH_REPO", message: "That is not a repository." });
    },
  );
});

test("events asks for everything after a sequence number, and approvals post the answer", async () => {
  await withStub(
    () => null,
    async ({ base, seen }) => {
      const client = createRemoteClient({ base, token: "tok" });
      await client.events(2, 10);
      await client.approve(5, true);
      assert.equal(seen[0].url, "/api/code/sessions/2/events?afterSeq=10");
      assert.equal(seen[1].url, "/api/code/approvals/5");
      assert.deepEqual(JSON.parse(seen[1].body), { allow: true });
    },
  );
});

test("an unreachable server is a failed result", async () => {
  const client = createRemoteClient({ base: "http://127.0.0.1:1", token: "tok" });
  const result = await client.repos();
  assert.equal(result.ok, false);
  assert.equal(result.code, "UNREACHABLE");
});
