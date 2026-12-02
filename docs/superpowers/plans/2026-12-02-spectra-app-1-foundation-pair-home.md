# Spectra App 1: Foundation, Pairing, Home Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A native Android app, in the Prism design, that pairs with the Spectra server by one-time code and shows a live Home screen: Spectra, the Today strip, and channels, with every character drawn in code in every state.

**Architecture:** One new server endpoint, `GET /api/app/home`, summarises what the app needs for Home from tables that already exist. The app is a single Gradle module (Kotlin, Jetpack Compose) with four layers: `ui/theme` (design tokens), `ui/characters` (drawn characters and their motion), `ui/components` (shared building blocks), and `data` (address checks, encrypted session, API client, live events). Screens are stateless composables fed by view models. Everything that can be tested on the JVM is, and every screen is rendered to a PNG with Robolectric and Roborazzi so the result can be looked at without a phone.

**Tech Stack:** Node 22 ESM and `node --test` on the server. Kotlin 2.0.21, Android Gradle Plugin 8.7.3, Gradle 8.10.2 wrapper, Jetpack Compose BOM 2024.10.01, OkHttp 4.12.0 with its SSE module, kotlinx.serialization 1.7.3, kotlinx.coroutines 1.9.0, Robolectric 4.13, Roborazzi 1.32.2, MockWebServer 4.12.0.

**Spec:** `docs/superpowers/specs/2026-12-02-spectra-app-design-system.md` (read it first; section numbers below refer to it). Roadmap: `docs/superpowers/plans/2026-12-02-spectra-app-roadmap.md`.

## Global Constraints

- Colour tokens, type scale, radii, spacing, motion and sound values are exactly those in spec sections 3, 4, 5, 8 and 9. Do not invent values; if a value is missing, add it to the spec in the same commit.
- Package and application id: `ng.spectra.app`. `minSdk` 26, `targetSdk` and `compileSdk` 34, Java 17.
- Android Gradle Plugin 8.7.3, Kotlin 2.0.21, Gradle wrapper 8.10.2 (the machine has Gradle 9.7.1 installed, which AGP 8.7.3 does not support; always use `./gradlew`).
- No Material library. Text is `BasicText` through the `SText` wrapper; every colour comes from `Spectra.colors`.
- Every touch target is at least 48 dp. Every state has an icon, shape or word as well as colour. Reduced motion (`LocalReduceMotion`) is honoured by every animation.
- Copy follows spec section 10: no emoji; no jokes where money, security or a message to another person is involved.
- The session token never appears in a log, a toast, an error message, a test name or a commit. The app stores it only through `TokenStore`.
- Server work must not weaken any safety rule: approval gating, `paymentGuard`, the `<untrusted>` wrapping and owner identity are untouched by this plan.
- Tests never contact the real server and never send a real message.
- End every commit message with this trailer as a separate paragraph: `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.
- Leave `unslop/` and `docs/audit/spectra-failure-log-2026-11-23.md` alone. Never commit anything under `android/**/build/` or `android/.gradle/`.
- Commands that start with `./gradlew` run from `android/`. Commands that start with `node` run from the repository root.

---

## File structure

Server (repository root):

| File | Responsibility |
| --- | --- |
| `lib/spectra/api/appHome.js` (create) | `buildHome(db, opts)` and `defaultLook(name)`: the numbers, state and channels Home needs |
| `lib/spectra/api/server.js` (modify) | Mount `GET /api/app/home` |
| `tests/appHome.test.js` (create) | Unit tests for `buildHome`, and the endpoint through the real API with a paired token |
| `tests/appHomeContract.test.js` (create, Task 6) | Keeps the Kotlin test fixture in step with the real response shape |

Android (`android/`):

| File | Responsibility |
| --- | --- |
| `build.gradle.kts`, `settings.gradle.kts`, `gradle.properties` (modify/keep) | Plugin versions |
| `app/build.gradle.kts` (create) | Module, dependencies, test options |
| `app/src/main/AndroidManifest.xml`, `res/**` (create) | Manifest, theme, icon, network config, bundled fonts |
| `ui/theme/SpectraColors.kt`, `Contrast.kt`, `SpectraType.kt`, `SpectraShapes.kt`, `Motion.kt`, `SpectraTheme.kt` | Design tokens and theme |
| `ui/characters/CharState.kt`, `CharacterMotion.kt`, `Silhouettes.kt`, `CharacterArt.kt`, `Characters.kt` | The drawn characters, their states and motion |
| `ui/components/*.kt` | `SText`, `SpectraButton`, `SpectraTextField`, `Cards`, `TodayStrip`, `ChannelRow`, `TopBar`, `BottomNav`, `SpectrumBar`, `EmptyState` |
| `data/ServerAddress.kt`, `Session.kt`, `TokenStore.kt`, `Models.kt`, `SpectraApi.kt`, `Await.kt` | Address rules, stored session, wire models, HTTP and SSE |
| `data/HomeRepository.kt` | Loads Home, refreshes on events and on a timer |
| `ui/Lines.kt` | Every sentence she says, as pure functions |
| `ui/pair/*`, `ui/home/*` | Pair screen and view model; Home screen, mapper and view model |
| `AppGraph.kt`, `SpectraApp.kt`, `MainActivity.kt`, `ui/AppRoot.kt` | Wiring and navigation |
| `app/src/test/**` | JVM tests and screenshot tests |
| `README.md` | Build, install, pair, and what has and has not been checked on a phone |

---

## Task 1: Server endpoint `GET /api/app/home`

**Files:**
- Create: `lib/spectra/api/appHome.js`
- Modify: `lib/spectra/api/server.js` (import near line 66, route after the `/api/agents` route near line 841)
- Test: `tests/appHome.test.js`

**Interfaces:**
- Consumes: `createAgentStore(db).list()` from `lib/spectra/agentTeam.js`; `inQuietHours(now, timezone, env)` and `startOfLocalDay(now, timezone)` from `lib/spectra/proactivity.js`; tables `run_actions`, `pending_actions`, `runs`, `conversations`, `agent_notes`.
- Produces: `buildHome(db, { now, timezone, env })` returning
  `{ generatedAt: number, spectra: { state: "idle"|"working"|"needs"|"asleep" }, today: { needsYou: number, running: number, done: number }, channels: Array<{ id: string, name: string, agent: null | { name: string, look: { shape: 0-4, hue: 0-4 } }, preview: string, badge: null | { kind: "needs", text: string }, state: "idle"|"working"|"needs"|"done" }> }`;
  `defaultLook(name)` returning `{ shape, hue }`; HTTP `GET /api/app/home` returning that object.

- [ ] **Step 1: Write the failing test**

Create `tests/appHome.test.js`:

```js
import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../lib/spectra/db.js";
import { buildHome, defaultLook } from "../lib/spectra/api/appHome.js";
import { createAgentStore } from "../lib/spectra/agentTeam.js";
import { createPairingCode } from "../lib/spectra/devices.js";
import { createSpectraApi } from "../lib/spectra/api/server.js";
import { hashPassphrase } from "../lib/spectra/api/auth.js";

const T = Date.UTC(2026, 11, 2, 9, 0); // 10:00 in Lagos
const HOUR = 3_600_000;
const QUIET_OFF = { SPECTRA_QUIET: "off" };

function withDb(run) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-apphome-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  return Promise.resolve(run(db, dir)).finally(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
}

const addRun = (db, state, finishedAt = null) =>
  Number(
    db
      .prepare("INSERT INTO runs(goal, state, budget_json, created_at, updated_at, finished_at) VALUES ('a goal', ?, '{}', ?, ?, ?)")
      .run(state, T - 2 * HOUR, T - 2 * HOUR, finishedAt).lastInsertRowid,
  );
const addAction = (db, runId, key, status = "pending") =>
  db
    .prepare(
      "INSERT INTO run_actions(run_id, tool, action_class, summary, idempotency_key, status, created_at) VALUES (?, 'send_email', 'external_message', 'Send the reply', ?, ?, ?)",
    )
    .run(runId, key, status, T - HOUR);
const addDraft = (db, status, expiresAt) =>
  db
    .prepare("INSERT INTO pending_actions(kind, payload, status, created_at, expires_at) VALUES ('reply', '{}', ?, ?, ?)")
    .run(status, T - HOUR, expiresAt);

test("an empty database gives a quiet home with only the general channel", async () => {
  await withDb((db) => {
    const home = buildHome(db, { now: T, timezone: "Africa/Lagos", env: QUIET_OFF });
    assert.equal(home.generatedAt, T);
    assert.equal(home.spectra.state, "idle");
    assert.deepEqual(home.today, { needsYou: 0, running: 0, done: 0 });
    assert.equal(home.channels.length, 1);
    assert.equal(home.channels[0].id, "general");
    assert.equal(home.channels[0].name, "#general");
    assert.equal(home.channels[0].agent, null);
    assert.equal(home.channels[0].badge, null);
    assert.equal(home.channels[0].state, "idle");
  });
});

test("things waiting for a yes make her say she needs him, and only live ones count", async () => {
  await withDb((db) => {
    const run = addRun(db, "waiting_approval");
    addAction(db, run, "k1");
    addAction(db, run, "k2", "approved");
    addDraft(db, "pending", T + HOUR);
    addDraft(db, "pending", T - HOUR); // expired
    addDraft(db, "rejected", T + HOUR); // already decided
    const home = buildHome(db, { now: T, timezone: "Africa/Lagos", env: QUIET_OFF });
    assert.equal(home.today.needsYou, 2);
    assert.equal(home.spectra.state, "needs");
    assert.deepEqual(home.channels[0].badge, { kind: "needs", text: "Needs you" });
    assert.equal(home.channels[0].state, "needs");
  });
});

test("running work and work finished today are counted separately", async () => {
  await withDb((db) => {
    addRun(db, "running");
    addRun(db, "queued");
    addRun(db, "done", T - HOUR); // 09:00 Lagos, today
    addRun(db, "done", T - 30 * HOUR); // yesterday
    addRun(db, "failed", T - HOUR);
    const home = buildHome(db, { now: T, timezone: "Africa/Lagos", env: QUIET_OFF });
    assert.deepEqual(home.today, { needsYou: 0, running: 2, done: 1 });
    assert.equal(home.spectra.state, "working");
    assert.equal(home.channels[0].state, "working");
  });
});

test("she is asleep in quiet hours when nothing else is going on", async () => {
  await withDb((db) => {
    const night = Date.UTC(2026, 11, 2, 23, 30); // 00:30 in Lagos
    assert.equal(buildHome(db, { now: night, timezone: "Africa/Lagos", env: {} }).spectra.state, "asleep");
    addRun(db, "running");
    assert.equal(buildHome(db, { now: night, timezone: "Africa/Lagos", env: {} }).spectra.state, "working", "work outranks sleep");
  });
});

test("the general channel previews her last reply, clipped", async () => {
  await withDb((db) => {
    db.prepare("INSERT INTO conversations(role, text, transport, ts) VALUES ('assistant', ?, 'web', ?)").run(`Here is the plan. ${"x".repeat(200)}`, T - HOUR);
    db.prepare("INSERT INTO conversations(role, text, transport, ts) VALUES ('user', 'thanks', 'web', ?)").run(T - HOUR + 1);
    const preview = buildHome(db, { now: T, timezone: "Africa/Lagos", env: QUIET_OFF }).channels[0].preview;
    assert.ok(preview.startsWith("Here is the plan."));
    assert.ok(preview.length <= 80);
    assert.ok(preview.endsWith("…"));
  });
});

test("each teammate gets a channel with a stable look, a preview and a state", async () => {
  await withDb((db) => {
    const store = createAgentStore(db);
    store.create({ name: "scout", role: "Finds things on the web and reports back.", tools: ["web"] }, T - 48 * HOUR);
    store.create({ name: "tick", role: "Keeps the calendar tidy and warns about clashes.", tools: ["calendar"] }, T - 48 * HOUR);
    store.remember("scout", `Found four new listings near Yaba that match the brief and checked each one against the budget. ${"y".repeat(60)}`, T - HOUR);
    const home = buildHome(db, { now: T, timezone: "Africa/Lagos", env: QUIET_OFF });
    assert.deepEqual(
      home.channels.map((channel) => channel.id),
      ["general", "agent:scout", "agent:tick"],
    );
    const [, scout, tick] = home.channels;
    assert.equal(scout.name, "#scout");
    assert.deepEqual(scout.agent, { name: "scout", look: defaultLook("scout") });
    assert.ok(scout.preview.length <= 80 && scout.preview.endsWith("…"));
    assert.equal(scout.state, "done", "a note from the last day means she finished something");
    assert.equal(tick.state, "idle");
    assert.equal(tick.preview, "Keeps the calendar tidy and warns about clashes.", "no notes yet, so the role is shown");
    for (const { agent } of [scout, tick]) {
      assert.ok(Number.isInteger(agent.look.shape) && agent.look.shape >= 0 && agent.look.shape <= 4);
      assert.ok(Number.isInteger(agent.look.hue) && agent.look.hue >= 0 && agent.look.hue <= 4);
    }
    assert.deepEqual(defaultLook("scout"), defaultLook("scout"), "the look never changes for a name");
  });
});

// --- through the real API --------------------------------------------------------------------

async function withApi(run) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-apphome-api-test-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  const api = createSpectraApi({
    db,
    runtime: { events: new EventEmitter() },
    env: { SPECTRA_WEB_PASSPHRASE_HASH: await hashPassphrase("correct horse battery staple"), SPECTRA_WEB_ORIGIN: "http://localhost:5173" },
    secureCookie: false,
    docsRoot: path.join(dir, "docs"),
    audioRoot: path.join(dir, "audio"),
  });
  const server = await api.listen(0, "127.0.0.1");
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await run({ base, db });
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

test("a paired phone can read Home and nobody else can", async () => {
  await withApi(async ({ base, db }) => {
    assert.equal((await fetch(`${base}/api/app/home`)).status, 401);
    const { code } = createPairingCode(db);
    const paired = await fetch(`${base}/api/pair`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code, name: "Pixel" }) });
    const { token } = await paired.json();
    const response = await fetch(`${base}/api/app/home`, { headers: { authorization: `Bearer ${token}` } });
    assert.equal(response.status, 200);
    const home = await response.json();
    assert.deepEqual(Object.keys(home).sort(), ["channels", "generatedAt", "spectra", "today"]);
    assert.equal(home.channels[0].id, "general");
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test tests/appHome.test.js`
Expected: FAIL with `Cannot find module '.../lib/spectra/api/appHome.js'`.

- [ ] **Step 3: Write the implementation**

Create `lib/spectra/api/appHome.js`:

```js
import { createAgentStore } from "../agentTeam.js";
import { inQuietHours, startOfLocalDay } from "../proactivity.js";

/**
 * What the phone's Home screen needs, in one read-only summary: how many things wait for
 * a yes, how much is running or finished today, which mood she is in, and a channel per
 * conversation. Channels are derived for now (#general, then one per teammate); a later
 * plan replaces the derivation with stored channels without changing this shape.
 */

const LOOKS = 5;
const DAY_MS = 24 * 60 * 60 * 1000;
const PREVIEW_MAX = 80;

function clip(text, max = PREVIEW_MAX) {
  const flat = String(text || "").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
}

/** A teammate's blob shape and hue, stable for a name so dropping one never shifts the others. */
export function defaultLook(name) {
  let hash = 0;
  for (const char of String(name)) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return { shape: hash % LOOKS, hue: Math.floor(hash / LOOKS) % LOOKS };
}

export function buildHome(db, { now = Date.now(), timezone = "Africa/Lagos", env = process.env } = {}) {
  const ts = Number(now);
  const count = (sql, ...params) => {
    try {
      return db.prepare(sql).get(...params).n;
    } catch {
      // An older database without the table simply has none of that yet.
      return 0;
    }
  };

  const needsYou =
    count("SELECT COUNT(*) n FROM run_actions WHERE status = 'pending'") +
    count("SELECT COUNT(*) n FROM pending_actions WHERE status = 'pending' AND expires_at > ?", ts);
  const running = count("SELECT COUNT(*) n FROM runs WHERE state IN ('queued', 'running')");
  const done = count("SELECT COUNT(*) n FROM runs WHERE state = 'done' AND finished_at >= ?", startOfLocalDay(ts, timezone));

  let state = "idle";
  if (needsYou > 0) state = "needs";
  else if (running > 0) state = "working";
  else if (inQuietHours(ts, timezone, env)) state = "asleep";

  let lastReply = null;
  try {
    lastReply = db.prepare("SELECT text FROM conversations WHERE role = 'assistant' ORDER BY ts DESC, id DESC LIMIT 1").get();
  } catch {
    // Nothing said yet.
  }

  const channels = [
    {
      id: "general",
      name: "#general",
      agent: null,
      preview: clip(lastReply?.text || "Say hello whenever you like."),
      badge: needsYou > 0 ? { kind: "needs", text: "Needs you" } : null,
      state: needsYou > 0 ? "needs" : running > 0 ? "working" : "idle",
    },
  ];

  let latestNote = null;
  try {
    latestNote = db.prepare("SELECT text, created_at FROM agent_notes WHERE agent = ? ORDER BY id DESC LIMIT 1");
  } catch {
    // No notebook table yet.
  }
  for (const agent of createAgentStore(db).list()) {
    const note = latestNote?.get(agent.name);
    channels.push({
      id: `agent:${agent.name}`,
      name: `#${agent.name}`,
      agent: { name: agent.name, look: defaultLook(agent.name) },
      preview: clip(note?.text || agent.role),
      badge: null,
      state: note && ts - note.created_at < DAY_MS ? "done" : "idle",
    });
  }

  return { generatedAt: ts, spectra: { state }, today: { needsYou, running, done }, channels };
}
```

- [ ] **Step 4: Run the unit tests to verify they pass**

Run: `node --test tests/appHome.test.js`
Expected: the six `buildHome` tests PASS; `a paired phone can read Home and nobody else can` FAILS (404 on `/api/app/home`, because the route is not mounted yet).

- [ ] **Step 5: Mount the route**

In `lib/spectra/api/server.js`, add the import beside the other `./` imports (next to `import { listDevices, redeemPairingCode, ... } from "../devices.js";`):

```js
import { buildHome } from "./appHome.js";
```

Directly after the line `app.get("/api/agents", (req, res) => res.json({ items: createAgentStore(db).list() }));` add:

```js
  // The phone's Home screen: counts, her mood, and a channel per conversation.
  app.get("/api/app/home", (req, res) =>
    res.json(buildHome(db, { now: Number(now()), timezone: env.TIMEZONE || "Africa/Lagos", env })),
  );
```

- [ ] **Step 6: Run the tests and the linter**

Run: `node --test tests/appHome.test.js tests/devices.test.js && npx eslint lib/spectra/api/appHome.js lib/spectra/api/server.js tests/appHome.test.js`
Expected: all tests PASS (7 in `appHome`, 7 in `devices`), eslint prints nothing.

- [ ] **Step 7: Commit**

```bash
git add lib/spectra/api/appHome.js lib/spectra/api/server.js tests/appHome.test.js
git commit -m "feat(app-api): a Home summary for the phone app" -m "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

## Task 2: Android project that builds

**Files:**
- Create: `android/gradlew`, `android/gradlew.bat`, `android/gradle/wrapper/gradle-wrapper.jar`, `android/gradle/wrapper/gradle-wrapper.properties`
- Modify: `android/build.gradle.kts`
- Create: `android/app/build.gradle.kts`, `android/app/src/main/AndroidManifest.xml`
- Create: `android/app/src/main/res/values/colors.xml`, `values/themes.xml`, `values-night/colors.xml`, `values-night/themes.xml`, `xml/network_security_config.xml`, `drawable/ic_launcher_foreground.xml`, `mipmap-anydpi-v26/ic_launcher.xml`
- Create: `android/app/src/main/res/font/bricolage_grotesque.ttf`, `instrument_sans.ttf`, `dm_mono_regular.ttf`, `dm_mono_medium.ttf`; `android/app/src/main/assets/licenses/*.txt`
- Create: `android/app/src/main/java/ng/spectra/app/SpectraApp.kt`, `MainActivity.kt`
- Create: `android/app/src/test/resources/robolectric.properties`, `android/app/src/test/java/ng/spectra/app/SmokeTest.kt`

**Interfaces:**
- Consumes: nothing.
- Produces: a module that runs `./gradlew :app:assembleDebug` and `:app:testDebugUnitTest`; resources `R.font.bricolage_grotesque`, `R.font.instrument_sans`, `R.font.dm_mono_regular`, `R.font.dm_mono_medium`; `SpectraApp` and `MainActivity` classes that later tasks replace.

- [ ] **Step 1: Generate the Gradle 8.10.2 wrapper in a scratch folder and copy it in**

The installed Gradle 9.7.1 cannot configure AGP 8.7.3, so make the wrapper from an empty folder.

```bash
W=$(mktemp -d) && (cd "$W" && touch settings.gradle && gradle wrapper --gradle-version 8.10.2 --distribution-type bin) \
  && mkdir -p android/gradle/wrapper \
  && cp "$W/gradlew" "$W/gradlew.bat" android/ \
  && cp "$W/gradle/wrapper/"* android/gradle/wrapper/ \
  && grep distributionUrl android/gradle/wrapper/gradle-wrapper.properties
```
Expected: the last line shows `gradle-8.10.2-bin.zip`.

- [ ] **Step 2: Add the serialization plugin to the root build file**

Replace `android/build.gradle.kts` with:

```kotlin
plugins {
    id("com.android.application") version "8.7.3" apply false
    id("org.jetbrains.kotlin.android") version "2.0.21" apply false
    id("org.jetbrains.kotlin.plugin.compose") version "2.0.21" apply false
    id("org.jetbrains.kotlin.plugin.serialization") version "2.0.21" apply false
    id("io.github.takahirom.roborazzi") version "1.32.2" apply false
}
```

- [ ] **Step 3: Write the module build file**

Create `android/app/build.gradle.kts`:

