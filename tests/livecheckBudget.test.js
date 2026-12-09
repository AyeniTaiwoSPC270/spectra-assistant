import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { installBudget } from "../scripts/livecheck/budget.js";

async function withServer(fn) {
  const server = http.createServer((req, res) => res.end("ok"));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const host = `127.0.0.1:${server.address().port}`;
  try {
    return await fn(host);
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
}

const get = (url) =>
  new Promise((resolve, reject) => {
    http.get(url, (res) => {
      res.resume();
      res.on("end", resolve);
    }).on("error", reject);
  });

test("a fetch reference captured before install is still counted", async () => {
  const early = globalThis.fetch;
  await withServer(async (host) => {
    const budget = installBudget({ maxPerHost: 5 });
    try {
      await (await early(`http://${host}/a`)).text();
      assert.equal(budget.counts[host], 1);
      assert.equal(budget.exceeded(), null);
    } finally {
      budget.restore();
    }
  });
});

test("the call past maxPerHost marks the host as exceeded", async () => {
  await withServer(async (host) => {
    const budget = installBudget({ maxPerHost: 2 });
    try {
      for (let i = 0; i < 2; i += 1) await (await fetch(`http://${host}/${i}`)).text();
      assert.equal(budget.exceeded(), null);
      await (await fetch(`http://${host}/3`)).text();
      assert.equal(budget.exceeded(), host);
    } finally {
      budget.restore();
    }
  });
});

test("node http.get calls are counted and a call past the ceiling is destroyed", async () => {
  await withServer(async (host) => {
    const budget = installBudget({ maxPerHost: 1 });
    try {
      await get(`http://${host}/1`);
      assert.equal(budget.counts[host], 1);
      await assert.rejects(get(`http://${host}/2`));
      assert.equal(budget.exceeded(), host);
    } finally {
      budget.restore();
    }
  });
});

test("restore unsubscribes: later calls are not counted", async () => {
  await withServer(async (host) => {
    const budget = installBudget({ maxPerHost: 5 });
    await (await fetch(`http://${host}/1`)).text();
    budget.restore();
    await (await fetch(`http://${host}/2`)).text();
    await get(`http://${host}/3`);
    assert.equal(budget.counts[host], 1);
  });
});
