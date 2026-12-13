import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createAgentStore } from "../lib/spectra/agentTeam.js";
import { createChannelStore } from "../lib/spectra/channels.js";
import { APOLOGY, createAppChat, createAppReads, normaliseChannelId, pictureLines, progressLabel } from "../lib/spectra/appChat.js";

const T = Date.UTC(2026, 11, 2, 9, 0);
const tick = () => new Promise((resolve) => setImmediate(resolve));
const gate = () => {
  let open;
  const promise = new Promise((resolve) => {
    open = resolve;
  });
  return { promise, open };
};

function withDb(run) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-appchat-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  return Promise.resolve(run(db)).finally(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
}

/** A pipeline with a scripted model. The scripted turn also writes to `conversations` when there is no thread, as the real brain does. */
function setup(db, { runTurn, applyStop = async () => null } = {}) {
  const events = [];
  const turns = [];
  const scripted =
    runTurn ||
    (async (text, thread) => {
      turns.push({ text, thread });
      if (!thread) {
        db.prepare("INSERT INTO conversations(role, text, transport, ts) VALUES ('user', ?, 'web', ?)").run(text, T);
        db.prepare("INSERT INTO conversations(role, text, transport, ts) VALUES ('assistant', ?, 'web', ?)").run(`reply to ${text}`, T + 1);
      }
      return { text: `reply to ${text}`, actions: [] };
    });
  const chatApp = createAppChat({ db, runTurn: scripted, applyStop, emit: (event) => events.push(event), now: () => T });
  return { chatApp, events, turns };
}

const lines = (db, id) => db.prepare("SELECT role, agent, text FROM channel_messages WHERE channel_id = ? ORDER BY id").all(id);

test("a channel id is general or a positive number, and nothing else", () => {
  assert.equal(normaliseChannelId("general"), "general");
  assert.equal(normaliseChannelId(" General "), "general");
  assert.equal(normaliseChannelId("7"), 7);
  assert.equal(normaliseChannelId(7), 7);
  for (const bad of ["0", "-1", "7a", "", null, undefined, "1.5", "12345678901"]) assert.equal(normaliseChannelId(bad), null, String(bad));
});

test("a topic message is saved at once, and her reply when the turn ends", async () => {
  await withDb(async (db) => {
    const { id } = createChannelStore(db).create({ name: "errands" }, T);
    const { chatApp, events, turns } = setup(db);
    const sent = await chatApp.send(id, "Plan Saturday.");
    assert.deepEqual({ ok: sent.ok, status: sent.status, hasId: typeof sent.messageId }, { ok: true, status: 202, hasId: "number" });
    assert.deepEqual(lines(db, id), [{ role: "user", agent: null, text: "Plan Saturday." }]);
    assert.deepEqual([...chatApp.working()], [String(id)]);
    await chatApp.idle();
    assert.deepEqual(lines(db, id).map((m) => `${m.role}: ${m.text}`), ["user: Plan Saturday.", "assistant: reply to Plan Saturday."]);
    assert.equal(chatApp.working().size, 0);
    assert.deepEqual(turns[0].thread, { id, name: "errands", kind: "channel", agent: null });
    assert.deepEqual(events.map((e) => [e.type, e.channelId, e.role]), [
      ["channel_message", String(id), "user"],
      ["channel_message", String(id), "assistant"],
    ]);
  });
});

test("a teammate's reports are saved first, under their name, then her own reply", async () => {
  await withDb(async (db) => {
    createAgentStore(db).create({ name: "scout", role: "Finds things on the web and reports back.", tools: ["web"] }, T);
    const { id } = createChannelStore(db).create({ name: "jobs", agent: "scout" }, T);
    const { chatApp, turns } = setup(db, {
      runTurn: async (text, thread) => {
        turns.push({ text, thread });
        return {
          text: "Four roles, the second pays best.",
          actions: [
            { name: "delegate_tasks", result: { ok: true, reports: [{ title: "Roles", ok: true, text: "Found four." }, { title: "Empty", ok: false, text: "" }] } },
            { name: "set_emotion", result: { ok: true } },
          ],
        };
      },
    });
    await chatApp.send(id, "Find roles.");
    await chatApp.idle();
    assert.deepEqual(lines(db, id), [
      { role: "user", agent: null, text: "Find roles." },
      { role: "agent", agent: "scout", text: "Roles: Found four." },
      { role: "assistant", agent: null, text: "Four roles, the second pays best." },
    ]);
    assert.deepEqual(turns[0].thread.agent, { name: "scout", role: "Finds things on the web and reports back." });
  });
});

