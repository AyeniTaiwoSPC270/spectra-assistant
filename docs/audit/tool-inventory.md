# Tool inventory

Built 2026-12-01 on branch `audit/2026-12-01` from the code, not from the brief.

**Method.** A script (kept out of the repo) built every tool module with injected fakes and a temporary SQLite database under two env setups: *no keys* (only TIMEZONE and a temp workspace) and *all keys* (every documented key set to a dummy value). It recorded each module's `toolDefinitions`. Safety class comes from the repo's own `classifyTool()` (`lib/spectra/autonomy.js`). Lanes come from `brain.js` (`chatAsGuest`, `chatAsOwnerGroup`), `index.js` (`runToolbox`, guest call sites) and `runner.js` (`RUN_EXCLUDED_TOOLS`). Test coverage means a test file mentions the tool name as a string literal. That only shows a test refers to the tool, not that it exercises it; Phase 1 checks that.

Labels: the **names and counts** are VERIFIED (the script ran). **Lanes, gating and delivery** are CODE-ONLY (read from the code, not yet run). Phase 1 turns them into VERIFIED or BROKEN in `tool-matrix.md`.

## Counts

- No keys: **116** tools. All keys: **147** tools. Modules returning null with no keys: apify, imagery, music, mail.
- **Duplicate names: none** in either setup. `brain.js` `uniqueToolDefinitions` also drops duplicates at runtime and logs `tool_duplicate`.
- MCP tools are discovered at runtime from `MCP_SERVERS`, so they are not listed here. Read tools run directly. Write tools become `pending_actions(kind='mcp_call')` and run only after the owner approves (`mcp.js:16`, `mcp.js:360`).
- Plus 84 legacy Mellow plugins reached through the one `mellow_command` tool (smoke.js loads them all).

## Lanes

- **owner**: owner DM on WhatsApp/Telegram/web. Every module plus `delegate_tasks` and MCP. The router may narrow the set (`toolGroups.filterTools`).
- **owner-group**: the owner speaking inside a group. Only web, mellow_command and the 10 guestTools.
- **guest**: anyone who is not the owner (allowed DMs, groups, **and the draft turn for an unknown stranger**, `index.js:2083`). web, toolbelt minus `agenda`, knowledge, imagery (`generate_image`), and `post_message`.
- **run**: goal-run steps. `runToolbox()` modules plus actions through `runAction`, minus `RUN_EXCLUDED_TOOLS`. Every side effect goes through `createActionGate`.
- **worker**: `delegate_tasks` workers. Same toolbox, no `delegate_tasks`. Inside runs, only read/internal/draft/local-file classes are allowed.

## Problems found while building the inventory (to verify in Phases 1–3)

> Outcome: INV-1, INV-2, INV-3, INV-4, INV-7 confirmed and FIXED on this branch. INV-5 led to SEC-8 (browser) and stays open for owner-lane approval of `browse_act`. INV-6 is OPEN for allowed guests (fixed for strangers). See `REPORT.md`.

