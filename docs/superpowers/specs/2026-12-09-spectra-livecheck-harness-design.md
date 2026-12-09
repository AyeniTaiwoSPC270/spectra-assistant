# Spectra livecheck harness: design

Date: 2026-12-09. Sub-project 1 of 8 (see "Context"). Status: draft for owner review.

## Context

The owner's goal is a fully autonomous, proactive Spectra: reliable tools, multi-hour tasks, file conversion, design taste, a study buddy, alarms, and phone and computer control. That is eight independent pieces, each needing its own spec, plan and build. They were decomposed as:

1. **Tool and feature test harness (this spec)**
2. Multi-hour tasks
3. File conversion
4. Alarms and phone/computer control
5. Study buddy
6. Design and taste
7. App polish and Jarvis feel
8. Proactive autonomy

This one comes first because "make sure all tools and features work" cannot be answered without a pass/fail list, and the failures it finds set the order of the other seven.

## What already exists (do not rebuild)

- `tests/fixtures/allTools.js` builds every tool module with injected fakes (`buildAllTools`, `BASE_ENV`, `ALL_KEYS`).
- `tests/toolSurface.test.js`: unique names, provider-valid schemas, key gating, bad-argument handling for every tool.
- `tests/toolFaults.test.js`: every tool against HTTP 500, 404, empty body, timeout, oversized answer, with fetch faked.
- `docs/audit/tool-matrix.md`: 147 tools (116 with no keys). 11 VERIFIED, 47 FIXED, 69 VERIFIED-EXISTING, **20 CODE-ONLY**, 0 known broken.
- `docs/audit/NEEDS-OWNER.md`: checks that need a real WhatsApp, Telegram or phone session. None run.
- `android/README.md`: a phone checklist, never run on the real phone.
- `classifyTool()` in `lib/spectra/autonomy.js` gives every tool a safety class.

The gap is **real calls to real services**. Everything above runs against fakes, so it cannot show that a live search, route lookup or file delivery works today.

## Decisions already made with the owner

- Approach A: a standalone tiered script, not a `LIVE=1` mode in `node --test` (the suite already nears the 10-minute command limit and live flakiness would blur it).
- Live and read-only by default. Anything that writes, sends or spends is an explicit opt-in.
- Never in any tier: payments or card data, messaging anyone but the owner, loosening Control ceilings (shell, push, logged-in browser and self-change stay at Ask). This follows "Spectra never pays" and the Control screen rules.

## Goals

- For every tool the runtime registers, a recorded result of PASS, FAIL, SKIPPED (with reason) or UNPROBED.
- The 20 CODE-ONLY tools get a real run or a stated reason they cannot.
- A repeatable command whose report can be diffed run to run.
- Safe to run against the live server: no unrequested spend, no messages to other people, no leftover data.

## Non-goals

- Fixing what it finds. Failures go in the report; fixes are separate, triaged work.
- Testing model quality or tool choice. A small end-to-end chat slice is tier 1b and optional.
- Replacing the 1,000-test suite.
- Android UI testing beyond the guided manual tier.

## Design

### Entry point

`scripts/livecheck.js`, run as `node scripts/livecheck.js [--tier 1|2|3] [--only name,name] [--writes] [--chat]`. Default is tier 1. It loads `config.env` the way `index.js` does, so on the VM it uses the real keys. It never prints a key, a message body or a message preview; counts, ids, names and timings only.

### Registry source

It builds the same module set as `tests/fixtures/allTools.js`, but with the real environment and real `fetch`, and reads the tool list from `definitions()`. A tool added later therefore appears in the report without editing the harness. MCP tools are discovered at runtime and reported as a separate group (read tools probed, write tools SKIPPED because they wait for approval by design).

To avoid two copies of the module wiring, the shared builder moves out of `tests/fixtures/allTools.js` into `lib/spectra/toolRegistry.js`, taking `{ env, fetch, transport, workspace }`. The test fixture then calls it with its fakes. This is the one refactor the harness needs; the existing tests must pass unchanged.

### Probes

`scripts/livecheck/probes.js` holds one entry per tool:

```js
{ tool: "get_weather", tier: 1, args: { place: "Lagos" },
  expect: (r) => r.ok && /°|degrees|temperature/i.test(r.text), needs: [] }
```

