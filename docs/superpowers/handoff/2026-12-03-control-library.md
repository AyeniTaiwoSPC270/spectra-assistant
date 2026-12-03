# Handoff: control, library, ideas, computer, routines and her personality (2026-12-03)

Branch `feat/app-control-library`, 23 commits ahead of `main` (`1dc286c`). **Nothing was merged, pushed, deployed or installed.** The plan and spec are one file: `docs/superpowers/plans/2026-12-03-spectra-app-control-library.md`.

## What you get

**In the app**

- **Control** (Me → Rules and reset): for each kind of action, Act freely, Ask first or Hand off. Shell, push, "act in her browser while signed in" and "change her own rules or memory" can be made stricter but never looser; "Pay for something" has no choices at all. Two ways to start over, each showing what will go before asking again.
- **Pause** on Home, one switch that stops runs, routines, ideas and messages she would start on her own.
- **Activity** beside Tasks on Everything: what she asked, what you decided, what you changed.
- **Connect apps** (Me): how she stands with each app, four levels of how far she may go in it, and a masked box for a GitHub, Notion or Todoist token.
- **Chat attach**: photo from the gallery, a photo taken with the camera, a file or document, or a voice note. She sees pictures, reads documents and hears audio. **Hold** one of her replies, or a file, to share it, copy it or save it.
- **Library**: what she made and what you sent, until you delete it. Voice notes are never in it.
- **Ideas**: a short daily list that only suggests; Do it opens a plan for you to review first. **Off until you switch it on.**
- **Routines**: approve, pause, run now and delete her saved methods.
- **Computer**: a still of her browser, take her screen over to sign in (she can't see what you type), hand it back, and teach her a routine by doing it once.
- **Her personality**: edit her persona and her standing instructions.
- Home has shortcuts to Ideas, Library, Routines and Computer.

**On the server**: migrations 037 (rules, app ceilings), 038 (library) and 039 (ideas); the routes in `android/README.md`; the gate reads your rules and ceilings; a pause switch; two resets; uploads; ideas; computer and teaching; routines and persona routes.

## Install and deploy

App: `cd android && ./gradlew :app:assembleDebug`, then `adb install -r app/build/outputs/apk/debug/app-debug.apk` (about 9.4 MB). Installing over the old build keeps the pairing.

Server, in this order (nothing here has been run against the live server):

1. Back up the database first, as for the last deploy.
2. Deploy the branch. Migrations 037 to 039 apply on start-up, in order.
3. `GROQ_API_KEY` is already needed for voice; voice notes from the chat use the same key.
4. **For Take control**: set `SPECTRA_DESKTOP_PUBLIC_URL` to an address your phone can open (for example a tailnet address in front of the viewer). Without it the app says why and opens nothing. The viewer still listens on loopback only.

## Decisions I made without asking, and where I changed what we agreed

1. **Shell, push, logged-in browser and her own rules stay at "Ask", locked against loosening.** In our chat I said they would be "locked to Hand off". That would have switched off approvals that work today, so I did not do it. "Pay for something" is fixed at Hand off and cannot be changed.
2. **Ideas are off by default.** I first made them on; four existing tests that assert "no model call was spent" failed because the scheduler made the daily call in every runtime. That was a real flaw: a call you never asked for is unprompted spend. The Feed screen says so and carries the switch.
3. **The nickname she uses for you is shown, not editable.** `identity.js` makes it hers to choose and says a change only happens because she agreed. Her name and fixed identity are not in the app either.
4. **Secure sign-in is the viewer, not a vault.** You type the password into her real browser yourself. The app has no field for a password or a card, and no stored credentials were added.
5. **Rules apply to tasks and routines**, which share one gate. A plain chat message keeps the approvals each module already has. The Control screen says so.
6. **Teaching records at most 20 steps** and writes anything sensitive (password, one-time code, card detail, a pay button, anything that looks like a secret) only as "the owner does this himself". The result is a *pending* manual routine; only your approval makes it active. Addresses lose their query strings.
7. **Not built:** Goals, Share and team, group chats, and a Wallet (you declined the first three; a wallet conflicts with "she never pays").
8. A task opened from Ideas, Routines or Everything goes back to that screen.

## Verified

- Server: whole suite in three parts, **1,131 tests, 1,130 pass, 0 fail, 1 skipped** (the skip was already there). ESLint clean on the 25 server files changed.
- App: whole unit suite, **94 suites, 742 tests, 0 failures** (461 before this branch). `assembleDebug` builds.
- The new screens walked inside the whole app (`NewScreensFlowTest`): Home reaching each, Back returning to where each was opened from, and a rule, an app limit, a persona and the pause switch reaching the server's gateway.
- Things that must NOT happen are tested: a locked rule row refusing "act freely"; a pending routine not running; a pay button, a password and a card number never being recorded; the token never printed or logged; a path outside her screenshots folder never read; a viewer address outside your own network never opened; a voice note never stored.

## Not verified (needs a phone or a real browser)

- The camera, the photo and file pickers, recording a voice note, the system share sheet.
- **The FileProvider grant to another app.** Under Robolectric on this PC the provider could not map the temp folders, so that one step is stood in for in tests; everything around it is tested, and a failure there now ends in a message rather than a crash.
- The in-app viewer of her screen (a WebView), and the recorder in her real browser while you teach her (tested with a fake Playwright).
- The daily idea model call against a real provider, and ideas at 08:00 on the live server.
- Rules and pause under a real overnight run. The checklist in `android/README.md` has the checks, including the ones that something is refused.

## Found and fixed along the way

- The Feed would have made a model call in every runtime (see 2 above).
- Sharing a file would have crashed the app if the provider or disk failed; it now answers with a message.
- A file picked from a Windows-style path kept the whole path as its name; only the file's own name is kept.
- A `git add docs` swept in your untracked failure log, `docs/audit/spectra-failure-log-2026-11-23.md`. I caught it straight away, undid that local commit and recommitted without it. It is untracked again, was never in history, and `unslop/` was never touched.

## Follow-ups left on purpose

- A picture or file he sends is stored twice on the server (once in the folder the tools read from, once in the Library). Fine at 15 MB each; worth merging later.
- Deleting from the Library reads the first page again, so extra pages he had loaded collapse.
- Plain chat turns are not under the rules. If you want them to be, it is a second layer and he would approve some things twice; worth deciding with you first.
- Goals, Share and team, group chats.
- `android/README.md` is the phone checklist; please run it and report what differs.
