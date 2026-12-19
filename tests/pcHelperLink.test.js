import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { WebSocketServer } from "ws";
import { createPcHelper } from "../pc-helper/helper.js";
import { createPcLinkClient } from "../pc-helper/link.js";

const TOKEN = "t".repeat(30);

async function rig({ idle } = {}) {
  const server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  await once(server, "listening");
  const done = [];
  let t = 100_000;
  let lastInput = t - 60_000;
  const exec = {
    foreground: async () => "Notepad",
    screenshot: async () => ({ jpeg: "AAAA", width: 10, height: 5, screen: { width: 20, height: 10 } }),
    click: async (step) => done.push(["click", step.x, step.y]),
    type: async (step) => done.push(["type", step.text]),
    ...(idle === false ? {} : { idleMs: async () => t - lastInput }),
  };
  const helper = createPcHelper({ token: TOKEN, exec });
  const connections = [];
  server.on("connection", (socket) => {
    connections.push(socket);
    socket.on("message", (data) => {
      const message = JSON.parse(String(data));
      if (message.type === "hello") socket.send(JSON.stringify({ type: "welcome" }));
    });
  });
  const client = createPcLinkClient({ url: `ws://127.0.0.1:${server.address().port}`, token: TOKEN, helper, exec, now: () => t, minMs: 20, maxMs: 40 });
  client.start();
  while (!connections.length) await new Promise((resolve) => setTimeout(resolve, 5));
  const socket = connections[0];
  let counter = 0;
  const ask = async (body, from = socket) => {
    const id = String(++counter);
    const answer = new Promise((resolve) => {
      const onMessage = (data) => {
        const message = JSON.parse(String(data));
        if (message.id === id) {
          from.off("message", onMessage);
          resolve(message);
        }
      };
      from.on("message", onMessage);
    });
    from.send(JSON.stringify({ id, ...body }));
    return answer;
  };
  return {
    server, client, helper, done, ask, connections,
    setNow: (value) => (t = value),
    touch: (value) => (lastInput = value),
    now: () => t,
    finish: async () => {
      client.stop();
      for (const c of server.clients) c.terminate();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

test("the helper says hello with the token and a session job turns the session on and off", async () => {
  const r = await rig();
  assert.equal(r.helper.active(), false);
  assert.equal((await r.ask({ type: "session", action: "start" })).ok, true);
  assert.equal(r.helper.active(), true);
  assert.equal((await r.ask({ type: "session", action: "stop" })).ok, true);
  assert.equal(r.helper.active(), false);
  await r.finish();
});

test("looking needs a session; with one it returns the picture and the window in front", async () => {
  const r = await rig();
  assert.equal((await r.ask({ type: "look" })).code, "SESSION_OFF");
  await r.ask({ type: "session", action: "start" });
  const shot = await r.ask({ type: "look" });
  assert.deepEqual([shot.ok, shot.jpeg, shot.window, shot.screen.width], [true, "AAAA", "Notepad", 20]);
  await r.finish();
});

test("an act runs through the helper's own gate, and a risky one needs approved", async () => {
  const r = await rig();
  await r.ask({ type: "session", action: "start" });
  assert.equal((await r.ask({ type: "act", kind: "click", x: 4, y: 6 })).ok, true);
  assert.equal((await r.ask({ type: "act", kind: "click", x: 1, y: 1, risk: "send" })).code, "NEEDS_APPROVAL");
  assert.equal((await r.ask({ type: "act", kind: "click", x: 2, y: 2, risk: "send", approved: true })).ok, true);
  assert.deepEqual(r.done, [["click", 4, 6], ["click", 2, 2]]);
  assert.equal((await r.ask({ type: "act", kind: "type", text: "x", field: "Password" })).code, "NEVER_ALLOWED");
  await r.finish();
});

test("the owner touching the PC between steps is reported, and the next step goes through", async () => {
  const r = await rig();
  await r.ask({ type: "session", action: "start" });
  assert.equal((await r.ask({ type: "act", kind: "click", x: 1, y: 1 })).ok, true);
  r.setNow(r.now() + 10_000);
  r.touch(r.now() - 500);
  assert.equal((await r.ask({ type: "act", kind: "click", x: 2, y: 2 })).code, "USER_INPUT");
  assert.equal((await r.ask({ type: "act", kind: "click", x: 3, y: 3 })).ok, true);
  assert.deepEqual(r.done.map((step) => step[1]), [1, 3]);
  await r.finish();
});

test("abort ends the session at once", async () => {
  const r = await rig();
  await r.ask({ type: "session", action: "start" });
  await r.ask({ type: "abort" });
  assert.equal(r.helper.active(), false);
  await r.finish();
});

test("when the line drops the helper dials back in", async () => {
  const r = await rig();
  r.connections[0].terminate();
  while (r.connections.length < 2) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal((await r.ask({ type: "session", action: "start" }, r.connections[1])).ok, true);
  await r.finish();
});