- `tier`: 1 read-only live, 2 opt-in writes, 3 guided manual.
- `needs`: env keys. If one is absent the tool is SKIPPED with the key name, not FAILED.
- `expect`: a shape check on the real result (ok flag, non-empty, a known field). It must be loose enough not to break on content that changes (a price, a headline).
- `cleanup` (tier 2): undoes what the probe made.
- A registered tool with no probe is **UNPROBED**, and the run exits non-zero. A probe naming a tool that no longer exists is **STALE**, also a failure. This is how the list stays complete.

### Tiers

**Tier 1, read-only live (default).** Search, fetch, weather, route, place, currency, crypto and stock quotes, Wikipedia, arXiv, define, news, repo and package lookups, memory, goal, routine and settings reads, usage status. No state changes. Spend is limited to search and API quota calls; the report counts calls per provider.

**Tier 1b, `--chat`.** About ten fixed prompts sent through the real app chat API on a throwaway channel, checking that the right tool is called and a reply comes back. Opt-in because each prompt costs a model call. Prints the model-call count before starting.

**Tier 2, `--writes`.** Tools that change state run inside a temp workspace and test rows: `write_document`, `revise_document`, `make_pdf`, `generate_image` (one call), `add_reminder` then `cancel_reminder`, `add_goal` then `drop_goal`, `remember` then `forget_memory`, shell and git against a scratch repo. Each probe has a `cleanup`; the run ends by checking nothing is left behind and reports leaks as failures. Anything that delivers to a chat goes only to the owner's own chat and only after a printed confirmation naming each delivery. Tools that message other people, post, block, delete messages, push, browse with a login, or take over the desktop are **never run**; they appear as SKIPPED (never-auto) with their safety class.

**Tier 3, guided manual.** Reads `NEEDS-OWNER.md` and the phone checklist in `android/README.md` as data, shows one step at a time with its expected result, and records pass, fail or skip with an optional note. This is the only way to cover WhatsApp delivery, airplane-mode delivery, the stop words and the phone features that need a person.

### Safety rules (enforced in code, not by convention)

- Tier 2 is refused unless `--writes` is given, and refuses to run if the target database is the live one without `--live-ok`. By default tier 2 uses a copy.
- A denylist built from `classifyTool()` and `NEVER_AUTO` blocks send, external-write, push, browser-login and desktop classes in every tier.
- Per-run ceilings: maximum calls per provider, maximum image generations (1), maximum model calls for `--chat` (default 12), and a per-tool timeout of 30 s.
- The harness never calls a payment path and never reads or prints card data.
- Output redaction: any value matching a configured key is replaced before printing.

### Report

Terminal table plus `docs/audit/livecheck-<date>.md` and a machine-readable `.json` beside it. Columns: tool, module, tier, status, ms, note (failure reason or skip reason). Totals at the top: PASS, FAIL, SKIPPED, UNPROBED, STALE, and calls per provider. A second run compares with the last JSON and lists what changed.

Exit code is non-zero on any FAIL, UNPROBED or STALE. SKIPPED does not fail the run but is listed so missing keys are visible.

### Testing the harness itself

The harness has its own `node --test` file, `tests/livecheck.test.js`, using fakes: a probe that passes, fails, throws and times out; a missing key becomes SKIPPED; an unprobed tool fails the run; a stale probe fails the run; a denylisted tool is never invoked even when it has a probe; redaction removes a key from output; tier 2 refuses to start without the flag. These run in the normal suite and need no network.

## Done criteria

1. Every tool in the all-keys registry has a probe or an explicit never-run entry with a reason. Zero UNPROBED, zero STALE.
2. Tier 1 runs on the VM with real keys: each tool is PASS, or FAIL with a written cause, or SKIPPED for a named missing key.
3. Tier 2 runs clean on a database copy with nothing left behind.
4. The 20 CODE-ONLY tools each have a real result recorded.
5. Tier 3 has been walked through once with the owner, and the results are in the report.
6. The shared registry refactor leaves the full existing suite passing.
7. The first report is committed and lists every failure for triage.

## Risks and open points

- Live results drift (prices, headlines, API changes). Probes assert shape, not content, and a failure is read as "check this", not proof of a bug.
- Some keys may be missing or exhausted on the VM, which turns many tools SKIPPED. The report makes that visible rather than hiding it.
- Free-tier quotas (search, football, stocks) could be spent by repeated runs. Per-provider call counts and ceilings mitigate this.
- Running on the VM versus this PC: the keys live on the VM, so tier 1 and 2 are run there over SSH using the existing deploy conventions (script file, not inline). Deploying the harness to the VM needs the owner's go-ahead, as with any deploy.
- The refactor of the shared registry touches test infrastructure; it is the first plan step and is gated by the unchanged suite passing.