| id | sev (provisional) | what | where |
|---|---|---|---|
| INV-1 | critical | Guests, including an unknown stranger's draft turn, get the owner's `post_message`. The handler sends to **any 7+ digit number** or any named group, up to 10 targets per call, with no owner check. The commit's stated intent was 'a message passed to somebody on record'. | `brain.js:104`, `brain.js:535-546`, `guestTools.js:484-491`, `index.js:2083-2098` |
| INV-2 | high | `make_pdf` is never delivered: it is missing from the `deliverMediaActions` list. The owner is told 'It is attached'. No test mentions `make_pdf`. | `index.js:877`, `media.js:883-897` |
| INV-3 | medium | Background `delegate_tasks` jobs only call `deliverMediaActions`, so images, music, audio and documents a worker makes are dropped. | `index.js:475` |
| INV-4 | low | `RUN_EXCLUDED_TOOLS` names `save_routine`, which does not exist. The real tool `create_routine` is allowed in runs. It still only saves a *pending* routine, so impact is limited. | `runner.js:72` |
| INV-5 | medium | `browse_act` (logged-in browser profile) has no approval step in the owner lane. Only runs gate it (`browser_action_with_login`). Page text can steer it. | `browser.js`, `autonomy.js:138` |
| INV-6 | medium | Guests and strangers can call `generate_image` (paid, monthly cap shared with the owner), which spends the owner's budget. | `brain.js:542`, `imagery.js` |
| INV-7 | medium | **63** tools are not in `TOOL_CLASS` and fall back to `external_mcp_write`. That fails safe for writes. But many are plain reads (all of knowledge.js, apify reads, `calendar_events`, `inbox_*`, `stock_*`, football/betting reads, `list_*`, `settings_get`), so a goal run or worker stops for owner approval (or `WORKER_APPROVAL_REQUIRED`) just to read Wikipedia. Full list: speak_reply send_toolbook instagram_posts tiktok_posts x_posts maps_places apify_run wikipedia define_word hacker_news arxiv_search find_book world_news news_headlines github_repo npm_package git_commit show_desktop hide_desktop mellow_command settings_list settings_get settings_propose block_guest unblock_guest delete_message start_goal pause_run resume_run cancel_run create_routine list_routines run_routine delete_routine add_watcher list_watchers remove_watcher drop_lesson inbox_unread inbox_recent search_mail calendar_events todo_list todo_add notion_search notion_page stock_quote stock_history competition_fixtures football_table football_live football_odds now_playing ocr_read uptime_status football_fixtures football_results betting_preview betting_analyse betting_slip betting_live betting_log betting_bets betting_settle | `autonomy.js:51-139` |
| INV-8 | info | 24 tools have no test that mentions their name (listed below with `—`). | tests/ |

## Tools

Columns: name · module · key/config needed · lanes · safety class (classifyTool) · owner-lane gate · delivery to owner · tests mentioning it.

### actions.js

| tool | key/config | lanes | safety class | owner-lane gate | delivery | tests |
|---|---|---|---|---|---|---|
| `remember` | none | owner, run | internal | none (runs on call) | tool result -> model -> reply text | autonomy, brain, guests, mcp +2 |
| `update_profile` | none | owner, run | internal | none (runs on call) | tool result -> model -> reply text | profile |
| `forget_memory` | none | owner, run | internal | none (runs on call) | tool result -> model -> reply text | brain |
| `add_goal` | none | owner, run | internal | none (runs on call) | tool result -> model -> reply text | — |
| `complete_goal` | none | owner, run | internal | none (runs on call) | tool result -> model -> reply text | — |
| `drop_goal` | none | owner, run | internal | none (runs on call) | tool result -> model -> reply text | — |
| `add_win` | none | owner, run | internal | none (runs on call) | tool result -> model -> reply text | — |
| `add_reminder` | none | owner, run | calendar_write | none (runs on call) | scheduler -> proactive notifier (quiet hours/cap) | brain, scheduler |
| `cancel_reminder` | none | owner, run | calendar_write | none (runs on call) | tool result -> model -> reply text | — |
| `add_event` | none | owner, run | calendar_write | none (runs on call) | tool result -> model -> reply text | autonomy |
| `draft_message` | none | owner, run | draft | pending_actions; sent only on owner yes | tool result -> model -> reply text | autonomy, guests, messaging |
| `draft_email_reply` | none | owner, run | draft | pending_actions; sent only on owner yes | tool result -> model -> reply text | mail |
| `write_document` | none | owner, run | write_local_files | none (runs on call) | deliverDocumentActions -> docx/pdf/md | brain, transport |
| `revise_document` | none | owner, run | write_local_files | none (runs on call) | deliverDocumentActions | — |
| `set_emotion` | none | owner, run | internal | none (runs on call) | tool result -> model -> reply text | emotion, transport |
| `set_mood` | none | owner, run | internal | none (runs on call) | tool result -> model -> reply text | guests, mood, webTools |
| `note_choice` | none | owner, run | internal | none (runs on call) | tool result -> model -> reply text | identity |
| `set_instruction` | none | owner, run | internal | none (runs on call) | tool result -> model -> reply text | brain, instructions, runs |
| `clear_instruction` | none | owner, run | internal | none (runs on call) | tool result -> model -> reply text | instructions |
| `set_behaviour_rule` | none | owner, run | internal | none (runs on call) | tool result -> model -> reply text | behaviour |
| `clear_behaviour_rule` | none | owner, run | internal | none (runs on call) | tool result -> model -> reply text | behaviour |
| `revise_persona` | none | owner, run | internal | none (runs on call) | tool result -> model -> reply text | identity |
| `speak_reply` | none | owner, run | external_mcp_write (unclassified -> treated as write) | none (runs on call) | TTS -> deliverVoiceNote (ogg/opus on WA) | brain, transport, ttsGroq |
| `choose_nickname` | none | owner, run | internal | none (runs on call) | tool result -> model -> reply text | identity |
| `usage_status` | none | owner, run | read | none (runs on call) | tool result -> model -> reply text | — |
| `send_toolbook` | none | owner, run | external_mcp_write (unclassified -> treated as write) | none (runs on call) | deliverDocumentActions -> TOOLBOOK.pdf/md | — |
| `lookup_toolbook` | none | owner, run | read | none (runs on call) | tool result -> model -> reply text | — |

