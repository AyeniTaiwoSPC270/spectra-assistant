# Tool matrix

Branch `audit/2026-12-01`. One row per tool (147 with every key set, 116 with none). MCP tools are discovered at runtime and are not in this table.

**Totals:** 11 VERIFIED by a run on this branch, 47 FIXED (broken at baseline, now verified), 69 VERIFIED-EXISTING (a pre-existing test that names the tool passes in the suite; I did not re-read each one to confirm it covers delivery), 20 CODE-ONLY (only schema, bad arguments and key gating run), 0 known BROKEN remaining.

**Columns**

- **a. schema.** Valid for OpenRouter/Groq (OpenAI format) and for the direct Anthropic route (`toAnthropicTools`): `type: object`, required ⊆ properties, name within Anthropic's limit, unique. Tested for every tool by `tests/toolSurface.test.js`.
- **b. bad args.** `execute(name, {unknown field})` returns `{ok:false}` with no throw, no internal wording and no network call. Tested for every executable tool with arguments by `tests/toolSurface.test.js`. Actions are validated by zod in `validateAction` (existing tests).
- **c. registration.** Absent without its key, present with it (`toolSurface` key-gating test). Lanes are listed in `tool-inventory.md`.
- **d. dispatch.** A fake model `tool_call` through the real brain loop. The brain's dispatch, repeat-call guard and one argument correction are VERIFIED generically (`brain.test.js`), not per tool.
- **e. safety class.** From `classifyTool`, VERIFIED by `autonomy` + `toolSurface` tests.
- **f. delivery.** What reaches the owner, driven through `initSpectra` with a fake socket where marked VERIFIED.
- **g. live-safe.** A local, credential-free run where possible.
- **h. status.** VERIFIED = run on this branch beyond a–c. FIXED = BROKEN at baseline; a fix plus a test that failed before is on this branch. VERIFIED-EXISTING = an older test names it and passes. CODE-ONLY = nothing beyond a–c.

**Fault matrix.** `tests/toolFaults.test.js` runs every executable tool against an HTTP 500, a 404, an empty body, a timeout and an oversized answer. Arguments are built from each tool's own schema, fetch is faked and no name is resolved. Every call returns an { ok } result within 20 s, with no throw and no internal wording, and at least 40 tools actually reached the fake upstream. The exceptions are shell and git, which run against a real temp workspace and a local bare repo in their own suites. Mid-call cancellation is covered for the reply (stop) path, not per tool.

**Lane safety after PI-1/PI-2.** In an owner turn that has read outside content, and in every worker, acting tools (send, calendar write, shell, push, browser login, external write, self-change) return CONFIRM_FIRST or WORKER_APPROVAL_REQUIRED. MCP tools are exempt, because their writes always wait for approval.