```kotlin
plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
    id("org.jetbrains.kotlin.plugin.serialization")
    id("io.github.takahirom.roborazzi")
}

android {
    namespace = "ng.spectra.app"
    compileSdk = 34

    defaultConfig {
        applicationId = "ng.spectra.app"
        minSdk = 26
        targetSdk = 34
        versionCode = 1
        versionName = "0.1.0"
    }

    buildTypes {
        release { isMinifyEnabled = false }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
    buildFeatures { compose = true }
    testOptions {
        unitTests {
            isIncludeAndroidResources = true
            isReturnDefaultValues = true
        }
    }
    packaging { resources.excludes += "/META-INF/{AL2.0,LGPL2.1}" }
}

dependencies {
    implementation(platform("androidx.compose:compose-bom:2024.10.01"))
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-graphics")
    implementation("androidx.compose.foundation:foundation")
    implementation("androidx.activity:activity-compose:1.9.3")
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.8.7")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.8.7")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("com.squareup.okhttp3:okhttp-sse:4.12.0")
    implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.7.3")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")
    implementation("androidx.security:security-crypto:1.0.0")

    debugImplementation("androidx.compose.ui:ui-test-manifest")

    testImplementation("junit:junit:4.13.2")
    testImplementation("org.jetbrains.kotlinx:kotlinx-coroutines-test:1.9.0")
    testImplementation("com.squareup.okhttp3:mockwebserver:4.12.0")
    testImplementation("org.robolectric:robolectric:4.13")
    testImplementation("androidx.compose.ui:ui-test-junit4")
    testImplementation("io.github.takahirom.roborazzi:roborazzi:1.32.2")
    testImplementation("io.github.takahirom.roborazzi:roborazzi-compose:1.32.2")
    testImplementation("io.github.takahirom.roborazzi:roborazzi-junit-rule:1.32.2")
}
```

- [ ] **Step 4: Write the manifest, resources and network config**

Create `android/app/src/main/AndroidManifest.xml`:

```xml
<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">

    <uses-permission android:name="android.permission.INTERNET" />

    <application
        android:name=".SpectraApp"
        android:allowBackup="false"
        android:icon="@mipmap/ic_launcher"
        android:label="Spectra"
        android:networkSecurityConfig="@xml/network_security_config"
        android:supportsRtl="true"
        android:theme="@style/Theme.Spectra">
        <activity
            android:name=".MainActivity"
            android:exported="true"
            android:windowSoftInputMode="adjustResize">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
        </activity>
    </application>
</manifest>
```

Create `android/app/src/main/res/xml/network_security_config.xml`. Clear text is allowed at the platform level because the server address is typed by the owner at pairing time; `ServerAddress` (Task 6) is what refuses plain HTTP outside the owner's own network.

```xml
<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
    <base-config cleartextTrafficPermitted="true" />
</network-security-config>
```

Create `android/app/src/main/res/values/colors.xml`:

```xml
<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="spectra_ground">#F5F3FF</color>
    <color name="ic_launcher_background">#F5F3FF</color>
</resources>
```

Create `android/app/src/main/res/values-night/colors.xml`:

```xml
<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="spectra_ground">#0D0A24</color>
    <color name="ic_launcher_background">#0D0A24</color>
</resources>
```

Create `android/app/src/main/res/values/themes.xml`:

```xml
<?xml version="1.0" encoding="utf-8"?>
<resources>
    <style name="Theme.Spectra" parent="android:Theme.Material.Light.NoActionBar">
        <item name="android:windowBackground">@color/spectra_ground</item>
        <item name="android:statusBarColor">@android:color/transparent</item>
        <item name="android:navigationBarColor">@android:color/transparent</item>
        <item name="android:windowLightStatusBar">true</item>
    </style>
</resources>
```

Create `android/app/src/main/res/values-night/themes.xml`:

```xml
<?xml version="1.0" encoding="utf-8"?>
<resources>
    <style name="Theme.Spectra" parent="android:Theme.Material.NoActionBar">
        <item name="android:windowBackground">@color/spectra_ground</item>
        <item name="android:statusBarColor">@android:color/transparent</item>
        <item name="android:navigationBarColor">@android:color/transparent</item>
    </style>
</resources>
```

Create `android/app/src/main/res/drawable/ic_launcher_foreground.xml` (the spectre, centred in the 66 dp safe area):

```xml
<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="108dp"
    android:height="108dp"
    android:viewportWidth="108"
    android:viewportHeight="108">
    <group
        android:scaleX="0.56"
        android:scaleY="0.56"
        android:translateX="23.8"
        android:translateY="23.8">
        <path
            android:fillColor="#6B4EFF"
            android:pathData="M50 6C74 6 88 24 88 50V84C88 90 83 92 79 89C74 85 70 85 66 89C62 93 57 93 54 89C51 85 49 85 46 89C43 93 38 93 34 89C30 85 26 85 21 89C17 92 12 90 12 84V50C12 24 26 6 50 6Z" />
        <path
            android:fillColor="#1A1545"
            android:pathData="M32.8 44a5.2 5.2 0 1 0 10.4 0a5.2 5.2 0 1 0 -10.4 0z" />
        <path
            android:strokeColor="#1A1545"
            android:strokeWidth="3.6"
            android:strokeLineCap="round"
            android:pathData="M56 46Q62 38 68 46" />
    </group>
</vector>
```

Create `android/app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml`:

```xml
<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/ic_launcher_background" />
    <foreground android:drawable="@drawable/ic_launcher_foreground" />
</adaptive-icon>
```

- [ ] **Step 5: Fetch the bundled fonts and their licences**

All three families are SIL Open Font License. The two variable fonts carry their weight axis; Compose picks the weight at draw time (Task 3).

```bash
R=android/app/src/main/res/font; L=android/app/src/main/assets/licenses
mkdir -p "$R" "$L"
G=https://github.com/google/fonts/raw/main/ofl
curl -fsSL -o "$R/bricolage_grotesque.ttf" "$G/bricolagegrotesque/BricolageGrotesque%5Bopsz%2Cwdth%2Cwght%5D.ttf"
curl -fsSL -o "$R/instrument_sans.ttf"     "$G/instrumentsans/InstrumentSans%5Bwdth%2Cwght%5D.ttf"
curl -fsSL -o "$R/dm_mono_regular.ttf"     "$G/dmmono/DMMono-Regular.ttf"
curl -fsSL -o "$R/dm_mono_medium.ttf"      "$G/dmmono/DMMono-Medium.ttf"
curl -fsSL -o "$L/bricolage-grotesque-OFL.txt" "$G/bricolagegrotesque/OFL.txt"
curl -fsSL -o "$L/instrument-sans-OFL.txt"     "$G/instrumentsans/OFL.txt"
curl -fsSL -o "$L/dm-mono-OFL.txt"             "$G/dmmono/OFL.txt"
ls -la "$R" "$L"
```
Expected: four `.ttf` files and three licence files, none empty (each `.ttf` over 20 KB).

- [ ] **Step 6: Write the placeholder app classes**

Create `android/app/src/main/java/ng/spectra/app/SpectraApp.kt`:

```kotlin
package ng.spectra.app

import android.app.Application

class SpectraApp : Application()
```

Create `android/app/src/main/java/ng/spectra/app/MainActivity.kt` (replaced in Task 9):

```kotlin
package ng.spectra.app

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.text.BasicText

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent { BasicText("Spectra") }
    }
}
```

- [ ] **Step 7: Write the smoke test and Robolectric config**

Create `android/app/src/test/resources/robolectric.properties`:

```properties
sdk=34
```

Create `android/app/src/test/java/ng/spectra/app/SmokeTest.kt`:

```kotlin
package ng.spectra.app

import org.junit.Assert.assertEquals
import org.junit.Test

class SmokeTest {
    @Test
    fun theToolchainRuns() {
        assertEquals(4, 2 + 2)
    }
}
```

- [ ] **Step 8: Build and test**

Run (from `android/`): `./gradlew :app:testDebugUnitTest :app:assembleDebug`
Expected: `BUILD SUCCESSFUL`. The first run downloads Gradle 8.10.2 and dependencies and takes several minutes. If it stops with `SDK location not found`, set `ANDROID_HOME` to the Android SDK folder (it already is on this machine) or create `android/local.properties` containing `sdk.dir=<path>`; that file is gitignored.

- [ ] **Step 9: Commit**

The repository's root `.gitignore` ignores every directory named `test`, which hides `android/app/src/test`. Un-ignore it first, or none of the app's tests will ever be committed:

```bash
printf '\n# The repository root ignores every directory named test; the app'"'"'s tests must be tracked.\n!app/src/test/\n' >> android/.gitignore
git check-ignore -v android/app/src/test/java/ng/spectra/app/SmokeTest.kt || echo "test sources are tracked"
git add android/
git status --short android | head   # nothing under build/ or .gradle/ may be listed; the test files must be
git commit -m "feat(android): a project that builds, with bundled fonts and the network rule" -m "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

## Task 3: Design tokens and theme

**Files:**
- Create: `ui/theme/SpectraColors.kt`, `Contrast.kt`, `SpectraType.kt`, `SpectraShapes.kt`, `Motion.kt`, `SpectraTheme.kt` (all under `android/app/src/main/java/ng/spectra/app/`)
- Test: `android/app/src/test/java/ng/spectra/app/ui/theme/SpectraColorsTest.kt`

**Interfaces:**
- Consumes: `R.font.*` from Task 2.
- Produces (used by every later task):
  - `data class SpectraColors(ground, surface, ink, inkSoft, primary, onPrimary, primaryLip, needs, onNeeds, done, onDone, eye: Color, hues: List<Color>, isDark: Boolean)` with `fun hue(index: Int): Color`; values `LightColors`, `DarkColors`.
  - `fun contrastRatio(a: Color, b: Color): Double`.
  - `data class SpectraTypography(display, title, heading, numeral, body, bodySmall, button, label: TextStyle)` and `fun spectraTypography(bundledFonts: Boolean = true)`.
  - `data class SpectraShapes(small, medium, card, sheet, pill: Shape)`; `object Space { s4, s8, s12, s16, s20, s24, s32, s48, gutter, touch: Dp }`.
  - `object Motion { INSTANT_MS = 90, QUICK_MS = 160, SNAP_MS = 260, SLOW_MS = 420 }` and `fun <T> Motion.snap(): SpringSpec<T>`.
  - `object Spectra { colors, type, shapes }` (composable getters), `val LocalReduceMotion`, `@Composable fun SpectraTheme(dark: Boolean = isSystemInDarkTheme(), reduceMotion: Boolean = false, bundledFonts: Boolean = true, content)`.

- [ ] **Step 1: Write the failing test**

Create `android/app/src/test/java/ng/spectra/app/ui/theme/SpectraColorsTest.kt`:

```kotlin
package ng.spectra.app.ui.theme

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class SpectraColorsTest {
    private val themes = listOf("light" to LightColors, "dark" to DarkColors)

    private fun atLeast(min: Double, label: String, ratio: Double) =
        assertTrue("$label is %.2f but needs %.1f".format(ratio, min), ratio >= min)

    @Test
    fun everyTextPairReachesFourPointFive() {
        for ((name, c) in themes) {
            atLeast(4.5, "$name ink on ground", contrastRatio(c.ink, c.ground))
            atLeast(4.5, "$name ink on surface", contrastRatio(c.ink, c.surface))
            atLeast(4.5, "$name inkSoft on ground", contrastRatio(c.inkSoft, c.ground))
            atLeast(4.5, "$name inkSoft on surface", contrastRatio(c.inkSoft, c.surface))
            atLeast(4.5, "$name onPrimary on primary", contrastRatio(c.onPrimary, c.primary))
            atLeast(4.5, "$name onNeeds on needs", contrastRatio(c.onNeeds, c.needs))
            atLeast(4.5, "$name onDone on done", contrastRatio(c.onDone, c.done))
        }
    }

    @Test
    fun iconColoursReachThreeOnTheGround() {
        for ((name, c) in themes) {
            atLeast(3.0, "$name needs on ground", contrastRatio(c.needs, c.ground))
            atLeast(3.0, "$name done on ground", contrastRatio(c.done, c.ground))
            atLeast(3.0, "$name primary on ground", contrastRatio(c.primary, c.ground))
        }
    }

    @Test
    fun theLipIsDistinctFromThePrimaryItSitsUnder() {
        for ((name, c) in themes) atLeast(1.4, "$name lip against primary", contrastRatio(c.primaryLip, c.primary))
    }

    @Test
    fun fiveTeamHuesInEveryTheme() {
        for ((_, c) in themes) assertEquals(5, c.hues.size)
        assertEquals("hue() wraps round", LightColors.hues[4], LightColors.hue(9))
    }
}
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `./gradlew :app:testDebugUnitTest --tests "ng.spectra.app.ui.theme.SpectraColorsTest"`
Expected: FAIL to compile, `Unresolved reference: LightColors`.

- [ ] **Step 3: Write the tokens**

Create `ui/theme/SpectraColors.kt`:

```kotlin
package ng.spectra.app.ui.theme

import androidx.compose.runtime.Immutable
import androidx.compose.ui.graphics.Color

/** Spec section 3. Every colour in the app comes from here. */
@Immutable
data class SpectraColors(
    val ground: Color,
    val surface: Color,
    val ink: Color,
    val inkSoft: Color,
    val primary: Color,
    val onPrimary: Color,
    val primaryLip: Color,
    val needs: Color,
    val onNeeds: Color,
    val done: Color,
    val onDone: Color,
    val eye: Color,
    /** Tangerine, sun, lime, sky, orchid. A teammate owns one. */
    val hues: List<Color>,
    val isDark: Boolean,
) {
    fun hue(index: Int): Color = hues[Math.floorMod(index, hues.size)]
}

val LightColors = SpectraColors(
    ground = Color(0xFFF5F3FF),
    surface = Color(0xFFFFFFFF),
    ink = Color(0xFF1A1545),
    inkSoft = Color(0xFF605C8A),
    primary = Color(0xFF6B4EFF),
    onPrimary = Color(0xFFFFFFFF),
    primaryLip = Color(0xFF4A31D4),
    needs = Color(0xFFD92D59),
    onNeeds = Color(0xFFFFFFFF),
    done = Color(0xFF08855F),
    onDone = Color(0xFFFFFFFF),
    eye = Color(0xFF1A1545),
    hues = listOf(Color(0xFFFF8A3D), Color(0xFFFFC62E), Color(0xFF8FD43A), Color(0xFF36A2FF), Color(0xFFB65CFF)),
    isDark = false,
)

val DarkColors = SpectraColors(
    ground = Color(0xFF0D0A24),
    surface = Color(0xFF1A1642),
    ink = Color(0xFFF1EEFF),
    inkSoft = Color(0xFFA8A3D8),
    primary = Color(0xFF8D77FF),
    onPrimary = Color(0xFF0D0A24),
    primaryLip = Color(0xFF6A53E6),
    needs = Color(0xFFFF6B8A),
    onNeeds = Color(0xFF0D0A24),
    done = Color(0xFF35D6A2),
    onDone = Color(0xFF0D0A24),
    eye = Color(0xFF0D0A24),
    hues = listOf(Color(0xFFFF9A55), Color(0xFFFFD54D), Color(0xFFA6E24F), Color(0xFF55B2FF), Color(0xFFC57FFF)),
    isDark = true,
)
```

Create `ui/theme/Contrast.kt`:

```kotlin
package ng.spectra.app.ui.theme

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance

/** WCAG contrast ratio, 1.0 to 21.0. */
fun contrastRatio(a: Color, b: Color): Double {
    val la = a.luminance().toDouble()
    val lb = b.luminance().toDouble()
    return (maxOf(la, lb) + 0.05) / (minOf(la, lb) + 0.05)
}
```

Create `ui/theme/SpectraType.kt`:

```kotlin
package ng.spectra.app.ui.theme

import androidx.compose.runtime.Immutable
import androidx.compose.ui.text.ExperimentalTextApi
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontVariation
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import ng.spectra.app.R

@OptIn(ExperimentalTextApi::class)
private fun variableFont(resId: Int, weight: Int) = Font(
    resId = resId,
    weight = FontWeight(weight),
    variationSettings = FontVariation.Settings(FontVariation.weight(weight)),
)

/** Spec section 4. Display: Bricolage Grotesque. Body: Instrument Sans. Label: DM Mono. */
@Immutable
data class SpectraTypography(
    val display: TextStyle,
    val title: TextStyle,
    val heading: TextStyle,
    val numeral: TextStyle,
    val body: TextStyle,
    val bodySmall: TextStyle,
    val button: TextStyle,
    val label: TextStyle,
)

/** [bundledFonts] false swaps in system fonts; screenshot tests use it if the JVM cannot load the bundled ones. */
fun spectraTypography(bundledFonts: Boolean = true): SpectraTypography {
    val display = if (bundledFonts) FontFamily(variableFont(R.font.bricolage_grotesque, 600), variableFont(R.font.bricolage_grotesque, 800)) else FontFamily.SansSerif
    val body = if (bundledFonts) {
        FontFamily(
            variableFont(R.font.instrument_sans, 400),
            variableFont(R.font.instrument_sans, 500),
            variableFont(R.font.instrument_sans, 600),
            variableFont(R.font.instrument_sans, 700),
        )
    } else {
        FontFamily.SansSerif
    }
    val label = if (bundledFonts) FontFamily(Font(R.font.dm_mono_regular, FontWeight.Normal), Font(R.font.dm_mono_medium, FontWeight.Medium)) else FontFamily.Monospace
    return SpectraTypography(
        display = TextStyle(fontFamily = display, fontWeight = FontWeight.ExtraBold, fontSize = 36.sp, lineHeight = 40.sp, letterSpacing = (-0.025).em),
        title = TextStyle(fontFamily = display, fontWeight = FontWeight.ExtraBold, fontSize = 24.sp, lineHeight = 28.sp, letterSpacing = (-0.02).em),
        heading = TextStyle(fontFamily = display, fontWeight = FontWeight.SemiBold, fontSize = 18.sp, lineHeight = 22.sp),
        numeral = TextStyle(fontFamily = display, fontWeight = FontWeight.ExtraBold, fontSize = 28.sp, lineHeight = 28.sp, letterSpacing = (-0.02).em),
        body = TextStyle(fontFamily = body, fontWeight = FontWeight.Medium, fontSize = 15.sp, lineHeight = 22.sp),
        bodySmall = TextStyle(fontFamily = body, fontWeight = FontWeight.Medium, fontSize = 13.sp, lineHeight = 18.sp),
        button = TextStyle(fontFamily = body, fontWeight = FontWeight.Bold, fontSize = 14.sp, lineHeight = 18.sp),
        label = TextStyle(fontFamily = label, fontWeight = FontWeight.Medium, fontSize = 11.sp, lineHeight = 14.sp, letterSpacing = 0.08.em),
    )
}
```

Create `ui/theme/SpectraShapes.kt`:

```kotlin
package ng.spectra.app.ui.theme

import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Immutable
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.unit.dp

/** Spec section 5. */
@Immutable
data class SpectraShapes(
    val small: Shape = RoundedCornerShape(12.dp),
    val medium: Shape = RoundedCornerShape(16.dp),
    val card: Shape = RoundedCornerShape(22.dp),
    val sheet: Shape = RoundedCornerShape(28.dp),
    val pill: Shape = RoundedCornerShape(percent = 50),
)

object Space {
    val s4 = 4.dp
    val s8 = 8.dp
    val s12 = 12.dp
    val s16 = 16.dp
    val s20 = 20.dp
    val s24 = 24.dp
    val s32 = 32.dp
    val s48 = 48.dp
    val gutter = 16.dp
    val touch = 48.dp
}
```

Create `ui/theme/Motion.kt`:

```kotlin
package ng.spectra.app.ui.theme

import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.SpringSpec
import androidx.compose.animation.core.spring

/** Spec section 8. */
object Motion {
    const val INSTANT_MS = 90
    const val QUICK_MS = 160
    const val SNAP_MS = 260
    const val SLOW_MS = 420

    fun <T> snap(): SpringSpec<T> = spring(dampingRatio = 0.65f, stiffness = Spring.StiffnessMediumLow)
}
```

Create `ui/theme/SpectraTheme.kt`:

```kotlin
package ng.spectra.app.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf

val LocalColors = staticCompositionLocalOf { LightColors }
val LocalType = staticCompositionLocalOf<SpectraTypography> { error("Wrap the screen in SpectraTheme") }
val LocalShapes = staticCompositionLocalOf { SpectraShapes() }

/** True when the system "remove animations" setting is on. Every animation checks it. */
val LocalReduceMotion = staticCompositionLocalOf { false }

object Spectra {
    val colors: SpectraColors
        @Composable @ReadOnlyComposable get() = LocalColors.current
    val type: SpectraTypography
        @Composable @ReadOnlyComposable get() = LocalType.current
    val shapes: SpectraShapes
        @Composable @ReadOnlyComposable get() = LocalShapes.current
}

@Composable
fun SpectraTheme(
    dark: Boolean = isSystemInDarkTheme(),
    reduceMotion: Boolean = false,
    bundledFonts: Boolean = true,
    content: @Composable () -> Unit,
) {
    val type = remember(bundledFonts) { spectraTypography(bundledFonts) }
    CompositionLocalProvider(
        LocalColors provides if (dark) DarkColors else LightColors,
        LocalType provides type,
        LocalReduceMotion provides reduceMotion,
        content = content,
    )
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `./gradlew :app:testDebugUnitTest --tests "ng.spectra.app.ui.theme.SpectraColorsTest"`
Expected: PASS, 4 tests. If a contrast assertion fails, the message names the pair and its ratio; fix the colour in the spec table first, then here, in the same commit.

- [ ] **Step 5: Commit**

```bash
git add android/app/src
git commit -m "feat(android): the Prism tokens and theme, with contrast checked in a test" -m "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

## Task 4: Characters in every state

All paths below are under `android/app/src/main/java/ng/spectra/app/` (main) or `android/app/src/test/java/ng/spectra/app/` (test).

**Files:**
- Create: `ui/characters/CharState.kt`, `CharacterMotion.kt`, `Silhouettes.kt`, `CharacterArt.kt`, `Characters.kt`
- Test: `ui/characters/CharacterMotionTest.kt`, `ui/characters/CharactersScreenshotTest.kt`

**Interfaces:**
- Consumes: `Spectra.colors`, `SpectraColors.hue(Int)`, `LocalReduceMotion` from Task 3.
- Produces:
  - `enum class CharState(val spoken: String) { Idle, Listening, Thinking, Working, Needs, Done, Asleep, Oops }` with `CharState.fromServer(value: String?): CharState`.
  - `data class Pose(scaleX, scaleY, lift, shiftX: Float)` and `object CharacterMotion { pose(state, clockMs, reduceMotion): Pose; glow(state, clockMs, reduceMotion): Float; dotBounce(clockMs, index): Float; periodMs(state): Int; runMs(state): Int?; constants NEEDS_CYCLE_MS, NEEDS_CYCLES, NEEDS_RUN_MS, GLOW_HELD, DONE_MS }`.
  - `@Composable fun Spectre(state: CharState, diameter: Dp, modifier: Modifier = Modifier)`.
  - `@Composable fun Blob(shape: Int, hue: Int, name: String, state: CharState, diameter: Dp, modifier: Modifier = Modifier)`.
  - `val LocalCharacterClock: ProvidableCompositionLocal<Float?>` (tests fix the clock to get a still frame).
  - `internal object Silhouettes { fun parse(d: String): Path; val ghost: Path; val blobs: List<Path> }`.

- [ ] **Step 1: Write the failing motion test**

Create `ui/characters/CharacterMotionTest.kt`:

```kotlin
package ng.spectra.app.ui.characters

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class CharacterMotionTest {
    private val needs = CharState.Needs
    private fun near(expected: Float, actual: Float) = assertEquals(expected, actual, 0.02f)
    private fun at(fraction: Float) = fraction * CharacterMotion.NEEDS_CYCLE_MS

    @Test
    fun theBoingSquashesJumpsAndLandsHeavy() {
        near(1.13f, CharacterMotion.pose(needs, at(0.14f), false).scaleX)
        near(0.84f, CharacterMotion.pose(needs, at(0.14f), false).scaleY)
        near(13f, CharacterMotion.pose(needs, at(0.34f), false).lift)
        near(1.10f, CharacterMotion.pose(needs, at(0.54f), false).scaleX)
        near(0.88f, CharacterMotion.pose(needs, at(0.54f), false).scaleY)
    }

    @Test
    fun everyCycleStartsAtRest() {
        for (cycle in 0 until CharacterMotion.NEEDS_CYCLES) {
            assertEquals(Pose(), CharacterMotion.pose(needs, (cycle * CharacterMotion.NEEDS_CYCLE_MS).toFloat(), false))
        }
    }

    @Test
    fun theBoingStopsAfterTenCycles() {
        assertEquals(19_000, CharacterMotion.runMs(needs))
        assertEquals(Pose(), CharacterMotion.pose(needs, CharacterMotion.NEEDS_RUN_MS.toFloat(), false))
    }

    @Test
    fun theGlowPulsesThenHolds() {
        near(0.35f, CharacterMotion.glow(needs, 0f, false))
        near(0.85f, CharacterMotion.glow(needs, 1500f, false))
        near(0.35f, CharacterMotion.glow(needs, 3000f, false))
        assertEquals(CharacterMotion.GLOW_HELD, CharacterMotion.glow(needs, CharacterMotion.NEEDS_RUN_MS.toFloat(), false), 0f)
    }

    @Test
    fun onlyNeedsGlows() {
        for (state in CharState.entries.filter { it != needs }) assertEquals(0f, CharacterMotion.glow(state, 1500f, false), 0f)
    }

    @Test
    fun reducedMotionHoldsEveryStateStill() {
        for (state in CharState.entries) {
            for (clock in listOf(0f, 333f, 1234f)) assertEquals(Pose(), CharacterMotion.pose(state, clock, true))
        }
        assertEquals(CharacterMotion.GLOW_HELD, CharacterMotion.glow(needs, 700f, true), 0f)
    }

    @Test
    fun restingStatesStayWithinTheirRange() {
        for (i in 0..200) {
            val clock = i * 20f
            assertTrue(CharacterMotion.pose(CharState.Idle, clock, false).lift in -3.01f..3.01f)
            assertTrue(CharacterMotion.pose(CharState.Working, clock, false).lift in -1.51f..1.51f)
            assertTrue(CharacterMotion.pose(CharState.Done, clock, false).lift in -0.01f..6.01f)
        }
    }

    @Test
    fun theThreeDotsHopOneAfterAnother() {
        var differ = false
        for (i in 0..120) {
            val clock = i * 10f
            val values = (0..2).map { CharacterMotion.dotBounce(clock, it) }
            assertTrue(values.all { it in 0f..1f })
            if (values[0] != values[2]) differ = true
        }
        assertTrue("the dots never moved out of step", differ)
    }

    @Test
    fun onlyNeedsAndDoneStop() {
        for (state in CharState.entries) {
            if (state == needs || state == CharState.Done) assertNotNull(CharacterMotion.runMs(state)) else assertNull(CharacterMotion.runMs(state))
            assertTrue(CharacterMotion.periodMs(state) > 0)
        }
    }

    @Test
    fun theServerWordsMapToStates() {
        assertEquals(CharState.Needs, CharState.fromServer("needs"))
        assertEquals(CharState.Asleep, CharState.fromServer("asleep"))
        assertEquals(CharState.Idle, CharState.fromServer("something new"))
        assertEquals(CharState.Idle, CharState.fromServer(null))
    }
}
```

- [ ] **Step 2: Run it to verify it fails**

Run: `./gradlew :app:testDebugUnitTest --tests "ng.spectra.app.ui.characters.CharacterMotionTest"`
Expected: FAIL to compile, `Unresolved reference: CharState`.

- [ ] **Step 3: Write `CharState.kt` and `CharacterMotion.kt`**

Create `ui/characters/CharState.kt`:

```kotlin
package ng.spectra.app.ui.characters

/** Spec section 6: every state Spectra and a teammate can be in. */
enum class CharState(val spoken: String) {
    Idle("idle"),
    Listening("listening"),
    Thinking("thinking"),
    Working("working"),
    Needs("needs you"),
    Done("done"),
    Asleep("asleep"),
    Oops("stuck");

    companion object {
        /** The server's word for a state. Anything it does not know reads as idle. */
        fun fromServer(value: String?): CharState = when (value) {
            "listening" -> Listening
            "thinking" -> Thinking
            "working" -> Working
            "needs" -> Needs
            "done" -> Done
            "asleep" -> Asleep
            "oops" -> Oops
            else -> Idle
        }
    }
}
```

Create `ui/characters/CharacterMotion.kt`:

```kotlin
package ng.spectra.app.ui.characters

import androidx.compose.ui.util.lerp
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin

/** How a character is posed at one instant. Lengths are in character units: a character is 100 wide. */
data class Pose(val scaleX: Float = 1f, val scaleY: Float = 1f, val lift: Float = 0f, val shiftX: Float = 0f)

/** The motion of every state as pure functions of a clock in milliseconds. Spec section 8. */
object CharacterMotion {
    const val NEEDS_CYCLE_MS = 1900
    const val NEEDS_CYCLES = 10
    const val NEEDS_RUN_MS = NEEDS_CYCLE_MS * NEEDS_CYCLES
    const val GLOW_CYCLE_MS = 3000
    const val GLOW_HELD = 0.6f
    const val DONE_MS = 900

    private val TAU = (2 * PI).toFloat()
    private val HALF_TAU = PI.toFloat()

    private class Key(val at: Float, val pose: Pose)

    private val boingKeys = listOf(
        Key(0.00f, Pose()),
        Key(0.14f, Pose(scaleX = 1.13f, scaleY = 0.84f)),
        Key(0.34f, Pose(scaleX = 0.92f, scaleY = 1.10f, lift = 13f)),
        Key(0.54f, Pose(scaleX = 1.10f, scaleY = 0.88f)),
        Key(0.70f, Pose(scaleX = 0.97f, scaleY = 1.04f)),
        Key(0.84f, Pose()),
        Key(1.00f, Pose()),
    )

    private val shakeKeys = listOf(
        Key(0.00f, Pose()),
        Key(0.70f, Pose()),
        Key(0.74f, Pose(shiftX = -3f)),
        Key(0.78f, Pose(shiftX = 3f)),
        Key(0.82f, Pose(shiftX = -2f)),
        Key(0.86f, Pose(shiftX = 2f)),
        Key(1.00f, Pose()),
    )

    fun periodMs(state: CharState): Int = when (state) {
        CharState.Idle -> 4000
        CharState.Listening -> 1200
        CharState.Thinking -> 1400
        CharState.Working -> 1600
        CharState.Needs -> NEEDS_CYCLE_MS
        CharState.Done -> DONE_MS
        CharState.Asleep -> 4000
        CharState.Oops -> 2600
    }

    /** How long the clock runs before it stops, or null when the state loops for as long as it is shown. */
    fun runMs(state: CharState): Int? = when (state) {
        CharState.Needs -> NEEDS_RUN_MS
        CharState.Done -> DONE_MS
        else -> null
    }

    fun pose(state: CharState, clockMs: Float, reduceMotion: Boolean): Pose {
        if (reduceMotion) return Pose()
        val period = periodMs(state)
        val t = (((clockMs % period) + period) % period) / period
        return when (state) {
            CharState.Idle -> Pose(lift = 3f * sin(TAU * t))
            CharState.Listening -> Pose(shiftX = 2f * sin(TAU * t))
            CharState.Thinking -> Pose(shiftX = 1.5f * sin(TAU * t))
            CharState.Working -> Pose(lift = 1.5f * sin(TAU * t))
            CharState.Needs -> sample(boingKeys, t)
            CharState.Done -> Pose(lift = 6f * sin(HALF_TAU * t))
            CharState.Asleep -> Pose(scaleY = 1f + 0.02f * sin(TAU * t))
            CharState.Oops -> sample(shakeKeys, t)
        }
    }

    /** The halo behind a character that needs him, 0 to 1. Only the Needs state glows. */
    fun glow(state: CharState, clockMs: Float, reduceMotion: Boolean): Float {
        if (state != CharState.Needs) return 0f
        if (reduceMotion || clockMs >= NEEDS_RUN_MS) return GLOW_HELD
        val t = (clockMs % GLOW_CYCLE_MS) / GLOW_CYCLE_MS
        return 0.35f + 0.5f * (0.5f - 0.5f * cos(TAU * t))
    }

    /** How high the n-th dot above a working character is hopping, 0 to 1. */
    fun dotBounce(clockMs: Float, index: Int): Float {
        val k = (((clockMs / 1200f) - index * 0.125f) % 1f + 1f) % 1f
        return if (k < 0.3f) sin(HALF_TAU * k / 0.3f) else 0f
    }

    private fun sample(keys: List<Key>, t: Float): Pose {
        val x = t.coerceIn(0f, 1f)
        val next = keys.indexOfFirst { it.at >= x }.coerceAtLeast(1)
        val a = keys[next - 1]
        val b = keys[next]
        val f = if (b.at == a.at) 1f else (x - a.at) / (b.at - a.at)
        return Pose(
            scaleX = lerp(a.pose.scaleX, b.pose.scaleX, f),
            scaleY = lerp(a.pose.scaleY, b.pose.scaleY, f),
            lift = lerp(a.pose.lift, b.pose.lift, f),
            shiftX = lerp(a.pose.shiftX, b.pose.shiftX, f),
        )
    }
}
```

- [ ] **Step 4: Run the motion test to verify it passes**

Run: `./gradlew :app:testDebugUnitTest --tests "ng.spectra.app.ui.characters.CharacterMotionTest"`
Expected: PASS, 10 tests.

- [ ] **Step 5: Write the drawing code**

Create `ui/characters/Silhouettes.kt`:

```kotlin
package ng.spectra.app.ui.characters

import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.vector.PathParser

/** The outlines on a 100 by 100 grid. These are the shapes on the approved design board. */
internal object Silhouettes {
    private const val GHOST =
        "M50 6C74 6 88 24 88 50V84C88 90 83 92 79 89C74 85 70 85 66 89C62 93 57 93 54 89C51 85 49 85 46 89C43 93 38 93 34 89C30 85 26 85 21 89C17 92 12 90 12 84V50C12 24 26 6 50 6Z"

    private val BLOBS = listOf(
        "M52 7C74 6 93 24 92 48C91 72 78 93 52 93C27 93 7 76 8 51C9 27 29 8 52 7Z",
        "M50 4C72 4 84 22 84 46C84 62 90 74 82 85C72 98 28 98 18 85C10 74 16 62 16 46C16 22 28 4 50 4Z",
        "M20 30C30 14 70 12 82 28C96 34 98 62 88 76C76 94 28 96 14 78C2 64 6 40 20 30Z",
        "M50 4C60 22 90 40 90 64C90 84 72 96 50 96C28 96 10 84 10 64C10 40 40 22 50 4Z",
        "M14 44C14 22 34 12 50 12C66 12 86 22 86 44C96 52 94 84 74 90C60 94 40 94 26 90C6 84 4 52 14 44Z",
    )

    fun parse(d: String): Path = PathParser().parsePathString(d).toPath()

    val ghost: Path by lazy { parse(GHOST) }
    val blobs: List<Path> by lazy { BLOBS.map(::parse) }
}
```

Create `ui/characters/CharacterArt.kt`:

```kotlin
package ng.spectra.app.ui.characters

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.drawscope.withTransform
import ng.spectra.app.ui.theme.SpectraColors

private object FacePaths {
    val smile = Silhouettes.parse("M41 61Q50 70 59 61")
    val wink = Silhouettes.parse("M56 46Q62 38 68 46")
    val smirk = Silhouettes.parse("M40 58Q50 69 63 56")
    val flat = Silhouettes.parse("M44 64H58")
    val sleepMouth = Silhouettes.parse("M45 65H55")
    val happyLeft = Silhouettes.parse("M31 49Q38 39 45 49")
    val happyRight = Silhouettes.parse("M55 49Q62 39 69 49")
    val openSmile = Silhouettes.parse("M39 60Q50 78 61 60Z")
    val sleepLeft = Silhouettes.parse("M31 46Q38 53 45 46")
    val sleepRight = Silhouettes.parse("M55 46Q62 53 69 46")
    val wavy = Silhouettes.parse("M38 68Q44 61 50 67T62 66")
    val tick = Silhouettes.parse("M77 14L82 19L91 9")
    val z = Silhouettes.parse("M74 6H82L74 14H82")
    val drop = Silhouettes.parse("M82 20C82 20 76 28 76 32A6 6 0 0 0 88 32C88 28 82 20 82 20Z")
}

private val Line = Stroke(width = 3.4f, cap = StrokeCap.Round, join = StrokeJoin.Round)
private val Arc = Stroke(width = 3.6f, cap = StrokeCap.Round)

/**
 * Draws a character on a 100 by 100 grid scaled to the canvas. [body] is the outline;
 * [spectre] adds the spectrum hem. The clock is in milliseconds and only moves the dots,
 * the sleeping "z" and the halo; the body's own movement is applied by the caller.
 */
internal fun DrawScope.drawCharacter(
    body: Path,
    bodyColor: Color,
    spectre: Boolean,
    state: CharState,
    c: SpectraColors,
    clockMs: Float,
    reduceMotion: Boolean,
) {
    val unit = size.width / 100f
    withTransform({ scale(unit, unit, pivot = Offset.Zero) }) {
        val glow = CharacterMotion.glow(state, clockMs, reduceMotion)
        if (glow > 0f) {
            drawCircle(
                brush = Brush.radialGradient(listOf(c.needs.copy(alpha = glow), Color.Transparent), center = Offset(50f, 50f), radius = 78f),
                radius = 78f,
                center = Offset(50f, 50f),
            )
        }
        drawPath(body, bodyColor)
        if (spectre) {
            clipPath(body) {
                c.hues.forEachIndexed { i, hue -> drawRect(hue, topLeft = Offset(0f, 62f + 5f * i), size = Size(100f, 5f)) }
            }
        }
        drawPath(
            body,
            Brush.radialGradient(0f to Color.White.copy(alpha = 0.4f), 0.6f to Color.Transparent, center = Offset(30f, 22f), radius = 78f),
        )
        drawFace(state, spectre, c, clockMs, reduceMotion)
    }
}

private fun DrawScope.wideEyes(eye: Color) {
    drawCircle(eye, 6.2f, Offset(38f, 45f))
    drawCircle(eye, 6.2f, Offset(62f, 45f))
}

private fun DrawScope.smallO(eye: Color) = drawOval(eye, topLeft = Offset(45.6f, 60.6f), size = Size(8.8f, 10.8f))

private fun DrawScope.drawDots(c: SpectraColors, clockMs: Float) {
    listOf(36f, 50f, 64f).forEachIndexed { i, x ->
        val hop = CharacterMotion.dotBounce(clockMs, i)
        drawCircle(c.inkSoft.copy(alpha = 0.45f + 0.55f * hop), 3.4f, Offset(x, -8f - 5f * hop))
    }
}

private fun DrawScope.drawFace(state: CharState, spectre: Boolean, c: SpectraColors, clockMs: Float, reduceMotion: Boolean) {
    val eye = c.eye
    when (state) {
        CharState.Idle ->
            if (spectre) {
                drawCircle(eye, 5.2f, Offset(38f, 44f))
                drawPath(FacePaths.wink, eye, style = Arc)
                drawPath(FacePaths.smirk, eye, style = Line)
            } else {
                drawCircle(eye, 5f, Offset(38f, 46f))
                drawCircle(eye, 5f, Offset(62f, 46f))
                drawPath(FacePaths.smile, eye, style = Line)
            }
        CharState.Listening -> {
            wideEyes(eye)
            smallO(eye)
        }
        CharState.Thinking -> {
            drawCircle(eye, 4.8f, Offset(42f, 43f))
            drawCircle(eye, 4.8f, Offset(64f, 43f))
            drawPath(FacePaths.flat, eye, style = Line)
            drawDots(c, clockMs)
        }
        CharState.Working -> {
            drawCircle(eye, 4.8f, Offset(41f, 47f))
            drawCircle(eye, 4.8f, Offset(63f, 47f))
            drawPath(FacePaths.flat, eye, style = Line)
            drawDots(c, clockMs)
        }
        CharState.Needs -> {
            wideEyes(eye)
            smallO(eye)
            drawCircle(c.needs, 13f, Offset(84f, 14f))
            drawLine(c.onNeeds, Offset(84f, 8f), Offset(84f, 15f), strokeWidth = 3.6f, cap = StrokeCap.Round)
            drawCircle(c.onNeeds, 1.9f, Offset(84f, 20.5f))
        }
        CharState.Done -> {
            drawPath(FacePaths.happyLeft, eye, style = Arc)
            drawPath(FacePaths.happyRight, eye, style = Arc)
            drawPath(FacePaths.openSmile, eye)
            drawCircle(c.done, 13f, Offset(84f, 14f))
            drawPath(FacePaths.tick, c.onDone, style = Stroke(width = 3.8f, cap = StrokeCap.Round, join = StrokeJoin.Round))
        }
        CharState.Asleep -> {
            drawPath(FacePaths.sleepLeft, eye, style = Arc)
            drawPath(FacePaths.sleepRight, eye, style = Arc)
            drawPath(FacePaths.sleepMouth, eye, style = Line)
            val k = if (reduceMotion) 0.35f else (clockMs / 3200f) % 1f
            val fade = if (k < 0.35f) k / 0.35f else 1f - (k - 0.35f) / 0.65f
            withTransform({ translate(6f * k, 5f - 14f * k) }) {
                drawPath(FacePaths.z, c.inkSoft.copy(alpha = fade), style = Stroke(width = 2.8f, cap = StrokeCap.Round, join = StrokeJoin.Round))
            }
        }
        CharState.Oops -> {
            drawCircle(eye, 6.4f, Offset(38f, 45f))
            drawCircle(eye, 3.8f, Offset(62f, 47f))
            drawPath(FacePaths.wavy, eye, style = Line)
            drawPath(FacePaths.drop, c.inkSoft)
        }
    }
}
```

Create `ui/characters/Characters.kt`:

```kotlin
package ng.spectra.app.ui.characters

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import ng.spectra.app.ui.theme.LocalReduceMotion
import ng.spectra.app.ui.theme.Spectra

/** Tests set this to freeze every character at one instant, in milliseconds. */
val LocalCharacterClock = compositionLocalOf<Float?> { null }

@Composable
private fun rememberClock(state: CharState, reduce: Boolean): () -> Float {
    val fixed = LocalCharacterClock.current
    val clock = remember { Animatable(0f) }
    LaunchedEffect(state, reduce, fixed) {
        clock.snapTo(0f)
        if (fixed != null || reduce) return@LaunchedEffect
        val run = CharacterMotion.runMs(state)
        if (run != null) {
            clock.animateTo(run.toFloat(), tween(run, easing = LinearEasing))
        } else {
            val period = CharacterMotion.periodMs(state)
            while (true) {
                clock.snapTo(0f)
                clock.animateTo(period.toFloat(), tween(period, easing = LinearEasing))
            }
        }
    }
    return { fixed ?: clock.value }
}

@Composable
internal fun CharacterCanvas(
    body: Path,
    bodyColor: Color,
    spectre: Boolean,
    state: CharState,
    diameter: Dp,
    label: String,
    modifier: Modifier,
) {
    val c = Spectra.colors
    val reduce = LocalReduceMotion.current
    val clock = rememberClock(state, reduce)
    Canvas(
        modifier
            .size(diameter)
            .semantics { contentDescription = label }
            .graphicsLayer {
                val pose = CharacterMotion.pose(state, clock(), reduce)
                transformOrigin = TransformOrigin(0.5f, 1f)
                scaleX = pose.scaleX
                scaleY = pose.scaleY
                translationY = -pose.lift * this.size.height / 100f
                translationX = pose.shiftX * this.size.width / 100f
            },
    ) {
        drawCharacter(body, bodyColor, spectre, state, c, clock(), reduce)
    }
}

/** Spectra herself: the spectre with her spectrum hem. */
@Composable
fun Spectre(state: CharState, diameter: Dp, modifier: Modifier = Modifier) {
    CharacterCanvas(Silhouettes.ghost, Spectra.colors.primary, true, state, diameter, "Spectra, ${state.spoken}", modifier)
}

/** A teammate. [shape] picks one of five silhouettes and [hue] one of five hues. */
@Composable
fun Blob(shape: Int, hue: Int, name: String, state: CharState, diameter: Dp, modifier: Modifier = Modifier) {
    val body = Silhouettes.blobs[Math.floorMod(shape, Silhouettes.blobs.size)]
    CharacterCanvas(body, Spectra.colors.hue(hue), false, state, diameter, "$name, ${state.spoken}", modifier)
}
```

- [ ] **Step 6: Write the screenshot test**

Create `ui/characters/CharactersScreenshotTest.kt` (test sources):

```kotlin
package ng.spectra.app.ui.characters

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.unit.dp
import com.github.takahirom.roborazzi.captureRoboImage
import ng.spectra.app.ui.theme.Spectra
import ng.spectra.app.ui.theme.SpectraTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w420dp-h640dp-xxhdpi")
class CharactersScreenshotTest {
    @get:Rule
    val compose = createComposeRule()

    private fun capture(name: String, dark: Boolean) {
        compose.setContent {
            // 640 ms into the cycle: the boing is at the top of its jump and the glow is rising.
            CompositionLocalProvider(LocalCharacterClock provides 640f) {
                SpectraTheme(dark = dark) {
                    Column(
                        Modifier.background(Spectra.colors.ground).padding(24.dp),
                        verticalArrangement = Arrangement.spacedBy(28.dp),
                    ) {
                        Row(horizontalArrangement = Arrangement.spacedBy(20.dp)) {
                            CharState.entries.take(4).forEach { Spectre(it, 72.dp) }
                        }
                        Row(horizontalArrangement = Arrangement.spacedBy(20.dp)) {
                            CharState.entries.drop(4).forEach { Spectre(it, 72.dp) }
                        }
                        Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                            listOf(CharState.Working, CharState.Needs, CharState.Done, CharState.Asleep, CharState.Oops)
                                .forEachIndexed { i, state -> Blob(i, i, "Teammate $i", state, 56.dp) }
                        }
                    }
                }
            }
        }
        compose.onRoot().captureRoboImage("build/shots/$name.png")
    }

    @Test
    fun light() = capture("characters-light", dark = false)

    @Test
    fun dark() = capture("characters-dark", dark = true)

    @Test
    fun everyStateHasAnAccessibleName() {
        compose.setContent {
            // Frozen like the other tests: a live clock loops forever and Compose would never go idle.
            CompositionLocalProvider(LocalCharacterClock provides 640f) {
                SpectraTheme(dark = false) {
                    Row { CharState.entries.forEach { Spectre(it, 40.dp) } }
                }
            }
        }
        CharState.entries.forEach { compose.onNodeWithContentDescription("Spectra, ${it.spoken}").assertExists() }
    }
}
```

