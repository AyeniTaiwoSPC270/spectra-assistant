# Spectra failures, groups, channels and toolbook: design

Date: 2026-12-10. Status: draft for owner review. One combined spec; the implementation plan follows it.

## Context

The livecheck harness (sub-project 1) is merged and deployed. Its first runs on the owner's PC and on the server produced pass/fail lists for the tools, but they did not look at how Spectra behaves in real use, and they cannot send a real message. The owner then asked for five things to come before the remaining sub-projects:

- **A1** Check the logs and chat logs for where she failed and where the owner complained.
- **A2** Stop her replying in groups when the owner tags other people and not her.
- **A3** Prove that every tool works and that delivery works on every channel, using the real keys.
- **A4** Let the owner change the primary channel she is on.
- **A5** Bring the toolbook up to date, adding everything it is missing.

The remaining sub-projects (multi-hour tasks, file conversion, alarms and device control, study buddy, design and taste, app polish, proactive autonomy) and the harness follow-ups (tier 3 walk, the four failing tools, missing keys) come after this spec.

## Decisions made with the owner

| Area | Decision |
|---|---|
| Channels | WhatsApp, Telegram and the Android app. The web dashboard chat is out of scope. |
| Primary channel (A4) | **Pinned.** Everything she starts herself goes to the pinned channel regardless of where the owner last spoke. Replies still go back on the channel the owner wrote from. Default: Telegram until changed. |
| Changing it | By telling her in chat (`/primary <channel>` or plain words) and from a control in the Android app. Not from the dashboard. |
| If the pinned channel is down | Use the other connected channel the owner used most recently and say so in the message. Return to the pin on reconnect. If nothing is connected, send to the pinned channel and let `owner_outbox` hold and retry. |
| Group rule (A2) | She answers in a group only when called: an @-tag of her, a quote-reply to one of her messages, or her name written plainly as a call. Tagging someone else alone does not call her. |
| Finding examples (A2) | Search every group for the last 14 days. |
| Log sources (A1) | Server audit and error events, the owner's chat history, group chats, and the 2026-11-23 failure log as a baseline. |
| Privacy of findings | The report committed to git holds counts, times and categories only. No message text from the owner, her, or group members. |
| What to do with findings | Fix clear, small bugs in the same pass (each with a failing test first). Rank the rest for the owner to choose. |
| Delivery kinds (A3) | Text, long text (forces splitting), voice note, audio file, PDF, Word, PowerPoint, images, on all three channels. Recovery cases: phone offline then back, and restart in the middle of a reply. |
| Approving real sends | One batch per channel, printed in full, approved once, sent to the owner only, every message labelled "livecheck". |
| Toolbook (A5) | Generated from the tool registry, with a test that fails when it goes stale. |
| Release | Build everything on a branch, show what changed, then one merge, push and deploy after the owner says yes. |

## Non-goals

- The web dashboard chat as a channel.
- Disconnecting a real channel to test fallback (the fallback is tested by simulating a disconnected channel).
- Fixing the harness follow-ups (the four failing tools, missing keys) unless the log mining shows one of them is a cause of a real failure.
- Anything that pays, or that messages anyone but the owner. Spectra still never pays or types card data.
- Loosening any Control ceiling. Shell, push, the logged-in browser and self-change stay at Ask for Spectra herself.

## Global constraints

- Reads of the live database happen on the server, read-only, and report ids and counts. Nothing is written to the live database by the log mining.
- No deploy, restart or push of `main` without the owner's yes.
- Every bug fix starts with a failing test.
- The existing suite (1,429 tests) stays green. New tests run offline.
- Every new owner-facing write path (the app endpoint, the chat command) is owner-only, goes through the CSRF and device-token path, and is tested with the dashboard's no-auth mode on.
- Commit messages say what changed and why, and end with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.

## Phase 1: Find (A1 and A2)

### A2 the group bug

What the code says today. `addressedToHer` (`lib/spectra/ownerIdentity.js:195`) already treats a tag of someone else alone as not calling her. The owner lane at `lib/spectra/transports/whatsapp.js:335` also lets a message through when `isAboutThisChat(text)` or `asksAboutTaggedMessage(message, text)` is true, even when she was not called. `asksAboutTaggedMessage` fires on any owner message that quotes or replies to something and contains `?` or a word such as what, why, how, who or when, so a question aimed at the person the owner tagged or replied to can reach her. That is the leading suspect. The guest lane (`invited || ambientGroupHandlers`) is a possible second path and has not been read yet.