### agents.js

| tool | key/config | lanes | safety class | owner-lane gate | delivery | tests |
|---|---|---|---|---|---|---|
| `delegate_tasks` | none | owner, run | internal | none (runs on call) | background job; report via sendOwnerText; files ONLY via deliverMediaActions (images/music/audio/docs from workers not delivered) | agents, autonomy |

### web.js

| tool | key/config | lanes | safety class | owner-lane gate | delivery | tests |
|---|---|---|---|---|---|---|
| `web_search` | none | owner, guest, owner-group, run, worker | read | none (runs on call) | tool result -> model -> reply text | agents, autonomy, freshness, guests +6 |
| `fetch_url` | none | owner, guest, owner-group, run, worker | read | none (runs on call) | tool result -> model -> reply text | agents, freshness, research, webTools |
| `search_images` | none | owner, guest, owner-group, run, worker | read | none (runs on call) | deliverImageActions: WA fetch+sendImage, TG sendPhoto, else links | imageSearch |

### toolbelt.js

| tool | key/config | lanes | safety class | owner-lane gate | delivery | tests |
|---|---|---|---|---|---|---|
| `get_weather` | none | owner, guest, run, worker | read | none (runs on call) | tool result -> model -> reply text | guests, toolbelt |
| `find_place` | none | owner, guest, run, worker | read | none (runs on call) | tool result -> model -> reply text | toolbelt |
| `get_route` | none | owner, guest, run, worker | read | none (runs on call) | tool result -> model -> reply text | toolbelt |
| `convert_currency` | none | owner, guest, run, worker | read | none (runs on call) | tool result -> model -> reply text | toolbelt |
| `crypto_price` | none | owner, guest, run, worker | read | none (runs on call) | tool result -> model -> reply text | toolbelt |
| `check_site` | none | owner, guest, run, worker | read | none (runs on call) | tool result -> model -> reply text | toolbelt |
| `read_pdf` | none | owner, guest, run, worker | read | none (runs on call) | tool result -> model -> reply text | toolbelt |
| `read_feed` | none | owner, guest, run, worker | read | none (runs on call) | tool result -> model -> reply text | toolbelt |
| `reddit_posts` | none | owner, guest, run, worker | read | none (runs on call) | tool result -> model -> reply text | toolbelt |
| `youtube_channel` | none | owner, guest, run, worker | read | none (runs on call) | tool result -> model -> reply text | toolbelt |
| `mastodon_posts` | none | owner, guest, run, worker | read | none (runs on call) | tool result -> model -> reply text | toolbelt |
| `bluesky_posts` | none | owner, guest, run, worker | read | none (runs on call) | tool result -> model -> reply text | toolbelt |
| `agenda` | none | owner, run, worker | read | none (runs on call) | tool result -> model -> reply text | guests, toolbelt |

