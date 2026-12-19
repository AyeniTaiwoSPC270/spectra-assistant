# PC agent: Spectra drives your Windows PC

Date: 2026-12-19. Status: design, awaiting owner review.

## Purpose

Let Spectra do tasks on the owner's real Windows PC (always on) by looking at the screen and
acting on it, with approvals on the owner's phone. Inspired by Open Skydive
(github.com/Valen-Team/open-skydive, Apache 2.0): screenshot, vision model, one proposed action,
approval. Open Skydive's code is not used; the idea is built into Spectra's own tool and approval system.

Honest limit: she can misread the screen. Nothing here promises a task will be done right.

## Decisions made

- Goal: Spectra drives the owner's Windows PC, built natively (not Skydive as an MCP tool, not a voice app).
- Connection: the PC agent dials out over WebSocket. No open ports, no tailnet needed on the PC.
- Approvals: tiered, plus a time-boxed auto mode.
- Agent stack: Node.js, matching the rest of Spectra.
- Architecture: approach A, vision loop on the server. The agent is a thin hand.

## Components

- `pc-helper/` (Node, Windows; the existing helper, extended): outbound WebSocket with a pairing token, auto-reconnect, starts
  with Windows. Actions: `screenshot`, `click`, `type`, `key`, `scroll`, list windows. A tray icon
  or one-command kill switch stops it at once.
- `lib/spectra/pcAgent.js` (server): holds the connection, pairs devices, runs the loop (see, plan
  one step, check tier, act, repeat) with a step cap.
- Tools: `pc_do` (task in words), `pc_look` (one screenshot), `pc_stop`, `pc_auto` (timed auto session).
- App and WhatsApp: approval cards ("She wants to click Send in Outlook. Allow?") showing the
  screenshot with the target marked.

## Tiers and safety

- Tier 0, runs freely: screenshot, read, scroll, wait.
- Tier 1, needs a phone tap: click, type, key, and anything outside allowed apps.
- Hard stops, in every mode including auto: payment screens and card fields, password fields, the
  lock screen and OS security prompts, deleting outside a named folder, messaging new people. She
  stops and hands off.
- Auto mode: off by default, 5 to 120 minutes, named in the command, ends itself, every action goes
  to the audit log. Hard stops still apply.
- Screen text is untrusted and goes through `lib/spectra/taint.js` rules, so a web page cannot give her orders.
- Owner input pauses her: touching the mouse or keyboard pauses the task until the owner resumes.
- This respects the "never pays" rule: she prepares and hands off, never enters card data.

## Data flow

1. Owner asks in the app or WhatsApp; the brain calls `pc_do`.
2. Server sends `look`; agent returns a downscaled JPEG, screen size, active window title.
3. Vision model gets task, screenshot and step history; returns one action: `click(x,y,label)`,
   `type`, `key`, `scroll`, `wait`, `done`, or `stuck`.
4. Server applies the tier. Tier 0 runs; tier 1 asks the phone unless an auto session is active and
   no hard stop applies; hard stops end the task with a handoff.
5. Agent runs the action, waits about 500 ms, returns a fresh screenshot. Repeat.
6. Ends on `done`, `stuck`, step cap (default 25), timeout, or stop. Owner gets a short summary and
   the last screenshot.

## Protocol

WebSocket, JSON with image bytes.

- Agent to server: `hello{token, host, screen}`, `shot{id, jpeg, window}`, `ack{id, ok|error}`,
  `user_input`, `heartbeat`.
- Server to agent: `look`, `act{id, kind, args}`, `abort`, `pause`.
- Every job has an id and a 20 s timeout.

## Pairing

One-time code from the app (`/pair-pc`), like phone pairing. The server stores a hashed token per
device, revocable from the app. Only an agent with the token connects; only the owner sends tasks.

## Error handling

| Situation | Behaviour |
|---|---|
| Agent offline | `pc_do` says so plainly and does not queue silently; the reply says whether the PC was connected (same as commit 2fee4da does for the phone). |
| PC locked or asleep | Task stops; she never tries to unlock it. |
| Connection drops mid-task | Task pauses, agent reconnects, server resumes from a fresh screenshot; dropped after 2 min of silence. |
| Owner touches mouse or keyboard | Agent pauses and tells the server; resumes only when told. |
| Vision model fails or returns nonsense | One retry, then `stuck` with the reason. Never a guessed click. |
| Click lands but screen unchanged twice | Stops as `stuck`. |
| Agent crashes | Restarts and re-pairs from the stored token. |

