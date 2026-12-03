# Morning handoff: the agentic app

Everything here is on the branch **`feat/agentic-app`**. Nothing is merged, pushed or deployed, as you asked. `main` and the live server are exactly as you left them (main at `a113eab`, server schema 31).

## What you now have

You asked for the app to be a full agentic app, "like Grok Bot or Claude Duet", with both her character up front and every task as a live card, and with four powers: see and steer her work, message you first, take things from any app, and act on the phone itself. Voice was to be tap-to-talk and live, your choice in the app. That is built:

| You asked for | What it is now |
| --- | --- |
| See and steer her work | An "Everything she's doing" screen (needs you, running, finished, with spend), a card per task, a plan preview with Go ahead and Change it, approve and reject, pause, resume and stop, and a New task button on Home |
| Message you first | A small foreground connection (no Firebase) so notifications arrive while the app is closed; private on the lock screen; Go ahead, Approve and Reject buttons that need the phone unlocked |
| Take things from any app | "Share to Spectra" from any app: text, links, pictures and files up to 15 MB, to a channel you pick, with a note |
| Act on the phone | Calendar (read), contacts (search), recent notifications, alarm screens and text drafts. Each is off until you switch it on, needs its Android permission as well, and is logged on the phone (which power and what happened, never what was in it) |
| Voice, your choice | Tap to talk (words land in the message box, never sent for you) or live conversation (only while the screen is open). Plus her replies read aloud, if you switch that on |
| More | A fourth tab, Me, with every setting and a memory screen that shows what you told her versus what she picked up on her own (editable, forgettable); a Team screen with the teammate picker; a home-screen widget and a quick tile |