test("in a channel with no teammate a report is not posted as one", async () => {
  await withDb(async (db) => {
    const { id } = createChannelStore(db).create({ name: "errands" }, T);
    const { chatApp } = setup(db, {
      runTurn: async () => ({ text: "Done.", actions: [{ name: "delegate_tasks", result: { reports: [{ title: "x", ok: true, text: "something" }] } }] }),
    });
    await chatApp.send(id, "go");
    await chatApp.idle();
    assert.deepEqual(lines(db, id).map((m) => m.role), ["user", "assistant"]);
  });
});

test("a failed turn leaves a plain apology and never the error", async () => {
  await withDb(async (db) => {
    const { id } = createChannelStore(db).create({ name: "errands" }, T);
    const { chatApp } = setup(db, {
      runTurn: async () => {
        throw new Error("secret provider detail sk-123");
      },
    });
    await chatApp.send(id, "go");
    await chatApp.idle();
    const last = lines(db, id).at(-1);
    assert.deepEqual(last, { role: "assistant", agent: null, text: APOLOGY });
    assert.equal(chatApp.working().size, 0);
  });
});

test("stop is handled before the model and the model never sees it", async () => {
  await withDb(async (db) => {
    const { id } = createChannelStore(db).create({ name: "errands" }, T);
    const seen = [];
    const { chatApp, turns } = setup(db, {
      applyStop: async (intent) => {
        seen.push(intent);
        return "Stopped 1 run. Nothing else will start.";
      },
    });
    const sent = await chatApp.send(id, "stop");
    assert.equal(sent.status, 202);
    await chatApp.idle();
    assert.deepEqual(seen, ["stop"]);
    assert.equal(turns.length, 0, "no model turn ran");
    assert.deepEqual(lines(db, id).map((m) => `${m.role}: ${m.text}`), ["user: stop", "assistant: Stopped 1 run. Nothing else will start."]);
  });
});

test("a question that only contains the word is an ordinary message", async () => {
  await withDb(async (db) => {
    const { id } = createChannelStore(db).create({ name: "errands" }, T);
    const { chatApp, turns } = setup(db, { applyStop: async () => "should not be used" });
    await chatApp.send(id, "should I stop at the shop?");
    await chatApp.idle();
    assert.equal(turns.length, 1);
  });
});

test("a continue with nothing stopped goes to the model like any other message", async () => {
  await withDb(async (db) => {
    const { id } = createChannelStore(db).create({ name: "errands" }, T);
    const { chatApp, turns } = setup(db, { applyStop: async () => null });
    await chatApp.send(id, "continue");
    await chatApp.idle();
    assert.equal(turns.length, 1);
  });
});

test("turns run one at a time, in order", async () => {
  await withDb(async (db) => {
    const { id } = createChannelStore(db).create({ name: "errands" }, T);
    const log = [];
    const gates = [gate(), gate()];
    let n = 0;
    const { chatApp } = setup(db, {
      runTurn: async (text) => {
        const mine = n++;
        log.push(`start ${text}`);
        await gates[mine].promise;
        log.push(`end ${text}`);
        return { text: "ok", actions: [] };
      },
    });
    await chatApp.send(id, "one");
    await chatApp.send(id, "two");
    await tick();
    assert.deepEqual(log, ["start one"]);
    gates[0].open();
    await tick();
    assert.deepEqual(log, ["start one", "end one", "start two"]);
    gates[1].open();
    await chatApp.idle();
    assert.deepEqual(log, ["start one", "end one", "start two", "end two"]);
  });
});

test("stop also drops turns that were queued and had not started", async () => {
  await withDb(async (db) => {
    const { id } = createChannelStore(db).create({ name: "errands" }, T);
    const log = [];
    const first = gate();
    const { chatApp } = setup(db, {
      applyStop: async () => "Stopped.",
      runTurn: async (text) => {
        log.push(`start ${text}`);
        await first.promise;
        return { text: "ok", actions: [] };
      },
    });
    await chatApp.send(id, "one");
    await chatApp.send(id, "two");
    await tick();
    await chatApp.send(id, "stop");
    first.open();
    await chatApp.idle();
    assert.deepEqual(log, ["start one"], "the queued turn never started");
    assert.equal(chatApp.working().size, 0);
  });
});

test("a message to #general runs the existing path with no thread and reports her reply", async () => {
  await withDb(async (db) => {
    const { chatApp, events, turns } = setup(db);
    const sent = await chatApp.send("general", "hello");
    assert.deepEqual({ status: sent.status, id: sent.messageId }, { status: 202, id: null });
    assert.deepEqual([...chatApp.working()], ["general"]);
    await chatApp.idle();
    assert.equal(turns[0].thread, null);
    const last = db.prepare("SELECT MAX(id) AS id FROM conversations").get().id;
    assert.deepEqual(events.at(-1), { type: "channel_message", ts: T, channelId: "general", id: last, role: "assistant" });
  });
});