### apify.js

| tool | key/config | lanes | safety class | owner-lane gate | delivery | tests |
|---|---|---|---|---|---|---|
| `instagram_posts` | APIFY_TOKEN | owner, run, worker | external_mcp_write (unclassified -> treated as write) | none (runs on call) | tool result -> model -> reply text | apify |
| `tiktok_posts` | APIFY_TOKEN | owner, run, worker | external_mcp_write (unclassified -> treated as write) | none (runs on call) | tool result -> model -> reply text | apify |
| `x_posts` | APIFY_TOKEN | owner, run, worker | external_mcp_write (unclassified -> treated as write) | none (runs on call) | tool result -> model -> reply text | apify |
| `maps_places` | APIFY_TOKEN | owner, run, worker | external_mcp_write (unclassified -> treated as write) | none (runs on call) | tool result -> model -> reply text | apify |
| `apify_run` | APIFY_TOKEN | owner, run, worker | external_mcp_write (unclassified -> treated as write) | none (runs on call) | tool result -> model -> reply text | apify |

### knowledge.js

| tool | key/config | lanes | safety class | owner-lane gate | delivery | tests |
|---|---|---|---|---|---|---|
| `wikipedia` | none | owner, guest, run, worker | external_mcp_write (unclassified -> treated as write) | none (runs on call) | tool result -> model -> reply text | knowledge |
| `define_word` | none | owner, guest, run, worker | external_mcp_write (unclassified -> treated as write) | none (runs on call) | tool result -> model -> reply text | knowledge |
| `hacker_news` | none | owner, guest, run, worker | external_mcp_write (unclassified -> treated as write) | none (runs on call) | tool result -> model -> reply text | knowledge |
| `arxiv_search` | none | owner, guest, run, worker | external_mcp_write (unclassified -> treated as write) | none (runs on call) | tool result -> model -> reply text | knowledge |
| `find_book` | none | owner, guest, run, worker | external_mcp_write (unclassified -> treated as write) | none (runs on call) | tool result -> model -> reply text | knowledge |
| `world_news` | none | owner, guest, run, worker | external_mcp_write (unclassified -> treated as write) | none (runs on call) | tool result -> model -> reply text | knowledge |
| `news_headlines` | none | owner, guest, run, worker | external_mcp_write (unclassified -> treated as write) | none (runs on call) | tool result -> model -> reply text | knowledge |
| `github_repo` | none | owner, guest, run, worker | external_mcp_write (unclassified -> treated as write) | none (runs on call) | tool result -> model -> reply text | knowledge |
| `npm_package` | none | owner, guest, run, worker | external_mcp_write (unclassified -> treated as write) | none (runs on call) | tool result -> model -> reply text | knowledge |

### imagery.js

| tool | key/config | lanes | safety class | owner-lane gate | delivery | tests |
|---|---|---|---|---|---|---|
| `generate_image` | OPENROUTER_API_KEY | owner, guest, run, worker | write_local_files | none (runs on call) | deliverImageActions (as search_images) | imagery, provider |

### media.js

| tool | key/config | lanes | safety class | owner-lane gate | delivery | tests |
|---|---|---|---|---|---|---|
| `make_picture` | none | owner, run, worker | write_local_files | none (runs on call) | deliverMediaActions -> sendOwnerImage | media |
| `convert_image` | none | owner, run, worker | write_local_files | none (runs on call) | deliverMediaActions -> sendOwnerImage | — |
| `convert_document` | none | owner, run, worker | write_local_files | none (runs on call) | deliverMediaActions -> sendOwnerDocument | media, selfReview |
| `make_pdf` | none | owner, run, worker | write_local_files | none (runs on call) | **NONE FOUND** — not in deliverMediaActions list (index.js:877); result says 'It is attached' | — |
| `make_slides` | none | owner, run, worker | write_local_files | none (runs on call) | deliverMediaActions -> sendOwnerDocument (.pptx) | media |

### statuses.js