The research behind these choices (Claude Duet, Grok Bot, OpenClaw's phone app, Hermes) and what I deliberately left out are in `docs/superpowers/plans/2026-12-03-spectra-app-agentic.md`.

## What is on the branch

21 commits on `feat/agentic-app` (`git log --oneline main..feat/agentic-app`), in the order they were made:

| Area | Commits |
| --- | --- |
| The plan | `dc807ba` one plan for everything left, with the research behind it |
| Server (S1 to S8) | `b6aeaa5` notice feed, `3bc7da5` plan review hold, `d2e7908` work API, `0002fd0` team with looks, `5cb7a9c` memory provenance and topic-channel memory, `51eb47b` speech to text, `f83a611` share in, `8354049` the phone bridge |
| Phone: foundations (B1, B2) | `695c63c` data layer, `9549fdc` on-device preferences with every power off |
| Phone: screens (B3 to B10) | `da8f212` Team, `ff794d2` Everything, plans and New task, `e7d51fb` notifications and the foreground connection, `23e8383` voice, `c634173` share and phone powers, `33bbf26` the Me tab and memory, `08d48cc` widget and tile |
| Fixes and wrap-up | `e2481c2` made the read-aloud switch work, `d30d311` the end-to-end test, manifest explanation, checklist and roadmap, and this note |

Screenshots worth opening first (all under `android/app/build/shots/`): `me-top-light.png`, `memory-confirm-light.png`, `run-plan-light.png`, `work-light.png`, `share-link-light.png`, `voice-live-speaking-dark.png`, `components-light.png` (the four-tab bar). There are 48 in total, light and dark.

## What to do, in order

1. **Install the APK** (`Downloads\spectra-app-agentic.apk`, 9.4 MB; it does not replace `spectra-app.apk`). With the phone on USB debugging: `adb install -r "C:\Users\FEYISAYO ATINUKE\Downloads\spectra-app-agentic.apk"`. It is signed with this PC's debug key like the one on the phone, so it updates in place and your pairing survives; if Android refuses with an "update incompatible" error, the keys differ and the only way is to uninstall first, which loses the pairing. Nothing on the server has to change for the old screens, but **most of the new ones need the server update below first**. The new permissions it asks for, and why, are listed in `android/README.md` under "What is in the manifest, and why"; the sensitive ones (microphone, calendar, contacts, notification access) are asked for only when you first use or switch on the feature, notifications are asked for once at the start, and `SET_ALARM` is a normal permission that Android grants at install without a prompt.
2. **Decide about the server.** See "Putting it on the server". Until it is deployed, the new screens will show "No signal" or empty states.
3. **Run the checklist** in `android/README.md`. It is written as things you can tick on the phone, and it includes checks that something is *refused* (a power that is off, Live voice after you leave the screen, a lock-screen notification, an ambiguous Approve). Those matter most.
4. **Review.** Each commit message says what changed and why. The screenshots are rendered by `./gradlew :app:recordRoborazziDebug` into `android/app/build/shots/`.

## What is verified, and what is not

**Test results on the final tree (run just before this note was written):**

- Server: `node --test` over all 126 files in `tests/` (run in three parts, because the whole suite is slow): **1,020 tests, 1,019 passed, 1 skipped, 0 failed**. ESLint is clean on the 32 server files this branch touched (I did not lint the whole repository). Your `unslop/` folder is outside `tests/` and was not run.
- Android: **461 tests in 60 suites, 0 failed, 0 skipped**, and `assembleDebug` builds. The built manifest contains exactly the permissions and components listed in the README, nothing else.

**Verified by tests:** the server side (Node tests), the phone's view models and API client, the plan and approval flow, notification planning, share parsing, the power gate and every handler, the widget's counts, the speech detector and the turn logic of the live conversation, and the whole app walked in one test over fake gateways (`AgenticFlowTest`). Every screen I added was rendered in light and dark and looked at. Every write the phone makes is tested against the deployed no-auth setting (that gap bit the chat earlier).

**Not verified, because there was no phone:** that the connection survives a night with the screen off on your phone's battery rules; real lock-screen behaviour; the microphone and the speech detector in a real room (its thresholds are my best estimate and will want tuning); spoken replies; the permission dialogs; notification access; the share sheet from real apps; the widget and tile on a real home screen; the alarm and text screens. All of these are in the checklist. Expect a handful of small things to need fixing on first contact.

## Putting it on the server

Do this only when you choose to. I have not touched the server.

New on the server: five additive migrations (032 notice feed, 033 plan review, 034 message-to-task links, 035 teammate looks, 036 phone requests), `/api/app` routes for work, team, memory, voice, share and the phone bridge, and a plan review hold on tasks. It needs **no new packages and no dashboard rebuild** (`package.json`, `yarn.lock` and `web/` are unchanged).

1. Merge `feat/agentic-app` into `main` and push (your call, and the first time anything leaves this PC).
2. On the server, check no runs are in flight.
3. Take a consistent backup with better-sqlite3's `db.backup()` (there is no `sqlite3` CLI on the box), to `data/spectra.db.bak-agentic-<time>`.
4. **Dry-run on a copy of that backup**: open the copy with the new code so migrations 032 to 036 apply, then exercise the new paths (notices, a plan held for review, a share, the phone bridge). Compare the table list before and after; the migrations only add tables.
5. `git pull --ff-only origin main`, then `pm2 restart spectra --update-env`. Leave `spectra-browser` and `spectra-desktop` alone.
6. Check the schema reads 36 and that `/api/app/notices` answers for the paired phone.
7. **Voice needs two things on the server:** `GROQ_API_KEY` for turning speech into words, and whatever the existing `/api/voice` route needs for her spoken replies. Without them the app says so in plain words and everything else works.

Rollback: the migrations only add tables, so older code ignores them. Putting the previous commit back and restarting `spectra` is enough; the backup is only needed if data looks wrong.

## Decisions I made without asking you

- Notifications while the app is closed use a foreground service holding the live connection, not Firebase. It needs no account but shows one quiet notification and costs some battery. Me has a switch, and the notification has a Stop button.
- Every phone power starts off and needs both your switch and Android's permission. Alarms and texts are only ever opened for you to confirm; the app never sets an alarm or sends a text behind your back.
- A plan is held for your go-ahead when you start a task from New task with "Show me the plan first" on (it starts on, and you can change it per task). A task she starts herself from chat is not held unless she asks for that.
- Forgetting anything she remembers asks first, including the things she has learned.
- Unpairing from the phone switches every power off and clears the on-phone log, but it keeps your "message me first" choice. **It cannot revoke its own token**: remove the phone under Devices on the dashboard to cut its access.
- The widget shows counts only. If it has heard nothing for three hours it says "Tap to check on her" instead of "Nothing needs you", so a stopped connection cannot read as good news.
- The artwork stand-ins stay; the widget's spectrum bar has three colour stops, not five.

## Things I found and fixed along the way

- "Read her replies aloud" in Me wrote a setting that nothing read. It now works (a reply that arrives while a chat is open is read; never what was already there).
- Overlay dimming used the ink colour, which is light in dark mode, so it washed the screen out. It is black now, everywhere.
- Secondary buttons and unselected chips disappeared into the cards they sat on in dark mode. They now use the ground colour inside cards.
- The README had claimed the manifest blocks plain HTTP outside the tailnet. It does not (it permits cleartext); the rule is in the app's address check at pairing. The README now says so.

## Risks and what to watch

- **A held plan waits for you.** A task started with "Show me the plan first" sits until you tap Go ahead; its clock restarts when you do, and a plan can be changed at most three times. If you forget one, it just waits.
- **Notices are kept for 14 days or 500 rows**, whichever is fewer. A phone that was off for longer than that will not catch up on the oldest ones.
- **Forgetting is permanent.** "Forget everything I picked up on my own" deletes those memories for good (it asks first). What you told her is never touched by it.
- **Android 14's foreground-service rules.** The connection is declared as a `specialUse` foreground service with a stated reason. I could not test how your phone treats it over a long idle night, and some phone makers kill such services aggressively; "Keep her listening" in Me opens the battery setting for that. If it proves unreliable, Firebase push is the fallback, and it needs an account.
- **Live voice is tuned by estimate.** Its speech detector learns the room's noise, but the starting thresholds are my guesses; expect to tweak them after trying it somewhere noisy.
- **The widget and the tile were never on a real launcher.** Their code and layout are tested, not their look on your home screen.

## Known gaps and follow-ups

- The "Ask" widget button and quick tile open the chat but do not focus the message box.
- The "needs you" glow on the large Spectre avatar is clipped at the edge of its canvas (existing character art).
- Notification access gives her notification text, but app names often appear as package ids, because Android hides other apps from a normal app unless it declares broad package visibility, which I chose not to ask for.
- Home still uses its own refresh loop; moving it onto the shared `refreshing` helper would remove some duplication.
- Spoken replies and live voice make speech-to-text and text-to-speech calls on the server, which cost money per use. I did not add a spend cap for them, so watch the first days.
- The dashboard still runs with `SPECTRA_WEB_NO_AUTH=true`, so device tokens are accepted but not required. Turning auth on needs HTTPS and is your decision.
- Not built, on purpose: a wake word or any always-on listening, driving the phone's screen, sending texts for you, self-writing skills, Firebase, lock-screen widgets, the Lottie artwork.