test("stop in #general is saved to the shared conversation and answered without the model", async () => {
  await withDb(async (db) => {
    const { chatApp, turns } = setup(db, { applyStop: async () => "Nothing else is running." });
    await chatApp.send("general", "stop");
    await chatApp.idle();
    assert.equal(turns.length, 0);
    assert.deepEqual(
      db.prepare("SELECT role, text, transport FROM conversations ORDER BY id").all(),
      [
        { role: "user", text: "stop", transport: "web" },
        { role: "assistant", text: "Nothing else is running.", transport: "web" },
      ],
    );
  });
});

test("a failed #general turn leaves the apology in the shared conversation", async () => {
  await withDb(async (db) => {
    const { chatApp } = setup(db, {
      runTurn: async () => {
        throw new Error("boom");
      },
    });
    await chatApp.send("general", "hello");
    await chatApp.idle();
    assert.equal(db.prepare("SELECT text FROM conversations ORDER BY id DESC LIMIT 1").get().text, APOLOGY);
  });
});

test("bad sends are refused with a status and a code", async () => {
  await withDb(async (db) => {
    const { chatApp } = setup(db);
    assert.deepEqual(await chatApp.send("general", "   "), { ok: false, status: 400, code: "EMPTY", message: "There is nothing to send." });
    assert.equal((await chatApp.send("general", "x".repeat(9000))).code, "TOO_LONG");
    assert.equal((await chatApp.send("99", "hi")).status, 404);
    assert.equal((await chatApp.send("nonsense", "hi")).code, "NO_CHANNEL");
  });
});

test("#general's messages come from the shared conversation, whatever carried them", async () => {
  await withDb(async (db) => {
    const insert = db.prepare("INSERT INTO conversations(role, text, transport, ts) VALUES (?, ?, ?, ?)");
    insert.run("user", "from telegram", "telegram", T);
    insert.run("assistant", "reply on telegram", "telegram", T + 1);
    insert.run("system", "a system note", "web", T + 2);
    insert.run("user", "from whatsapp", "whatsapp", T + 3);
    insert.run("assistant", "reply on whatsapp", "whatsapp", T + 4);
    const reads = createAppReads(db);
    const all = reads.messages("general", { limit: 10 });
    assert.deepEqual(all.items.map((m) => m.text), ["from telegram", "reply on telegram", "from whatsapp", "reply on whatsapp"]);
    assert.deepEqual(Object.keys(all.items[0]).sort(), ["agent", "id", "role", "runId", "text", "ts"]);
    assert.equal(all.items[0].agent, null);
    const newest = reads.messages("general", { limit: 2 });
    assert.deepEqual(newest.items.map((m) => m.text), ["from whatsapp", "reply on whatsapp"]);
    assert.equal(newest.hasMore, true);
    assert.deepEqual(reads.messages("general", { afterId: newest.items[0].id }).items.map((m) => m.text), ["reply on whatsapp"]);
    assert.equal(reads.messages(99, {}), null, "an unknown channel has no messages");
  });
});

test("unread: the first look sets the marker so a fresh phone is not buried, then replies count until read", async () => {
  await withDb(async (db) => {
    const insert = db.prepare("INSERT INTO conversations(role, text, transport, ts) VALUES (?, ?, 'web', ?)");
    insert.run("assistant", "old one", T);
    const reads = createAppReads(db);
    assert.equal(reads.unread("general"), 0, "old history is not unread");
    insert.run("user", "mine", T + 1);
    insert.run("assistant", "new one", T + 2);
    insert.run("assistant", "newer one", T + 3);
    assert.equal(reads.unread("general"), 2);
    const top = db.prepare("SELECT MAX(id) AS id FROM conversations").get().id;
    assert.equal(reads.markRead("general", top), true);
    assert.equal(reads.unread("general"), 0);
    assert.equal(reads.markRead("general", 1), true);
    assert.equal(reads.unread("general"), 0, "the marker never moves back");
  });
});

test("unread and read for a topic channel use its own marker, and an unknown one is refused", async () => {
  await withDb(async (db) => {
    const store = createChannelStore(db);
    const { id } = store.create({ name: "jobs" }, T);
    const reads = createAppReads(db);
    const last = store.addMessage(id, { role: "assistant", text: "hello" }, T);
    assert.equal(reads.unread(id), 1);
    assert.equal(reads.markRead(id, last), true);
    assert.equal(reads.unread(id), 0);
    assert.equal(reads.markRead(99, 1), false);
    assert.equal(reads.unread(99), 0);
  });
});

const PICTURE_ACTION = (url, title = "a red door") => ({ name: "generate_image", result: { ok: true, imageUrl: url, images: [{ imageUrl: url, title }] } });

