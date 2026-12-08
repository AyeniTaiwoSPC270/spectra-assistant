import test from "node:test";
import assert from "node:assert/strict";
import { createHeavyQueue } from "../lib/spectra/coding/queue.js";

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test("heavy work runs one at a time, in the order it was asked for", async () => {
  const queue = createHeavyQueue();
  const order = [];
  let inside = 0;
  let overlapped = false;
  const task = (name, ms) => async () => {
    inside += 1;
    if (inside > 1) overlapped = true;
    order.push(`start:${name}`);
    await wait(ms);
    order.push(`end:${name}`);
    inside -= 1;
    return name;
  };
  const results = await Promise.all([queue.run("a", task("a", 20)), queue.run("b", task("b", 5)), queue.run("c", task("c", 1))]);
  assert.deepEqual(results, ["a", "b", "c"]);
  assert.deepEqual(order, ["start:a", "end:a", "start:b", "end:b", "start:c", "end:c"]);
  assert.equal(overlapped, false);
});

test("the depth and the current label are visible while work waits", async () => {
  const queue = createHeavyQueue();
  const first = queue.run("test", async () => wait(20));
  const second = queue.run("build", async () => wait(1));
  assert.equal(queue.depth(), 2);
  assert.equal(queue.current(), "test");
  await first;
  assert.equal(queue.depth(), 1, "the build is still waiting its turn");
  assert.deepEqual(queue.snapshot().map((row) => row.label), ["build"]);
  await second;
  assert.equal(queue.depth(), 0);
});

test("a failing task does not poison the queue", async () => {
  const queue = createHeavyQueue();
  await assert.rejects(queue.run("bad", async () => { throw new Error("boom"); }), /boom/);
  assert.equal(await queue.run("good", async () => "fine"), "fine");
  assert.equal(queue.depth(), 0);
});
