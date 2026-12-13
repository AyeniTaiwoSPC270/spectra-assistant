import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { createAppFiles } from "../lib/spectra/appFiles.js";
import { createLibrary } from "../lib/spectra/library.js";
import { createFileTools } from "../lib/spectra/fileTools.js";
import { createImageTools } from "../lib/spectra/imagery.js";
import { chat } from "../lib/spectra/brain.js";
import { createAppChat } from "../lib/spectra/appChat.js";

const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");

function setup() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-files-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  let clock = 1_000_000;
  const appFiles = createAppFiles({ root: path.join(dir, "files"), now: () => clock });
  const library = createLibrary({ db, appFiles, now: () => clock });
  const tick = () => (clock += 1000);
  const keep = (name, mime, source = "made", summary = "") => {
    tick();
    return library.add({ buffer: Buffer.from(`bytes of ${name}`), name, mime, source, channel: "whatsapp", summary });
  };
  return { db, appFiles, library, keep, tools: createFileTools({ library, now: () => clock }) };
}

test("what she made and what he sent are listed newest first, with ids, and can be filtered", async () => {
  const { keep, tools } = setup();
  keep("tiger.png", "image/png", "made", "a black tiger in a misty forest");
  keep("flyer.png", "image/png", "made", "December flyer");
  keep("report.pdf", "application/pdf", "made", "project report");
  keep("photo.jpg", "image/jpeg", "upload");
  const all = await tools.execute("my_files", {});
  assert.deepEqual(all.files.map((f) => f.name), ["photo.jpg", "report.pdf", "flyer.png", "tiger.png"]);
  assert.equal(all.total, 4);
  const made = await tools.execute("my_files", { source: "made", kind: "image" });
  assert.deepEqual(made.files.map((f) => f.name), ["flyer.png", "tiger.png"]);
  const found = await tools.execute("my_files", { query: "tiger" });
  assert.deepEqual(found.files.map((f) => f.name), ["tiger.png"]);
  assert.equal(found.files[0].about, "a black tiger in a misty forest");
  assert.equal((await tools.execute("my_files", { kind: "audio" })).files.length, 0);
});

test("one file can be sent again by id, by part of its name, or as the latest of a kind", async () => {
  const { keep, tools } = setup();
  const tiger = keep("tiger.png", "image/png", "made", "a black tiger");
  keep("flyer.png", "image/png", "made");
  keep("report.pdf", "application/pdf", "made");
  const byId = await tools.execute("send_file", { id: tiger.id });
  assert.deepEqual([byId.ok, byId.name, byId.fileId], [true, "tiger.png", tiger.fileId]);
  assert.equal((await tools.execute("send_file", { name: "flyer" })).name, "flyer.png");
  assert.equal((await tools.execute("send_file", { name: "black tiger" })).name, "tiger.png", "the picture's own description finds it too");
  assert.equal((await tools.execute("send_file", { latest: true, kind: "image" })).name, "flyer.png");
  assert.equal((await tools.execute("send_file", { latest: true, kind: "document" })).name, "report.pdf");
});

test("asking for a file that is not there, or for nothing in particular, is a plain refusal", async () => {
  const { tools } = setup();
  assert.equal((await tools.execute("send_file", { name: "nothing" })).code, "FILE_NOT_FOUND");
  assert.equal((await tools.execute("send_file", { id: 99 })).code, "FILE_NOT_FOUND");
  assert.equal((await tools.execute("send_file", {})).code, "NO_FILE_NAMED");
  assert.equal((await tools.execute("send_file", { id: "x" })).code, "INVALID_TOOL_ARGS");
});