test("pictures a turn made travel in the reply as markdown image lines, http(s) only, and never past the ceiling", () => {
  assert.deepEqual(pictureLines({ actions: [PICTURE_ACTION("https://img.example/a.png")] }), ["![a red door](https://img.example/a.png)"]);
  const refused = [{ imageUrl: "javascript:alert(1)" }, { imageUrl: "data:image/png;base64,AAAA" }, { imageUrl: "https://a.example/x(1).png" }];
  assert.deepEqual(pictureLines({ actions: [{ name: "search_images", result: { ok: true, images: refused } }] }), []);
  assert.deepEqual(pictureLines({ actions: [{ name: "generate_image", result: { ok: false, images: [{ imageUrl: "https://a.example/x.png" }] } }] }), [], "a failed tool brought nothing");
  assert.deepEqual(pictureLines({ actions: [{ name: "send_message", result: { ok: true, images: [{ imageUrl: "https://a.example/x.png" }] } }] }), [], "only picture tools count");
  const images = Array.from({ length: 25 }, (_, i) => ({ imageUrl: "https://a.example/" + i + ".png", title: "[odd]\ntitle" }));
  const many = { actions: [{ name: "search_images", result: { ok: true, images } }] };
  assert.equal(pictureLines(many).length, 10);
  assert.equal(pictureLines(many)[0], "![odd title](https://a.example/0.png)");
});

test("a picture made in a topic channel is saved with her reply", async () => {
  await withDb(async (db) => {
    const { id } = createChannelStore(db).create({ name: "art" }, T);
    const { chatApp } = setup(db, { runTurn: async () => ({ text: "Here you go.", actions: [PICTURE_ACTION("https://img.example/door.png")] }) });
    await chatApp.send(id, "draw a red door");
    await chatApp.idle();
    assert.deepEqual(lines(db, id).at(-1), { role: "assistant", agent: null, text: "Here you go.\n\n![a red door](https://img.example/door.png)" });
  });
});

test("a picture made in #general is added to the reply the brain already saved", async () => {
  await withDb(async (db) => {
    const { chatApp } = setup(db, {
      runTurn: async (text) => {
        db.prepare("INSERT INTO conversations(role, text, transport, ts) VALUES ('user', ?, 'web', ?)").run(text, T);
        db.prepare("INSERT INTO conversations(role, text, transport, ts) VALUES ('assistant', 'Here you go.', 'web', ?)").run(T + 1);
        return { text: "Here you go.", actions: [PICTURE_ACTION("https://img.example/door.png")] };
      },
    });
    await chatApp.send("general", "draw a red door");
    await chatApp.idle();
    const last = db.prepare("SELECT role, text FROM conversations ORDER BY id DESC LIMIT 1").get();
    assert.deepEqual({ ...last }, { role: "assistant", text: "Here you go.\n\n![a red door](https://img.example/door.png)" });
  });
});

test("what she says she is doing names the kind of work, never the arguments", () => {
  assert.equal(progressLabel("generate_image"), "Making a picture");
  assert.equal(progressLabel("web_search"), "Looking things up");
  assert.equal(progressLabel("draft_message"), "Preparing a message");
  assert.equal(progressLabel("some_new_tool"), "Working on it");
  assert.equal(progressLabel(undefined), "Working on it");
});

test("each tool a turn starts is announced once as it changes, and cleared when the turn ends", async () => {
  await withDb(async (db) => {
    const { id } = createChannelStore(db).create({ name: "art" }, T);
    const { chatApp, events } = setup(db, {
      runTurn: async (text, thread, onProgress) => {
        onProgress("web_search");
        onProgress("web_fetch");
        onProgress("generate_image");
        return { text: "Done.", actions: [] };
      },
    });
    await chatApp.send(id, "make me a picture");
    await chatApp.idle();
    const progress = events.filter((e) => e.type === "channel_progress").map((e) => e.label);
    assert.deepEqual(progress, ["Looking things up", "Making a picture", null], "the repeat of the same label is not sent twice");
    const order = events.map((e) => (e.type === "channel_progress" ? "progress:" + e.label : e.type + ":" + e.role));
    assert.equal(order.at(-1), "progress:null", "cleared after her reply is said");
    assert.ok(events.every((e) => e.type !== "channel_progress" || e.channelId === String(id)));
  });
});

test("a turn that fails still clears the progress, and a turn that uses no tool sends none", async () => {
  await withDb(async (db) => {
    const { chatApp, events } = setup(db, {
      runTurn: async (text, thread, onProgress) => {
        onProgress("web_search");
        throw new Error("model down");
      },
    });
    await chatApp.send("general", "hello");
    await chatApp.idle();
    assert.deepEqual(events.filter((e) => e.type === "channel_progress").map((e) => e.label), ["Looking things up", null]);
  });
  await withDb(async (db) => {
    const { chatApp, events } = setup(db);
    await chatApp.send("general", "hello");
    await chatApp.idle();
    assert.equal(events.filter((e) => e.type === "channel_progress").length, 0);
  });
});
