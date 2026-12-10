import test from "node:test";
import assert from "node:assert/strict";
import { withAppApi } from "./helpers/appApi.js";

test("the app shows where she starts things and which channels are connected", () =>
  withAppApi(
    async ({ get }) => {
      const body = await (await get("/api/app/primary-channel")).json();
      assert.deepEqual(body, {
        primary: "telegram",
        options: [
          { channel: "telegram", connected: true },
          { channel: "whatsapp", connected: false },
          { channel: "app", connected: true },
        ],
      });
    },
    { runtime: { primaryChannel: { get: () => "telegram", connected: () => ["telegram", "app"], set: () => ({ ok: true }) } } },
  ));

test("the owner can pin another connected channel from the app, and a channel that is down is refused", async () => {
  const state = { primary: "telegram" };
  const runtime = {
    primaryChannel: {
      get: () => state.primary,
      connected: () => ["telegram", "app"],
      set: (channel) => {
        if (channel === "whatsapp") return { ok: false, code: "NOT_CONNECTED", message: "whatsapp is not connected right now, so I won't pin it." };
        state.primary = channel;
        return { ok: true, channel };
      },
    },
  };
  await withAppApi(
    async ({ get, post }) => {
      assert.equal((await post("/api/app/primary-channel", { channel: "app" })).status, 200);
      assert.equal((await (await get("/api/app/primary-channel")).json()).primary, "app");
      const refused = await post("/api/app/primary-channel", { channel: "whatsapp" });
      assert.equal(refused.status, 409);
      assert.equal((await refused.json()).error.code, "NOT_CONNECTED");
      assert.equal(state.primary, "app", "a refused change leaves the pin alone");
      assert.equal((await post("/api/app/primary-channel", { channel: "signal" })).status, 400);
      assert.equal((await post("/api/app/primary-channel", { channel: "app", extra: 1 })).status, 400);
    },
    { runtime },
  );
});

test("without a runtime that can pin, the app is told so plainly", () =>
  withAppApi(async ({ get, post }) => {
    assert.equal((await get("/api/app/primary-channel")).status, 503);
    assert.equal((await post("/api/app/primary-channel", { channel: "app" })).status, 503);
  }));
