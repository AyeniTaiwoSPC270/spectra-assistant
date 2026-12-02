import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { sampleHome } from "./fixtures/appHomeSample.js";

const FIXTURE = new URL("../android/app/src/test/resources/home-sample.json", import.meta.url);

test("the phone app's test fixture is exactly what the server sends today", () => {
  const fixture = JSON.parse(readFileSync(FIXTURE, "utf8"));
  assert.deepEqual(
    fixture,
    sampleHome(),
    "The Home response changed. Regenerate the fixture with: node scripts/print-app-home-sample.mjs > android/app/src/test/resources/home-sample.json, then update the Kotlin models and tests.",
  );
});