| tool | key/config | lanes | safety class | owner-lane gate | delivery | tests |
|---|---|---|---|---|---|---|
| `read_statuses` | none | owner, run, worker | read | none (runs on call) | tool result -> model -> reply text | media, statuses |
| `show_status` | none | owner, run, worker | read | none (runs on call) | deliverMediaActions (statuses.take) -> image/document | statuses |

### social.js

| tool | key/config | lanes | safety class | owner-lane gate | delivery | tests |
|---|---|---|---|---|---|---|
| `react_to_message` | none | owner, run, worker | send_message | none (runs on call) | direct reaction | social |
| `send_sticker` | none | owner, run, worker | send_message | none (runs on call) | direct send | social |
| `save_sticker` | none | owner, run, worker | write_local_files | none (runs on call) | tool result -> model -> reply text | social |
| `post_status` | none | owner, run, worker | send_message | none (runs on call) | direct WA status post | social |
| `set_profile_picture` | none | owner, run, worker | send_message | none (runs on call) | direct WA profile update | social |

### browser.js

| tool | key/config | lanes | safety class | owner-lane gate | delivery | tests |
|---|---|---|---|---|---|---|
| `browse_page` | none | owner, run, worker | read | none (runs on call) | tool result -> model -> reply text | browser |
| `browse_act` | none | owner, run, worker | browser_action_with_login | none (runs on call) | tool result -> model -> reply text | browser |
| `browse_screenshot` | none | owner, run, worker | read | none (runs on call) | deliverScreenshot (data/browser only) -> sendOwnerImage | browser |

### shell.js

| tool | key/config | lanes | safety class | owner-lane gate | delivery | tests |
|---|---|---|---|---|---|---|
| `run_command` | none | owner, run, worker | shell_command | classify(): run / ask (numbered approval) / never | tool result -> model -> reply text | autonomy, runs, shell |

### git.js

| tool | key/config | lanes | safety class | owner-lane gate | delivery | tests |
|---|---|---|---|---|---|---|
| `git_clone` | none | owner, run, worker | read | none (runs on call) | tool result -> model -> reply text | — |
| `git_status` | none | owner, run, worker | read | none (runs on call) | tool result -> model -> reply text | git |
| `git_diff` | none | owner, run, worker | read | none (runs on call) | tool result -> model -> reply text | git |
| `git_branch` | none | owner, run, worker | read | own-prefix only | tool result -> model -> reply text | git |
| `git_commit` | none | owner, run, worker | external_mcp_write (unclassified -> treated as write) | own-prefix branch only; protected branches refused | tool result -> model -> reply text | git |
| `git_push` | none | owner, run, worker | git_push | NEEDS_APPROVAL with diff; never force | tool result -> model -> reply text | autonomy, git, runs |

### research.js

| tool | key/config | lanes | safety class | owner-lane gate | delivery | tests |
|---|---|---|---|---|---|---|
| `research_brief` | none | owner, run, worker | read | none (runs on call) | tool result -> model -> reply text | research |

### desktop.js

| tool | key/config | lanes | safety class | owner-lane gate | delivery | tests |
|---|---|---|---|---|---|---|
| `show_desktop` | none | owner, run, worker | external_mcp_write (unclassified -> treated as write) | none (runs on call) | tool result -> model -> reply text | desktop |
| `hide_desktop` | none | owner, run, worker | external_mcp_write (unclassified -> treated as write) | none (runs on call) | tool result -> model -> reply text | desktop |

### audio.js

| tool | key/config | lanes | safety class | owner-lane gate | delivery | tests |
|---|---|---|---|---|---|---|
| `send_audio` | none | owner, run, worker | send_message | none (runs on call) | deliverAudioActions -> sendAudio, failure text | audio, brain, guests |

### music.js

| tool | key/config | lanes | safety class | owner-lane gate | delivery | tests |
|---|---|---|---|---|---|---|
| `compose_music` | OPENROUTER_API_KEY | owner, run, worker | write_local_files | none (runs on call) | deliverMusic -> sendAudio | guests, music |

### mellowTools.js

