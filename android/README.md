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

`POST /api/pair`, `GET /api/app/home`, `GET /api/events`, and for chat: `POST` and `DELETE /api/app/channels`, `GET` and `POST /api/app/channels/:id/messages`, and `POST /api/app/channels/:id/read`, with a live `channel_message` event. The chat routes need migration 031 (the `channels` and `channel_messages` tables), so the server must be updated before the chat screens work. The dashboard on the server currently runs with `SPECTRA_WEB_NO_AUTH=true`, so the device token is accepted but not yet required; anyone on the tailnet can read the API. See `docs/superpowers/plans/2026-12-02-spectra-app-roadmap.md`.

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
- [ ] Tap the Chat tab: it opens #general with your recent conversation, including what you said on Telegram or WhatsApp.
- [ ] Send a message: it appears at once (faded, with SENDING), then her reply arrives by itself, and her avatar shows the thinking face while she works.
- [ ] While she is answering, a Stop button shows beside Send. Tap it: she says she stopped, and nothing else starts.
- [ ] Switch Tailscale off and send a message: it reads "Not sent. Tap to retry". Switch it back on and tap it: it goes.
- [ ] On Home, tap "New channel", name it and pick a teammate if you have one, and tap Create: the dialog closes and the channel appears on Home.
- [ ] Open that channel and ask for something its teammate can do: the teammate's report appears under their name and blob, then her summary.
- [ ] Leave a channel with the arrow and with the phone's back gesture: both return to Home.
