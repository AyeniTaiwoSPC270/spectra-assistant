# Capabilities spec: build status

Branch `feat/agent-capabilities` (not merged, pushed or deployed). Spec: `docs/superpowers/specs/2026-12-10-spectra-agent-capabilities-design.md`.

What exists is the tested rule layer for each phase: pure modules with failing-test-first tests. What is not done is the wiring into the live runtime, the Android work, the new tools and anything that needs the owner's phone, PC or taste. Nothing here has been deployed.

| Phase | Built and tested | Not done yet |
|---|---|---|
| 1. App redesign | Nothing. | The whole phase: it needs the owner's 5 to 10 reference screenshots for colour, type and spacing, and a phone to check on. |
| 2. Multi-hour tasks | `lib/spectra/jobPolicy.js`; run limits raised to 48 hours and 300 steps; approval reminder at 1 hour, park at 24 hours, daily reminders; one warning at 80 percent of the cost ceiling; a failed step is retried once with the failure shown, then the job pauses and asks. Resume after restart and the daily spend cap already existed. | The effective limits are still set by `SPECTRA_RUN_MAX_MINUTES` and friends in the server's `config.env`, which was not touched. Watches (14 days) have the limit rule but no new watch job type. Real multi-hour coding and research runs, and a day-long watch, are not run. |
| 3. Proactive autonomy and self-knowledge | `lib/spectra/proactiveRules.js` (allow / ask / never, standing rules, daily caps, commitment detection); `lib/spectra/releaseNotes.js` and `scripts/release-note.js` (trusted release note from commits and the tool list, stale limitation memories retired with an audit record, one message per deploy). | Calling the rules from the live proactive loop; sending the release summary on the pinned channel (needs the channels spec's pinned channel, which is not built); running the script as part of the deploy. |
| 4. Alarms and device control | `lib/spectra/alarms.js` (next ring, repeats, snooze, escalation order, only pre-authorised contacts); `lib/spectra/deviceSession.js` (session switch, live indicator, free / ask / never, permanent no-go list, audit without screen contents). | The Android exact-alarm code, the accessibility service, the Windows PC helper, the viewer password, and every check on the owner's real phone and PC. |
| 5. File conversion | `lib/spectra/convertMatrix.js` (the matrix with engine, kept, lost and honest status; loss reports; tested ffmpeg plans). | A `convert_media` tool (audio and video through ffmpeg, with the loss report) is registered and tested with a fake ffmpeg only: ffmpeg is not installed on this PC and was not checked on the server, so no real conversion has run. Still missing: the other converters ( spreadsheets, slides, HEIC, SVG, ebooks, archives, contacts, calendars, OCR to PDF, subtitles, link downloaders) and fixture round-trip tests for each pair. 11 pairs are marked `not_supported` on purpose. |
| 6. Study buddy | `lib/spectra/study.js` (spaced review, the two-a-day nudge limit and quiet days, a weekly planner, reading the owner's chat intake). | Storage is built: migration 045 and `lib/spectra/studyStore.js` (propose then confirm from chat, hand entry, forget a course, review cards, a plan from stored data), tested. The eight owner-only chat tools that call it (`lib/spectra/studyTools.js`) are built and wired into her turn. Still missing: the Study area in the app, uploads, quiz generation from notes, calendar sessions, check-ins on a schedule. |
| 7. Design and taste | `lib/spectra/designCritique.js` (rubric, style-guide check, recorded picks that shift the next brief). | Built as owner-only tools (`lib/spectra/designTools.js`, migration 046): the stored style guide, `design_critique` (rubric plus style guide, every call kept in the gallery), `design_pick` (the owner's choice and reason, which shifts the leaning), `design_gallery`. Still missing: the owner's real references to build the guide from, generating the three variants, and showing the profile and gallery in the app. |

## Needs the owner

- Reference screenshots for the redesign (a folder such as `Downloads\spectra-refs`).
- A decision on raising the run limits in the server's `config.env`.
- A yes before any of this is merged, pushed or deployed.
- The model route is still failing with HTTP 402, so a live multi-hour run cannot be proven until that is fixed.
