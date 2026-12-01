# Baseline — 2026-12-01

Branch `audit/2026-12-01`, cut from `main` at `c8771e9`. Windows 11, Node v24.15.0, yarn 1.22.22 through corepack (yarn is not on PATH on this machine).

| step | command | result |
|---|---|---|
| install | `corepack yarn@1.22.22 install --frozen-lockfile` | OK. The 3 patches in `patches/` applied (baileys rc14, libsignal 6.0.0, link-preview-js 4.0.4). Warning: both `package-lock.json` and `yarn.lock` exist. |
| lint | `yarn eslint .` | **FAIL, 573 errors.** 528 come from built bundles in `web/dist/assets/*.js` (eslint does not ignore `web/dist`), 36 from the untracked `unslop/`, and **9 from tracked source**: `lib/store.js` (2), `plugins/{allvars,fb,getsudo,leave,ping,uptime}.js` (1 each), `scripts/render-toolbook.js` (1). |
| tests (PowerShell) | `node --test tests/*.test.js` | 800 tests: 790 pass, **9 fail**, 1 skip. 8 of the failures are `spawn bash ENOENT`: `bash` is not on the PowerShell PATH, so `shell.test.js` (3) and `git.test.js` (5) fail for environment reasons, not code. |
| tests (Git Bash) | same | **800 tests: 798 pass, 1 fail, 1 skip.** Runtime ~357 s. |
| web build | `npm --prefix web run build` | OK (vite 7.3.7). `three-vendor` chunk is 799 kB. |
| smoke | `node scripts/smoke.js` | OK. 84 plugins loaded, mock ping sent 2 replies. |
| replay | `node scripts/replay-incidents.js` | OK, 10/10. |

## The one real test failure

`tests/provider.test.js:146` "429 falls back to the next configured model and audits metadata only". The assertion at line 182 fails: the `audit_log` row for a 429 **contains the provider's response body** ("sensitive provider body must not be logged"). This is a regression in secret/PII hygiene. The likely cause is `c0fdcdd fix: keep the upstream sentence when OpenRouter only says "Provider returned error"`. It is tracked as an audit finding and gets fixed in Phase 4.

## Skipped test

`backup refuses a symlinked data directory…`: creating symlinks needs elevated rights on Windows. The test skips itself by design.

## Known issue 1, checked during baseline

`ownerStopIntent()` returns `null` for all 8 owner phrases in the brief ("Stop it please", "just stop abeg", "stop abeg", "stop it abeg", "please stop it", "abeg stop am joor", "shut up", "Omo just stop abeg ur a disgrace"). Only bare "stop" and "stop it" match. **Confirmed open.**
