# Tool matrix

Branch `audit/2026-12-01`. One row per tool (147 with every key set, 116 with none). MCP tools are discovered at runtime and are not in this table.

**Totals:** 12 VERIFIED by a run on this branch, 26 FIXED (broken at baseline, now verified), 89 VERIFIED-EXISTING (a pre-existing test that names the tool passes in the suite; I did not re-read each one to confirm it covers delivery), 20 CODE-ONLY (only schema, bad arguments and key gating run), 0 known BROKEN remaining.

**Columns**

- **a. schema.** Valid for OpenRouter/Groq (OpenAI format) and for the direct Anthropic route (`toAnthropicTools`): `type: object`, required ⊆ properties, name within Anthropic's limit, unique. Tested for every tool by `tests/toolSurface.test.js`.
- **b. bad args.** `execute(name, {unknown field})` returns `{ok:false}` with no throw, no internal wording and no network call. Tested for every executable tool with arguments by `tests/toolSurface.test.js`. Actions are validated by zod in `validateAction` (existing tests).
- **c. registration.** Absent without its key, present with it (`toolSurface` key-gating test). Lanes are listed in `tool-inventory.md`.
- **d. dispatch.** A fake model `tool_call` through the real brain loop. The brain's dispatch, repeat-call guard and one argument correction are VERIFIED generically (`brain.test.js`), not per tool.
- **e. safety class.** From `classifyTool`, VERIFIED by `autonomy` + `toolSurface` tests.
- **f. delivery.** What reaches the owner, driven through `initSpectra` with a fake socket where marked VERIFIED.
- **g. live-safe.** A local, credential-free run where possible.
- **h. status.** VERIFIED = run on this branch beyond a–c. FIXED = BROKEN at baseline; a fix plus a test that failed before is on this branch. VERIFIED-EXISTING = an older test names it and passes. CODE-ONLY = nothing beyond a–c.

Not done per tool, and stated plainly: timeout, upstream 4xx/5xx, empty, oversized and mid-call cancellation were **not** written for each of the 147 tools. Where a module's existing tests cover them, the tests column shows the file. A full per-tool fault matrix is follow-up F-9.