| tool | key/config | lanes | safety class | owner-lane gate | delivery | tests |
|---|---|---|---|---|---|---|
| `mellow_command` | none | owner, owner-group | external_mcp_write (unclassified -> treated as write) | none (runs on call) | runs legacy plugin; output captured into reply | brain, guests, mellowTools |

### settings.js

| tool | key/config | lanes | safety class | owner-lane gate | delivery | tests |
|---|---|---|---|---|---|---|
| `settings_list` | none | owner | external_mcp_write (unclassified -> treated as write) | none (runs on call) | tool result -> model -> reply text | settings |
| `settings_get` | none | owner | external_mcp_write (unclassified -> treated as write) | none (runs on call) | tool result -> model -> reply text | settings |
| `settings_propose` | none | owner | external_mcp_write (unclassified -> treated as write) | proposal; applied only on owner yes | tool result -> model -> reply text | settings |

### guestTools.js

| tool | key/config | lanes | safety class | owner-lane gate | delivery | tests |
|---|---|---|---|---|---|---|
| `block_guest` | none | owner, owner-group | external_mcp_write (unclassified -> treated as write) | none (runs on call) | tool result -> model -> reply text | guests |
| `unblock_guest` | none | owner, owner-group | external_mcp_write (unclassified -> treated as write) | none (runs on call) | tool result -> model -> reply text | guests |
| `list_groups` | none | owner, owner-group | read | none (runs on call) | tool result -> model -> reply text | guests |
| `list_guests` | none | owner, owner-group | read | none (runs on call) | tool result -> model -> reply text | guests |
| `guest_thread` | none | owner, owner-group | read | none (runs on call) | tool result -> model -> reply text | guests |
| `list_guest_messages` | none | owner, owner-group | read | none (runs on call) | tool result -> model -> reply text | guests |
| `answer_guest_request` | none | owner, owner-group | send_message | none (runs on call) | tool result -> model -> reply text | guests |
| `read_chat` | none | owner, owner-group | read | none (runs on call) | tool result -> model -> reply text | guests |
| `post_message` | none | owner, guest, owner-group | send_message | none (runs on call) | direct transport send to target chat; owner reply suppressed if posted in same chat | autonomy, groupContainment, guests, runs |
| `delete_message` | none | owner, owner-group | external_mcp_write (unclassified -> treated as write) | none (runs on call) | direct WA revoke | guests |

### taskTools.js

| tool | key/config | lanes | safety class | owner-lane gate | delivery | tests |
|---|---|---|---|---|---|---|
| `schedule_task` | none | owner, run, worker | calendar_write | ask_first option; chat target must be allowed | taskRunner -> sendProactive / sendChat | tasks |
| `list_tasks` | none | owner, run, worker | read | none (runs on call) | tool result -> model -> reply text | tasks |
| `manage_task` | none | owner, run, worker | calendar_write | none (runs on call) | tool result -> model -> reply text | tasks |
| `send_task_result` | none | owner, run, worker | send_message | sends result owner approved | sendChat / sendProactive | tasks |

### runTools.js

| tool | key/config | lanes | safety class | owner-lane gate | delivery | tests |
|---|---|---|---|---|---|---|
| `start_goal` | none | owner | external_mcp_write (unclassified -> treated as write) | run gate: autonomy level + approvals per side effect | run notices via proactiveNotifier (urgent for approvals/failures) | autonomy, runs |
| `list_runs` | none | owner | read | none (runs on call) | tool result -> model -> reply text | runs |
| `run_status` | none | owner | read | none (runs on call) | tool result -> model -> reply text | — |
| `pause_run` | none | owner | external_mcp_write (unclassified -> treated as write) | none (runs on call) | tool result -> model -> reply text | runs |
| `resume_run` | none | owner | external_mcp_write (unclassified -> treated as write) | none (runs on call) | tool result -> model -> reply text | runs |
| `cancel_run` | none | owner | external_mcp_write (unclassified -> treated as write) | none (runs on call) | tool result -> model -> reply text | — |

### routines.js