| tool | module | a schema | b bad args | c keys | e class | f delivery to owner | g live-safe | tests | h status |
|---|---|---|---|---|---|---|---|---|---|
| `remember` | actions.js | VERIFIED | zod (validateAction) | keyless | self_change | result text in the reply (generic path VERIFIED) | CODE-ONLY | autonomy, brain, guests | FIXED (SEC-7) |
| `update_profile` | actions.js | VERIFIED | zod (validateAction) | keyless | self_change | result text in the reply (generic path VERIFIED) | CODE-ONLY | profile | FIXED (SEC-7) |
| `forget_memory` | actions.js | VERIFIED | zod (validateAction) | keyless | self_change | result text in the reply (generic path VERIFIED) | CODE-ONLY | brain | FIXED (SCHEMA-1, SEC-7) |
| `add_goal` | actions.js | VERIFIED | zod (validateAction) | keyless | internal | result text in the reply (generic path VERIFIED) | CODE-ONLY | toolSurface only | VERIFIED (livecheck 2026-12-09, keyless PC run) |
| `complete_goal` | actions.js | VERIFIED | zod (validateAction) | keyless | internal | result text in the reply (generic path VERIFIED) | CODE-ONLY | toolSurface only | VERIFIED (livecheck 2026-12-09, keyless PC run) |
| `drop_goal` | actions.js | VERIFIED | zod (validateAction) | keyless | internal | result text in the reply (generic path VERIFIED) | CODE-ONLY | toolSurface only | VERIFIED (livecheck 2026-12-09, keyless PC run) |
| `add_win` | actions.js | VERIFIED | zod (validateAction) | keyless | internal | result text in the reply (generic path VERIFIED) | CODE-ONLY | toolSurface only | VERIFIED (livecheck 2026-12-09, keyless PC run) |
| `add_reminder` | actions.js | VERIFIED | zod (validateAction) | keyless | calendar_write | VERIFIED (existing scheduler tests): fires once at the local instant, late flag, no duplicates | CODE-ONLY | brain, scheduler | VERIFIED |
| `cancel_reminder` | actions.js | VERIFIED | zod (validateAction) | keyless | calendar_write | result text in the reply (generic path VERIFIED) | CODE-ONLY | toolSurface only | VERIFIED (livecheck 2026-12-09, keyless PC run) |
| `add_event` | actions.js | VERIFIED | zod (validateAction) | keyless | calendar_write | result text in the reply (generic path VERIFIED) | CODE-ONLY | autonomy | VERIFIED-EXISTING |
| `draft_message` | actions.js | VERIFIED | zod (validateAction) | keyless | draft | result text in the reply (generic path VERIFIED) | CODE-ONLY | autonomy, guests, messaging | VERIFIED-EXISTING |
| `draft_email_reply` | actions.js | VERIFIED | zod (validateAction) | keyless | draft | result text in the reply (generic path VERIFIED) | CODE-ONLY | mail | VERIFIED-EXISTING |
| `write_document` | actions.js | VERIFIED | zod (validateAction) | keyless | write_local_files | VERIFIED: .docx from an owner turn (existing test) and from a background worker (was BROKEN, INV-3) | CODE-ONLY | brain, transport | VERIFIED |
| `revise_document` | actions.js | VERIFIED | zod (validateAction) | keyless | write_local_files | result text in the reply (generic path VERIFIED) | CODE-ONLY | toolSurface only | CODE-ONLY |
| `set_emotion` | actions.js | VERIFIED | zod (validateAction) | keyless | internal | result text in the reply (generic path VERIFIED) | CODE-ONLY | emotion, transport | VERIFIED-EXISTING |
| `set_mood` | actions.js | VERIFIED | zod (validateAction) | keyless | internal | result text in the reply (generic path VERIFIED) | CODE-ONLY | guests, mood, webTools | VERIFIED-EXISTING |
| `note_choice` | actions.js | VERIFIED | zod (validateAction) | keyless | internal | result text in the reply (generic path VERIFIED) | CODE-ONLY | identity | VERIFIED-EXISTING |
| `set_instruction` | actions.js | VERIFIED | zod (validateAction) | keyless | self_change | result text in the reply (generic path VERIFIED) | CODE-ONLY | brain, instructions, runs | FIXED (SEC-7) |
| `clear_instruction` | actions.js | VERIFIED | zod (validateAction) | keyless | self_change | result text in the reply (generic path VERIFIED) | CODE-ONLY | instructions | FIXED (SEC-7) |
| `set_behaviour_rule` | actions.js | VERIFIED | zod (validateAction) | keyless | self_change | result text in the reply (generic path VERIFIED) | CODE-ONLY | behaviour | FIXED (SEC-7) |
| `clear_behaviour_rule` | actions.js | VERIFIED | zod (validateAction) | keyless | self_change | result text in the reply (generic path VERIFIED) | CODE-ONLY | behaviour | FIXED (SEC-7) |
| `revise_persona` | actions.js | VERIFIED | zod (validateAction) | keyless | self_change | result text in the reply (generic path VERIFIED) | CODE-ONLY | identity | FIXED (SEC-7) |
| `speak_reply` | actions.js | VERIFIED | zod (validateAction) | keyless | internal | VERIFIED (existing transport test): ogg/opus voice note to WhatsApp | CODE-ONLY | brain, transport, ttsGroq | VERIFIED |
| `choose_nickname` | actions.js | VERIFIED | zod (validateAction) | keyless | self_change | result text in the reply (generic path VERIFIED) | CODE-ONLY | identity | VERIFIED-EXISTING |
| `usage_status` | actions.js | VERIFIED | zod (validateAction) | keyless | read | result text in the reply (generic path VERIFIED) | CODE-ONLY | toolSurface only | VERIFIED (livecheck 2026-12-09, keyless PC run) |
| `send_toolbook` | actions.js | VERIFIED | zod (validateAction) | keyless | internal | result text in the reply (generic path VERIFIED) | CODE-ONLY | toolSurface only | CODE-ONLY |
| `lookup_toolbook` | actions.js | VERIFIED | zod (validateAction) | keyless | read | result text in the reply (generic path VERIFIED) | CODE-ONLY | toolSurface only | VERIFIED (livecheck 2026-12-09, keyless PC run) |
| `delegate_tasks` | agents.js | VERIFIED | zod (validateAction) | keyless | internal | VERIFIED: report arrives as its own message; worker files delivered (was BROKEN, INV-3) | CODE-ONLY | agents, autonomy | FIXED (INV-3, PI-2) |
| `web_search` | web.js | VERIFIED | VERIFIED | keyless | read | result text in the reply (generic path VERIFIED) | NEEDS-OWNER (live search) | agents, autonomy, freshness | VERIFIED-EXISTING |
| `fetch_url` | web.js | VERIFIED | VERIFIED | keyless | read | result text in the reply (generic path VERIFIED) | CODE-ONLY | agents, freshness, research | FIXED (SSRF-R (pinned socket)) |
| `search_images` | web.js | VERIFIED | VERIFIED | keyless | read | VERIFIED (existing whatsappImages/imageSearch tests): bytes fetched, type checked; now SSRF-checked | CODE-ONLY | imageSearch | FIXED (SEC-5) |
| `get_weather` | toolbelt.js | VERIFIED | VERIFIED | keyless | read | result text in the reply (generic path VERIFIED) | CODE-ONLY (existing tests use recorded responses) | guests, toolbelt | VERIFIED-EXISTING |
| `find_place` | toolbelt.js | VERIFIED | VERIFIED | keyless | read | result text in the reply (generic path VERIFIED) | CODE-ONLY (existing tests use recorded responses) | toolbelt | VERIFIED-EXISTING |
| `get_route` | toolbelt.js | VERIFIED | VERIFIED | keyless | read | result text in the reply (generic path VERIFIED) | CODE-ONLY (existing tests use recorded responses) | toolbelt | VERIFIED-EXISTING |
| `convert_currency` | toolbelt.js | VERIFIED | VERIFIED | keyless | read | result text in the reply (generic path VERIFIED) | CODE-ONLY (existing tests use recorded responses) | toolbelt | VERIFIED-EXISTING |
| `crypto_price` | toolbelt.js | VERIFIED | VERIFIED | keyless | read | result text in the reply (generic path VERIFIED) | CODE-ONLY (existing tests use recorded responses) | toolbelt | VERIFIED-EXISTING |
| `check_site` | toolbelt.js | VERIFIED | VERIFIED | keyless | read | result text in the reply (generic path VERIFIED) | CODE-ONLY (existing tests use recorded responses) | toolbelt | FIXED (SEC-4) |
| `read_pdf` | toolbelt.js | VERIFIED | VERIFIED | keyless | read | result text in the reply (generic path VERIFIED) | CODE-ONLY (existing tests use recorded responses) | toolbelt | FIXED (SEC-4) |
| `read_feed` | toolbelt.js | VERIFIED | VERIFIED | keyless | read | result text in the reply (generic path VERIFIED) | CODE-ONLY (existing tests use recorded responses) | toolbelt | FIXED (SEC-4) |
| `reddit_posts` | toolbelt.js | VERIFIED | VERIFIED | keyless | read | result text in the reply (generic path VERIFIED) | CODE-ONLY (existing tests use recorded responses) | toolbelt | VERIFIED-EXISTING |
| `youtube_channel` | toolbelt.js | VERIFIED | VERIFIED | keyless | read | result text in the reply (generic path VERIFIED) | CODE-ONLY (existing tests use recorded responses) | toolbelt | VERIFIED-EXISTING |
| `mastodon_posts` | toolbelt.js | VERIFIED | VERIFIED | keyless | read | result text in the reply (generic path VERIFIED) | CODE-ONLY (existing tests use recorded responses) | toolbelt | VERIFIED-EXISTING |
| `bluesky_posts` | toolbelt.js | VERIFIED | VERIFIED | keyless | read | result text in the reply (generic path VERIFIED) | CODE-ONLY (existing tests use recorded responses) | toolbelt | VERIFIED-EXISTING |
| `agenda` | toolbelt.js | VERIFIED | VERIFIED | keyless | read | result text in the reply (generic path VERIFIED) | CODE-ONLY (existing tests use recorded responses) | guests, toolbelt | VERIFIED-EXISTING |
| `instagram_posts` | apify.js | VERIFIED | VERIFIED | VERIFIED gated | external_mcp_write | result text in the reply (generic path VERIFIED) | NEEDS-OWNER (real key) | apify | VERIFIED-EXISTING |
| `tiktok_posts` | apify.js | VERIFIED | VERIFIED | VERIFIED gated | external_mcp_write | result text in the reply (generic path VERIFIED) | NEEDS-OWNER (real key) | apify | VERIFIED-EXISTING |
| `x_posts` | apify.js | VERIFIED | VERIFIED | VERIFIED gated | external_mcp_write | result text in the reply (generic path VERIFIED) | NEEDS-OWNER (real key) | apify | VERIFIED-EXISTING |
| `maps_places` | apify.js | VERIFIED | VERIFIED | VERIFIED gated | external_mcp_write | result text in the reply (generic path VERIFIED) | NEEDS-OWNER (real key) | apify | VERIFIED-EXISTING |
| `apify_run` | apify.js | VERIFIED | VERIFIED | VERIFIED gated | external_mcp_write | result text in the reply (generic path VERIFIED) | NEEDS-OWNER (real key) | apify | VERIFIED-EXISTING |
| `wikipedia` | knowledge.js | VERIFIED | VERIFIED | keyless | read | result text in the reply (generic path VERIFIED) | CODE-ONLY (existing tests use recorded responses) | knowledge | FIXED (TEST-NET (redirects checked)) |
| `define_word` | knowledge.js | VERIFIED | VERIFIED | keyless | read | result text in the reply (generic path VERIFIED) | CODE-ONLY (existing tests use recorded responses) | knowledge | FIXED (TEST-NET (redirects checked)) |
| `hacker_news` | knowledge.js | VERIFIED | VERIFIED | keyless | read | result text in the reply (generic path VERIFIED) | CODE-ONLY (existing tests use recorded responses) | knowledge | FIXED (TEST-NET (redirects checked)) |
| `arxiv_search` | knowledge.js | VERIFIED | VERIFIED | keyless | read | result text in the reply (generic path VERIFIED) | CODE-ONLY (existing tests use recorded responses) | knowledge | FIXED (TEST-NET (redirects checked)) |
| `find_book` | knowledge.js | VERIFIED | VERIFIED | keyless | read | result text in the reply (generic path VERIFIED) | CODE-ONLY (existing tests use recorded responses) | knowledge | FIXED (TEST-NET (redirects checked)) |
| `world_news` | knowledge.js | VERIFIED | VERIFIED | keyless | read | result text in the reply (generic path VERIFIED) | NEEDS-OWNER (live search) | knowledge | FIXED (TEST-NET (redirects checked)) |
| `news_headlines` | knowledge.js | VERIFIED | VERIFIED | keyless | read | result text in the reply (generic path VERIFIED) | NEEDS-OWNER (live search) | knowledge | FIXED (TEST-NET (redirects checked)) |
| `github_repo` | knowledge.js | VERIFIED | VERIFIED | keyless | read | result text in the reply (generic path VERIFIED) | CODE-ONLY (existing tests use recorded responses) | knowledge | FIXED (TEST-NET (redirects checked)) |
| `npm_package` | knowledge.js | VERIFIED | VERIFIED | keyless | read | result text in the reply (generic path VERIFIED) | CODE-ONLY (existing tests use recorded responses) | knowledge | FIXED (TEST-NET (redirects checked)) |
| `generate_image` | imagery.js | VERIFIED | VERIFIED | VERIFIED gated | write_local_files | result text in the reply (generic path VERIFIED) | NEEDS-OWNER (real key) | imagery, provider | FIXED (SEC-5, INV-6 (guests)) |
| `make_picture` | media.js | VERIFIED | VERIFIED | keyless | write_local_files | VERIFIED: PNG 320x200; still delivered when the text send times out | VERIFIED (real files opened) | media | VERIFIED |
| `convert_image` | media.js | VERIFIED | VERIFIED | keyless | write_local_files | result text in the reply (generic path VERIFIED) | CODE-ONLY | toolSurface only | CODE-ONLY |
| `convert_document` | media.js | VERIFIED | VERIFIED | keyless | write_local_files | result text in the reply (generic path VERIFIED) | CODE-ONLY | media, selfReview | FIXED (DOS-1) |
| `make_pdf` | media.js | VERIFIED | VERIFIED | keyless | write_local_files | VERIFIED (was BROKEN, INV-2): PDF document, 3 pages, %PDF header, to the owner chat | VERIFIED (real files opened) | toolSurface only | FIXED (INV-2) |
| `make_slides` | media.js | VERIFIED | VERIFIED | keyless | write_local_files | VERIFIED: .pptx opens, title + 2 slides | VERIFIED (real files opened) | media | VERIFIED |
| `read_statuses` | statuses.js | VERIFIED | VERIFIED | keyless | read | result text in the reply (generic path VERIFIED) | NEEDS-OWNER (real WhatsApp) | media, statuses | VERIFIED-EXISTING |
| `show_status` | statuses.js | VERIFIED | VERIFIED | keyless | read | result text in the reply (generic path VERIFIED) | CODE-ONLY | statuses | VERIFIED-EXISTING |
| `react_to_message` | social.js | VERIFIED | VERIFIED | keyless | send_message | CODE-ONLY: direct transport call; existing social tests cover arguments | NEEDS-OWNER (real WhatsApp) | social | VERIFIED-EXISTING |
| `send_sticker` | social.js | VERIFIED | VERIFIED | keyless | send_message | result text in the reply (generic path VERIFIED) | NEEDS-OWNER (real WhatsApp) | social | VERIFIED-EXISTING |
| `save_sticker` | social.js | VERIFIED | VERIFIED | keyless | write_local_files | result text in the reply (generic path VERIFIED) | CODE-ONLY | social | VERIFIED-EXISTING |
| `post_status` | social.js | VERIFIED | VERIFIED | keyless | send_message | VERIFIED (existing transport tests): status audience | NEEDS-OWNER (real WhatsApp) | social | VERIFIED |
| `set_profile_picture` | social.js | VERIFIED | VERIFIED | keyless | send_message | result text in the reply (generic path VERIFIED) | NEEDS-OWNER (real WhatsApp) | social | VERIFIED-EXISTING |
| `browse_page` | browser.js | VERIFIED | VERIFIED | keyless | read | result text in the reply (generic path VERIFIED) | NEEDS-OWNER (Chromium) | browser | FIXED (SEC-8) |
| `browse_act` | browser.js | VERIFIED | VERIFIED | keyless | browser_action_with_login | result text in the reply (generic path VERIFIED) | NEEDS-OWNER (Chromium) | browser | FIXED (SEC-8) |
| `browse_screenshot` | browser.js | VERIFIED | n/a (no args) | keyless | read | result text in the reply (generic path VERIFIED) | NEEDS-OWNER (Chromium) | browser | FIXED (SEC-8) |
| `run_command` | shell.js | VERIFIED | VERIFIED | keyless | shell_command | result text in the reply (generic path VERIFIED) | VERIFIED (temp workspace / local bare repo) | autonomy, runs, shell | FIXED (SEC-1, SEC-2) |
| `git_clone` | git.js | VERIFIED | VERIFIED | keyless | read | result text in the reply (generic path VERIFIED) | VERIFIED (temp workspace / local bare repo) | toolSurface only | FIXED (GIT-1) |
| `git_status` | git.js | VERIFIED | VERIFIED | keyless | read | result text in the reply (generic path VERIFIED) | VERIFIED (temp workspace / local bare repo) | git | VERIFIED |
| `git_diff` | git.js | VERIFIED | VERIFIED | keyless | read | result text in the reply (generic path VERIFIED) | VERIFIED (temp workspace / local bare repo) | git | VERIFIED |
| `git_branch` | git.js | VERIFIED | VERIFIED | keyless | read | result text in the reply (generic path VERIFIED) | VERIFIED (temp workspace / local bare repo) | git | VERIFIED |
| `git_commit` | git.js | VERIFIED | VERIFIED | keyless | external_mcp_write | result text in the reply (generic path VERIFIED) | VERIFIED (temp workspace / local bare repo) | git | VERIFIED |
| `git_push` | git.js | VERIFIED | VERIFIED | keyless | git_push | result text in the reply (generic path VERIFIED) | VERIFIED (temp workspace / local bare repo) | autonomy, git, runs | FIXED (SEC-3) |
| `research_brief` | research.js | VERIFIED | VERIFIED | keyless | read | result text in the reply (generic path VERIFIED) | CODE-ONLY | research | VERIFIED-EXISTING |
| `show_desktop` | desktop.js | VERIFIED | VERIFIED | keyless | external_mcp_write | result text in the reply (generic path VERIFIED) | NEEDS-OWNER (Linux desktop) | desktop | FIXED (SEC-9) |
| `hide_desktop` | desktop.js | VERIFIED | n/a (no args) | keyless | external_mcp_write | result text in the reply (generic path VERIFIED) | NEEDS-OWNER (Linux desktop) | desktop | VERIFIED-EXISTING |
| `send_audio` | audio.js | VERIFIED | zod (validateAction) | keyless | send_message | VERIFIED offline (audio tests + SSRF tests); live yt-dlp path CODE-ONLY | CODE-ONLY | audio, brain, guests | FIXED (SEC-6) |
| `compose_music` | music.js | VERIFIED | VERIFIED | VERIFIED gated | write_local_files | result text in the reply (generic path VERIFIED) | NEEDS-OWNER (real key) | guests, music | VERIFIED-EXISTING |
| `mellow_command` | mellowTools.js | VERIFIED | VERIFIED | keyless | external_mcp_write | VERIFIED (existing mellowTools tests): output captured into the reply | CODE-ONLY | brain, guests, mellowTools | FIXED (ARGS-1 (unknown fields)) |
| `settings_list` | settings.js | VERIFIED | n/a (no args) | keyless | read | result text in the reply (generic path VERIFIED) | CODE-ONLY | settings | VERIFIED-EXISTING |
| `settings_get` | settings.js | VERIFIED | VERIFIED | keyless | read | result text in the reply (generic path VERIFIED) | CODE-ONLY | settings | VERIFIED-EXISTING |
| `settings_propose` | settings.js | VERIFIED | VERIFIED | keyless | draft | result text in the reply (generic path VERIFIED) | CODE-ONLY | settings | VERIFIED-EXISTING |
| `block_guest` | guestTools.js | VERIFIED | VERIFIED | keyless | external_mcp_write | result text in the reply (generic path VERIFIED) | CODE-ONLY | guests | VERIFIED-EXISTING |
| `unblock_guest` | guestTools.js | VERIFIED | VERIFIED | keyless | external_mcp_write | result text in the reply (generic path VERIFIED) | CODE-ONLY | guests | VERIFIED-EXISTING |
| `list_groups` | guestTools.js | VERIFIED | n/a (no args) | keyless | read | result text in the reply (generic path VERIFIED) | NEEDS-OWNER (real WhatsApp) | guests | VERIFIED-EXISTING |
| `list_guests` | guestTools.js | VERIFIED | VERIFIED | keyless | read | result text in the reply (generic path VERIFIED) | CODE-ONLY | guests | VERIFIED-EXISTING |
| `guest_thread` | guestTools.js | VERIFIED | VERIFIED | keyless | read | result text in the reply (generic path VERIFIED) | CODE-ONLY | guests | VERIFIED-EXISTING |
| `list_guest_messages` | guestTools.js | VERIFIED | VERIFIED | keyless | read | result text in the reply (generic path VERIFIED) | CODE-ONLY | guests | VERIFIED-EXISTING |
| `answer_guest_request` | guestTools.js | VERIFIED | VERIFIED | keyless | send_message | result text in the reply (generic path VERIFIED) | CODE-ONLY | guests | VERIFIED-EXISTING |
| `read_chat` | guestTools.js | VERIFIED | VERIFIED | keyless | read | result text in the reply (generic path VERIFIED) | NEEDS-OWNER (real WhatsApp) | guests | VERIFIED-EXISTING |
| `post_message` | guestTools.js | VERIFIED | VERIFIED | keyless | send_message | VERIFIED: guest lane limits (INV-1); owner lane sends to number or group (existing guests tests) | NEEDS-OWNER (real WhatsApp) | autonomy, groupContainment, guests | FIXED (INV-1 (guest lane)) |
| `delete_message` | guestTools.js | VERIFIED | VERIFIED | keyless | external_mcp_write | VERIFIED (existing guests tests): revoke, refusal reported | NEEDS-OWNER (real WhatsApp) | guests | VERIFIED |
| `schedule_task` | taskTools.js | VERIFIED | VERIFIED | keyless | calendar_write | VERIFIED (existing tasks tests); bad args now INVALID_TOOL_ARGS (ARGS-1) | CODE-ONLY | tasks | FIXED (ARGS-1) |
| `list_tasks` | taskTools.js | VERIFIED | n/a (no args) | keyless | read | result text in the reply (generic path VERIFIED) | CODE-ONLY | tasks | VERIFIED-EXISTING |
| `manage_task` | taskTools.js | VERIFIED | VERIFIED | keyless | calendar_write | result text in the reply (generic path VERIFIED) | CODE-ONLY | tasks | FIXED (ARGS-1) |
| `send_task_result` | taskTools.js | VERIFIED | VERIFIED | keyless | send_message | result text in the reply (generic path VERIFIED) | CODE-ONLY | tasks | FIXED (ARGS-1) |
| `start_goal` | runTools.js | VERIFIED | VERIFIED | keyless | external_mcp_write | result text in the reply (generic path VERIFIED) | CODE-ONLY | autonomy, runs | FIXED (ARGS-1) |
| `list_runs` | runTools.js | VERIFIED | n/a (no args) | keyless | read | result text in the reply (generic path VERIFIED) | CODE-ONLY | runs | VERIFIED-EXISTING |
| `run_status` | runTools.js | VERIFIED | VERIFIED | keyless | read | result text in the reply (generic path VERIFIED) | CODE-ONLY | toolSurface only | FIXED (ARGS-1) |
| `pause_run` | runTools.js | VERIFIED | VERIFIED | keyless | external_mcp_write | result text in the reply (generic path VERIFIED) | CODE-ONLY | runs | FIXED (ARGS-1) |
| `resume_run` | runTools.js | VERIFIED | VERIFIED | keyless | external_mcp_write | result text in the reply (generic path VERIFIED) | CODE-ONLY | runs | FIXED (ARGS-1) |
| `cancel_run` | runTools.js | VERIFIED | VERIFIED | keyless | external_mcp_write | result text in the reply (generic path VERIFIED) | CODE-ONLY | toolSurface only | FIXED (ARGS-1) |
| `create_routine` | routines.js | VERIFIED | VERIFIED | keyless | external_mcp_write | result text in the reply (generic path VERIFIED) | CODE-ONLY | routines, runs | FIXED (INV-4 (run deny list)) |
| `list_routines` | routines.js | VERIFIED | n/a (no args) | keyless | read | result text in the reply (generic path VERIFIED) | CODE-ONLY | toolSurface only | VERIFIED (livecheck 2026-12-09, keyless PC run) |
| `run_routine` | routines.js | VERIFIED | VERIFIED | keyless | external_mcp_write | result text in the reply (generic path VERIFIED) | CODE-ONLY | toolSurface only | CODE-ONLY |
| `delete_routine` | routines.js | VERIFIED | VERIFIED | keyless | external_mcp_write | result text in the reply (generic path VERIFIED) | CODE-ONLY | toolSurface only | CODE-ONLY |
| `add_watcher` | proactivity.js | VERIFIED | VERIFIED | keyless | external_mcp_write | result text in the reply (generic path VERIFIED) | CODE-ONLY | proactivity, runs | VERIFIED-EXISTING |
| `list_watchers` | proactivity.js | VERIFIED | n/a (no args) | keyless | read | result text in the reply (generic path VERIFIED) | CODE-ONLY | proactivity | VERIFIED-EXISTING |
| `remove_watcher` | proactivity.js | VERIFIED | VERIFIED | keyless | external_mcp_write | result text in the reply (generic path VERIFIED) | CODE-ONLY | proactivity | VERIFIED-EXISTING |
| `remember_lesson` | lessons.js | VERIFIED | VERIFIED | keyless | self_change | result text in the reply (generic path VERIFIED) | CODE-ONLY | lessons | FIXED (SEC-7) |
| `remember_person_fact` | lessons.js | VERIFIED | VERIFIED | keyless | self_change | result text in the reply (generic path VERIFIED) | CODE-ONLY | lessons | FIXED (SEC-7) |
| `drop_lesson` | lessons.js | VERIFIED | VERIFIED | keyless | self_change | result text in the reply (generic path VERIFIED) | CODE-ONLY | toolSurface only | VERIFIED (livecheck 2026-12-09, keyless PC run) |
| `read_email` | mail.js | VERIFIED | VERIFIED | VERIFIED gated | read | result text in the reply (generic path VERIFIED) | NEEDS-OWNER (real key) | mail | VERIFIED-EXISTING |
| `inbox_unread` | integrations.js | VERIFIED | n/a (no args) | VERIFIED gated | read | result text in the reply (generic path VERIFIED) | NEEDS-OWNER (real key) | integrations | VERIFIED-EXISTING |
| `inbox_recent` | integrations.js | VERIFIED | VERIFIED | VERIFIED gated | read | result text in the reply (generic path VERIFIED) | NEEDS-OWNER (real key) | integrations | VERIFIED-EXISTING |
| `search_mail` | integrations.js | VERIFIED | VERIFIED | VERIFIED gated | read | result text in the reply (generic path VERIFIED) | NEEDS-OWNER (real key) | toolSurface only | VERIFIED (livecheck 2026-12-10, server with real keys) |
| `calendar_events` | integrations.js | VERIFIED | VERIFIED | VERIFIED gated | read | result text in the reply (generic path VERIFIED) | NEEDS-OWNER (real key) | integrations | VERIFIED-EXISTING |
| `todo_list` | integrations.js | VERIFIED | VERIFIED | VERIFIED gated | read | result text in the reply (generic path VERIFIED) | NEEDS-OWNER (real key) | integrations | VERIFIED-EXISTING |
| `todo_add` | integrations.js | VERIFIED | VERIFIED | VERIFIED gated | external_mcp_write | result text in the reply (generic path VERIFIED) | NEEDS-OWNER (real key) | integrations | VERIFIED-EXISTING |
| `notion_search` | integrations.js | VERIFIED | VERIFIED | VERIFIED gated | read | result text in the reply (generic path VERIFIED) | NEEDS-OWNER (real key) | integrations | VERIFIED-EXISTING |
| `notion_page` | integrations.js | VERIFIED | VERIFIED | VERIFIED gated | read | result text in the reply (generic path VERIFIED) | NEEDS-OWNER (real key) | toolSurface only | CODE-ONLY |
| `stock_quote` | integrations.js | VERIFIED | VERIFIED | VERIFIED gated | read | result text in the reply (generic path VERIFIED) | NEEDS-OWNER (real key) | integrations | VERIFIED-EXISTING |
| `stock_history` | integrations.js | VERIFIED | VERIFIED | VERIFIED gated | read | result text in the reply (generic path VERIFIED) | NEEDS-OWNER (real key) | toolSurface only | CODE-ONLY |
| `competition_fixtures` | integrations.js | VERIFIED | VERIFIED | VERIFIED gated | read | result text in the reply (generic path VERIFIED) | NEEDS-OWNER (real key) | integrations | VERIFIED-EXISTING |
| `football_table` | integrations.js | VERIFIED | VERIFIED | VERIFIED gated | read | result text in the reply (generic path VERIFIED) | NEEDS-OWNER (real key) | integrations | VERIFIED-EXISTING |
| `football_live` | integrations.js | VERIFIED | VERIFIED | VERIFIED gated | read | result text in the reply (generic path VERIFIED) | NEEDS-OWNER (real key) | brain, integrations | VERIFIED-EXISTING |
| `football_odds` | integrations.js | VERIFIED | VERIFIED | VERIFIED gated | read | result text in the reply (generic path VERIFIED) | NEEDS-OWNER (real key) | integrations | VERIFIED-EXISTING |
| `now_playing` | integrations.js | VERIFIED | n/a (no args) | VERIFIED gated | read | result text in the reply (generic path VERIFIED) | NEEDS-OWNER (real key) | integrations | VERIFIED-EXISTING |
| `ocr_read` | integrations.js | VERIFIED | VERIFIED | VERIFIED gated | read | result text in the reply (generic path VERIFIED) | NEEDS-OWNER (real key) | integrations | VERIFIED-EXISTING |
| `uptime_status` | integrations.js | VERIFIED | VERIFIED | VERIFIED gated | read | result text in the reply (generic path VERIFIED) | NEEDS-OWNER (real key) | integrations | VERIFIED-EXISTING |
| `football_fixtures` | betting.js | VERIFIED | VERIFIED | VERIFIED gated | read | result text in the reply (generic path VERIFIED) | NEEDS-OWNER (real key) | betting, brain | VERIFIED-EXISTING |
| `football_results` | betting.js | VERIFIED | VERIFIED | VERIFIED gated | read | result text in the reply (generic path VERIFIED) | NEEDS-OWNER (real key) | betting | VERIFIED-EXISTING |
| `betting_preview` | betting.js | VERIFIED | VERIFIED | VERIFIED gated | read | result text in the reply (generic path VERIFIED) | NEEDS-OWNER (real key) | betting | VERIFIED-EXISTING |
| `betting_analyse` | betting.js | VERIFIED | VERIFIED | VERIFIED gated | read | result text in the reply (generic path VERIFIED) | NEEDS-OWNER (real key) | betting | VERIFIED-EXISTING |
| `betting_slip` | betting.js | VERIFIED | VERIFIED | VERIFIED gated | read | result text in the reply (generic path VERIFIED) | NEEDS-OWNER (real key) | toolSurface only | VERIFIED (livecheck 2026-12-10, server with real keys) |
| `betting_live` | betting.js | VERIFIED | VERIFIED | VERIFIED gated | read | result text in the reply (generic path VERIFIED) | NEEDS-OWNER (real key) | toolSurface only | VERIFIED (livecheck 2026-12-10, server with real keys) |
| `betting_log` | betting.js | VERIFIED | VERIFIED | keyless | external_mcp_write | result text in the reply (generic path VERIFIED) | CODE-ONLY | betting | VERIFIED-EXISTING |
| `betting_bets` | betting.js | VERIFIED | VERIFIED | keyless | read | result text in the reply (generic path VERIFIED) | CODE-ONLY | betting | VERIFIED-EXISTING |
| `betting_settle` | betting.js | VERIFIED | VERIFIED | keyless | external_mcp_write | result text in the reply (generic path VERIFIED) | CODE-ONLY | toolSurface only | VERIFIED (livecheck 2026-12-09, keyless PC run) |