| tool | module | a schema | b bad args | c keys | e class | f delivery to owner | g live-safe | tests | h status |
|---|---|---|---|---|---|---|---|---|---|
| `remember` | actions.js | VERIFIED | zod (validateAction) | keyless | self_change | result text in the reply (generic path VERIFIED) | CODE-ONLY | autonomy, brain, guests | VERIFIED-EXISTING |
| `update_profile` | actions.js | VERIFIED | zod (validateAction) | keyless | self_change | result text in the reply (generic path VERIFIED) | CODE-ONLY | profile | VERIFIED-EXISTING |
| `forget_memory` | actions.js | VERIFIED | zod (validateAction) | keyless | self_change | result text in the reply (generic path VERIFIED) | CODE-ONLY | brain | FIXED (SCHEMA-1 (schema refused by Anthropic)) |
| `add_goal` | actions.js | VERIFIED | zod (validateAction) | keyless | internal | result text in the reply (generic path VERIFIED) | CODE-ONLY | toolSurface only | CODE-ONLY |
| `complete_goal` | actions.js | VERIFIED | zod (validateAction) | keyless | internal | result text in the reply (generic path VERIFIED) | CODE-ONLY | toolSurface only | CODE-ONLY |
| `drop_goal` | actions.js | VERIFIED | zod (validateAction) | keyless | internal | result text in the reply (generic path VERIFIED) | CODE-ONLY | toolSurface only | CODE-ONLY |
| `add_win` | actions.js | VERIFIED | zod (validateAction) | keyless | internal | result text in the reply (generic path VERIFIED) | CODE-ONLY | toolSurface only | CODE-ONLY |
| `add_reminder` | actions.js | VERIFIED | zod (validateAction) | keyless | calendar_write | VERIFIED (existing scheduler tests): fires once at the local instant, late flag, no duplicates | CODE-ONLY | brain, scheduler | VERIFIED |
| `cancel_reminder` | actions.js | VERIFIED | zod (validateAction) | keyless | calendar_write | result text in the reply (generic path VERIFIED) | CODE-ONLY | toolSurface only | CODE-ONLY |
| `add_event` | actions.js | VERIFIED | zod (validateAction) | keyless | calendar_write | result text in the reply (generic path VERIFIED) | CODE-ONLY | autonomy | VERIFIED-EXISTING |
| `draft_message` | actions.js | VERIFIED | zod (validateAction) | keyless | draft | result text in the reply (generic path VERIFIED) | CODE-ONLY | autonomy, guests, messaging | VERIFIED-EXISTING |
| `draft_email_reply` | actions.js | VERIFIED | zod (validateAction) | keyless | draft | result text in the reply (generic path VERIFIED) | CODE-ONLY | mail | VERIFIED-EXISTING |
| `write_document` | actions.js | VERIFIED | zod (validateAction) | keyless | write_local_files | VERIFIED: .docx from an owner turn (existing test) and from a background worker (was BROKEN, INV-3) | CODE-ONLY | brain, transport | VERIFIED |
| `revise_document` | actions.js | VERIFIED | zod (validateAction) | keyless | write_local_files | result text in the reply (generic path VERIFIED) | CODE-ONLY | toolSurface only | CODE-ONLY |
| `set_emotion` | actions.js | VERIFIED | zod (validateAction) | keyless | internal | result text in the reply (generic path VERIFIED) | CODE-ONLY | emotion, transport | VERIFIED-EXISTING |
| `set_mood` | actions.js | VERIFIED | zod (validateAction) | keyless | internal | result text in the reply (generic path VERIFIED) | CODE-ONLY | guests, mood, webTools | VERIFIED-EXISTING |
| `note_choice` | actions.js | VERIFIED | zod (validateAction) | keyless | internal | result text in the reply (generic path VERIFIED) | CODE-ONLY | identity | VERIFIED-EXISTING |
| `set_instruction` | actions.js | VERIFIED | zod (validateAction) | keyless | self_change | result text in the reply (generic path VERIFIED) | CODE-ONLY | brain, instructions, runs | VERIFIED-EXISTING |
| `clear_instruction` | actions.js | VERIFIED | zod (validateAction) | keyless | self_change | result text in the reply (generic path VERIFIED) | CODE-ONLY | instructions | VERIFIED-EXISTING |
| `set_behaviour_rule` | actions.js | VERIFIED | zod (validateAction) | keyless | self_change | result text in the reply (generic path VERIFIED) | CODE-ONLY | behaviour | VERIFIED-EXISTING |
| `clear_behaviour_rule` | actions.js | VERIFIED | zod (validateAction) | keyless | self_change | result text in the reply (generic path VERIFIED) | CODE-ONLY | behaviour | VERIFIED-EXISTING |
| `revise_persona` | actions.js | VERIFIED | zod (validateAction) | keyless | self_change | result text in the reply (generic path VERIFIED) | CODE-ONLY | identity | VERIFIED-EXISTING |
| `speak_reply` | actions.js | VERIFIED | zod (validateAction) | keyless | external_mcp_write | VERIFIED (existing transport test): ogg/opus voice note to WhatsApp | CODE-ONLY | brain, transport, ttsGroq | VERIFIED |
| `choose_nickname` | actions.js | VERIFIED | zod (validateAction) | keyless | self_change | result text in the reply (generic path VERIFIED) | CODE-ONLY | identity | VERIFIED-EXISTING |
| `usage_status` | actions.js | VERIFIED | zod (validateAction) | keyless | read | result text in the reply (generic path VERIFIED) | CODE-ONLY | toolSurface only | CODE-ONLY |
| `send_toolbook` | actions.js | VERIFIED | zod (validateAction) | keyless | external_mcp_write | result text in the reply (generic path VERIFIED) | CODE-ONLY | toolSurface only | CODE-ONLY |
| `lookup_toolbook` | actions.js | VERIFIED | zod (validateAction) | keyless | read | result text in the reply (generic path VERIFIED) | CODE-ONLY | toolSurface only | CODE-ONLY |
| `delegate_tasks` | agents.js | VERIFIED | zod (validateAction) | keyless | internal | VERIFIED: report arrives as its own message; worker files delivered (was BROKEN, INV-3) | CODE-ONLY | agents, autonomy | FIXED (INV-3) |
| `web_search` | web.js | VERIFIED | VERIFIED | keyless | read | result text in the reply (generic path VERIFIED) | NEEDS-OWNER (live search) | agents, autonomy, freshness | VERIFIED-EXISTING |
| `fetch_url` | web.js | VERIFIED | VERIFIED | keyless | read | result text in the reply (generic path VERIFIED) | CODE-ONLY | agents, freshness, research | VERIFIED-EXISTING |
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
| `wikipedia` | knowledge.js | VERIFIED | VERIFIED | keyless | read | result text in the reply (generic path VERIFIED) | CODE-ONLY (existing tests use recorded responses) | knowledge | VERIFIED-EXISTING |
| `define_word` | knowledge.js | VERIFIED | VERIFIED | keyless | read | result text in the reply (generic path VERIFIED) | CODE-ONLY (existing tests use recorded responses) | knowledge | VERIFIED-EXISTING |
| `hacker_news` | knowledge.js | VERIFIED | VERIFIED | keyless | read | result text in the reply (generic path VERIFIED) | CODE-ONLY (existing tests use recorded responses) | knowledge | VERIFIED-EXISTING |
| `arxiv_search` | knowledge.js | VERIFIED | VERIFIED | keyless | read | result text in the reply (generic path VERIFIED) | CODE-ONLY (existing tests use recorded responses) | knowledge | VERIFIED-EXISTING |
| `find_book` | knowledge.js | VERIFIED | VERIFIED | keyless | read | result text in the reply (generic path VERIFIED) | CODE-ONLY (existing tests use recorded responses) | knowledge | VERIFIED-EXISTING |
| `world_news` | knowledge.js | VERIFIED | VERIFIED | keyless | read | result text in the reply (generic path VERIFIED) | NEEDS-OWNER (live search) | knowledge | VERIFIED-EXISTING |
| `news_headlines` | knowledge.js | VERIFIED | VERIFIED | keyless | read | result text in the reply (generic path VERIFIED) | NEEDS-OWNER (live search) | knowledge | VERIFIED-EXISTING |
| `github_repo` | knowledge.js | VERIFIED | VERIFIED | keyless | read | result text in the reply (generic path VERIFIED) | CODE-ONLY (existing tests use recorded responses) | knowledge | VERIFIED-EXISTING |
| `npm_package` | knowledge.js | VERIFIED | VERIFIED | keyless | read | result text in the reply (generic path VERIFIED) | CODE-ONLY (existing tests use recorded responses) | knowledge | VERIFIED-EXISTING |
| `generate_image` | imagery.js | VERIFIED | VERIFIED | VERIFIED gated | write_local_files | result text in the reply (generic path VERIFIED) | NEEDS-OWNER (real key) | imagery, provider | FIXED (SEC-5 (delivery fetch)) |
| `make_picture` | media.js | VERIFIED | VERIFIED | keyless | write_local_files | VERIFIED: PNG 320x200; still delivered when the text send times out | VERIFIED (real files opened) | media | VERIFIED |
| `convert_image` | media.js | VERIFIED | VERIFIED | keyless | write_local_files | result text in the reply (generic path VERIFIED) | CODE-ONLY | toolSurface only | CODE-ONLY |
| `convert_document` | media.js | VERIFIED | VERIFIED | keyless | write_local_files | result text in the reply (generic path VERIFIED) | CODE-ONLY | media, selfReview | VERIFIED-EXISTING |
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
| `git_clone` | git.js | VERIFIED | VERIFIED | keyless | read | result text in the reply (generic path VERIFIED) | VERIFIED (temp workspace / local bare repo) | toolSurface only | VERIFIED |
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
| `settings_propose` | settings.js | VERIFIED | VERIFIED | keyless | external_mcp_write | result text in the reply (generic path VERIFIED) | CODE-ONLY | settings | VERIFIED-EXISTING |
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
| `list_routines` | routines.js | VERIFIED | n/a (no args) | keyless | read | result text in the reply (generic path VERIFIED) | CODE-ONLY | toolSurface only | CODE-ONLY |
| `run_routine` | routines.js | VERIFIED | VERIFIED | keyless | external_mcp_write | result text in the reply (generic path VERIFIED) | CODE-ONLY | toolSurface only | CODE-ONLY |
| `delete_routine` | routines.js | VERIFIED | VERIFIED | keyless | external_mcp_write | result text in the reply (generic path VERIFIED) | CODE-ONLY | toolSurface only | CODE-ONLY |
| `add_watcher` | proactivity.js | VERIFIED | VERIFIED | keyless | external_mcp_write | result text in the reply (generic path VERIFIED) | CODE-ONLY | proactivity, runs | VERIFIED-EXISTING |
| `list_watchers` | proactivity.js | VERIFIED | n/a (no args) | keyless | read | result text in the reply (generic path VERIFIED) | CODE-ONLY | proactivity | VERIFIED-EXISTING |
| `remove_watcher` | proactivity.js | VERIFIED | VERIFIED | keyless | external_mcp_write | result text in the reply (generic path VERIFIED) | CODE-ONLY | proactivity | VERIFIED-EXISTING |
| `remember_lesson` | lessons.js | VERIFIED | VERIFIED | keyless | self_change | result text in the reply (generic path VERIFIED) | CODE-ONLY | lessons | VERIFIED-EXISTING |
| `remember_person_fact` | lessons.js | VERIFIED | VERIFIED | keyless | self_change | result text in the reply (generic path VERIFIED) | CODE-ONLY | lessons | VERIFIED-EXISTING |
| `drop_lesson` | lessons.js | VERIFIED | VERIFIED | keyless | self_change | result text in the reply (generic path VERIFIED) | CODE-ONLY | toolSurface only | CODE-ONLY |
| `read_email` | mail.js | VERIFIED | VERIFIED | VERIFIED gated | read | result text in the reply (generic path VERIFIED) | NEEDS-OWNER (real key) | mail | VERIFIED-EXISTING |
| `inbox_unread` | integrations.js | VERIFIED | n/a (no args) | VERIFIED gated | read | result text in the reply (generic path VERIFIED) | NEEDS-OWNER (real key) | integrations | VERIFIED-EXISTING |
| `inbox_recent` | integrations.js | VERIFIED | VERIFIED | VERIFIED gated | read | result text in the reply (generic path VERIFIED) | NEEDS-OWNER (real key) | integrations | VERIFIED-EXISTING |
| `search_mail` | integrations.js | VERIFIED | VERIFIED | VERIFIED gated | read | result text in the reply (generic path VERIFIED) | NEEDS-OWNER (real key) | toolSurface only | CODE-ONLY |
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
| `betting_slip` | betting.js | VERIFIED | VERIFIED | VERIFIED gated | read | result text in the reply (generic path VERIFIED) | NEEDS-OWNER (real key) | toolSurface only | CODE-ONLY |
| `betting_live` | betting.js | VERIFIED | VERIFIED | VERIFIED gated | read | result text in the reply (generic path VERIFIED) | NEEDS-OWNER (real key) | toolSurface only | CODE-ONLY |
| `betting_log` | betting.js | VERIFIED | VERIFIED | keyless | external_mcp_write | result text in the reply (generic path VERIFIED) | CODE-ONLY | betting | VERIFIED-EXISTING |
| `betting_bets` | betting.js | VERIFIED | VERIFIED | keyless | read | result text in the reply (generic path VERIFIED) | CODE-ONLY | betting | VERIFIED-EXISTING |
| `betting_settle` | betting.js | VERIFIED | VERIFIED | keyless | external_mcp_write | result text in the reply (generic path VERIFIED) | CODE-ONLY | toolSurface only | CODE-ONLY |