Work.
1. Write failing tests for each way in, using real message shapes, in `tests/groupAddressing.test.js` or a new `tests/groupCalled.test.js`: the owner tags someone else with no question; the owner tags someone else and asks a question; the owner quote-replies to another person with a question; another member tags a third person; and the positive cases that must still call her (tag her, quote-reply to her, plain name as a call, tag her and others).
2. Search the server logs for the last 14 days across all groups for her replies where no tag, name or reply pointed at her. Output counts, times and categories only.
3. Fix the path or paths the tests and the logs identify, so that all of the above pass.

### A1 log and chat mining

Sources: the `audit_log`, `chat_log` and `owner_outbox` tables on the server (read-only), group tables, and `docs/audit/spectra-failure-log-2026-11-23.md`. A script, `scripts/mine-failures.js`, runs on the server, reads a backup copy of the database (the existing `db.backup()` pattern), and prints counts by category and day. Complaints are found by keyword and by what she did next, never by storing the text. The script has a fixed privacy rule: it never prints or writes message text, names or numbers.

Output: `docs/audit/failure-findings-<date>.md` with a ranked list of causes, each marked **fixed in this spec**, **needs the owner to choose**, or **out of scope**, plus which items of the 2026-11-23 log are still open. Clear small bugs found are fixed with a failing test first. Anything larger becomes a ranked item for the owner.

Done when: the group bug has failing tests that now pass, the findings report is committed with counts only, and every finding has a decision.

## Phase 2: The pinned primary channel (A4)

### Today

`lib/spectra/ownerChannel.js` records the channel the owner last spoke on and `resolveProactiveChannel` follows it, falling back to a configured `primary` (Telegram) when there is no preference. It knows only `telegram` and `whatsapp`. Everything she starts herself goes through `sendProactive` in `lib/spectra/index.js:3040`. The app is not a destination: it reads a feed of notices (`app_notices`, `lib/spectra/appNotices.js`).

### Design

- **Storage.** One key in the existing `state` table, `owner:primary_channel`, holding the channel, when it was set and where it was set from. No migration. Unset means Telegram.
- **Channels.** `CHANNELS` becomes `telegram`, `whatsapp`, `app`.
- **Resolver.** `resolveProactiveChannel` is rewritten around the pin: pinned and connected, use it (reason `pinned`); pinned and down, use the other connected channel last used by the owner, with a note ("Telegram is down, so this came here") added to the message (reason `pinned_down_fallback`); nothing connected, return the pinned channel and let the outbox hold and retry (reason `no_channel_connected`). The existing `proactive_channel` audit event keeps its shape with the new reasons.
- **The app as a destination.** Sending to the app writes a notice through `createNoticeFeed(db).add(...)`; the phone already receives these and shows a notification while closed. "Connected" for the app means a paired device has contacted the server recently; the plan fixes the window after reading the devices code. Files for the app need a link or an attachment id because notices are text; the plan settles this by reading `lib/spectra/appFiles.js` and its tests.
- **What follows the pin.** Reminders, briefs, alerts, long-job results and files she starts herself. The plan begins by listing every caller of `sendProactive` and `sendOwnerText` to confirm everything she starts herself goes through the pin. Direct replies are not changed.
- **Changing it, in chat.** "make Telegram your main channel" and `/primary telegram|whatsapp|app`, handled before the model like the stop words, owner-only (never from a group or a guest). She confirms on both the old and the new channel. She refuses to pin a channel that is not connected right now, and says so.
- **Changing it, in the app.** A control in the Me tab showing the three channels, which are connected, and which is pinned. Backed by `GET` and `PUT /api/app/primary-channel`, through the CSRF and device-token path.
- **Audit.** A `primary_channel_changed` event with the old channel, the new channel and the source.

### Tests

The resolver across every combination of pinned, last-used and connected; the chat command and its owner-only guard; refusal to pin a disconnected channel; the endpoint with no-auth and CSRF (`tests/appNoAuthApi.test.js` style); the pin surviving a restart; the fallback note; and the app destination writing a notice.

## Phase 3: Delivery tests (A3)

### Constraint

WhatsApp allows one live session, so a test script cannot open its own connection. Real sends must go through the running bot.

### Design