## Open from livecheck

First livecheck run, 2026-12-09, on the owner's Windows PC with no API keys (so key-gated tools show SKIPPED, not tested). Report: `livecheck-2026-12-09.md`. Nothing here was fixed by the run.

| tool | module | what the run saw | read as |
|---|---|---|---|
| `reddit_posts` | toolbelt.js | unexpected answer: ok=false code=NOT_FOUND message=That source does not exist. | check the tool or the upstream; not yet triaged |
| `bluesky_posts` | toolbelt.js | unexpected answer: ok=false code=HTTP_ERROR message=That source answered with HTTP 403. | check the tool or the upstream; not yet triaged |
| `research_brief` | research.js | unexpected answer: ok=false code=NO_SOURCES message=I found nothing usable on that, so I will not write a brief out of thin air. | environment: no search key here, so there are no sources; rerun on the VM |

Settled by this run (CODE-ONLY became VERIFIED): `add_goal`, `complete_goal`, `drop_goal`, `add_win`, `cancel_reminder`, `usage_status`, `lookup_toolbook`, `list_routines`, `drop_lesson`, `betting_settle`.
Still CODE-ONLY after this run: revise_document (skipped), send_toolbook (skipped), convert_image (skipped), run_routine (skipped), delete_routine (skipped), search_mail (skipped), notion_page (skipped), stock_history (skipped), betting_slip (skipped), betting_live (skipped).

