import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { WebSocket } from "ws";
import { createPcLink } from "../lib/spectra/pcAgent/link.js";

const TOKEN = "t".repeat(30);

async function rig(options = {}) {
  let t = 1000;
  const link = createPcLink({ token: TOKEN, port: 0, helloMs: 150, now: () => t, ...options });
  const port = await link.listen();
  const sockets = [];
  const connect = async (token = TOKEN) => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}`);
    sockets.push(socket);
    await once(socket, "open");
    socket.send(JSON.stringify({ type: "hello", token }));
    return socket;
  };
  const finish = async () => {
    for (const socket of sockets) socket.terminate();
    await link.close();
  };
  return { link, connect, finish, tick: (ms) => (t += ms) };
}
const next = async (socket) => JSON.parse(String((await once(socket, "message"))[0]));

test("with nobody connected a request says so at once, and status shows never seen", async () => {
  const { link, finish } = await rig();
  assert.deepEqual(link.status(), { connected: false, lastSeenAt: null });
  assert.deepEqual(await link.request("look"), { ok: false, code: "PC_OFFLINE" });
  await finish();
});

test("a wrong token is closed; the right one is welcomed and connected", async () => {
  const { link, connect, finish } = await rig();
  const bad = await connect("wrong-token-wrong-token-wrong");
  const [code] = await once(bad, "close");
  assert.equal(code, 4003);
  assert.equal(link.status().connected, false);
  const good = await connect();
  assert.deepEqual(await next(good), { type: "welcome" });
  assert.equal(link.status().connected, true);
  await finish();
});

test("a request goes out with an id and the reply comes back", async () => {
  const { link, connect, finish } = await rig();
  const agent = await connect();
  await next(agent);
  const pending = link.request("act", { kind: "click", x: 1 });
  const job = await next(agent);
  assert.equal(job.type, "act");
  assert.equal(job.kind, "click");
  agent.send(JSON.stringify({ id: job.id, ok: true, extra: 1 }));
  assert.deepEqual(await pending, { id: job.id, ok: true, extra: 1 });
  await finish();
});

test("a request with no answer times out, and a disconnect settles it as offline", async () => {
  const { link, connect, finish, tick } = await rig();
  const agent = await connect();
  await next(agent);
  assert.deepEqual(await link.request("look", {}, 40), { ok: false, code: "PC_TIMEOUT" });
  const pending = link.request("look", {}, 5000);
  await next(agent);
  tick(90_000);
  agent.terminate();
  assert.deepEqual(await pending, { ok: false, code: "PC_OFFLINE" });
  assert.deepEqual(link.status(), { connected: false, lastSeenAt: 91_000 });
  await finish();
});

test("a socket that never says hello is closed", async () => {
  const link = createPcLink({ token: TOKEN, port: 0, helloMs: 100 });
  const port = await link.listen();
  const socket = new WebSocket(`ws://127.0.0.1:${port}`);
  await once(socket, "open");
  const [code] = await once(socket, "close");
  assert.equal(code, 4001);
  await link.close();
});

test("a second connection replaces the first", async () => {
  const { link, connect, finish } = await rig();
  const first = await connect();
  await next(first);
  const second = await connect();
  const welcomed = next(second); // listen before the server's welcome can arrive alongside the close
  const [code] = await once(first, "close");
  assert.equal(code, 4000);
  await welcomed;
  const pending = link.request("look");
  const job = await next(second);
  second.send(JSON.stringify({ id: job.id, ok: true }));
  assert.equal((await pending).ok, true);
  await finish();
});

test("a pending job settles as offline, not a timeout, when a new connection replaces the old one", async () => {
  const { link, connect, finish } = await rig();
  const first = await connect();
  await next(first);
  const pending = link.request("look", {}, 5000);
  await next(first);
  const second = await connect();
  const welcomed = next(second);
  assert.deepEqual(await pending, { ok: false, code: "PC_OFFLINE" });
  await welcomed;
  await finish();
});

test("a payload cannot override the job's id or type", async () => {
  const { link, connect, finish } = await rig();
  const agent = await connect();
  await next(agent);
  const pending = link.request("look", { id: "evil", type: "abort", kind: "x" });
  const job = await next(agent);
  assert.equal(job.type, "look");
  assert.notEqual(job.id, "evil");
  assert.equal(job.kind, "x");
  agent.send(JSON.stringify({ id: job.id, ok: true }));
  assert.equal((await pending).ok, true);
  await finish();
});

test("listening on a port already in use rejects, and close afterwards does not throw", async () => {
  const first = createPcLink({ token: TOKEN, port: 0 });
  const port = await first.listen();
  const second = createPcLink({ token: TOKEN, port });
  await assert.rejects(second.listen());
  await assert.doesNotReject(second.close());
  await first.close();
});

// The twelfth live run: the helper's line dropped for a few seconds on a PC short of memory, a task arrived in that gap,
// and she answered "offline" at once even though the helper was back seconds later.
test("waitForConnection resolves true when a helper connects in time, false when none does", async () => {
  const link = createPcLink({ token: TOKEN, port: 0, helloMs: 500 });
  const port = await link.listen();
  assert.equal(await link.waitForConnection(40), false);
  const waiting = link.waitForConnection(2000);
  const socket = new WebSocket(`ws://127.0.0.1:${port}`);
  await once(socket, "open");
  socket.send(JSON.stringify({ type: "hello", token: TOKEN }));
  assert.equal(await waiting, true);
  assert.equal(await link.waitForConnection(10), true, "already connected: immediate");
  socket.terminate();
  await link.close();
});

test("a helper that is slow to answer a ping is not dropped at the first miss, only after several", async () => {
  const link = createPcLink({ token: TOKEN, port: 0, helloMs: 500, heartbeatMs: 40 });
  const port = await link.listen();
  // autoPong off: this client never answers a ping, like a helper that Windows has paged out.
  const socket = new WebSocket(`ws://127.0.0.1:${port}`, { autoPong: false });
  await once(socket, "open");
  socket.send(JSON.stringify({ type: "hello", token: TOKEN }));
  await once(socket, "message");
  const startedAt = Date.now();
  await once(socket, "close");
  const droppedAfter = Date.now() - startedAt;
  assert.ok(droppedAfter >= 3 * 40, `dropped after ${droppedAfter} ms, which is less than three missed intervals`);
  await new Promise((resolve) => setTimeout(resolve, 50)); // the server's own close handler runs just after the client sees the close
  assert.equal(link.status().connected, false);
  await link.close();
});