- **The endpoint.** `POST /api/livecheck/deliver`, which calls the bot's own send paths (`sendOwnerText`, media delivery, the app notice feed) so the real code is tested. It sends only to the owner, only from a fixed list of kinds (text, long text, voice note, audio, PDF, PowerPoint, Word, images), and labels every message "livecheck". It stays closed unless a short-lived switch in the `state` table is open (30 minutes). The switch is opened only after the owner approves, by a script run on the server, with no restart and no config change. Opening and every send are audited.
- **Content from the real tools.** PDF from `make_pdf`, slides from `make_slides`, an image from `make_picture`, photos from `search_images`, the voice note from the speech path, audio from `send_audio`. `generate_image` is not used. How to make the Word document without a model call is settled in the plan.
- **Approval bound to the list.** `node scripts/livecheck.js --deliver <channel>` prints the exact batch and a fingerprint of it, and sends only when run again with `--approve <fingerprint>` that matches. One approval covers one channel.
- **Verdicts.** Machine-checked: the channel accepted it (a WhatsApp receipt on `owner_outbox.delivered_at`, a Telegram message id, a notice row and a phone fetch for the app) and nothing was duplicated or missing. Human-checked: a short prompt per item for what only the owner can see ("does the PDF open?", "does the voice note play?").
- **Recovery cases, guided.** Phone offline: the script tells the owner when to turn airplane mode on, sends one text, then asks them to turn it off; the text must arrive once. Restart mid-reply: a long reply is started and the bot is restarted partway through; it must arrive once, not twice. The restart is the one thing in this spec that takes her down briefly, and it needs the owner's yes at the time.
- **Fallback.** Tested by simulating a disconnected channel inside a test, not by disconnecting a real one.
- **Report.** A channel-by-kind matrix with machine and human verdicts, in `docs/audit/delivery-<date>.md`, counts and verdicts only.

## Phase 4: The toolbook (A5)

### Today

`docs/TOOLBOOK.md` is hand-written (2,093 lines) and says 117 Spectra tools; the registry offers about 157 with every key. She reads it at runtime through `lookup_toolbook` (`lib/spectra/actions.js:31`, parsed and cached by modification time), and `send_toolbook` attaches the PDF made by `scripts/render-toolbook.js`.

### Design

- **Generator.** `scripts/build-toolbook.js` builds the "Spectra tools" part of `docs/TOOLBOOK.md` from the registry (`lib/spectra/toolRegistry.js`): name, group (from `lib/spectra/toolGroups.js`), description and arguments from the tool definition, safety class from `classifyTool`, whether it needs a key, and its latest livecheck result and date.
- **Hand-written parts.** "Say it like", "Can fail when" and "Notes" live in override files, `docs/toolbook/<tool>.md`, merged into the entry. A tool with no override still gets a complete, correct entry with a plain line saying examples are not written yet. Part I, the 24 direct commands and the 72 WhatsApp commands stay hand-written; the totals line is generated.
- **Compatibility.** Generated entries keep the exact shape `lookup_toolbook` parses. The plan starts by reading that parser, and a test confirms she finds a sample of generated entries.
- **Missing tools.** The first build lists every registered tool the book lacks. For each, the real keys are used to run it through the livecheck, and its "You get back" and "Can fail when" come from what it returned.
- **Guard test.** Fails when a registered tool has no entry, an entry names a tool that no longer exists, the totals are wrong, or `docs/TOOLBOOK.md` differs from what `build-toolbook.js --check` would produce.
- **PDF.** The build runs the existing renderer and commits `docs/TOOLBOOK.pdf`.
- **Order.** Runs last, so the book describes the tools as they end up.

## Done criteria

1. The group bug has failing tests that now pass, covering every positive and negative case above.
2. The failure findings report is committed with counts only, every finding decided, and each fixed bug has a test.
3. The owner can pin a channel from chat and from the app; everything she starts herself follows the pin; the fallback note works; the pin survives a restart.
4. The delivery matrix shows machine and human verdicts for every kind on every channel, and the two recovery cases pass, or each failure is listed with a cause.
5. The toolbook is generated, its guard test passes, no registered tool is missing, and `lookup_toolbook` finds a sample of generated entries.
6. The existing suite is still green.
7. The owner has seen what changed and said yes before anything is merged, pushed or deployed.

## Risks and open points

- The group bug may have a cause the owner-lane reading does not show; the log search and the tests decide.
- The app channel for files needs the attachment path settled before the delivery matrix can cover it.
- The delivery endpoint is a new surface on a server whose dashboard has no auth. It is closed by default, owner-only, limited to a fixed list, and audited; the plan must test that it refuses everything else while closed.
- The restart-mid-reply test briefly takes her down and needs the owner's yes at that moment.
- Word documents without a model call, and the window for "app connected", are decided in the plan.
- Log mining on live data must stay on a backup copy and print counts only; the script's privacy rule is tested.
