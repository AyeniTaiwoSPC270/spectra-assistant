import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { WebSocketServer } from "ws";
import { createPcHelper } from "../pc-helper/helper.js";
import { createPcLinkClient } from "../pc-helper/link.js";

const TOKEN = "t".repeat(30);

async function rig({ idle, window = "Notepad", foregroundThrows = false, click } = {}) {
  const server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  await once(server, "listening");
  const done = [];
  const shots = { n: 0 };
  let armed = false;
  let warmIdle = false;
  let t = 100_000;
  let lastInput = t - 60_000;
  const exec = {
    foreground: async () => { if (foregroundThrows) throw new Error("no"); return window; },
    screenshot: async () => (armed && shots.n++, { jpeg: "AAAA", width: 10, height: 5, screen: { width: 20, height: 10 } }),
    click: async (step) => { if (click) await click(); done.push(["click", step.x, step.y]); },
    type: async (step) => done.push(["type", step.text]),
    ...(idle === false ? {} : { idleMs: async () => ((warmIdle = true), t - lastInput) }),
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
  // The link warms the PC up once after the welcome (its picture is thrown away); let that finish first so the
  // tests count only the pictures the jobs take.
  if (idle === false) await new Promise((resolve) => setTimeout(resolve, 40));
  else while (!warmIdle) await new Promise((resolve) => setTimeout(resolve, 5));
  await new Promise((resolve) => setTimeout(resolve, 15));
  armed = true;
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
    server, client, helper, done, ask, connections, shots,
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

test("a look at a shell, a password manager or a bank sends no picture and takes none", async () => {
  for (const window of ["Bitwarden", "Windows PowerShell", "GTBank Online"]) {
    const r = await rig({ window });
    await r.ask({ type: "session", action: "start" });
    const shot = await r.ask({ type: "look" });
    assert.equal(shot.code, "FOREGROUND_BLOCKED");
    assert.equal(shot.jpeg, undefined);
    assert.equal(r.shots.n, 0);
    await r.finish();
  }
});

test("a look with an unreadable window title takes no picture", async () => {
  const r = await rig({ foregroundThrows: true });
  await r.ask({ type: "session", action: "start" });
  const shot = await r.ask({ type: "look" });
  assert.equal(shot.code, "FOREGROUND_UNKNOWN");
  assert.equal(shot.jpeg, undefined);
  assert.equal(r.shots.n, 0);
  await r.finish();
});

test("a result for a job that arrived on a dropped line is not sent on the new line", async () => {
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  const r = await rig({ click: () => gate });
  await r.ask({ type: "session", action: "start" });
  const old = r.connections[0];
  old.send(JSON.stringify({ id: "old1", type: "act", kind: "click", x: 1, y: 1 }));
  await new Promise((resolve) => setTimeout(resolve, 30));
  old.terminate();
  while (r.connections.length < 2) await new Promise((resolve) => setTimeout(resolve, 10));
  const seen = [];
  r.connections[1].on("message", (data) => seen.push(JSON.parse(String(data))));
  release();
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.deepEqual(seen.filter((m) => m.id === "old1"), []);
  await r.finish();
});

test("his input before a look is forgiven: answering on the PC itself does not pause every step", async () => {
  const r = await rig();
  await r.ask({ type: "session", action: "start" });
  // He types his yes in a web console on this PC while she waits, then the server looks again.
  r.setNow(r.now() + 10_000);
  r.touch(r.now() - 500);
  assert.equal((await r.ask({ type: "look" })).ok, true);
  assert.equal((await r.ask({ type: "act", kind: "click", x: 1, y: 1 })).ok, true);
  assert.deepEqual(r.done, [["click", 1, 1]]);
  await r.finish();
});

test("his input between the look and the act is still caught", async () => {
  const r = await rig();
  await r.ask({ type: "session", action: "start" });
  r.setNow(r.now() + 10_000);
  assert.equal((await r.ask({ type: "look" })).ok, true);
  // While the vision model thinks, he moves the mouse.
  r.setNow(r.now() + 5_000);
  r.touch(r.now() - 100);
  assert.equal((await r.ask({ type: "act", kind: "click", x: 1, y: 1 })).code, "USER_INPUT");
  assert.equal(r.done.length, 0);
  await r.finish();
});

test("a link URL that cannot be dialled is logged once and not retried, and nothing crashes", async () => {
  let tries = 0;
  const lines = [];
  class Broken {
    constructor() {
      tries += 1;
      throw new SyntaxError("Invalid URL");
    }
  }
  const helper = createPcHelper({ token: TOKEN, exec: {} });
  const client = createPcLinkClient({ url: "not a url", token: TOKEN, helper, WebSocketImpl: Broken, minMs: 5, maxMs: 10, log: (line) => lines.push(line) });
  assert.doesNotThrow(() => client.start());
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(tries, 1);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /not a url|could not/i);
  client.stop();
});

test("after welcome the link warms up foreground, screenshot and idle once each, in order, and ignores errors", async () => {
  const server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  await once(server, "listening");
  const order = [];
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  const exec = {
    foreground: async () => { order.push("foreground"); await gate; return "Notepad"; },
    screenshot: async () => { order.push("screenshot"); throw new Error("no"); },
    idleMs: async () => { order.push("idleMs"); return 0; },
  };
  const helper = createPcHelper({ token: TOKEN, exec });
  const sockets = [];
  server.on("connection", (socket) => {
    sockets.push(socket);
    socket.on("message", (data) => {
      const message = JSON.parse(String(data));
      if (message.type === "hello") socket.send(JSON.stringify({ type: "welcome" }));
      if (message.id === "1") socket.emit("answer", message);
    });
  });
  const client = createPcLinkClient({ url: `ws://127.0.0.1:${server.address().port}`, token: TOKEN, helper, exec, minMs: 20, maxMs: 40 });
  client.start();
  while (!sockets.length) await new Promise((resolve) => setTimeout(resolve, 5));
  await new Promise((resolve) => setTimeout(resolve, 50));
  // Warm-up is stuck on its first call, one at a time.
  assert.deepEqual(order, ["foreground"]);
  // A job arriving during warm-up is still answered.
  const answered = new Promise((resolve) => sockets[0].once("answer", resolve));
  sockets[0].send(JSON.stringify({ id: "1", type: "abort" }));
  assert.equal((await answered).ok, true);
  release();
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.deepEqual(order, ["foreground", "screenshot", "idleMs"]);
  // A second welcome on the same link does not warm up again.
  sockets[0].send(JSON.stringify({ type: "welcome" }));
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.deepEqual(order, ["foreground", "screenshot", "idleMs"]);
  client.stop();
  for (const c of server.clients) c.terminate();
  server.close();
});

test("warming up copes with an exec that has no such calls", async () => {
  const server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  await once(server, "listening");
  const helper = createPcHelper({ token: TOKEN, exec: {} });
  let welcomed = false;
  server.on("connection", (socket) => socket.on("message", () => { welcomed = true; socket.send(JSON.stringify({ type: "welcome" })); }));
  const client = createPcLinkClient({ url: `ws://127.0.0.1:${server.address().port}`, token: TOKEN, helper, exec: {}, minMs: 20, maxMs: 40 });
  client.start();
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(welcomed, true);
  client.stop();
  for (const c of server.clients) c.terminate();
  server.close();
});

test("warming up takes no picture when the window in front is blocked or unreadable, but still warms the rest", async () => {
  for (const foreground of [async () => "Bitwarden", async () => { throw new Error("no"); }]) {
    const server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
    await once(server, "listening");
    const order = [];
    const exec = { foreground: async () => (order.push("foreground"), foreground()), screenshot: async () => order.push("screenshot"), idleMs: async () => (order.push("idleMs"), 0) };
    const helper = createPcHelper({ token: TOKEN, exec });
    server.on("connection", (socket) => socket.on("message", () => socket.send(JSON.stringify({ type: "welcome" }))));
    const client = createPcLinkClient({ url: `ws://127.0.0.1:${server.address().port}`, token: TOKEN, helper, exec, minMs: 20, maxMs: 40 });
    client.start();
    await new Promise((resolve) => setTimeout(resolve, 150));
    const seen = [...order];
    client.stop();
    for (const c of server.clients) c.terminate();
    server.close();
    assert.deepEqual(seen, ["foreground", "idleMs"]);
  }
});