test("the picture tool hands every picture it makes to the keeper, even before a host takes it", async () => {
  const kept = [];
  const fetchImpl = async (url) =>
    String(url).includes("/images")
      ? new Response(JSON.stringify({ data: [{ b64_json: PNG.toString("base64"), media_type: "image/png" }] }), { status: 200, headers: { "content-type": "application/json" } })
      : new Response("nope", { status: 500 });
  const tools = createImageTools({
    env: { OPENROUTER_API_KEY: "k" },
    fetchImpl,
    now: () => Date.UTC(2026, 11, 13),
    keep: (file) => {
      kept.push(file);
      return "stored-id-1";
    },
  });
  const result = await tools.execute("generate_image", { prompt: "A black tiger, misty forest!", aspect: "portrait" });
  // No host took the upload, but her own copy exists, so the picture is not lost and she can send it.
  assert.equal(result.ok, true);
  assert.equal(result.localFileId, "stored-id-1");
  assert.deepEqual(result.images, []);
  assert.equal(result.imageUrl, undefined);
  assert.equal(kept.length, 1, "the picture itself is kept");
  assert.equal(kept[0].name, "spectra-2026-12-13-a-black-tiger-misty-forest.png");
  assert.equal(kept[0].mime, "image/png");
  assert.equal(kept[0].summary, "A black tiger, misty forest!");
  assert.deepEqual(kept[0].buffer, PNG);
  // A keeper that fails never costs him the picture.
  const failing = createImageTools({
    env: { OPENROUTER_API_KEY: "k" },
    fetchImpl: async (url) =>
      String(url).includes("/images")
        ? new Response(JSON.stringify({ data: [{ b64_json: PNG.toString("base64") }] }), { status: 200 })
        : new Response("https://files.catbox.moe/a.png", { status: 200 }),
    keep: () => {
      throw new Error("disk full");
    },
  });
  const worked = await failing.execute("generate_image", { prompt: "x cat" });
  assert.equal(worked.ok, true);
  assert.equal(worked.imageUrl, "https://files.catbox.moe/a.png");
  assert.equal(worked.localFileId, undefined, "no copy, so no local id to send from");

  // With no copy and no host there is genuinely nothing to send, and she says so.
  const nothing = createImageTools({
    env: { OPENROUTER_API_KEY: "k" },
    fetchImpl: async (url) =>
      String(url).includes("/images")
        ? new Response(JSON.stringify({ data: [{ b64_json: PNG.toString("base64") }] }), { status: 200 })
        : new Response("no", { status: 500 }),
  });
  assert.equal((await nothing.execute("generate_image", { prompt: "x cat" })).ok, false);
});

test("a whole turn: she looks up what she made and sends the picture again, and the app shows the stored file without a copy", async () => {
  const { db, appFiles, library, keep, tools } = setup();
  const tiger = keep("tiger.png", "image/png", "made", "a black tiger");
  let calls = 0;
  const provider = {
    async generate(request) {
      calls += 1;
      assert.ok(request.tools.some((t) => t.function.name === "my_files") && request.tools.some((t) => t.function.name === "send_file"));
      return calls === 1
        ? { text: "", toolCalls: [{ id: "c1", name: "send_file", args: { name: "tiger" } }], model: "mock/model", usage: null }
        : { text: "Here is the tiger again.", toolCalls: [], model: "mock/model", usage: null };
    },
  };
  const reply = await chat({ text: "send me the tiger picture again", db, provider, files: tools, now: () => 2_000_000, timezone: "Africa/Lagos" });
  const sent = reply.actions.find((action) => action.name === "send_file");
  assert.equal(sent.result.fileId, tiger.fileId);

  const before = library.list({ limit: 100 }).items.length;
  const appChat = createAppChat({
    db,
    appFiles,
    library,
    collectFiles: async (actions) =>
      actions.filter((a) => a.name === "send_file").map((a) => ({ existing: { id: a.result.fileId, name: a.result.name, mime: "image/png", size: 10 } })),
    runTurn: async () => {
      // The brain saves her reply before the files are attached to it.
      db.prepare("INSERT INTO conversations(role, text, transport, ts) VALUES ('assistant', ?, 'web', ?)").run(reply.text, 2_000_000);
      return reply;
    },
    applyStop: async () => null,
    emit: () => {},
    now: () => 2_000_000,
  });
  await appChat.send("general", "send me the tiger picture again");
  await appChat.idle();
  assert.equal(library.list({ limit: 100 }).items.length, before, "nothing new is stored when a kept file is shown again");
  const said = db.prepare("SELECT text FROM conversations WHERE role = 'assistant' ORDER BY id DESC LIMIT 1").get().text;
  assert.ok(said.includes(`[[file:${tiger.fileId}|tiger.png|image/png|10]]`), "the chat line points at the stored file");
});