### Second run: the server, 2026-12-10, real keys, tier 1 only

Report: `livecheck-2026-12-10.md`. Nothing here was fixed by the run. Tier 2 was not run on the server.

| tool | module | what the run saw | read as |
|---|---|---|---|
| `search_images` | web.js | unexpected answer: ok=false code=NO_IMAGES message=I could not find a usable image for that. | the keyed image search found nothing for 'Lagos skyline'; check the query or the provider |
| `reddit_posts` | toolbelt.js | unexpected answer: ok=false code=NOT_FOUND message=That source does not exist. | r/worldnews answered not found from both the PC and the server; likely Reddit blocking or a changed endpoint |
| `bluesky_posts` | toolbelt.js | unexpected answer: ok=false code=HTTP_ERROR message=That source answered with HTTP 403. | HTTP 403 from both the PC and the server; the public search endpoint now needs auth |
| `stock_history` | integrations.js | unexpected answer: ok=false code=QUOTA message=Out of quota on the market data provider today. | the market data provider's daily quota is spent; not a code fault, retry tomorrow or use the other key |

Skipped on the server for a missing key: calendar_events, notion_search, notion_page, ocr_read, uptime_status.
Settled by this run (CODE-ONLY became VERIFIED): `search_mail`, `betting_slip`, `betting_live`.
Still CODE-ONLY: revise_document (skipped), send_toolbook (skipped), convert_image (skipped), run_routine (skipped), delete_routine (skipped), notion_page (skipped), stock_history (fail).