- [ ] **Step 7: Record the screenshots and look at them**

Run: `./gradlew :app:recordRoborazziDebug --tests "ng.spectra.app.ui.characters.CharactersScreenshotTest"`
Expected: `BUILD SUCCESSFUL`; `android/app/build/shots/characters-light.png` and `characters-dark.png` exist.

Open both PNGs and check against the board: the eight Spectra states show eight different faces (wink, wide-eyed "o", eyes up with dots, eyes down with dots, "!" badge with a coral halo, closed-eye smile with a tick, closed eyes with a "z", uneven eyes with a drop); the spectrum hem is visible in all five hues across her lower body; the five blobs have five different silhouettes and hues; the glow shows only around the Needs characters. If a face or path is wrong, fix the path string in `CharacterArt.kt` or `Silhouettes.kt` and record again.

- [ ] **Step 8: Run all character tests**

Run: `./gradlew :app:testDebugUnitTest --tests "ng.spectra.app.ui.characters.*"`
Expected: PASS (10 motion tests, 3 screenshot-suite tests).

- [ ] **Step 9: Commit**

```bash
git add android/app/src
git commit -m "feat(android): Spectra and the teammates, drawn in code in every state" -m "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

## Task 5: Shared components

**Files (main, under `ui/components/`):** `SText.kt`, `Cards.kt`, `SpectraButton.kt`, `SpectraTextField.kt`, `TodayStrip.kt`, `ChannelRow.kt`, `TopBar.kt`, `BottomNav.kt`, `SpectrumBar.kt`, `EmptyState.kt`
**Files (test):** `ui/components/ComponentsScreenshotTest.kt`, `ui/ShotSettings.kt`

**Interfaces:**
- Consumes: `Spectra`, `Space`, `Motion`, `LocalReduceMotion` (Task 3); `Spectre`, `Blob`, `CharState`, `Silhouettes` (Task 4).
- Produces:
  - `SText(text, modifier, style, color, maxLines, overflow, textAlign)`.
  - `Modifier.spectraShadow(shape, tint: Color? = null)`, `Modifier.spectraCard(shape)`, `Modifier.pressable(onClick, role, enabled)`.
  - `SpectraButton(text, onClick, modifier, kind: ButtonKind = Primary, enabled = true)`; `enum class ButtonKind { Primary, Secondary }`.
  - `SpectraTextField(value, onValueChange, label, modifier, placeholder, keyboardOptions, enabled)`.
  - `TodayTile(count, label, modifier, emphasis)`, `TodayStrip(needsYou, running, done, modifier)`.
  - `data class ChannelRowModel(id, name, preview, teammate: TeammateModel?, state: CharState, badge: BadgeModel?)`, `data class TeammateModel(name, shape, hue)`, `data class BadgeModel(kind: BadgeKind, text)`, `enum class BadgeKind { Count, Needs }`, `ChannelRow(model, modifier, onClick)`, `Badge(model, modifier)`.
  - `TopBar(title, avatar: CharState, onAvatar, modifier)`.
  - `enum class Tab(val label: String) { Home, Team, Chat }`, `BottomNav(selected, onSelect, modifier)`.
  - `SpectrumBar(modifier)`, `EmptyState(title, body, modifier, state = Asleep, action = null)`.

- [ ] **Step 1: Write the failing behaviour test**

Create `ui/ShotSettings.kt` (test sources):

```kotlin
package ng.spectra.app.ui

/** Flip to false if Robolectric cannot load the bundled variable fonts; the layout is then drawn in system fonts. */
object ShotSettings {
    const val BUNDLED_FONTS = true
}
```

Create `ui/components/ComponentsScreenshotTest.kt` (test sources):

```kotlin
package ng.spectra.app.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import com.github.takahirom.roborazzi.captureRoboImage
import ng.spectra.app.ui.ShotSettings
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.characters.LocalCharacterClock
import ng.spectra.app.ui.theme.Spectra
import ng.spectra.app.ui.theme.SpectraTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w380dp-h1000dp-xxhdpi")
class ComponentsScreenshotTest {
    @get:Rule
    val compose = createComposeRule()

    private val scout = ChannelRowModel("agent:scout", "#scout", "Found four new listings", TeammateModel("scout", 0, 3), CharState.Done, BadgeModel(BadgeKind.Count, "3"))
    private val general = ChannelRowModel("general", "#general", "Here is the plan.", null, CharState.Needs, BadgeModel(BadgeKind.Needs, "Needs you"))

    private fun themed(dark: Boolean, content: @androidx.compose.runtime.Composable () -> Unit) {
        compose.setContent {
            CompositionLocalProvider(LocalCharacterClock provides 640f) {
                SpectraTheme(dark = dark, bundledFonts = ShotSettings.BUNDLED_FONTS, content = content)
            }
        }
    }

    private fun board(dark: Boolean, name: String) {
        themed(dark) {
            Column(Modifier.background(Spectra.colors.ground).padding(16.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                SpectrumBar()
                TopBar("Team", CharState.Working, onAvatar = {})
                TodayStrip(needsYou = 1, running = 2, done = 5)
                ChannelRow(general)
                ChannelRow(scout)
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    SpectraButton("Go ahead", onClick = {})
                    SpectraButton("Change it", onClick = {}, kind = ButtonKind.Secondary)
                }
                SpectraTextField(value = "", onValueChange = {}, label = "Server address", placeholder = "100.98.84.88")
                EmptyState("All quiet", "I tidied while you were out. Go be a person.")
                BottomNav(selected = Tab.Home, onSelect = {})
            }
        }
        compose.onRoot().captureRoboImage("build/shots/$name.png")
    }

    @Test
    fun light() = board(dark = false, name = "components-light")

    @Test
    fun dark() = board(dark = true, name = "components-dark")

    @Test
    fun aTappedButtonCallsBack() {
        var taps = 0
        themed(false) { SpectraButton("Go ahead", onClick = { taps += 1 }) }
        compose.onNodeWithText("Go ahead").performClick()
        assertEquals(1, taps)
    }

    @Test
    fun aDisabledButtonDoesNothing() {
        var taps = 0
        themed(false) { SpectraButton("Pair", onClick = { taps += 1 }, enabled = false) }
        compose.onNodeWithText("Pair").performClick()
        assertEquals(0, taps)
    }

    @Test
    fun todayTilesAreReadAsOneSentenceEach() {
        themed(false) { TodayStrip(needsYou = 1, running = 2, done = 5) }
        compose.onNodeWithContentDescription("1 Needs you").assertExists()
        compose.onNodeWithContentDescription("2 Running").assertExists()
        compose.onNodeWithContentDescription("5 Done").assertExists()
    }

    @Test
    fun bottomNavTellsWhichTabIsSelectedAndReportsTaps() {
        var selected by mutableStateOf(Tab.Home)
        themed(false) { BottomNav(selected, onSelect = { selected = it }) }
        compose.onNodeWithText("Home").assertIsSelected()
        compose.onNodeWithText("Chat").performClick()
        assertEquals(Tab.Chat, selected)
    }
}
```

- [ ] **Step 2: Run it to verify it fails**

Run: `./gradlew :app:testDebugUnitTest --tests "ng.spectra.app.ui.components.ComponentsScreenshotTest"`
Expected: FAIL to compile, `Unresolved reference: ChannelRowModel`.

- [ ] **Step 3: Write the components**

Create `ui/components/SText.kt`:

```kotlin
package ng.spectra.app.ui.components

import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import ng.spectra.app.ui.theme.Spectra

/** The only way text is drawn: a style from the type scale and a colour from the palette. */
@Composable
fun SText(
    text: String,
    modifier: Modifier = Modifier,
    style: TextStyle = Spectra.type.body,
    color: Color = Spectra.colors.ink,
    maxLines: Int = Int.MAX_VALUE,
    overflow: TextOverflow = TextOverflow.Clip,
    textAlign: TextAlign? = null,
) {
    BasicText(
        text = text,
        modifier = modifier,
        style = style.copy(color = color, textAlign = textAlign ?: style.textAlign),
        overflow = overflow,
        maxLines = maxLines,
    )
}
```

Create `ui/components/Cards.kt`:

```kotlin
package ng.spectra.app.ui.components

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import ng.spectra.app.ui.theme.LocalReduceMotion
import ng.spectra.app.ui.theme.Motion
import ng.spectra.app.ui.theme.Spectra

/** The soft shadow of spec section 5. In dark the surface is lighter than the ground, so the shadow stays faint. [tint] colours it. */
@Composable
fun Modifier.spectraShadow(shape: Shape, tint: Color? = null): Modifier {
    val c = Spectra.colors
    val color = tint?.copy(alpha = 0.45f) ?: if (c.isDark) Color.Black.copy(alpha = 0.35f) else c.ink.copy(alpha = 0.12f)
    return this.shadow(elevation = 6.dp, shape = shape, ambientColor = color, spotColor = color)
}

@Composable
fun Modifier.spectraCard(shape: Shape = Spectra.shapes.card): Modifier =
    this.spectraShadow(shape).background(Spectra.colors.surface, shape)

/** A tap target that shrinks slightly while pressed. Reduced motion turns the shrink off. */
@Composable
fun Modifier.pressable(onClick: () -> Unit, role: Role = Role.Button, enabled: Boolean = true): Modifier {
    val source = remember { MutableInteractionSource() }
    val pressed by source.collectIsPressedAsState()
    val reduce = LocalReduceMotion.current
    val scale by animateFloatAsState(if (pressed && !reduce) 0.98f else 1f, tween(Motion.INSTANT_MS), label = "press")
    return this
        .graphicsLayer {
            scaleX = scale
            scaleY = scale
        }
        .clickable(interactionSource = source, indication = null, enabled = enabled, role = role, onClick = onClick)
}
```

Create `ui/components/SpectraButton.kt`:

```kotlin
package ng.spectra.app.ui.components

import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import ng.spectra.app.ui.theme.LocalReduceMotion
import ng.spectra.app.ui.theme.Motion
import ng.spectra.app.ui.theme.Space
import ng.spectra.app.ui.theme.Spectra

enum class ButtonKind { Primary, Secondary }

private val Lip = 3.dp

/**
 * A button you can feel. The primary one sits on a 3 dp lip of a darker tone; pressing it
 * moves the face down over the lip, with a tick of haptic feedback.
 */
@Composable
fun SpectraButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    kind: ButtonKind = ButtonKind.Primary,
    enabled: Boolean = true,
) {
    val c = Spectra.colors
    val shape = Spectra.shapes.pill
    val reduce = LocalReduceMotion.current
    val haptics = LocalHapticFeedback.current
    val source = remember { MutableInteractionSource() }
    val pressed by source.collectIsPressedAsState()
    val drop by animateDpAsState(if (pressed && enabled) Lip else 0.dp, tween(if (reduce) 0 else Motion.INSTANT_MS), label = "lip")
    val primary = kind == ButtonKind.Primary

    Box(
        modifier
            .heightIn(min = Space.touch)
            .alpha(if (enabled) 1f else 0.5f)
            .clickable(interactionSource = source, indication = null, enabled = enabled, role = Role.Button) {
                haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                onClick()
            },
        contentAlignment = Alignment.Center,
        propagateMinConstraints = true,
    ) {
        Box(Modifier.padding(bottom = Lip), propagateMinConstraints = true) {
            if (primary) Box(Modifier.matchParentSize().offset(y = Lip).background(c.primaryLip, shape))
            Box(
                Modifier
                    .offset(y = drop)
                    .then(if (primary) Modifier else Modifier.spectraShadow(shape))
                    .background(if (primary) c.primary else c.surface, shape)
                    .padding(horizontal = 22.dp, vertical = 12.dp),
                contentAlignment = Alignment.Center,
            ) {
                SText(text, style = Spectra.type.button, color = if (primary) c.onPrimary else c.ink)
            }
        }
    }
}
```

Create `ui/components/SpectraTextField.kt`:

```kotlin
package ng.spectra.app.ui.components

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import ng.spectra.app.ui.theme.Space
import ng.spectra.app.ui.theme.Spectra

@Composable
fun SpectraTextField(
    value: String,
    onValueChange: (String) -> Unit,
    label: String,
    modifier: Modifier = Modifier,
    placeholder: String = "",
    keyboardOptions: KeyboardOptions = KeyboardOptions.Default,
    enabled: Boolean = true,
) {
    val c = Spectra.colors
    Column(modifier, verticalArrangement = Arrangement.spacedBy(6.dp)) {
        SText(label.uppercase(), style = Spectra.type.label, color = c.inkSoft)
        BasicTextField(
            value = value,
            onValueChange = onValueChange,
            enabled = enabled,
            singleLine = true,
            keyboardOptions = keyboardOptions,
            textStyle = Spectra.type.body.copy(color = c.ink),
            cursorBrush = SolidColor(c.primary),
            modifier = Modifier.fillMaxWidth().semantics { contentDescription = label },
            decorationBox = { inner ->
                Box(
                    Modifier
                        .fillMaxWidth()
                        .heightIn(min = Space.touch)
                        .spectraCard(Spectra.shapes.medium)
                        .padding(horizontal = 16.dp, vertical = 12.dp),
                    contentAlignment = Alignment.CenterStart,
                ) {
                    if (value.isEmpty() && placeholder.isNotEmpty()) SText(placeholder, color = c.inkSoft)
                    inner()
                }
            },
        )
    }
}
```

Create `ui/components/TodayStrip.kt`:

```kotlin
package ng.spectra.app.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import ng.spectra.app.ui.theme.Spectra