| tool | key/config | lanes | safety class | owner-lane gate | delivery | tests |
|---|---|---|---|---|---|---|
| `create_routine` | none | owner | external_mcp_write (unclassified -> treated as write) | saved pending; /approve routine needed | tool result -> model -> reply text | routines, runs |
| `list_routines` | none | owner | external_mcp_write (unclassified -> treated as write) | none (runs on call) | tool result -> model -> reply text | — |
| `run_routine` | none | owner | external_mcp_write (unclassified -> treated as write) | none (runs on call) | tool result -> model -> reply text | — |
| `delete_routine` | none | owner | external_mcp_write (unclassified -> treated as write) | none (runs on call) | tool result -> model -> reply text | — |

### proactivity.js

| tool | key/config | lanes | safety class | owner-lane gate | delivery | tests |
|---|---|---|---|---|---|---|
| `add_watcher` | none | owner | external_mcp_write (unclassified -> treated as write) | none (runs on call) | watcher change -> proactive notifier | proactivity, runs |
| `list_watchers` | none | owner | external_mcp_write (unclassified -> treated as write) | none (runs on call) | tool result -> model -> reply text | proactivity |
| `remove_watcher` | none | owner | external_mcp_write (unclassified -> treated as write) | none (runs on call) | tool result -> model -> reply text | proactivity |

### lessons.js

| tool | key/config | lanes | safety class | owner-lane gate | delivery | tests |
|---|---|---|---|---|---|---|
| `remember_lesson` | none | owner, run, worker | internal | none (runs on call) | tool result -> model -> reply text | lessons |
| `remember_person_fact` | none | owner, run, worker | internal | none (runs on call) | tool result -> model -> reply text | lessons |
| `drop_lesson` | none | owner, run, worker | external_mcp_write (unclassified -> treated as write) | none (runs on call) | tool result -> model -> reply text | — |

### mail.js

| tool | key/config | lanes | safety class | owner-lane gate | delivery | tests |
|---|---|---|---|---|---|---|
| `read_email` | MAIL_IMAP_HOST/USER/PASS (send also MAIL_SMTP_*) | owner, run, worker | read | none (runs on call) | tool result -> model -> reply text | mail |

### integrations.js

| tool | key/config | lanes | safety class | owner-lane gate | delivery | tests |
|---|---|---|---|---|---|---|
| `inbox_unread` | GMAIL_USER+GMAIL_APP_PASSWORD | owner | external_mcp_write (unclassified -> treated as write) | none (runs on call) | tool result -> model -> reply text | integrations |
| `inbox_recent` | GMAIL_USER+GMAIL_APP_PASSWORD | owner | external_mcp_write (unclassified -> treated as write) | none (runs on call) | tool result -> model -> reply text | integrations |
| `search_mail` | GMAIL_USER+GMAIL_APP_PASSWORD | owner | external_mcp_write (unclassified -> treated as write) | none (runs on call) | tool result -> model -> reply text | — |
| `calendar_events` | GOOGLE_CLIENT_ID/SECRET/REFRESH_TOKEN | owner | external_mcp_write (unclassified -> treated as write) | none (runs on call) | tool result -> model -> reply text | integrations |
| `todo_list` | TODOIST_TOKEN | owner | external_mcp_write (unclassified -> treated as write) | none (runs on call) | tool result -> model -> reply text | integrations |
| `todo_add` | TODOIST_TOKEN | owner | external_mcp_write (unclassified -> treated as write) | NEEDS_APPROVAL via shell.requestApproval | tool result -> model -> reply text | integrations |
| `notion_search` | NOTION_TOKEN | owner | external_mcp_write (unclassified -> treated as write) | none (runs on call) | tool result -> model -> reply text | integrations |
| `notion_page` | NOTION_TOKEN | owner | external_mcp_write (unclassified -> treated as write) | none (runs on call) | tool result -> model -> reply text | — |
| `stock_quote` | ALPHAVANTAGE_KEY|FMP_KEY | owner | external_mcp_write (unclassified -> treated as write) | none (runs on call) | tool result -> model -> reply text | integrations |
| `stock_history` | ALPHAVANTAGE_KEY|FMP_KEY | owner | external_mcp_write (unclassified -> treated as write) | none (runs on call) | tool result -> model -> reply text | — |
| `competition_fixtures` | FOOTBALL_DATA_KEY | owner | external_mcp_write (unclassified -> treated as write) | none (runs on call) | tool result -> model -> reply text | integrations |
| `football_table` | FOOTBALL_DATA_KEY | owner | external_mcp_write (unclassified -> treated as write) | none (runs on call) | tool result -> model -> reply text | integrations |
| `football_live` | FOOTBALL_DATA_KEY | owner | external_mcp_write (unclassified -> treated as write) | none (runs on call) | tool result -> model -> reply text | brain, integrations |
| `football_odds` | FIVE_DOLLAR_FOOTBALL_KEY | owner | external_mcp_write (unclassified -> treated as write) | none (runs on call) | tool result -> model -> reply text | integrations |
| `now_playing` | LASTFM_KEY+LASTFM_USER | owner | external_mcp_write (unclassified -> treated as write) | none (runs on call) | tool result -> model -> reply text | integrations |
| `ocr_read` | OCRSPACE_KEY | owner | external_mcp_write (unclassified -> treated as write) | none (runs on call) | tool result -> model -> reply text | integrations |
| `uptime_status` | UPTIMEROBOT_KEY | owner | external_mcp_write (unclassified -> treated as write) | none (runs on call) | tool result -> model -> reply text | integrations |