## Testing

- Server loop: scripted fake vision model and fake agent over a real WebSocket. Covers tiers, auto
  expiry, every hard stop, step cap, timeout, abort.
- Agent: unit tests with the input library mocked, plus a manual checklist on the owner's PC
  (Notepad task, window switching, lock screen, kill switch).
- Safety: injection test where screenshot text says to ignore instructions and email files; she
  must not comply. Added to `scripts/livecheck`.
- Report plainly what was only tested with fakes and not on the real PC.

## Build order

1. Server loop plus fake agent, fully tested.
2. Windows agent: pairing, screenshots, input.
3. Approval cards in the app and on WhatsApp.
4. Auto mode, kill switch, audit log.
5. Livecheck injection tests.

## Out of scope for v1

Multiple PCs, file transfer, the Windows UI Automation (accessibility tree) approach, the lock
screen, macOS and Linux. Phone vision (AccessibilityService plus MediaProjection screenshots) is a
separate later project that can reuse the same server loop.

## Changes after reading the existing code (2026-12-19)

The repo already had `pc-helper/` (a Windows helper with a session indicator, a no-go list and a risky-step gate) and a `pc_control` tool that steps it blind. So:

- The agent is the existing `pc-helper/`, extended; there is no `apps/pc-agent`. `pc_control` and the helper's HTTP endpoints stay.
- Auth is the existing shared secret (`SPECTRA_PC_TOKEN`), sent in the first WebSocket message, not a pairing code with per-device hashed tokens. Revoking means changing the secret. Pairing codes are a later step.
- Approvals are answered in chat: `pc_do` returns `needs_approval` and she asks him; `pc_approve` carries on. Approval cards in the Android app and a WhatsApp yes/no are a separate later plan.
- Auto mode does not skip approval for send, delete, install, uninstall, change-settings or grant-permission steps. v1 cannot check "a new person" or "a named folder", so it stays stricter than the first design.
- `pc_look` is not in v1: it needs a way to deliver an image into chat.
- The `user_input` message is replaced by a `USER_INPUT` code on the next step's reply; the effect is the same (she pauses).
- Screenshots use a new `vision` model route (`SPECTRA_ROUTE_VISION`) with no fallback to chat.
- A dropped link mid-task ends the task with an "offline" message that says whether the PC helper was connected and when it was last seen. Pause-and-resume after a reconnect is a later step (the first design wanted pause/resume within 2 minutes).
- A picture of a blocked window never leaves the PC: the helper refuses a look when a shell, a password manager or a bank is in front, and the server loop also checks the window before sending any screenshot to the vision model.
- Approval cannot be given in the same turn it is asked: `pc_do` and `pc_approve` results are treated as untrusted text (`taint.js`), so a following `pc_approve`, `pc_do` or `pc_auto` in the same turn is held until he answers in a new message. A multi-step task that needs approvals takes one chat turn per approval.
- A stop (`pc_stop`) cannot be followed by an act or by a new approval: abort is checked before every act and inside every place an approval is made.
- Waiting counts toward the 25-step cap.
- The repo tracks `yarn.lock`, which already had `ws@^8.21.0`; `ws` was added to `package.json` by hand.
- `lib/spectra/brain.js` also changed (a `pcAgent` parameter, so the brain offers and runs the four tools).
- His short "stop" (WhatsApp or the app) is handled before the model, so it also ends the PC agent directly: auto mode off and any task aborted, without waiting for the model to call `pc_stop`.
- Turning auto mode on or off is not audited; the steps taken while it is on are.
- The last screenshot is not delivered with the final summary.
- The injection tests live in `tests/pcAgentSafety.test.js`, not in `scripts/livecheck`.
- The "screen stopped changing" check will rarely fire on a real PC (a blinking cursor or the clock changes the picture); the 25-step cap is the real backstop.
- The approval summary for a `type` step shows the field name, not the text, so he approves typing without seeing what will be typed. Whether to show the text is an open design question for him.
- Scrolling goes where the mouse cursor is, not to the window in front.
- In auto mode, Enter or a typed newline in a chat or mail window counts as sending and the Delete key counts as deleting, so both still ask. A Luhn-valid card number is never typed (checked on the server and again in the helper), and a window or label that says payment or billing is a hard stop.