@Composable
fun TodayTile(count: Int, label: String, modifier: Modifier = Modifier, emphasis: Boolean = false) {
    val c = Spectra.colors
    val shape = Spectra.shapes.medium
    val fill = if (emphasis) c.needs else c.surface
    val main = if (emphasis) c.onNeeds else c.ink
    val sub = if (emphasis) c.onNeeds else c.inkSoft
    Column(
        modifier
            .semantics(mergeDescendants = true) { contentDescription = "$count $label" }
            .spectraShadow(shape, tint = if (emphasis) c.needs else null)
            .background(fill, shape)
            .padding(horizontal = 12.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        SText(count.toString(), style = Spectra.type.numeral, color = main)
        SText(label, style = Spectra.type.bodySmall.copy(fontSize = 11.sp, fontWeight = FontWeight.Bold), color = sub)
    }
}

/** Spec section 7: Needs you is wider and filled when anything is waiting; the other two stay calm. */
@Composable
fun TodayStrip(needsYou: Int, running: Int, done: Int, modifier: Modifier = Modifier) {
    Row(modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        TodayTile(needsYou, "Needs you", Modifier.weight(1.25f), emphasis = needsYou > 0)
        TodayTile(running, "Running", Modifier.weight(1f))
        TodayTile(done, "Done", Modifier.weight(1f))
    }
}
```

Create `ui/components/ChannelRow.kt`:

```kotlin
package ng.spectra.app.ui.components

import androidx.compose.foundation.background
import androidx.compose.ui.draw.clip
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import ng.spectra.app.ui.characters.Blob
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.characters.Spectre
import ng.spectra.app.ui.theme.Spectra

enum class BadgeKind { Count, Needs }

data class BadgeModel(val kind: BadgeKind, val text: String)

data class TeammateModel(val name: String, val shape: Int, val hue: Int)

data class ChannelRowModel(
    val id: String,
    val name: String,
    val preview: String,
    /** Null for #general, which is Spectra herself. */
    val teammate: TeammateModel?,
    val state: CharState,
    val badge: BadgeModel?,
)

@Composable
fun Badge(model: BadgeModel, modifier: Modifier = Modifier) {
    val c = Spectra.colors
    val (fill, ink) = when (model.kind) {
        BadgeKind.Needs -> c.needs to c.onNeeds
        BadgeKind.Count -> c.primary to c.onPrimary
    }
    SText(
        model.text,
        modifier.background(fill, Spectra.shapes.pill).padding(horizontal = 10.dp, vertical = 4.dp),
        style = Spectra.type.button.copy(fontSize = 11.sp),
        color = ink,
        maxLines = 1,
    )
}

@Composable
fun ChannelRow(model: ChannelRowModel, modifier: Modifier = Modifier, onClick: () -> Unit = {}) {
    val c = Spectra.colors
    val shape = Spectra.shapes.card
    Row(
        modifier
            .fillMaxWidth()
            .spectraCard(shape)
            .clip(shape)
            .pressable(onClick)
            .padding(horizontal = 12.dp, vertical = 10.dp)
            .semantics(mergeDescendants = true) {},
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        val who = model.teammate
        if (who == null) Spectre(model.state, 40.dp) else Blob(who.shape, who.hue, who.name, model.state, 40.dp)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            SText(model.name, style = Spectra.type.heading, maxLines = 1, overflow = TextOverflow.Ellipsis)
            SText(model.preview, style = Spectra.type.bodySmall, color = c.inkSoft, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        model.badge?.let { Badge(it) }
    }
}
```

Create `ui/components/TopBar.kt`:

```kotlin
package ng.spectra.app.ui.components

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.characters.Spectre
import ng.spectra.app.ui.theme.Space
import ng.spectra.app.ui.theme.Spectra

/** Spec section 6.3: a 40 dp Spectra at the right of every screen, showing her state. Tap to talk to her. */
@Composable
fun TopBar(title: String, avatar: CharState, onAvatar: () -> Unit, modifier: Modifier = Modifier) {
    Row(
        modifier.fillMaxWidth().padding(horizontal = Space.gutter).heightIn(min = 56.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        SText(title, Modifier.weight(1f), style = Spectra.type.title, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Box(Modifier.size(Space.touch).pressable(onAvatar, Role.Button), contentAlignment = Alignment.Center) {
            Spectre(avatar, 40.dp)
        }
    }
}
```

Create `ui/components/BottomNav.kt`:

```kotlin
package ng.spectra.app.ui.components

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import ng.spectra.app.ui.characters.Silhouettes
import ng.spectra.app.ui.theme.Space
import ng.spectra.app.ui.theme.Spectra

enum class Tab(val label: String) { Home("Home"), Team("Team"), Chat("Chat") }

private object NavPaths {
    val home = Silhouettes.parse("M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z")
    val team = Silhouettes.parse("M2.5 20c.6-3.5 3-5 5.5-5s4.9 1.5 5.5 5M14 15.5c3 0 5.7 1.2 6.5 4.5")
    val chat = Silhouettes.parse("M4 5h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H10l-5 4v-4H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z")
}

@Composable
private fun NavIcon(tab: Tab, color: Color) {
    Canvas(Modifier.size(22.dp)) {
        val s = size.width / 24f
        val stroke = Stroke(width = 2.2f, cap = StrokeCap.Round, join = StrokeJoin.Round)
        withTransform({ scale(s, s, pivot = Offset.Zero) }) {
            when (tab) {
                Tab.Home -> drawPath(NavPaths.home, color, style = stroke)
                Tab.Team -> {
                    drawCircle(color, 3.5f, Offset(8f, 9f), style = stroke)
                    drawCircle(color, 3f, Offset(16.5f, 10.5f), style = stroke)
                    drawPath(NavPaths.team, color, style = stroke)
                }
                Tab.Chat -> drawPath(NavPaths.chat, color, style = stroke)
            }
        }
    }
}

@Composable
private fun NavItem(tab: Tab, on: Boolean, onClick: () -> Unit) {
    val c = Spectra.colors
    val ink = if (on) c.onPrimary else c.inkSoft
    Column(
        Modifier
            .defaultMinSize(minHeight = Space.touch)
            .semantics { selected = on }
            .pressable(onClick, Role.Tab)
            .background(if (on) c.primary else Color.Transparent, Spectra.shapes.pill)
            .padding(horizontal = 18.dp, vertical = 6.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        NavIcon(tab, ink)
        SText(tab.label, style = Spectra.type.button.copy(fontSize = 10.sp, lineHeight = 12.sp), color = ink)
    }
}

@Composable
fun BottomNav(selected: Tab, onSelect: (Tab) -> Unit, modifier: Modifier = Modifier) {
    Row(
        modifier
            .fillMaxWidth()
            .background(Spectra.colors.surface)
            .navigationBarsPadding()
            .padding(horizontal = 12.dp, vertical = 8.dp),
        horizontalArrangement = Arrangement.SpaceAround,
    ) {
        Tab.entries.forEach { tab -> NavItem(tab, tab == selected) { onSelect(tab) } }
    }
}
```

Create `ui/components/SpectrumBar.kt`:

```kotlin
package ng.spectra.app.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.unit.dp
import ng.spectra.app.ui.theme.Spectra

/** Prism's signature: the five hues across the top edge. Shown on Home and Chat. */
@Composable
fun SpectrumBar(modifier: Modifier = Modifier) {
    Box(modifier.fillMaxWidth().height(4.dp).background(Brush.horizontalGradient(Spectra.colors.hues)))
}
```

Create `ui/components/EmptyState.kt`:

```kotlin
package ng.spectra.app.ui.components

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.characters.Spectre
import ng.spectra.app.ui.theme.Space
import ng.spectra.app.ui.theme.Spectra

@Composable
fun EmptyState(
    title: String,
    body: String,
    modifier: Modifier = Modifier,
    state: CharState = CharState.Asleep,
    action: (@Composable () -> Unit)? = null,
) {
    Column(
        modifier.fillMaxWidth().padding(Space.s32),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Spectre(state, 96.dp)
        SText(title, style = Spectra.type.display.copy(fontSize = 28.sp, lineHeight = 32.sp), textAlign = TextAlign.Center)
        SText(body, color = Spectra.colors.inkSoft, textAlign = TextAlign.Center)
        action?.invoke()
    }
}
```

- [ ] **Step 4: Run the component tests to verify they pass**

Run: `./gradlew :app:testDebugUnitTest --tests "ng.spectra.app.ui.components.ComponentsScreenshotTest"`
Expected: PASS, 6 tests. If the run fails with a font or typeface error from Robolectric, set `BUNDLED_FONTS = false` in `ShotSettings.kt`, run again, and note in the commit message that fonts are checked on the phone instead.

- [ ] **Step 5: Record the screenshots and look at them**

Run: `./gradlew :app:recordRoborazziDebug --tests "ng.spectra.app.ui.components.ComponentsScreenshotTest"`
Open `android/app/build/shots/components-light.png` and `components-dark.png`. Check against the board: the spectrum bar across the top; the Needs you tile is solid coral and wider than the other two; the primary button has a visible darker lip under it and the secondary is white with a soft shadow; the channel rows show a spectre and a blob with a coral "Needs you" pill and a violet count pill; the empty state shows the sleeping spectre; the bottom nav has Home as a violet pill. Fix anything that is off in the component, record again.

- [ ] **Step 6: Commit**

```bash
git add android/app/src
git commit -m "feat(android): the shared components, with a lip on the primary button" -m "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

## Task 6: Talking to the server

Paths are under `android/app/src/main/java/ng/spectra/app/` (main) or `android/app/src/test/java/ng/spectra/app/` (test) unless they start with `tests/`, `scripts/` or `android/`.

**Files:**
- Create (server side): `tests/fixtures/appHomeSample.js`, `scripts/print-app-home-sample.mjs`, `tests/appHomeContract.test.js`, `android/app/src/test/resources/home-sample.json`
- Create (main): `data/ServerAddress.kt`, `data/Session.kt`, `data/EncryptedTokenStore.kt`, `data/Models.kt`, `data/Await.kt`, `data/SpectraApi.kt`
- Test: `data/ServerAddressTest.kt`, `data/SessionManagerTest.kt`, `data/SpectraApiTest.kt`

**Interfaces:**
- Consumes: the server's `POST /api/pair`, `GET /api/app/home`, `GET /api/events` (Task 1 and the existing server).
- Produces:
  - `sealed interface Address { Ok(baseUrl: String); Rejected(reason: String) }` and `ServerAddress.parse(input: String): Address`.
  - `data class Session(baseUrl: String, token: String, deviceName: String)`; `interface TokenStore { load(): Session?; save(Session); clear() }`; `InMemoryTokenStore`; `EncryptedTokenStore(context)`; `class SessionManager(store) { val session: StateFlow<Session?>; set(Session); clear() }`.
  - Wire models: `PairRequest`, `PairResponse(ok, token, deviceId, name)`, `HomeResponse(generatedAt, spectra: SpectraSummary(state), today: TodaySummary(needsYou, running, done), channels: List<ChannelDto>)`, `ChannelDto(id, name, agent: TeammateDto?, preview, badge: BadgeDto?, state)`, `TeammateDto(name, look: LookDto(shape, hue))`, `BadgeDto(kind, text)`, `ServerEvent(type, data)`.
  - `sealed interface ApiResult<out T> { Ok(value); Failed(kind: FailureKind, message: String, code: String? = null) }`, `enum class FailureKind { Unreachable, Unauthorized, Rejected, Locked, Server, Malformed }`, `class UnauthorizedException : IOException`.
  - `interface SpectraGateway { suspend pair(baseUrl, code, deviceName): ApiResult<PairResponse>; suspend home(session): ApiResult<HomeResponse>; fun events(session): Flow<ServerEvent> }` implemented by `SpectraApi(http: OkHttpClient, json: Json = ...)`.

- [ ] **Step 1: Write the server-side contract test and sample**

Create `tests/fixtures/appHomeSample.js`:

```js
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../../lib/spectra/db.js";
import { buildHome } from "../../lib/spectra/api/appHome.js";
import { createAgentStore } from "../../lib/spectra/agentTeam.js";

const T = Date.UTC(2026, 11, 2, 9, 0); // 10:00 in Lagos
const HOUR = 3_600_000;

/** A fixed Home response from a seeded scratch database. The phone app's tests parse a copy of it. */
export function sampleHome() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-home-sample-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  try {
    const run = (goal, state, finishedAt = null) =>
      Number(
        db
          .prepare("INSERT INTO runs(goal, state, budget_json, created_at, updated_at, finished_at) VALUES (?, ?, '{}', ?, ?, ?)")
          .run(goal, state, T - 3 * HOUR, T - 3 * HOUR, finishedAt).lastInsertRowid,
      );
    const waiting = run("Renew the data bundle", "waiting_approval");
    db.prepare(
      "INSERT INTO run_actions(run_id, tool, action_class, summary, idempotency_key, status, created_at) VALUES (?, 'hand_off', 'external_change', 'Hand the basket to you', 'sample-1', 'pending', ?)",
    ).run(waiting, T - HOUR);
    db.prepare("INSERT INTO pending_actions(kind, payload, status, created_at, expires_at) VALUES ('reply', '{}', 'pending', ?, ?)").run(T - HOUR, T + HOUR);
    run("Compare three laptops", "running");
    run("Summarise the week", "done", T - 2 * HOUR);
    run("Book the barber", "done", T - HOUR);
    const store = createAgentStore(db);
    store.create({ name: "scout", role: "Finds things on the web and reports back.", tools: ["web"] }, T - 48 * HOUR);
    store.remember("scout", "Found four new listings near Yaba.", T - HOUR);
    db.prepare("INSERT INTO conversations(role, text, transport, ts) VALUES ('assistant', 'Morning. Two things are waiting for you.', 'web', ?)").run(T - HOUR / 2);
    return buildHome(db, { now: T, timezone: "Africa/Lagos", env: { SPECTRA_QUIET: "off" } });
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}
```

Create `scripts/print-app-home-sample.mjs`:

```js
import { sampleHome } from "../tests/fixtures/appHomeSample.js";

process.stdout.write(`${JSON.stringify(sampleHome(), null, 2)}\n`);
```

Create `tests/appHomeContract.test.js`:

```js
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
```

- [ ] **Step 2: Run it to verify it fails, then generate the fixture**

Run: `node --test tests/appHomeContract.test.js`
Expected: FAIL with `ENOENT` for `home-sample.json`.

Run:
```bash
mkdir -p android/app/src/test/resources
node scripts/print-app-home-sample.mjs > android/app/src/test/resources/home-sample.json
cat android/app/src/test/resources/home-sample.json
```
Expected: JSON with `"state": "needs"`, `today` `{ "needsYou": 2, "running": 1, "done": 2 }`, and two channels, `general` (badge `Needs you`) and `agent:scout` (state `done`).

Run: `node --test tests/appHomeContract.test.js && npx eslint tests/fixtures/appHomeSample.js scripts/print-app-home-sample.mjs tests/appHomeContract.test.js`
Expected: PASS, eslint silent.

- [ ] **Step 3: Commit the contract**

```bash
git add tests/fixtures/appHomeSample.js scripts/print-app-home-sample.mjs tests/appHomeContract.test.js android/app/src/test/resources/home-sample.json
git commit -m "test(app-api): pin the Home response the phone app parses" -m "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

- [ ] **Step 4: Write the failing address test**

Create `data/ServerAddressTest.kt`:

```kotlin
package ng.spectra.app.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ServerAddressTest {
    private fun ok(input: String) = (ServerAddress.parse(input) as Address.Ok).baseUrl
    private fun rejected(input: String) = (ServerAddress.parse(input) as Address.Rejected).reason

    @Test
    fun aTailnetAddressWithoutASchemeUsesPlainHttp() {
        assertEquals("http://100.98.84.88", ok("100.98.84.88"))
        assertEquals("http://100.98.84.88", ok("  100.98.84.88  "))
    }

    @Test
    fun portsAreKeptAndTrailingPathsDropped() {
        assertEquals("http://100.98.84.88:3000", ok("http://100.98.84.88:3000/"))
        assertEquals("http://100.98.84.88", ok("http://100.98.84.88/some/path?x=1"))
    }

    @Test
    fun tailscaleAndLocalNamesCountAsYourOwnNetwork() {
        assertEquals("http://spectra.tail1234.ts.net", ok("spectra.tail1234.ts.net"))
        assertEquals("http://spectra.local", ok("spectra.local"))
        assertEquals("http://localhost:3000", ok("localhost:3000"))
    }

    @Test
    fun everyPrivateRangeIsOwnNetwork() {
        for (host in listOf("10.1.2.3", "192.168.1.20", "172.16.0.5", "172.31.255.1", "100.64.0.1", "100.127.255.254", "127.0.0.1")) {
            assertTrue("$host should be plain http", ok(host).startsWith("http://"))
        }
    }

    @Test
    fun addressesJustOutsideThoseRangesAreNotOwnNetwork() {
        for (host in listOf("172.15.0.1", "172.32.0.1", "100.63.0.1", "100.128.0.1", "8.8.8.8")) {
            assertEquals("https://$host", ok(host))
            assertTrue("http://$host should be refused", ServerAddress.parse("http://$host") is Address.Rejected)
        }
    }

    @Test
    fun httpsIsAcceptedAnywhere() {
        assertEquals("https://spectra.example.com", ok("https://spectra.example.com/"))
        assertEquals("https://spectra.example.com", ok("spectra.example.com"))
    }

    @Test
    fun plainHttpOutsideYourNetworkIsRefusedWithAReason() {
        assertTrue(rejected("http://example.com").contains("https://"))
    }

    @Test
    fun otherSchemesAreRefused() {
        assertTrue(ServerAddress.parse("ftp://100.98.84.88") is Address.Rejected)
        assertTrue(ServerAddress.parse("ws://100.98.84.88") is Address.Rejected)
    }

    @Test
    fun aNameAndPasswordInTheAddressAreRefused() {
        assertTrue(ServerAddress.parse("http://owner:secret@100.98.84.88") is Address.Rejected)
    }

    @Test
    fun emptyAndNonsenseAreRefused() {
        for (input in listOf("", "   ", "not an address", "http://", "://100.98.84.88")) {
            assertTrue("'$input' should be refused", ServerAddress.parse(input) is Address.Rejected)
        }
    }

    @Test
    fun upperCaseIsNormalised() {
        assertEquals("http://100.98.84.88", ok("HTTP://100.98.84.88"))
        assertEquals("http://spectra.local", ok("SPECTRA.LOCAL"))
    }
}
```

- [ ] **Step 5: Run it to verify it fails**

Run: `./gradlew :app:testDebugUnitTest --tests "ng.spectra.app.data.ServerAddressTest"`
Expected: FAIL to compile, `Unresolved reference: ServerAddress`.

- [ ] **Step 6: Write `ServerAddress.kt`**

Create `data/ServerAddress.kt`:

```kotlin
package ng.spectra.app.data

import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

sealed interface Address {
    data class Ok(val baseUrl: String) : Address
    data class Rejected(val reason: String) : Address
}

/**
 * The server address the owner types. Plain HTTP is allowed only on his own network
 * (private ranges, Tailscale's 100.64.0.0/10 and .ts.net names), where the traffic is
 * already encrypted by the network; anywhere else it must be HTTPS.
 */
object ServerAddress {
    fun parse(input: String): Address {
        val text = input.trim()
        if (text.isEmpty()) return Address.Rejected("Type the address of your Spectra server.")
        if (text.any { it.isWhitespace() }) return Address.Rejected("That does not look like an address.")

        val hasScheme = text.contains("://")
        val scheme = if (hasScheme) text.substringBefore("://").lowercase() else null
        if (scheme != null && scheme != "http" && scheme != "https") return Address.Rejected("Use an address that starts with http:// or https://.")

        val probe = (if (hasScheme) text else "http://$text").toHttpUrlOrNull()
            ?: return Address.Rejected("That does not look like an address.")
        if (probe.username.isNotEmpty() || probe.password.isNotEmpty()) {
            return Address.Rejected("Leave the user name and password out of the address.")
        }

        val own = isOwnNetwork(probe.host)
        val chosen = scheme ?: if (own) "http" else "https"
        if (chosen == "http" && !own) return Address.Rejected("Outside your own network the address must start with https://.")

        val url = probe.newBuilder().scheme(chosen).build()
        val host = if (url.host.contains(':')) "[${url.host}]" else url.host
        val port = if (url.port == HttpUrl.defaultPort(url.scheme)) "" else ":${url.port}"
        return Address.Ok("${url.scheme}://$host$port")
    }

    internal fun isOwnNetwork(host: String): Boolean {
        val h = host.lowercase()
        if (h == "localhost" || h.endsWith(".local") || h.endsWith(".ts.net")) return true
        val parts = h.split(".").map { it.toIntOrNull() ?: return false }
        if (parts.size != 4 || parts.any { it !in 0..255 }) return false
        val (a, b) = parts
        return a == 10 || a == 127 || (a == 192 && b == 168) || (a == 172 && b in 16..31) || (a == 100 && b in 64..127)
    }
}
```

- [ ] **Step 7: Run it to verify it passes**

Run: `./gradlew :app:testDebugUnitTest --tests "ng.spectra.app.data.ServerAddressTest"`
Expected: PASS, 11 tests.

- [ ] **Step 8: Write the session store and its test**

Create `data/SessionManagerTest.kt`:

```kotlin
package ng.spectra.app.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class SessionManagerTest {
    private val session = Session("http://100.98.84.88", "spd_" + "a".repeat(64), "Pixel 8")

    @Test
    fun startsFromWhatIsStored() {
        val store = InMemoryTokenStore().also { it.save(session) }
        assertEquals(session, SessionManager(store).session.value)
    }

    @Test
    fun startsEmptyWhenNothingIsStored() {
        assertNull(SessionManager(InMemoryTokenStore()).session.value)
    }

    @Test
    fun setKeepsItInTheStoreAndClearForgetsIt() {
        val store = InMemoryTokenStore()
        val manager = SessionManager(store)
        manager.set(session)
        assertEquals(session, manager.session.value)
        assertEquals(session, store.load())
        manager.clear()
        assertNull(manager.session.value)
        assertNull(store.load())
    }

    @Test
    fun theSessionNeverPrintsItsToken() {
        assertEquals(false, session.toString().contains("spd_"))
    }
}
```

Create `data/Session.kt`:

```kotlin
package ng.spectra.app.data

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/** Who this phone is talking to and the token that proves it is paired. The token is kept out of toString. */
data class Session(val baseUrl: String, val token: String, val deviceName: String) {
    override fun toString() = "Session(baseUrl=$baseUrl, deviceName=$deviceName)"
}

interface TokenStore {
    fun load(): Session?
    fun save(session: Session)
    fun clear()
}

class InMemoryTokenStore : TokenStore {
    private var held: Session? = null
    override fun load() = held
    override fun save(session: Session) {
        held = session
    }
    override fun clear() {
        held = null
    }
}

/** The one place that knows whether this phone is paired. */
class SessionManager(private val store: TokenStore) {
    private val current = MutableStateFlow(store.load())
    val session: StateFlow<Session?> = current.asStateFlow()

    fun set(session: Session) {
        store.save(session)
        current.value = session
    }

    fun clear() {
        store.clear()
        current.value = null
    }
}
```

Create `data/EncryptedTokenStore.kt` (not unit tested: it needs the Android keystore, so it is checked on the phone; see Task 10):

```kotlin
package ng.spectra.app.data

import android.content.Context
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKeys

/** Keeps the session in encrypted preferences, keyed by the Android keystore. Backups are off in the manifest. */
class EncryptedTokenStore(context: Context) : TokenStore {
    private val prefs = EncryptedSharedPreferences.create(
        "spectra_session",
        MasterKeys.getOrCreate(MasterKeys.AES256_GCM_SPEC),
        context,
        EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
        EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
    )

    override fun load(): Session? {
        val url = prefs.getString("baseUrl", null) ?: return null
        val token = prefs.getString("token", null) ?: return null
        return Session(url, token, prefs.getString("name", null) ?: "This phone")
    }

    override fun save(session: Session) {
        prefs.edit().putString("baseUrl", session.baseUrl).putString("token", session.token).putString("name", session.deviceName).apply()
    }

    override fun clear() {
        prefs.edit().clear().apply()
    }
}
```

Run: `./gradlew :app:testDebugUnitTest --tests "ng.spectra.app.data.SessionManagerTest"`
Expected: PASS, 4 tests.

- [ ] **Step 9: Write the failing API test**

Create `data/SpectraApiTest.kt`:

```kotlin
package ng.spectra.app.data

import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.take
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.runBlocking
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test

class SpectraApiTest {
    private lateinit var server: MockWebServer
    private lateinit var base: String
    private val api = SpectraApi(OkHttpClient())
    private val token = "spd_" + "a".repeat(64)

    @Before
    fun start() {
        server = MockWebServer().also { it.start() }
        base = server.url("/").toString().trimEnd('/')
    }

    @After
    fun stop() {
        runCatching { server.shutdown() }
    }

    private fun session() = Session(base, token, "Test phone")
    private fun json(body: String, code: Int = 200) =
        MockResponse().setResponseCode(code).setHeader("Content-Type", "application/json").setBody(body)

    @Test
    fun pairingSendsTheCodeAndNameAndReturnsTheToken() = runBlocking {
        server.enqueue(json("""{"ok":true,"token":"spd_${"b".repeat(64)}","deviceId":3,"name":"Pixel 8"}"""))
        val result = api.pair(base, "K7QF-93MZ", "Pixel 8") as ApiResult.Ok
        assertEquals("spd_" + "b".repeat(64), result.value.token)
        assertEquals(3, result.value.deviceId)
        val request = server.takeRequest()
        assertEquals("POST", request.method)
        assertEquals("/api/pair", request.path)
        assertEquals("""{"code":"K7QF-93MZ","name":"Pixel 8"}""", request.body.readUtf8())
        assertNull(request.getHeader("Authorization"))
    }

    @Test
    fun aWrongCodeIsRejectedWithTheServersWords() = runBlocking {
        server.enqueue(json("""{"error":{"code":"BAD_CODE","message":"That code is wrong or has expired. Type /pair for a new one."}}""", 401))
        val failed = api.pair(base, "AAAA-BBBB", "Pixel") as ApiResult.Failed
        assertEquals(FailureKind.Rejected, failed.kind)
        assertEquals("BAD_CODE", failed.code)
        assertTrue(failed.message.contains("/pair"))
    }

    @Test
    fun tooManyTriesIsLocked() = runBlocking {
        server.enqueue(json("""{"error":{"code":"PAIRING_LOCKED","message":"Pairing is locked."}}""", 429))
        assertEquals(FailureKind.Locked, (api.pair(base, "AAAA-BBBB", "Pixel") as ApiResult.Failed).kind)
    }

    @Test
    fun aServerThatIsNotThereIsUnreachable() = runBlocking {
        server.shutdown()
        assertEquals(FailureKind.Unreachable, (api.pair(base, "AAAA-BBBB", "Pixel") as ApiResult.Failed).kind)
    }

    @Test
    fun somethingThatIsNotSpectraIsMalformed() = runBlocking {
        server.enqueue(MockResponse().setBody("<html>hello</html>"))
        assertEquals(FailureKind.Malformed, (api.pair(base, "AAAA-BBBB", "Pixel") as ApiResult.Failed).kind)
    }

    @Test
    fun homeIsReadWithTheBearerTokenAndParsed() = runBlocking {
        server.enqueue(json(javaClass.getResource("/home-sample.json")!!.readText()))
        val home = (api.home(session()) as ApiResult.Ok).value
        val request = server.takeRequest()
        assertEquals("GET", request.method)
        assertEquals("/api/app/home", request.path)
        assertEquals("Bearer $token", request.getHeader("Authorization"))
        assertEquals("needs", home.spectra.state)
        assertEquals(2, home.today.needsYou)
        assertEquals(1, home.today.running)
        assertEquals(2, home.today.done)
        assertEquals(listOf("general", "agent:scout"), home.channels.map { it.id })
        assertNull(home.channels[0].agent)
        assertEquals("needs", home.channels[0].badge?.kind)
        assertEquals("scout", home.channels[1].agent?.name)
        assertEquals("done", home.channels[1].state)
    }

    @Test
    fun aRevokedTokenIsUnauthorized() = runBlocking {
        server.enqueue(json("""{"error":{"code":"UNAUTHORIZED","message":"This phone is no longer paired."}}""", 401))
        assertEquals(FailureKind.Unauthorized, (api.home(session()) as ApiResult.Failed).kind)
    }

    @Test
    fun aServerErrorIsAServerFailure() = runBlocking {
        server.enqueue(json("""{"error":{"code":"INTERNAL","message":"Oops"}}""", 500))
        assertEquals(FailureKind.Server, (api.home(session()) as ApiResult.Failed).kind)
    }

    @Test
    fun liveEventsArriveInOrderWithTheirNames() = runBlocking {
        server.enqueue(
            MockResponse()
                .setHeader("Content-Type", "text/event-stream")
                .setBody("event: ready\ndata: {\"type\":\"ready\"}\n\nevent: notice\ndata: {\"type\":\"notice\",\"text\":\"Done: your report\"}\n\n"),
        )
        val events = api.events(session()).take(2).toList()
        assertEquals(listOf("ready", "notice"), events.map { it.type })
        assertTrue(events[1].data.contains("Done: your report"))
        val request = server.takeRequest()
        assertEquals("/api/events", request.path)
        assertEquals("Bearer $token", request.getHeader("Authorization"))
        assertEquals("text/event-stream", request.getHeader("Accept"))
    }

    @Test
    fun aRevokedTokenEndsTheEventStreamWithAnUnauthorizedError() = runBlocking {
        server.enqueue(MockResponse().setResponseCode(401))
        try {
            api.events(session()).first()
            fail("the stream should have failed")
        } catch (expected: UnauthorizedException) {
            // This is what tells the app to send him back to pairing.
        }
    }
}
```

- [ ] **Step 10: Run it to verify it fails**

Run: `./gradlew :app:testDebugUnitTest --tests "ng.spectra.app.data.SpectraApiTest"`
Expected: FAIL to compile, `Unresolved reference: SpectraApi`.

- [ ] **Step 11: Write the models, the await helper and the client**

Create `data/Models.kt`:

```kotlin
package ng.spectra.app.data

import kotlinx.serialization.Serializable

@Serializable
data class PairRequest(val code: String, val name: String)

@Serializable
data class PairResponse(val ok: Boolean = true, val token: String, val deviceId: Int, val name: String)

@Serializable
data class ErrorEnvelope(val error: ErrorBody)

@Serializable
data class ErrorBody(val code: String = "", val message: String = "")

@Serializable
data class HomeResponse(
    val generatedAt: Long,
    val spectra: SpectraSummary,
    val today: TodaySummary,
    val channels: List<ChannelDto>,
)

@Serializable
data class SpectraSummary(val state: String)

@Serializable
data class TodaySummary(val needsYou: Int, val running: Int, val done: Int)

@Serializable
data class ChannelDto(
    val id: String,
    val name: String,
    val agent: TeammateDto? = null,
    val preview: String = "",
    val badge: BadgeDto? = null,
    val state: String = "idle",
)

@Serializable
data class TeammateDto(val name: String, val look: LookDto)

@Serializable
data class LookDto(val shape: Int, val hue: Int)

@Serializable
data class BadgeDto(val kind: String, val text: String)

/** One server-sent event: its name and its raw JSON body. */
data class ServerEvent(val type: String, val data: String)
```

Create `data/Await.kt`:

```kotlin
package ng.spectra.app.data

import kotlinx.coroutines.suspendCancellableCoroutine
import okhttp3.Call
import okhttp3.Callback
import okhttp3.Response
import java.io.IOException
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

/** Runs an OkHttp call without blocking a thread, and cancels it if the coroutine is cancelled. */
internal suspend fun Call.await(): Response = suspendCancellableCoroutine { continuation ->
    enqueue(
        object : Callback {
            override fun onFailure(call: Call, e: IOException) {
                if (continuation.isActive) continuation.resumeWithException(e)
            }

            override fun onResponse(call: Call, response: Response) {
                continuation.resume(response)
            }
        },
    )
    continuation.invokeOnCancellation { runCatching { cancel() } }
}
```

Create `data/SpectraApi.kt`:

```kotlin
package ng.spectra.app.data

import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.serialization.json.Json
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.sse.EventSource
import okhttp3.sse.EventSourceListener
import okhttp3.sse.EventSources
import java.io.IOException
import java.util.concurrent.TimeUnit

enum class FailureKind { Unreachable, Unauthorized, Rejected, Locked, Server, Malformed }

sealed interface ApiResult<out T> {
    data class Ok<T>(val value: T) : ApiResult<T>
    data class Failed(val kind: FailureKind, val message: String, val code: String? = null) : ApiResult<Nothing>
}

/** Thrown into the event stream when the server no longer accepts this phone's token. */
class UnauthorizedException : IOException("This phone is no longer paired.")

interface SpectraGateway {
    suspend fun pair(baseUrl: String, code: String, deviceName: String): ApiResult<PairResponse>
    suspend fun home(session: Session): ApiResult<HomeResponse>
    fun events(session: Session): Flow<ServerEvent>
}

class SpectraApi(
    private val http: OkHttpClient,
    private val json: Json = Json { ignoreUnknownKeys = true },
) : SpectraGateway {
    /** The live stream never times out on reads; the server sends a keep-alive every 25 seconds. */
    private val streamClient = http.newBuilder().readTimeout(0, TimeUnit.MILLISECONDS).build()

    override suspend fun pair(baseUrl: String, code: String, deviceName: String): ApiResult<PairResponse> {
        val body = json.encodeToString(PairRequest.serializer(), PairRequest(code, deviceName)).toRequestBody(JSON)
        val request = Request.Builder().url("$baseUrl/api/pair").post(body).build()
        return send(request) { json.decodeFromString(PairResponse.serializer(), it) }
    }

    override suspend fun home(session: Session): ApiResult<HomeResponse> {
        val request = Request.Builder()
            .url("${session.baseUrl}/api/app/home")
            .header("Authorization", "Bearer ${session.token}")
            .build()
        return send(request) { json.decodeFromString(HomeResponse.serializer(), it) }
    }

    override fun events(session: Session): Flow<ServerEvent> = callbackFlow {
        val request = Request.Builder()
            .url("${session.baseUrl}/api/events")
            .header("Authorization", "Bearer ${session.token}")
            .header("Accept", "text/event-stream")
            .build()
        val source = EventSources.createFactory(streamClient).newEventSource(
            request,
            object : EventSourceListener() {
                override fun onEvent(eventSource: EventSource, id: String?, type: String?, data: String) {
                    trySend(ServerEvent(type ?: "message", data))
                }

                override fun onClosed(eventSource: EventSource) {
                    close()
                }

                override fun onFailure(eventSource: EventSource, t: Throwable?, response: Response?) {
                    close(if (response?.code == 401) UnauthorizedException() else t ?: IOException("The event stream closed (${response?.code})."))
                }
            },
        )
        awaitClose { source.cancel() }
    }

    private suspend fun <T> send(request: Request, parse: (String) -> T): ApiResult<T> {
        val (status, text) = try {
            http.newCall(request).await().use { it.code to it.body?.string().orEmpty() }
        } catch (e: IOException) {
            return ApiResult.Failed(FailureKind.Unreachable, "Cannot reach the server.")
        }
        if (status in 200..299) {
            return try {
                ApiResult.Ok(parse(text))
            } catch (e: IllegalArgumentException) {
                ApiResult.Failed(FailureKind.Malformed, "That did not look like an answer from Spectra.")
            }
        }
        val error = runCatching { json.decodeFromString(ErrorEnvelope.serializer(), text).error }.getOrNull()
        val message = error?.message?.takeIf { it.isNotBlank() } ?: "The server answered $status."
        val kind = when {
            status == 401 && request.url.encodedPath == "/api/pair" -> FailureKind.Rejected
            status == 401 -> FailureKind.Unauthorized
            status == 429 -> FailureKind.Locked
            status in 500..599 -> FailureKind.Server
            else -> FailureKind.Rejected
        }
        return ApiResult.Failed(kind, message, error?.code)
    }

    private companion object {
        val JSON = "application/json; charset=utf-8".toMediaType()
    }
}
```

`SerializationException` extends `IllegalArgumentException`, so the `Malformed` branch covers bad JSON and a body that is not JSON at all.

- [ ] **Step 12: Run the data tests to verify they pass**

Run: `./gradlew :app:testDebugUnitTest --tests "ng.spectra.app.data.*"`
Expected: PASS (11 address, 4 session, 10 API tests). If the event-stream tests hang, the SSE parser is waiting for the connection to close: add `.setSocketPolicy(okhttp3.mockwebserver.SocketPolicy.DISCONNECT_AT_END)` to the mock response.

- [ ] **Step 13: Commit**

```bash
git add android/app/src
git commit -m "feat(android): address rules, an encrypted session, and the API client with live events" -m "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

## Task 7: The Pair screen

**Files:**
- Create (main): `ui/Lines.kt`, `ui/pair/PairViewModel.kt`, `ui/pair/PairScreen.kt`
- Create (test): `MainDispatcherRule.kt`, `data/FakeGateway.kt`, `ui/pair/PairViewModelTest.kt`, `ui/pair/PairScreenshotTest.kt`

**Interfaces:**
- Consumes: `SpectraGateway`, `ApiResult`, `FailureKind`, `Session`, `SessionManager`, `ServerAddress` (Task 6); components and characters (Tasks 4 and 5).
- Produces:
  - `object Lines { fun pairError(failure: ApiResult.Failed): String; fun unreachable(kind: FailureKind): String; const val PAIR_INTRO: String }` (Task 8 adds `greeting`).
  - `class PairViewModel(gateway: SpectraGateway, sessions: SessionManager, deviceName: String) : ViewModel` with `val state: StateFlow<PairViewModel.State>`, `onAddress(String)`, `onCode(String)`, `submit()`; `data class State(address = "", code = "", busy = false, error: String? = null)`.
  - `@Composable fun PairScreen(state: PairViewModel.State, onAddress, onCode, onSubmit, modifier)`.
  - Test helpers `MainDispatcherRule` and `FakeGateway(pairResult, homeScript)` with `bus: MutableSharedFlow<ServerEvent>`, `pairCalls`, `homeCalls`.

- [ ] **Step 1: Write the test helpers and the failing view model test**

Create `MainDispatcherRule.kt` (test sources, package `ng.spectra.app`):

```kotlin
package ng.spectra.app

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.TestDispatcher
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import org.junit.rules.TestWatcher
import org.junit.runner.Description

/** Runs viewModelScope coroutines straight away so a test can assert right after calling the view model. */
@OptIn(ExperimentalCoroutinesApi::class)
class MainDispatcherRule(private val dispatcher: TestDispatcher = UnconfinedTestDispatcher()) : TestWatcher() {
    override fun starting(description: Description) = Dispatchers.setMain(dispatcher)
    override fun finished(description: Description) = Dispatchers.resetMain()
}
```

Create `data/FakeGateway.kt` (test sources):

```kotlin
package ng.spectra.app.data

import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.emitAll
import kotlinx.coroutines.flow.flow

/** A gateway whose answers are scripted. The last scripted home answer repeats. */
class FakeGateway(
    var pairResult: ApiResult<PairResponse> = ApiResult.Failed(FailureKind.Rejected, "not scripted"),
    private val homeScript: List<ApiResult<HomeResponse>> = emptyList(),
) : SpectraGateway {
    val pairCalls = mutableListOf<Triple<String, String, String>>()
    var homeCalls = 0
        private set
    val bus = MutableSharedFlow<ServerEvent>(extraBufferCapacity = 16)

    /** When set, the event stream fails with this as soon as it is collected. */
    var eventsFailure: Throwable? = null

    override suspend fun pair(baseUrl: String, code: String, deviceName: String): ApiResult<PairResponse> {
        pairCalls += Triple(baseUrl, code, deviceName)
        return pairResult
    }

    override suspend fun home(session: Session): ApiResult<HomeResponse> {
        val answer = homeScript[minOf(homeCalls, homeScript.lastIndex)]
        homeCalls += 1
        return answer
    }

    override fun events(session: Session): Flow<ServerEvent> = flow {
        eventsFailure?.let { throw it }
        emitAll(bus)
    }
}
```

Create `ui/pair/PairViewModelTest.kt`:

```kotlin
package ng.spectra.app.ui.pair

import ng.spectra.app.MainDispatcherRule
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.FakeGateway
import ng.spectra.app.data.InMemoryTokenStore
import ng.spectra.app.data.PairResponse
import ng.spectra.app.data.Session
import ng.spectra.app.data.SessionManager
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

class PairViewModelTest {
    @get:Rule
    val main = MainDispatcherRule()

    private val token = "spd_" + "c".repeat(64)
    private val store = InMemoryTokenStore()
    private val sessions = SessionManager(store)

    private fun viewModel(gateway: FakeGateway) = PairViewModel(gateway, sessions, deviceName = "Pixel 8")

    @Test
    fun aGoodAddressAndCodePairAndKeepTheSession() {
        val gateway = FakeGateway(pairResult = ApiResult.Ok(PairResponse(true, token, 1, "Pixel 8")))
        val vm = viewModel(gateway)
        vm.onAddress("100.98.84.88")
        vm.onCode("k7qf 93mz")
        vm.submit()
        assertEquals(listOf(Triple("http://100.98.84.88", "K7QF-93MZ", "Pixel 8")), gateway.pairCalls)
        val expected = Session("http://100.98.84.88", token, "Pixel 8")
        assertEquals(expected, sessions.session.value)
        assertEquals(expected, store.load())
        assertFalse(vm.state.value.busy)
        assertNull(vm.state.value.error)
    }

    @Test
    fun aBadAddressNeverReachesTheNetwork() {
        val gateway = FakeGateway()
        val vm = viewModel(gateway)
        vm.onAddress("http://example.com")
        vm.onCode("K7QF-93MZ")
        vm.submit()
        assertTrue(gateway.pairCalls.isEmpty())
        assertTrue(vm.state.value.error!!.contains("https://"))
        assertNull(sessions.session.value)
    }

    @Test
    fun aShortCodeIsCaughtBeforeTheNetwork() {
        val gateway = FakeGateway()
        val vm = viewModel(gateway)
        vm.onAddress("100.98.84.88")
        vm.onCode("K7QF")
        vm.submit()
        assertTrue(gateway.pairCalls.isEmpty())
        assertTrue(vm.state.value.error!!.contains("eight"))
    }

    @Test
    fun aRejectedCodeShowsTheServersWords() {
        val gateway = FakeGateway(pairResult = ApiResult.Failed(FailureKind.Rejected, "That code is wrong or has expired. Type /pair for a new one.", "BAD_CODE"))
        val vm = viewModel(gateway)
        vm.onAddress("100.98.84.88")
        vm.onCode("AAAA-BBBB")
        vm.submit()
        assertEquals("That code is wrong or has expired. Type /pair for a new one.", vm.state.value.error)
        assertFalse(vm.state.value.busy)
        assertNull(sessions.session.value)
    }

    @Test
    fun anUnreachableServerSaysSoAndMentionsTailscale() {
        val gateway = FakeGateway(pairResult = ApiResult.Failed(FailureKind.Unreachable, "Cannot reach the server."))
        val vm = viewModel(gateway)
        vm.onAddress("100.98.84.88")
        vm.onCode("AAAA-BBBB")
        vm.submit()
        assertTrue(vm.state.value.error!!.contains("Tailscale"))
    }

    @Test
    fun editingEitherFieldClearsTheError() {
        val vm = viewModel(FakeGateway())
        vm.submit()
        assertNotNull(vm.state.value.error)
        vm.onAddress("100")
        assertNull(vm.state.value.error)
    }

    @Test
    fun theTokenNeverAppearsInTheState() {
        val vm = viewModel(FakeGateway(pairResult = ApiResult.Ok(PairResponse(true, token, 1, "Pixel 8"))))
        vm.onAddress("100.98.84.88")
        vm.onCode("K7QF-93MZ")
        vm.submit()
        assertFalse(vm.state.value.toString().contains("spd_"))
    }
}
```

- [ ] **Step 2: Run it to verify it fails**

Run: `./gradlew :app:testDebugUnitTest --tests "ng.spectra.app.ui.pair.PairViewModelTest"`
Expected: FAIL to compile, `Unresolved reference: PairViewModel`.

- [ ] **Step 3: Write `Lines.kt` and the view model**

Create `ui/Lines.kt`:

```kotlin
package ng.spectra.app.ui

import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.FailureKind

/** Everything she says, as plain functions so the voice can be tested and tuned in one place. Spec section 10. */
object Lines {
    const val PAIR_INTRO = "In your chat with me, type /pair. It gives you a code that works once."

    fun pairError(failure: ApiResult.Failed): String = when (failure.kind) {
        FailureKind.Unreachable -> "I cannot reach that address. Is your phone on Tailscale, and is the address right?"
        FailureKind.Rejected -> failure.message.ifBlank { "That code is wrong or has expired. Type /pair for a new one." }
        FailureKind.Locked -> "Pairing is locked for a few minutes after too many wrong codes."
        FailureKind.Server -> "The server had a problem. Try again in a minute."
        FailureKind.Malformed -> "Something answered, but it does not look like Spectra. Check the address."
        FailureKind.Unauthorized -> "The server did not accept that."
    }

    fun unreachable(@Suppress("UNUSED_PARAMETER") kind: FailureKind): String =
        "I cannot reach home. I will keep trying and tell you when I do."
}
```

Create `ui/pair/PairViewModel.kt`:

```kotlin
package ng.spectra.app.ui.pair

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import ng.spectra.app.data.Address
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.ServerAddress
import ng.spectra.app.data.Session
import ng.spectra.app.data.SessionManager
import ng.spectra.app.data.SpectraGateway
import ng.spectra.app.ui.Lines

class PairViewModel(
    private val gateway: SpectraGateway,
    private val sessions: SessionManager,
    private val deviceName: String,
) : ViewModel() {
    data class State(val address: String = "", val code: String = "", val busy: Boolean = false, val error: String? = null)

    private val mutable = MutableStateFlow(State())
    val state: StateFlow<State> = mutable.asStateFlow()

    fun onAddress(text: String) = mutable.update { it.copy(address = text, error = null) }

    fun onCode(text: String) = mutable.update { it.copy(code = text, error = null) }

    fun submit() {
        val current = mutable.value
        if (current.busy) return
        val base = when (val parsed = ServerAddress.parse(current.address)) {
            is Address.Ok -> parsed.baseUrl
            is Address.Rejected -> return fail(parsed.reason)
        }
        val clean = current.code.filter { it.isLetterOrDigit() }.uppercase()
        if (clean.length != 8) return fail("The code is eight characters, like ABCD-EFGH.")
        mutable.update { it.copy(busy = true, error = null) }
        viewModelScope.launch {
            when (val result = gateway.pair(base, "${clean.take(4)}-${clean.drop(4)}", deviceName)) {
                is ApiResult.Ok -> {
                    sessions.set(Session(base, result.value.token, result.value.name))
                    mutable.update { it.copy(busy = false) }
                }
                is ApiResult.Failed -> fail(Lines.pairError(result))
            }
        }
    }

    private fun fail(message: String) = mutable.update { it.copy(busy = false, error = message) }
}
```

- [ ] **Step 4: Run it to verify it passes**

Run: `./gradlew :app:testDebugUnitTest --tests "ng.spectra.app.ui.pair.PairViewModelTest"`
Expected: PASS, 7 tests.

- [ ] **Step 5: Write the screen and its screenshot test**

Create `ui/pair/PairScreen.kt`:

```kotlin
package ng.spectra.app.ui.pair

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import ng.spectra.app.ui.Lines
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.characters.Spectre
import ng.spectra.app.ui.components.SText
import ng.spectra.app.ui.components.SpectraButton
import ng.spectra.app.ui.components.SpectraTextField
import ng.spectra.app.ui.components.SpectrumBar
import ng.spectra.app.ui.components.spectraCard
import ng.spectra.app.ui.theme.Space
import ng.spectra.app.ui.theme.Spectra

@Composable
fun PairScreen(
    state: PairViewModel.State,
    onAddress: (String) -> Unit,
    onCode: (String) -> Unit,
    onSubmit: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val c = Spectra.colors
    Box(modifier.fillMaxSize().background(c.ground)) {
        SpectrumBar(Modifier.align(Alignment.TopCenter))
        Column(
            Modifier
                .fillMaxSize()
                .statusBarsPadding()
                .imePadding()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = Space.gutter, vertical = Space.s32),
            verticalArrangement = Arrangement.spacedBy(20.dp),
        ) {
            Spectre(CharState.Idle, 96.dp)
            SText("Pair with Spectra", style = Spectra.type.display)
            SText(Lines.PAIR_INTRO, color = c.inkSoft)
            SpectraTextField(
                value = state.address,
                onValueChange = onAddress,
                label = "Server address",
                placeholder = "100.98.84.88",
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, imeAction = ImeAction.Next),
            )
            SpectraTextField(
                value = state.code,
                onValueChange = onCode,
                label = "Code",
                placeholder = "ABCD-EFGH",
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Characters, imeAction = ImeAction.Done),
            )
            state.error?.let { message ->
                // Text stays in ink, with the stuck face beside it: colour alone never carries an error.
                Row(
                    Modifier.fillMaxWidth().spectraCard(Spectra.shapes.medium).padding(12.dp),
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Spectre(CharState.Oops, 40.dp)
                    SText(message, Modifier.weight(1f), style = Spectra.type.bodySmall)
                }
            }
            SpectraButton(if (state.busy) "Pairing" else "Pair", onSubmit, Modifier.fillMaxWidth(), enabled = !state.busy)
        }
    }
}
```

Create `ui/pair/PairScreenshotTest.kt` (test sources):

```kotlin
package ng.spectra.app.ui.pair

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import com.github.takahirom.roborazzi.captureRoboImage
import ng.spectra.app.ui.ShotSettings
import ng.spectra.app.ui.characters.LocalCharacterClock
import ng.spectra.app.ui.theme.SpectraTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w360dp-h780dp-xxhdpi")
class PairScreenshotTest {
    @get:Rule
    val compose = createComposeRule()

    private fun show(dark: Boolean, state: PairViewModel.State, onSubmit: () -> Unit = {}) {
        compose.setContent {
            CompositionLocalProvider(LocalCharacterClock provides 640f) {
                SpectraTheme(dark = dark, bundledFonts = ShotSettings.BUNDLED_FONTS) {
                    PairScreen(state, onAddress = {}, onCode = {}, onSubmit = onSubmit)
                }
            }
        }
    }

    @Test
    fun emptyLight() {
        show(false, PairViewModel.State())
        compose.onRoot().captureRoboImage("build/shots/pair-empty-light.png")
    }

    @Test
    fun errorDark() {
        show(true, PairViewModel.State("100.98.84.88", "AAAA-BBBB", error = "That code is wrong or has expired. Type /pair for a new one."))
        compose.onRoot().captureRoboImage("build/shots/pair-error-dark.png")
    }

    @Test
    fun theButtonSubmits() {
        var submits = 0
        show(false, PairViewModel.State("100.98.84.88", "K7QF-93MZ")) { submits += 1 }
        compose.onNodeWithText("Pair").performClick()
        assertEquals(1, submits)
    }

    @Test
    fun theButtonIsDisabledWhileBusy() {
        var submits = 0
        show(false, PairViewModel.State("100.98.84.88", "K7QF-93MZ", busy = true)) { submits += 1 }
        compose.onNodeWithText("Pairing").performClick()
        assertEquals(0, submits)
    }
}
```

- [ ] **Step 6: Run the tests, record the screenshots and look at them**

Run: `./gradlew :app:testDebugUnitTest --tests "ng.spectra.app.ui.pair.*"`
Expected: PASS, 11 tests.

Run: `./gradlew :app:recordRoborazziDebug --tests "ng.spectra.app.ui.pair.PairScreenshotTest"`
Open `android/app/build/shots/pair-empty-light.png` and `pair-error-dark.png`. Check: the spectre at the top, a big "Pair with Spectra" heading, two clearly labelled fields, a violet "Pair" button with a lip; in the error image the message sits in a card beside the "stuck" spectre, in ink, not in coral.

- [ ] **Step 7: Commit**

```bash
git add android/app/src
git commit -m "feat(android): the Pair screen, with the server's own words when a code is wrong" -m "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

## Task 8: Home state, live

Paths are under `android/app/src/main/java/ng/spectra/app/` (main) or `android/app/src/test/java/ng/spectra/app/` (test).

**Files:**
- Modify (main): `ui/Lines.kt` (add `greeting`)
- Create (main): `data/HomeRepository.kt`, `ui/home/HomeUi.kt`, `ui/home/HomeMapper.kt`, `ui/home/HomeViewModel.kt`
- Test: `ui/LinesTest.kt`, `data/HomeRepositoryTest.kt`, `ui/home/HomeMapperTest.kt`, `ui/home/HomeViewModelTest.kt`

**Interfaces:**
- Consumes: `SpectraGateway`, `HomeResponse`, `ApiResult`, `FailureKind`, `UnauthorizedException`, `ServerEvent`, `Session`, `SessionManager` (Task 6); `FakeGateway`, `MainDispatcherRule` (Task 7); `ChannelRowModel`, `TeammateModel`, `BadgeModel`, `BadgeKind` (Task 5); `CharState` (Task 4).
- Produces:
  - `Lines.greeting(needsYou: Int, running: Int, hour: Int, asleep: Boolean): String`.
  - `sealed interface HomeLoad { Loading; Ready(home: HomeResponse); Failed(kind: FailureKind, last: HomeResponse?); SignedOut }`.
  - `class HomeRepository(gateway, pollMs = 60_000, retryMs = 5_000, debounceMs = 300) { fun observe(session: Session): Flow<HomeLoad> }`.
  - `sealed interface HomeUi { Loading; Ready(greeting, spectra: CharState, needsYou, running, done, channels: List<ChannelRowModel>, offline: Boolean); Unreachable(message: String) }`.
  - `object HomeMapper { fun toUi(load: HomeLoad, hour: Int): HomeUi }`.
  - `class HomeViewModel(repository, sessions, hour: () -> Int) : ViewModel { val ui: StateFlow<HomeUi>; fun retry() }`.

- [ ] **Step 1: Write the failing voice test**

Create `ui/LinesTest.kt`:

```kotlin
package ng.spectra.app.ui

import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.FailureKind
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class LinesTest {
    @Test
    fun theMorningLineIsTheOneInTheSpec() {
        assertEquals(
            "Morning. You slept, I worked. Just one thing needs you.",
            Lines.greeting(needsYou = 1, running = 0, hour = 7, asleep = false),
        )
    }

    @Test
    fun severalThingsAreCountedAndTheMorningStillHasItsOpening() {
        assertEquals("Morning. You slept, I worked. 3 things need you.", Lines.greeting(3, 0, 9, false))
    }

    @Test
    fun laterInTheDayTheSleepingJokeGoes() {
        assertEquals("Afternoon. Just one thing needs you.", Lines.greeting(1, 0, 14, false))
        assertEquals("Evening. 3 things need you.", Lines.greeting(3, 0, 20, false))
    }

    @Test
    fun whenNothingNeedsHimButWorkIsRunning() {
        assertEquals("Morning. Busy, in a good way. One job running.", Lines.greeting(0, 1, 9, false))
        assertEquals("Afternoon. Busy, in a good way. 2 jobs running.", Lines.greeting(0, 2, 15, false))
    }

    @Test
    fun whenEverythingIsQuiet() {
        assertEquals("All quiet. I tidied while you were out. Go be a person.", Lines.greeting(0, 0, 10, false))
    }

    @Test
    fun inQuietHoursShesAsleepWhateverElseIsGoingOn() {
        assertEquals("Shh. I will only wake you if it really matters.", Lines.greeting(0, 0, 23, true))
    }

    @Test
    fun needingHimOutranksBeingBusy() {
        assertTrue(Lines.greeting(1, 4, 9, false).contains("needs you"))
    }

    @Test
    fun noLineUsesEmojiOrAnythingOutsidePlainText() {
        val lines = listOf(
            Lines.greeting(1, 0, 7, false), Lines.greeting(3, 0, 20, false), Lines.greeting(0, 2, 15, false),
            Lines.greeting(0, 0, 10, false), Lines.greeting(0, 0, 23, true), Lines.PAIR_INTRO,
            Lines.unreachable(FailureKind.Unreachable),
        ) + FailureKind.entries.map { Lines.pairError(ApiResult.Failed(it, "")) }
        for (line in lines) assertTrue("'$line' has a non-ASCII character", line.all { it.code in 32..126 })
    }

    @Test
    fun noPairingMessageEverMentionsATokenOrAMoneyJoke() {
        for (kind in FailureKind.entries) {
            val line = Lines.pairError(ApiResult.Failed(kind, ""))
            assertFalse(line.contains("spd_"))
            assertTrue(line.isNotBlank())
        }
    }
}
```

- [ ] **Step 2: Run it to verify it fails**

Run: `./gradlew :app:testDebugUnitTest --tests "ng.spectra.app.ui.LinesTest"`
Expected: FAIL to compile, `Unresolved reference: greeting`.

- [ ] **Step 3: Add the greeting**

In `ui/Lines.kt`, add inside `object Lines` (after `unreachable`):

```kotlin
    /** The line in the speech bubble on Home. Server-reported quiet hours win over everything else. */
    fun greeting(needsYou: Int, running: Int, hour: Int, asleep: Boolean): String {
        if (asleep) return "Shh. I will only wake you if it really matters."
        val hello = when {
            hour < 12 -> "Morning."
            hour < 18 -> "Afternoon."
            else -> "Evening."
        }
        return when {
            needsYou > 0 -> {
                val need = if (needsYou == 1) "Just one thing needs you." else "$needsYou things need you."
                if (hour < 12) "$hello You slept, I worked. $need" else "$hello $need"
            }
            running > 0 -> "$hello Busy, in a good way. ${if (running == 1) "One job" else "$running jobs"} running."
            else -> "All quiet. I tidied while you were out. Go be a person."
        }
    }
```

- [ ] **Step 4: Run it to verify it passes**

Run: `./gradlew :app:testDebugUnitTest --tests "ng.spectra.app.ui.LinesTest"`
Expected: PASS, 9 tests.

- [ ] **Step 5: Write the failing repository test**

Create `data/HomeRepositoryTest.kt`:

```kotlin
package ng.spectra.app.data

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.take
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.currentTime
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class HomeRepositoryTest {
    private val session = Session("http://100.98.84.88", "spd_" + "a".repeat(64), "Pixel")

    private fun home(needs: Int = 0) = HomeResponse(
        generatedAt = 1L,
        spectra = SpectraSummary(if (needs > 0) "needs" else "idle"),
        today = TodaySummary(needs, 0, 0),
        channels = listOf(ChannelDto("general", "#general", null, "Hello", null, "idle")),
    )

    private fun ok(needs: Int = 0) = ApiResult.Ok(home(needs))
    private fun failed(kind: FailureKind) = ApiResult.Failed(kind, "x")
    private fun repo(gateway: FakeGateway) = HomeRepository(gateway, pollMs = 60_000, retryMs = 5_000, debounceMs = 300)

    @Test
    fun loadsAtOnceAndAgainOnTheTimer() = runTest {
        val gateway = FakeGateway(homeScript = listOf(ok(needs = 1), ok(needs = 0)))
        val seen = mutableListOf<HomeLoad>()
        val job = launch { repo(gateway).observe(session).take(3).toList(seen) }
        advanceUntilIdle()
        job.join()
        assertEquals(HomeLoad.Loading, seen[0])
        assertEquals(1, (seen[1] as HomeLoad.Ready).home.today.needsYou)
        assertEquals(0, (seen[2] as HomeLoad.Ready).home.today.needsYou)
        assertEquals(60_000L, currentTime)
    }

    @Test
    fun anEventRefreshesLongBeforeTheTimer() = runTest {
        val gateway = FakeGateway(homeScript = listOf(ok(needs = 1), ok(needs = 0)))
        val seen = mutableListOf<HomeLoad>()
        val job = launch { repo(gateway).observe(session).take(3).toList(seen) }
        runCurrent()
        gateway.bus.emit(ServerEvent("notice", """{"type":"notice"}"""))
        advanceUntilIdle()
        job.join()
        assertEquals(0, (seen[2] as HomeLoad.Ready).home.today.needsYou)
        assertTrue("took $currentTime ms", currentTime < 1_000)
    }

    @Test
    fun theReadyEventDoesNotTriggerAnotherLoad() = runTest {
        val gateway = FakeGateway(homeScript = listOf(ok()))
        val job = launch { repo(gateway).observe(session).take(2).toList() }
        runCurrent()
        gateway.bus.emit(ServerEvent("ready", """{"type":"ready"}"""))
        advanceTimeBy(1_000)
        runCurrent()
        assertEquals(1, gateway.homeCalls)
        advanceUntilIdle()
        job.join()
    }

    @Test
    fun aFailedRefreshKeepsWhatWasShownAndRetriesSoon() = runTest {
        val gateway = FakeGateway(homeScript = listOf(ok(needs = 1), failed(FailureKind.Unreachable), ok(needs = 0)))
        val seen = mutableListOf<HomeLoad>()
        val job = launch { repo(gateway).observe(session).take(4).toList(seen) }
        advanceUntilIdle()
        job.join()
        val failure = seen[2] as HomeLoad.Failed
        assertEquals(FailureKind.Unreachable, failure.kind)
        assertEquals(1, failure.last?.today?.needsYou)
        assertEquals(0, (seen[3] as HomeLoad.Ready).home.today.needsYou)
        assertEquals(65_000L, currentTime)
    }

    @Test
    fun beingOfflineFromTheStartRetriesAfterFiveSeconds() = runTest {
        val gateway = FakeGateway(homeScript = listOf(failed(FailureKind.Unreachable), ok()))
        val seen = mutableListOf<HomeLoad>()
        val job = launch { repo(gateway).observe(session).take(3).toList(seen) }
        advanceUntilIdle()
        job.join()
        assertEquals(null, (seen[1] as HomeLoad.Failed).last)
        assertTrue(seen[2] is HomeLoad.Ready)
        assertEquals(5_000L, currentTime)
    }

    @Test
    fun aRevokedTokenEndsTheFlowWithSignedOut() = runTest {
        val gateway = FakeGateway(homeScript = listOf(failed(FailureKind.Unauthorized)))
        val seen = repo(gateway).observe(session).toList()
        assertEquals(listOf(HomeLoad.Loading, HomeLoad.SignedOut), seen)
        assertEquals(1, gateway.homeCalls)
    }

    @Test
    fun anEventStreamRefusedAsUnauthorizedChecksAtOnce() = runTest {
        val gateway = FakeGateway(homeScript = listOf(ok(), failed(FailureKind.Unauthorized)))
        gateway.eventsFailure = UnauthorizedException()
        val seen = repo(gateway).observe(session).toList()
        assertEquals(HomeLoad.SignedOut, seen.last())
        assertTrue("took $currentTime ms", currentTime < 60_000)
    }
}
```

- [ ] **Step 6: Run it to verify it fails**

Run: `./gradlew :app:testDebugUnitTest --tests "ng.spectra.app.data.HomeRepositoryTest"`
Expected: FAIL to compile, `Unresolved reference: HomeRepository`.

- [ ] **Step 7: Write the repository**

Create `data/HomeRepository.kt`:

```kotlin
package ng.spectra.app.data

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.channelFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

sealed interface HomeLoad {
    data object Loading : HomeLoad
    data class Ready(val home: HomeResponse) : HomeLoad

    /** The last good answer, if there was one, so the screen can keep showing it. */
    data class Failed(val kind: FailureKind, val last: HomeResponse?) : HomeLoad
    data object SignedOut : HomeLoad
}

/**
 * Keeps Home fresh: loads once, then again when the server says something happened,
 * and on a timer as a backstop. Events that arrive together are folded into one load.
 */
class HomeRepository(
    private val gateway: SpectraGateway,
    private val pollMs: Long = 60_000,
    private val retryMs: Long = 5_000,
    private val debounceMs: Long = 300,
) {
    fun observe(session: Session): Flow<HomeLoad> = channelFlow {
        val wake = Channel<Unit>(Channel.CONFLATED)
        val listener = launch {
            var attempt = 0L
            while (isActive) {
                try {
                    gateway.events(session).collect { event ->
                        attempt = 0
                        if (event.type != "ready") wake.trySend(Unit)
                    }
                } catch (e: CancellationException) {
                    throw e
                } catch (e: UnauthorizedException) {
                    wake.trySend(Unit)
                    return@launch
                } catch (e: Exception) {
                    // A dropped stream is normal on a phone; fall through to the pause and reconnect.
                }
                attempt += 1
                delay(minOf(retryMs * attempt, 60_000L))
            }
        }

        send(HomeLoad.Loading)
        var last: HomeResponse? = null
        while (true) {
            var wait = pollMs
            when (val result = gateway.home(session)) {
                is ApiResult.Ok -> {
                    last = result.value
                    send(HomeLoad.Ready(result.value))
                }
                is ApiResult.Failed -> {
                    if (result.kind == FailureKind.Unauthorized) {
                        send(HomeLoad.SignedOut)
                        listener.cancel()
                        return@channelFlow
                    }
                    send(HomeLoad.Failed(result.kind, last))
                    wait = retryMs
                }
            }
            if (withTimeoutOrNull(wait) { wake.receive() } != null) delay(debounceMs)
        }
    }
}
```

- [ ] **Step 8: Run it to verify it passes**

Run: `./gradlew :app:testDebugUnitTest --tests "ng.spectra.app.data.HomeRepositoryTest"`
Expected: PASS, 7 tests.

- [ ] **Step 9: Write the failing mapper and view model tests**

Create `ui/home/HomeMapperTest.kt`:

```kotlin
package ng.spectra.app.ui.home

import ng.spectra.app.data.BadgeDto
import ng.spectra.app.data.ChannelDto
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.HomeLoad
import ng.spectra.app.data.HomeResponse
import ng.spectra.app.data.LookDto
import ng.spectra.app.data.SpectraSummary
import ng.spectra.app.data.TeammateDto
import ng.spectra.app.data.TodaySummary
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.components.BadgeKind
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class HomeMapperTest {
    private val home = HomeResponse(
        generatedAt = 1L,
        spectra = SpectraSummary("needs"),
        today = TodaySummary(needsYou = 1, running = 2, done = 5),
        channels = listOf(
            ChannelDto("general", "#general", null, "Here is the plan.", BadgeDto("needs", "Needs you"), "needs"),
            ChannelDto("agent:scout", "#scout", TeammateDto("scout", LookDto(0, 3)), "Found four listings", BadgeDto("count", "3"), "done"),
            ChannelDto("agent:tick", "#tick", TeammateDto("tick", LookDto(3, 4)), "Keeps the calendar tidy", null, "mystery"),
        ),
    )

    @Test
    fun aLoadedHomeBecomesTheReadyScreen() {
        val ui = HomeMapper.toUi(HomeLoad.Ready(home), hour = 8) as HomeUi.Ready
        assertEquals("Morning. You slept, I worked. Just one thing needs you.", ui.greeting)
        assertEquals(CharState.Needs, ui.spectra)
        assertEquals(Triple(1, 2, 5), Triple(ui.needsYou, ui.running, ui.done))
        assertEquals(false, ui.offline)
    }

    @Test
    fun channelsKeepTheirTeammateTheirBadgeAndTheirState() {
        val channels = (HomeMapper.toUi(HomeLoad.Ready(home), 8) as HomeUi.Ready).channels
        assertNull(channels[0].teammate)
        assertEquals(BadgeKind.Needs, channels[0].badge?.kind)
        assertEquals(CharState.Needs, channels[0].state)
        assertEquals("scout", channels[1].teammate?.name)
        assertEquals(0, channels[1].teammate?.shape)
        assertEquals(3, channels[1].teammate?.hue)
        assertEquals(BadgeKind.Count, channels[1].badge?.kind)
        assertEquals("3", channels[1].badge?.text)
        assertEquals(CharState.Done, channels[1].state)
        assertEquals("an unknown state reads as idle", CharState.Idle, channels[2].state)
        assertNull(channels[2].badge)
    }

    @Test
    fun aFailedRefreshWithOldDataStillShowsItAndSaysItIsOffline() {
        val ui = HomeMapper.toUi(HomeLoad.Failed(FailureKind.Unreachable, home), 8) as HomeUi.Ready
        assertTrue(ui.offline)
        assertEquals(1, ui.needsYou)
    }

    @Test
    fun aFailureWithNothingToShowIsTheUnreachableScreen() {
        val ui = HomeMapper.toUi(HomeLoad.Failed(FailureKind.Unreachable, null), 8) as HomeUi.Unreachable
        assertTrue(ui.message.contains("cannot reach home"))
    }

    @Test
    fun loadingAndSignedOutBothShowTheLoadingScreen() {
        assertEquals(HomeUi.Loading, HomeMapper.toUi(HomeLoad.Loading, 8))
        assertEquals(HomeUi.Loading, HomeMapper.toUi(HomeLoad.SignedOut, 8))
    }

    @Test
    fun theAsleepStateGivesTheQuietHoursLine() {
        val asleep = home.copy(spectra = SpectraSummary("asleep"), today = TodaySummary(0, 0, 0))
        val ui = HomeMapper.toUi(HomeLoad.Ready(asleep), 23) as HomeUi.Ready
        assertEquals(CharState.Asleep, ui.spectra)
        assertEquals("Shh. I will only wake you if it really matters.", ui.greeting)
    }
}
```

Create `ui/home/HomeViewModelTest.kt`:

```kotlin
package ng.spectra.app.ui.home

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import ng.spectra.app.MainDispatcherRule
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.ChannelDto
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.FakeGateway
import ng.spectra.app.data.HomeRepository
import ng.spectra.app.data.HomeResponse
import ng.spectra.app.data.InMemoryTokenStore
import ng.spectra.app.data.Session
import ng.spectra.app.data.SessionManager
import ng.spectra.app.data.SpectraSummary
import ng.spectra.app.data.TodaySummary
import ng.spectra.app.ui.characters.CharState
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class HomeViewModelTest {
    @get:Rule
    val main = MainDispatcherRule()

    private val session = Session("http://100.98.84.88", "spd_" + "a".repeat(64), "Pixel")
    private val home = HomeResponse(
        1L, SpectraSummary("needs"), TodaySummary(1, 0, 0),
        listOf(ChannelDto("general", "#general", null, "Hello", null, "needs")),
    )

    private fun pairedSessions(store: InMemoryTokenStore = InMemoryTokenStore()) =
        SessionManager(store.also { it.save(session) })

    @Test
    fun showsHomeOnceThereIsASession() = runTest {
        val vm = HomeViewModel(HomeRepository(FakeGateway(homeScript = listOf(ApiResult.Ok(home)))), pairedSessions()) { 8 }
        backgroundScope.launch { vm.ui.collect { } }
        runCurrent()
        val ui = vm.ui.value as HomeUi.Ready
        assertEquals("Morning. You slept, I worked. Just one thing needs you.", ui.greeting)
        assertEquals(CharState.Needs, ui.spectra)
    }

    @Test
    fun aRevokedTokenForgetsTheSessionSoPairingComesBack() = runTest {
        val store = InMemoryTokenStore()
        val sessions = pairedSessions(store)
        val gateway = FakeGateway(homeScript = listOf(ApiResult.Failed(FailureKind.Unauthorized, "no")))
        val vm = HomeViewModel(HomeRepository(gateway), sessions) { 8 }
        backgroundScope.launch { vm.ui.collect { } }
        runCurrent()
        assertNull(sessions.session.value)
        assertNull(store.load())
    }

    @Test
    fun retryLoadsAgainAfterAFailure() = runTest {
        val gateway = FakeGateway(homeScript = listOf(ApiResult.Failed(FailureKind.Unreachable, "x"), ApiResult.Ok(home)))
        val vm = HomeViewModel(HomeRepository(gateway), pairedSessions()) { 8 }
        backgroundScope.launch { vm.ui.collect { } }
        runCurrent()
        assertTrue(vm.ui.value is HomeUi.Unreachable)
        vm.retry()
        runCurrent()
        assertTrue(vm.ui.value is HomeUi.Ready)
    }
}
```

- [ ] **Step 10: Run them to verify they fail**

Run: `./gradlew :app:testDebugUnitTest --tests "ng.spectra.app.ui.home.*"`
Expected: FAIL to compile, `Unresolved reference: HomeMapper`.

- [ ] **Step 11: Write the mapper and the view model**

Create `ui/home/HomeUi.kt`:

```kotlin
package ng.spectra.app.ui.home

import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.components.ChannelRowModel

sealed interface HomeUi {
    data object Loading : HomeUi

    data class Ready(
        val greeting: String,
        val spectra: CharState,
        val needsYou: Int,
        val running: Int,
        val done: Int,
        val channels: List<ChannelRowModel>,
        /** True when the last refresh failed and the numbers shown are from earlier. */
        val offline: Boolean,
    ) : HomeUi

    data class Unreachable(val message: String) : HomeUi
}
```

Create `ui/home/HomeMapper.kt`:

```kotlin
package ng.spectra.app.ui.home

import ng.spectra.app.data.ChannelDto
import ng.spectra.app.data.HomeLoad
import ng.spectra.app.data.HomeResponse
import ng.spectra.app.ui.Lines
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.components.BadgeKind
import ng.spectra.app.ui.components.BadgeModel
import ng.spectra.app.ui.components.ChannelRowModel
import ng.spectra.app.ui.components.TeammateModel

object HomeMapper {
    fun toUi(load: HomeLoad, hour: Int): HomeUi = when (load) {
        HomeLoad.Loading, HomeLoad.SignedOut -> HomeUi.Loading
        is HomeLoad.Ready -> ready(load.home, hour, offline = false)
        is HomeLoad.Failed -> load.last?.let { ready(it, hour, offline = true) } ?: HomeUi.Unreachable(Lines.unreachable(load.kind))
    }

    private fun ready(home: HomeResponse, hour: Int, offline: Boolean) = HomeUi.Ready(
        greeting = Lines.greeting(home.today.needsYou, home.today.running, hour, asleep = home.spectra.state == "asleep"),
        spectra = CharState.fromServer(home.spectra.state),
        needsYou = home.today.needsYou,
        running = home.today.running,
        done = home.today.done,
        channels = home.channels.map(::channel),
        offline = offline,
    )

    private fun channel(dto: ChannelDto) = ChannelRowModel(
        id = dto.id,
        name = dto.name,
        preview = dto.preview,
        teammate = dto.agent?.let { TeammateModel(it.name, it.look.shape, it.look.hue) },
        state = CharState.fromServer(dto.state),
        badge = dto.badge?.let { BadgeModel(if (it.kind == "needs") BadgeKind.Needs else BadgeKind.Count, it.text) },
    )
}
```

Create `ui/home/HomeViewModel.kt`:

```kotlin
package ng.spectra.app.ui.home

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.onEach
import kotlinx.coroutines.flow.stateIn
import ng.spectra.app.data.HomeLoad
import ng.spectra.app.data.HomeRepository
import ng.spectra.app.data.SessionManager

@OptIn(ExperimentalCoroutinesApi::class)
class HomeViewModel(
    private val repository: HomeRepository,
    private val sessions: SessionManager,
    private val hour: () -> Int,
) : ViewModel() {
    private val attempt = MutableStateFlow(0)

    val ui: StateFlow<HomeUi> = sessions.session
        .filterNotNull()
        .flatMapLatest { session -> attempt.flatMapLatest { repository.observe(session) } }
        .onEach { if (it is HomeLoad.SignedOut) sessions.clear() }
        .map { HomeMapper.toUi(it, hour()) }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), HomeUi.Loading)

    /** The "Try again" button: start the whole observation over. */
    fun retry() {
        attempt.value += 1
    }
}
```

- [ ] **Step 12: Run all Task 8 tests to verify they pass**

Run: `./gradlew :app:testDebugUnitTest --tests "ng.spectra.app.ui.*" --tests "ng.spectra.app.data.*"`
Expected: PASS.

- [ ] **Step 13: Commit**

```bash
git add android/app/src
git commit -m "feat(android): Home state that follows the server's events, with her greeting" -m "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

## Task 9: The Home screen and the app around it

**Files:**
- Create (main): `ui/home/HomeScreen.kt`, `ui/AppRoot.kt`, `AppGraph.kt`
- Modify (main): `SpectraApp.kt`, `MainActivity.kt` (replace the Task 2 placeholders)
- Test: `ui/home/HomeScreenshotTest.kt`, `ui/AppRootTest.kt`

**Interfaces:**
- Consumes: everything from Tasks 3 to 8.
- Produces: `@Composable fun HomeScreen(ui: HomeUi, onRetry: () -> Unit, modifier: Modifier = Modifier)`; `@Composable fun AppRoot(sessions: SessionManager, pairFactory: ViewModelProvider.Factory, homeFactory: ViewModelProvider.Factory)`; `class AppGraph(context: Context)` with `sessions`, `pairFactory`, `homeFactory`; `SpectraApp.graph`.

- [ ] **Step 1: Write the failing screenshot and navigation tests**

Create `ui/home/HomeScreenshotTest.kt`:

```kotlin
package ng.spectra.app.ui.home

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import com.github.takahirom.roborazzi.captureRoboImage
import ng.spectra.app.ui.ShotSettings
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.characters.LocalCharacterClock
import ng.spectra.app.ui.components.BadgeKind
import ng.spectra.app.ui.components.BadgeModel
import ng.spectra.app.ui.components.ChannelRowModel
import ng.spectra.app.ui.components.TeammateModel
import ng.spectra.app.ui.theme.SpectraTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w360dp-h780dp-xxhdpi")
class HomeScreenshotTest {
    @get:Rule
    val compose = createComposeRule()

    private val ready = HomeUi.Ready(
        greeting = "Morning. You slept, I worked. Just one thing needs you.",
        spectra = CharState.Needs,
        needsYou = 1,
        running = 2,
        done = 5,
        channels = listOf(
            ChannelRowModel("agent:postie", "#inbox", "3 replies drafted", TeammateModel("postie", 2, 2), CharState.Done, BadgeModel(BadgeKind.Count, "3")),
            ChannelRowModel("agent:scout", "#jobs", "Reading 12 new listings", TeammateModel("scout", 0, 3), CharState.Working, null),
            ChannelRowModel("agent:hands", "#errands", "Basket is ready", TeammateModel("hands", 4, 0), CharState.Needs, BadgeModel(BadgeKind.Needs, "Your tap")),
        ),
        offline = false,
    )

    private fun show(dark: Boolean, ui: HomeUi, onRetry: () -> Unit = {}) {
        compose.setContent {
            CompositionLocalProvider(LocalCharacterClock provides 640f) {
                SpectraTheme(dark = dark, bundledFonts = ShotSettings.BUNDLED_FONTS) { HomeScreen(ui, onRetry) }
            }
        }
    }

    @Test
    fun readyLight() {
        show(false, ready)
        compose.onRoot().captureRoboImage("build/shots/home-ready-light.png")
    }

    @Test
    fun readyDark() {
        show(true, ready)
        compose.onRoot().captureRoboImage("build/shots/home-ready-dark.png")
    }

    @Test
    fun offlineWithOldNumbersDark() {
        show(true, ready.copy(offline = true, spectra = CharState.Idle, needsYou = 0))
        compose.onRoot().captureRoboImage("build/shots/home-offline-dark.png")
    }

    @Test
    fun unreachableLight() {
        show(false, HomeUi.Unreachable("I cannot reach home. I will keep trying and tell you when I do."))
        compose.onRoot().captureRoboImage("build/shots/home-unreachable-light.png")
    }

    @Test
    fun loadingDark() {
        show(true, HomeUi.Loading)
        compose.onRoot().captureRoboImage("build/shots/home-loading-dark.png")
    }

    @Test
    fun theTryAgainButtonRetries() {
        var retries = 0
        show(false, HomeUi.Unreachable("I cannot reach home.")) { retries += 1 }
        compose.onNodeWithText("Try again").performClick()
        assertEquals(1, retries)
    }
}
```

Create `ui/AppRootTest.kt`:

```kotlin
package ng.spectra.app.ui

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import ng.spectra.app.data.ApiResult
import ng.spectra.app.data.BadgeDto
import ng.spectra.app.data.ChannelDto
import ng.spectra.app.data.FailureKind
import ng.spectra.app.data.FakeGateway
import ng.spectra.app.data.HomeRepository
import ng.spectra.app.data.HomeResponse
import ng.spectra.app.data.InMemoryTokenStore
import ng.spectra.app.data.Session
import ng.spectra.app.data.SessionManager
import ng.spectra.app.data.SpectraSummary
import ng.spectra.app.data.TodaySummary
import ng.spectra.app.ui.characters.LocalCharacterClock
import ng.spectra.app.ui.home.HomeViewModel
import ng.spectra.app.ui.pair.PairViewModel
import ng.spectra.app.ui.theme.SpectraTheme
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w360dp-h780dp-xxhdpi")
class AppRootTest {
    @get:Rule
    val compose = createComposeRule()

    private val session = Session("http://100.98.84.88", "spd_" + "a".repeat(64), "Pixel")
    private val home = HomeResponse(
        1L, SpectraSummary("needs"), TodaySummary(1, 0, 0),
        listOf(ChannelDto("general", "#general", null, "Say hello whenever you like.", BadgeDto("needs", "Needs you"), "needs")),
    )

    private fun start(sessions: SessionManager, gateway: FakeGateway) {
        val pairFactory: ViewModelProvider.Factory = viewModelFactory { initializer { PairViewModel(gateway, sessions, "Test phone") } }
        val homeFactory: ViewModelProvider.Factory = viewModelFactory { initializer { HomeViewModel(HomeRepository(gateway), sessions) { 8 } } }
        compose.setContent {
            CompositionLocalProvider(LocalCharacterClock provides 640f) {
                SpectraTheme(dark = false, bundledFonts = ShotSettings.BUNDLED_FONTS) { AppRoot(sessions, pairFactory, homeFactory) }
            }
        }
    }

    @Test
    fun anUnpairedPhoneStartsOnThePairScreen() {
        start(SessionManager(InMemoryTokenStore()), FakeGateway())
        compose.onNodeWithText("Pair with Spectra").assertIsDisplayed()
    }

    @Test
    fun aPairedPhoneStartsOnHomeWithHerGreeting() {
        start(SessionManager(InMemoryTokenStore().also { it.save(session) }), FakeGateway(homeScript = listOf(ApiResult.Ok(home))))
        compose.waitForIdle()
        compose.onNodeWithText("Morning. You slept, I worked. Just one thing needs you.").assertIsDisplayed()
        compose.onNodeWithText("#general").assertIsDisplayed()
    }

    @Test
    fun theOtherTabsSayTheyAreComing() {
        start(SessionManager(InMemoryTokenStore().also { it.save(session) }), FakeGateway(homeScript = listOf(ApiResult.Ok(home))))
        compose.waitForIdle()
        compose.onNodeWithText("Team").performClick()
        compose.onNodeWithText("The team room is still being painted.").assertIsDisplayed()
        compose.onNodeWithText("Chat").performClick()
        compose.onNodeWithText("Chat opens in the next update.").assertIsDisplayed()
        compose.onNodeWithText("Home").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("#general").assertIsDisplayed()
    }

    @Test
    fun aRevokedTokenSendsHimBackToPairing() {
        val store = InMemoryTokenStore().also { it.save(session) }
        val sessions = SessionManager(store)
        start(sessions, FakeGateway(homeScript = listOf(ApiResult.Failed(FailureKind.Unauthorized, "no"))))
        compose.waitForIdle()
        assertNull(sessions.session.value)
        compose.onNodeWithText("Pair with Spectra").assertIsDisplayed()
    }
}
```

- [ ] **Step 2: Run them to verify they fail**

Run: `./gradlew :app:testDebugUnitTest --tests "ng.spectra.app.ui.home.HomeScreenshotTest" --tests "ng.spectra.app.ui.AppRootTest"`
Expected: FAIL to compile, `Unresolved reference: HomeScreen`.

- [ ] **Step 3: Write the Home screen**

Create `ui/home/HomeScreen.kt`:

```kotlin
package ng.spectra.app.ui.home

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.characters.Spectre
import ng.spectra.app.ui.components.ChannelRow
import ng.spectra.app.ui.components.EmptyState
import ng.spectra.app.ui.components.SText
import ng.spectra.app.ui.components.SpectraButton
import ng.spectra.app.ui.components.SpectrumBar
import ng.spectra.app.ui.components.TodayStrip
import ng.spectra.app.ui.components.spectraCard
import ng.spectra.app.ui.theme.Space
import ng.spectra.app.ui.theme.Spectra

@Composable
fun HomeScreen(ui: HomeUi, onRetry: () -> Unit, modifier: Modifier = Modifier) {
    val c = Spectra.colors
    Box(modifier.fillMaxSize().background(c.ground)) {
        when (ui) {
            HomeUi.Loading -> Column(
                Modifier.fillMaxSize(),
                verticalArrangement = Arrangement.Center,
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Spectre(CharState.Thinking, 96.dp)
                SText("Waking up", Modifier.padding(top = 12.dp), color = c.inkSoft)
            }
            is HomeUi.Unreachable -> EmptyState(
                title = "No signal",
                body = ui.message,
                modifier = Modifier.align(Alignment.Center),
                state = CharState.Oops,
            ) { SpectraButton("Try again", onRetry) }
            is HomeUi.Ready -> ReadyContent(ui)
        }
        SpectrumBar(Modifier.align(Alignment.TopCenter))
    }
}

@Composable
private fun ReadyContent(ui: HomeUi.Ready) {
    LazyColumn(
        Modifier.fillMaxSize().statusBarsPadding(),
        contentPadding = PaddingValues(start = Space.gutter, end = Space.gutter, top = 24.dp, bottom = 24.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        item { Hero(ui) }
        item { TodayStrip(ui.needsYou, ui.running, ui.done) }
        item { SText("CHANNELS", Modifier.padding(start = 4.dp, top = 4.dp), style = Spectra.type.label, color = Spectra.colors.inkSoft) }
        items(ui.channels, key = { it.id }) { ChannelRow(it) }
        if (ui.offline) item { OfflineNote() }
    }
}

/** On Home her big self is the avatar, so the corner avatar the other screens carry is left out here. */
@Composable
private fun Hero(ui: HomeUi.Ready) {
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.Bottom) {
        Spectre(ui.spectra, 92.dp)
        Column(
            Modifier
                .weight(1f)
                .spectraCard(RoundedCornerShape(topStart = 20.dp, topEnd = 20.dp, bottomEnd = 20.dp, bottomStart = 6.dp))
                .padding(horizontal = 12.dp, vertical = 10.dp),
            verticalArrangement = Arrangement.spacedBy(3.dp),
        ) {
            SText("SPECTRA", style = Spectra.type.label, color = Spectra.colors.inkSoft)
            SText(ui.greeting, style = Spectra.type.bodySmall)
        }
    }
}

@Composable
private fun OfflineNote() {
    Row(
        Modifier.fillMaxWidth().spectraCard(Spectra.shapes.medium).padding(12.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Spectre(CharState.Oops, 32.dp)
        SText("I cannot reach home. These numbers are from earlier. I will keep trying.", Modifier.weight(1f), style = Spectra.type.bodySmall)
    }
}
```

- [ ] **Step 4: Write the app shell**

Create `ui/AppRoot.kt`:

```kotlin
package ng.spectra.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import ng.spectra.app.data.SessionManager
import ng.spectra.app.ui.characters.CharState
import ng.spectra.app.ui.components.BottomNav
import ng.spectra.app.ui.components.EmptyState
import ng.spectra.app.ui.components.Tab
import ng.spectra.app.ui.components.TopBar
import ng.spectra.app.ui.home.HomeScreen
import ng.spectra.app.ui.home.HomeViewModel
import ng.spectra.app.ui.pair.PairScreen
import ng.spectra.app.ui.pair.PairViewModel
import ng.spectra.app.ui.theme.Spectra

/** Pair until there is a session, then the three tabs. Removing the session (a revoked token) lands back on Pair. */
@Composable
fun AppRoot(sessions: SessionManager, pairFactory: ViewModelProvider.Factory, homeFactory: ViewModelProvider.Factory) {
    val session by sessions.session.collectAsStateWithLifecycle()
    Box(Modifier.fillMaxSize().background(Spectra.colors.ground)) {
        if (session == null) {
            val vm: PairViewModel = viewModel(factory = pairFactory)
            val state by vm.state.collectAsStateWithLifecycle()
            PairScreen(state, vm::onAddress, vm::onCode, vm::submit)
        } else {
            MainShell(homeFactory)
        }
    }
}

@Composable
private fun MainShell(homeFactory: ViewModelProvider.Factory) {
    var tab by rememberSaveable { mutableStateOf(Tab.Home) }
    Column(Modifier.fillMaxSize()) {
        Box(Modifier.weight(1f).fillMaxWidth()) {
            when (tab) {
                Tab.Home -> {
                    val vm: HomeViewModel = viewModel(factory = homeFactory)
                    val ui by vm.ui.collectAsStateWithLifecycle()
                    HomeScreen(ui, onRetry = vm::retry)
                }
                Tab.Team -> ComingSoon("Team", "The team room is still being painted.")
                Tab.Chat -> ComingSoon("Chat", "Chat opens in the next update.")
            }
        }
        BottomNav(tab, onSelect = { tab = it })
    }
}

@Composable
private fun ComingSoon(title: String, body: String) {
    Column(Modifier.fillMaxSize().statusBarsPadding()) {
        TopBar(title, CharState.Asleep, onAvatar = {})
        EmptyState("Not yet", body)
    }
}
```

Create `AppGraph.kt`:

```kotlin
package ng.spectra.app

import android.content.Context
import android.os.Build
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import ng.spectra.app.data.EncryptedTokenStore
import ng.spectra.app.data.HomeRepository
import ng.spectra.app.data.SessionManager
import ng.spectra.app.data.SpectraApi
import ng.spectra.app.data.SpectraGateway
import ng.spectra.app.data.TokenStore
import ng.spectra.app.ui.home.HomeViewModel
import ng.spectra.app.ui.pair.PairViewModel
import okhttp3.OkHttpClient
import java.util.Calendar
import java.util.concurrent.TimeUnit

/** Hand-wired dependencies; the app is small enough not to need a framework. */
class AppGraph(context: Context) {
    private val store: TokenStore = EncryptedTokenStore(context)
    val sessions = SessionManager(store)

    private val http = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .build()
    private val gateway: SpectraGateway = SpectraApi(http)
    private val homeRepository = HomeRepository(gateway)

    val pairFactory: ViewModelProvider.Factory = viewModelFactory {
        initializer { PairViewModel(gateway, sessions, Build.MODEL?.takeIf { it.isNotBlank() } ?: "Android phone") }
    }
    val homeFactory: ViewModelProvider.Factory = viewModelFactory {
        initializer { HomeViewModel(homeRepository, sessions) { Calendar.getInstance().get(Calendar.HOUR_OF_DAY) } }
    }
}
```

Replace `SpectraApp.kt`:

```kotlin
package ng.spectra.app

import android.app.Application

class SpectraApp : Application() {
    lateinit var graph: AppGraph
        private set

    override fun onCreate() {
        super.onCreate()
        graph = AppGraph(this)
    }
}
```

Replace `MainActivity.kt`:

```kotlin
package ng.spectra.app

import android.os.Bundle
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import ng.spectra.app.ui.AppRoot
import ng.spectra.app.ui.theme.SpectraTheme

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val graph = (application as SpectraApp).graph
        setContent {
            SpectraTheme(reduceMotion = animationsAreOff()) {
                AppRoot(graph.sessions, graph.pairFactory, graph.homeFactory)
            }
        }
    }

    /** The system "remove animations" setting. Every animation in the app follows it. */
    private fun animationsAreOff() =
        Settings.Global.getFloat(contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f
}
```

Robolectric starts the `Application` named in the manifest for every test. `SpectraApp` now builds an `AppGraph`, whose encrypted store needs the Android keystore that the JVM does not have, so every Robolectric test would fail with `KeyStoreException`. Tell the tests to use a plain `Application`. Replace `android/app/src/test/resources/robolectric.properties` with:

```properties
sdk=34
application=android.app.Application
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `./gradlew :app:testDebugUnitTest --tests "ng.spectra.app.ui.home.HomeScreenshotTest" --tests "ng.spectra.app.ui.AppRootTest"`
Expected: PASS, 10 tests. If an `AppRootTest` hangs waiting for idle, the cause is an infinite animation or coroutine; the tests already fix the character clock, so look at `HomeRepository`'s loop and confirm it only waits on `withTimeoutOrNull` (a delayed task, which the Robolectric main looper does not wait for).

- [ ] **Step 6: Record the Home screenshots and compare them with the board**

Run: `./gradlew :app:recordRoborazziDebug --tests "ng.spectra.app.ui.home.HomeScreenshotTest"`
Open `android/app/build/shots/home-ready-light.png` and `home-ready-dark.png` next to the approved board (direction A, Home screen). Check, item by item: spectrum bar at the top; the spectre with a coral halo and "!" badge, her speech bubble beside it; a wide coral "Needs you" tile with a count, two plain tiles; the three channel rows, with the errands row carrying a coral "Your tap" pill; nothing clipped; dark mode is not simply inverted (the surfaces are lighter than the ground). Also open `home-offline-dark.png` (note under the channels), `home-unreachable-light.png` (stuck spectre, "No signal", a violet Try again button) and `home-loading-dark.png`. Fix whatever differs from the board in `HomeScreen.kt` or the component, then record again.

- [ ] **Step 7: Build the debug APK**

Run: `./gradlew :app:assembleDebug`
Expected: `BUILD SUCCESSFUL`; the file is `android/app/build/outputs/apk/debug/app-debug.apk`.

- [ ] **Step 8: Commit**

```bash
git add android/app/src
git commit -m "feat(android): the Home screen, the app shell and the wiring" -m "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

## Task 10: Hand-over: README, spec notes, and the checks only a phone can do

**Files:**
- Create: `android/README.md`
- Modify: `docs/superpowers/specs/2026-12-02-spectra-app-design-system.md` (section 6.3 and a platform line)

**Interfaces:**
- Consumes: the finished app.
- Produces: instructions the owner can follow, and a checklist whose results go into `docs/audit/NEEDS-OWNER.md`.

- [ ] **Step 1: Write the README**

Create `android/README.md`:

````markdown
# Spectra for Android

A personal app for one owner, installed by hand. It pairs with the Spectra server and shows Home: Spectra, the Today strip, and channels. Design: `docs/superpowers/specs/2026-12-02-spectra-app-design-system.md`.

## Build and test

Needs JDK 17 and the Android SDK (`ANDROID_HOME`). Always use the wrapper; the Gradle installed on this machine is too new for the Android plugin.

```bash
cd android
./gradlew :app:testDebugUnitTest      # JVM tests and screenshot tests, no phone needed
./gradlew :app:recordRoborazziDebug   # writes screenshots to app/build/shots/
./gradlew :app:assembleDebug          # app/build/outputs/apk/debug/app-debug.apk
```

## Install on a phone

1. On the phone, install Tailscale and sign in to the same tailnet as the server. The server is `spectra` at `100.98.84.88`.
2. Copy `app-debug.apk` to the phone (cable, or `adb install -r app-debug.apk` with USB debugging on) and open it. Android will ask to allow installs from that source.
3. In your chat with Spectra on Telegram or WhatsApp, send `/pair`. She replies with a code like `K7QF-93MZ` that works once and expires in ten minutes.
4. Open the app, type the server address (`100.98.84.88`) and the code, and tap Pair.
5. `/devices` lists paired phones and `/unpair <number>` removes one.

## What the server needs

Nothing beyond what is deployed: `POST /api/pair`, `GET /api/app/home`, `GET /api/events`. The dashboard on the server currently runs with `SPECTRA_WEB_NO_AUTH=true`, so the device token is accepted but not yet required; anyone on the tailnet can read the API. See `docs/superpowers/plans/2026-12-02-spectra-app-roadmap.md`.

## What has been checked, and how

| Area | Status |
| --- | --- |
| Colour contrast, address rules, API client, live events, Home state, greeting lines, pairing logic, navigation | VERIFIED by JVM tests |
| Every screen and character state, light and dark | VERIFIED by rendering to PNG with Robolectric; looked at by hand against the design board |
| Fonts, haptic tick, reduced motion, encrypted token storage, live events over the real tailnet, the look on a real screen | CODE-ONLY until the owner runs the checklist below |

## Checklist for the first run on the phone

Tick each and report anything that differs.

- [ ] Installs and opens without a crash; the status bar is transparent and its icons are readable in both light and dark.
- [ ] The Pair screen shows the three fonts correctly (a chunky grotesque heading, a clean body face, a monospace label above each field).
- [ ] A wrong code shows the server's message beside the stuck spectre; a right code lands on Home.
- [ ] Close the app completely and open it again: it goes straight to Home (the session survived).
- [ ] Home shows the real numbers. Ask Spectra something that creates a goal, and the Running count changes within a few seconds without reopening the app (live events).
- [ ] Switch the phone between light and dark: the app follows, and neither looks like an inversion of the other.
- [ ] Turn on "Remove animations" in the phone's accessibility settings, reopen the app: nothing floats, bounces or glows.
- [ ] Tap the Pair or Try again button: you feel a light tick and the button visibly sinks onto its lip.
- [ ] Send `/unpair` for this phone in chat; within a minute the app returns to the Pair screen.
- [ ] Turn off Tailscale on the phone: Home shows the offline note and keeps its old numbers, and recovers when Tailscale is back on.
````

- [ ] **Step 2: Amend the spec**

In `docs/superpowers/specs/2026-12-02-spectra-app-design-system.md`, at the end of section "6.3 The avatar on every screen", add this paragraph:

```markdown
On Home her large self in the hero is the avatar, so the corner avatar is left out there. Every other screen carries it.
```

And directly under the title block at the top of the file (after the "Reference board" line), add:

```markdown
Platform: native Android, Kotlin and Jetpack Compose, `minSdk` 26, `targetSdk` 34. Plain HTTP is accepted only on the owner's own network (private ranges, Tailscale 100.64.0.0/10, `.ts.net` and `.local` names); anything else must be HTTPS.
```

- [ ] **Step 3: Run everything once**

Run (repository root): `node --test tests/appHome.test.js tests/appHomeContract.test.js tests/devices.test.js`
Expected: PASS.

Run (from `android/`): `./gradlew :app:testDebugUnitTest :app:assembleDebug`
Expected: `BUILD SUCCESSFUL`, every test passing.

- [ ] **Step 4: Commit**

```bash
git add android/README.md docs/superpowers/specs/2026-12-02-spectra-app-design-system.md
git commit -m "docs(android): how to build, install, pair and check the app on a phone" -m "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

- [ ] **Step 5: Hand the checklist to the owner**

Tell him the APK path, that the phone must be on the tailnet first, and that the last four rows of the status table in `android/README.md` stay CODE-ONLY until he ticks the checklist. Append his results to `docs/audit/NEEDS-OWNER.md` under a new heading "Phone app, first run".