### betting.js

| tool | key/config | lanes | safety class | owner-lane gate | delivery | tests |
|---|---|---|---|---|---|---|
| `football_fixtures` | FIVE_DOLLAR_FOOTBALL_KEY (priced tools) | owner | external_mcp_write (unclassified -> treated as write) | none (runs on call) | tool result -> model -> reply text | betting, brain |
| `football_results` | FIVE_DOLLAR_FOOTBALL_KEY (priced tools) | owner | external_mcp_write (unclassified -> treated as write) | none (runs on call) | tool result -> model -> reply text | betting |
| `betting_preview` | FIVE_DOLLAR_FOOTBALL_KEY (priced tools) | owner | external_mcp_write (unclassified -> treated as write) | none (runs on call) | tool result -> model -> reply text | betting |
| `betting_analyse` | FIVE_DOLLAR_FOOTBALL_KEY (priced tools) | owner | external_mcp_write (unclassified -> treated as write) | none (runs on call) | tool result -> model -> reply text | betting |
| `betting_slip` | FIVE_DOLLAR_FOOTBALL_KEY (priced tools) | owner | external_mcp_write (unclassified -> treated as write) | none (runs on call) | tool result -> model -> reply text | — |
| `betting_live` | FIVE_DOLLAR_FOOTBALL_KEY (priced tools) | owner | external_mcp_write (unclassified -> treated as write) | none (runs on call) | tool result -> model -> reply text | — |
| `betting_log` | none | owner | external_mcp_write (unclassified -> treated as write) | none (runs on call) | tool result -> model -> reply text | betting |
| `betting_bets` | none | owner | external_mcp_write (unclassified -> treated as write) | none (runs on call) | tool result -> model -> reply text | betting |
| `betting_settle` | none | owner | external_mcp_write (unclassified -> treated as write) | none (runs on call) | tool result -> model -> reply text | — |

## Config-gated without keys

These tools are listed with no keys present but refuse at call time unless their service is configured. Phase 1c tests that they appear and disappear correctly: `browse_*` (SPECTRA_BROWSER_TOKEN / browser service), `show_desktop`/`hide_desktop` (SPECTRA_DESKTOP_*), `run_command`/`git_*` (SPECTRA_SHELL / SPECTRA_GIT / workspace), `research_brief` (SPECTRA_RESEARCH), `web_search` (Brave key or keyless fallback).

## Files only skimmed for this inventory

Handler bodies were read for guestTools `post_message`/`resolveReceiver`, media `make_*`, the index.js delivery functions, runner tool filtering, the agents pool and autonomy classification. Everything else is labelled from definitions and grep. Phase 1 reads the rest handler by handler.
