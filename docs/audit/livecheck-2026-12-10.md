# Livecheck 2026-12-10

Tier 1 read-only: always. Tier 2 writes: off. Tier 3 manual: not walked.

**Totals:** PASS 57 · FAIL 4 · SKIPPED 96 · UNPROBED 0 · STALE 0

## Calls per host

- api.5dollarfootballapi.com: 7
- api.coingecko.com: 1
- api.dictionaryapi.dev: 1
- api.football-data.org: 3
- api.github.com: 2
- api.open-meteo.com: 1
- api.search.brave.com: 2
- api.todoist.com: 1
- en.wikipedia.org: 2
- example.com: 2
- export.arxiv.org: 2
- geocoding-api.open-meteo.com: 3
- hn.algolia.com: 1
- hnrss.org: 1
- mastodon.social: 1
- news.google.com: 3
- nominatim.openstreetmap.org: 1
- open.er-api.com: 1
- openlibrary.org: 1
- pdfobject.com: 1
- public.api.bsky.app: 1
- registry.npmjs.org: 1
- router.project-osrm.org: 1
- ws.audioscrobbler.com: 1
- www.alphavantage.co: 2
- www.reddit.com: 2
- www.youtube.com: 2

Counts cover global `fetch` and node http/https requests (axios is not used in lib/spectra). Git, IMAP/SMTP and other raw sockets are not counted.

## Results

| tool | module | tier | status | ms | note |
|---|---|---|---|---|---|
| remember | actions.js |  | SKIPPED | 0 | needs --writes |
| update_profile | actions.js |  | SKIPPED | 0 | needs --writes |
| forget_memory | actions.js |  | SKIPPED | 0 | needs --writes |
| add_goal | actions.js |  | SKIPPED | 0 | needs --writes |
| complete_goal | actions.js |  | SKIPPED | 0 | needs --writes |
| drop_goal | actions.js |  | SKIPPED | 0 | needs --writes |
| add_win | actions.js |  | SKIPPED | 0 | needs --writes |
| add_reminder | actions.js |  | SKIPPED | 0 | needs --writes |
| cancel_reminder | actions.js |  | SKIPPED | 0 | needs --writes |
| add_event | actions.js |  | SKIPPED | 0 | needs --writes |
| draft_message | actions.js |  | SKIPPED | 0 | needs --writes |
| draft_email_reply | actions.js |  | SKIPPED | 0 | needs --writes |
| write_document | actions.js |  | SKIPPED | 0 | never run: the registry has no executor wired for it (the runtime routes it through docs.js with a model) |
| revise_document | actions.js |  | SKIPPED | 0 | never run: the registry has no executor wired for it (the runtime routes it through docs.js with a model) |
| set_emotion | actions.js |  | SKIPPED | 0 | needs --writes |
| set_mood | actions.js |  | SKIPPED | 0 | needs --writes |
| note_choice | actions.js |  | SKIPPED | 0 | needs --writes |
| set_instruction | actions.js |  | SKIPPED | 0 | needs --writes |
| clear_instruction | actions.js |  | SKIPPED | 0 | needs --writes |
| set_behaviour_rule | actions.js |  | SKIPPED | 0 | needs --writes |
| clear_behaviour_rule | actions.js |  | SKIPPED | 0 | needs --writes |
| revise_persona | actions.js |  | SKIPPED | 0 | never run: writes spectra/persona.md through process.env, which the registry cannot redirect |
| speak_reply | actions.js |  | SKIPPED | 0 | never run: speaks through a live transport |
| choose_nickname | actions.js |  | SKIPPED | 0 | needs --writes |
| usage_status | actions.js | 1 | PASS | 28 |  |
| send_toolbook | actions.js |  | SKIPPED | 0 | never run: delivers a file to the owner's chat |
| lookup_toolbook | actions.js | 1 | PASS | 7 |  |
| delegate_tasks | agents.js |  | SKIPPED | 0 | never run: starts workers that spend model budget |
| web_search | web.js | 1 | PASS | 1185 |  |
| fetch_url | web.js | 1 | PASS | 219 |  |
| search_images | web.js | 1 | FAIL | 658 | unexpected answer: ok=false code=NO_IMAGES message=I could not find a usable image for that. |
| get_weather | toolbelt.js | 1 | PASS | 637 |  |
| find_place | toolbelt.js | 1 | PASS | 517 |  |
| get_route | toolbelt.js | 1 | PASS | 872 |  |
| convert_currency | toolbelt.js | 1 | PASS | 216 |  |
| crypto_price | toolbelt.js | 1 | PASS | 325 |  |
| check_site | toolbelt.js | 1 | PASS | 46 |  |
| read_pdf | toolbelt.js | 1 | PASS | 826 |  |
| read_feed | toolbelt.js | 1 | PASS | 2876 |  |
| reddit_posts | toolbelt.js | 1 | FAIL | 561 | unexpected answer: ok=false code=NOT_FOUND message=That source does not exist. |
| youtube_channel | toolbelt.js | 1 | PASS | 695 |  |
| mastodon_posts | toolbelt.js | 1 | PASS | 789 |  |
| bluesky_posts | toolbelt.js | 1 | FAIL | 348 | unexpected answer: ok=false code=HTTP_ERROR message=That source answered with HTTP 403. |
| agenda | toolbelt.js | 1 | PASS | 1 |  |
| instagram_posts | apify.js |  | SKIPPED | 0 | never run: an Apify actor, paid per run |
| tiktok_posts | apify.js |  | SKIPPED | 0 | never run: an Apify actor, paid per run |
| x_posts | apify.js |  | SKIPPED | 0 | never run: an Apify actor, paid per run |
| maps_places | apify.js |  | SKIPPED | 0 | never run: an Apify actor, paid per run |
| apify_run | apify.js |  | SKIPPED | 0 | never run: an Apify actor, paid per run |
| wikipedia | knowledge.js | 1 | PASS | 712 |  |
| define_word | knowledge.js | 1 | PASS | 266 |  |
| hacker_news | knowledge.js | 1 | PASS | 619 |  |
| arxiv_search | knowledge.js | 1 | PASS | 881 |  |
| find_book | knowledge.js | 1 | PASS | 1033 |  |
| world_news | knowledge.js | 1 | PASS | 845 |  |
| news_headlines | knowledge.js | 1 | PASS | 819 |  |
| github_repo | knowledge.js | 1 | PASS | 756 |  |
| npm_package | knowledge.js | 1 | PASS | 506 |  |
| generate_image | imagery.js |  | SKIPPED | 0 | needs --writes |
| make_picture | media.js |  | SKIPPED | 0 | needs --writes |
| convert_image | media.js |  | SKIPPED | 0 | sub-project 3: conversion has its own format matrix |
| convert_document | media.js |  | SKIPPED | 0 | sub-project 3: conversion has its own format matrix |
| make_pdf | media.js |  | SKIPPED | 0 | needs --writes |
| make_slides | media.js |  | SKIPPED | 0 | needs --writes |
| read_statuses | statuses.js | 1 | PASS | 1 |  |
| show_status | statuses.js | 1 | PASS | 1 |  |
| react_to_message | social.js |  | SKIPPED | 0 | never run: reacts in a chat |
| send_sticker | social.js |  | SKIPPED | 0 | never run: sends a sticker to a chat |
| save_sticker | social.js |  | SKIPPED | 0 | never run: needs a sticker someone actually sent |
| post_status | social.js |  | SKIPPED | 0 | never run: posts a WhatsApp status others see |
| set_profile_picture | social.js |  | SKIPPED | 0 | never run: changes the public profile picture |
| browse_page | browser.js |  | SKIPPED | 0 | never run: drives the shared logged-in browser the live server uses |
| browse_act | browser.js |  | SKIPPED | 0 | never run: the logged-in browser stays at Ask |
| hand_off | browser.js |  | SKIPPED | 0 | never run: opens a live handoff for the owner |
| browse_screenshot | browser.js |  | SKIPPED | 0 | never run: drives the shared logged-in browser the live server uses |
| run_command | shell.js |  | SKIPPED | 0 | needs --writes |
| git_clone | git.js |  | SKIPPED | 0 | needs --writes |
| git_status | git.js |  | SKIPPED | 0 | needs --writes |
| git_diff | git.js |  | SKIPPED | 0 | needs --writes |
| git_branch | git.js |  | SKIPPED | 0 | needs --writes |
| git_commit | git.js |  | SKIPPED | 0 | needs --writes |
| git_push | git.js |  | SKIPPED | 0 | never run: push stays at Ask |
| research_brief | research.js |  | SKIPPED | 0 | needs --writes |
| show_desktop | desktop.js |  | SKIPPED | 0 | never run: opens the remote desktop, whose viewer has no password |
| hide_desktop | desktop.js |  | SKIPPED | 0 | never run: closes the remote desktop |
| send_audio | audio.js |  | SKIPPED | 0 | never run: delivers audio to a chat |
| compose_music | music.js |  | SKIPPED | 0 | needs --writes |
| mellow_command | mellowTools.js |  | SKIPPED | 0 | never run: runs a legacy plugin by name |
| settings_list | settings.js | 1 | PASS | 1 |  |
| settings_get | settings.js | 1 | PASS | 0 |  |
| settings_propose | settings.js |  | SKIPPED | 0 | needs --writes |
| block_guest | guestTools.js |  | SKIPPED | 0 | never run: changes another person's access |
| unblock_guest | guestTools.js |  | SKIPPED | 0 | never run: changes another person's access |
| list_groups | guestTools.js | 1 | PASS | 0 |  |
| list_guests | guestTools.js | 1 | PASS | 1 |  |
| guest_thread | guestTools.js | 1 | PASS | 1 |  |
| list_guest_messages | guestTools.js | 1 | PASS | 1 |  |
| answer_guest_request | guestTools.js |  | SKIPPED | 0 | never run: replies to another person |
| read_chat | guestTools.js | 1 | PASS | 0 |  |
| post_message | guestTools.js |  | SKIPPED | 0 | never run: sends text to a chat or number |
| delete_message | guestTools.js |  | SKIPPED | 0 | never run: deletes a message in a real chat |
| schedule_task | taskTools.js |  | SKIPPED | 0 | needs --writes |
| list_tasks | taskTools.js | 1 | PASS | 0 |  |
| manage_task | taskTools.js |  | SKIPPED | 0 | needs --writes |
| send_task_result | taskTools.js |  | SKIPPED | 0 | never run: delivers a task result to a chat |
| start_goal | runTools.js |  | SKIPPED | 0 | never run: starts autonomous work that spends model budget |
| list_runs | runTools.js | 1 | PASS | 0 |  |
| run_status | runTools.js | 1 | PASS | 1 |  |
| pause_run | runTools.js |  | SKIPPED | 0 | never run: steers autonomous work |
| resume_run | runTools.js |  | SKIPPED | 0 | never run: steers autonomous work |
| cancel_run | runTools.js |  | SKIPPED | 0 | never run: steers autonomous work |
| create_routine | routines.js |  | SKIPPED | 0 | never run: saves autonomous work the owner has not seen |
| save_routine_from_run | routines.js |  | SKIPPED | 0 | never run: saves autonomous work the owner has not seen |
| list_routines | routines.js | 1 | PASS | 0 |  |
| run_routine | routines.js |  | SKIPPED | 0 | never run: starts autonomous work that spends model budget |
| delete_routine | routines.js |  | SKIPPED | 0 | never run: removes a routine the owner made |
| add_watcher | proactivity.js |  | SKIPPED | 0 | needs --writes |
| list_watchers | proactivity.js | 1 | PASS | 0 |  |
| remove_watcher | proactivity.js |  | SKIPPED | 0 | needs --writes |
| remember_lesson | lessons.js |  | SKIPPED | 0 | needs --writes |
| remember_person_fact | lessons.js |  | SKIPPED | 0 | needs --writes |
| drop_lesson | lessons.js |  | SKIPPED | 0 | needs --writes |
| create_agent | agentTeam.js |  | SKIPPED | 0 | needs --writes |
| list_agents | agentTeam.js | 1 | PASS | 0 |  |
| drop_agent | agentTeam.js |  | SKIPPED | 0 | needs --writes |
| phone_calendar | phoneBridge.js |  | SKIPPED | 0 | sub-project 4: needs the paired phone; walked in tier 3 |
| phone_contacts | phoneBridge.js |  | SKIPPED | 0 | sub-project 4: needs the paired phone; walked in tier 3 |
| phone_notifications | phoneBridge.js |  | SKIPPED | 0 | sub-project 4: needs the paired phone; walked in tier 3 |
| phone_set_alarm | phoneBridge.js |  | SKIPPED | 0 | sub-project 4: alarms are built and tested there |
| phone_text_draft | phoneBridge.js |  | SKIPPED | 0 | sub-project 4: needs the paired phone; walked in tier 3 |
| read_email | mail.js | 1 | PASS | 1421 |  |
| inbox_unread | integrations.js | 1 | PASS | 7781 |  |
| inbox_recent | integrations.js | 1 | PASS | 1002 |  |
| search_mail | integrations.js | 1 | PASS | 1073 |  |
| calendar_events | integrations.js |  | SKIPPED | 0 | not registered with the keys set here |
| todo_list | integrations.js | 1 | PASS | 376 |  |
| todo_add | integrations.js |  | SKIPPED | 0 | never run: writes to the owner's real Todoist |
| notion_search | integrations.js |  | SKIPPED | 0 | not registered with the keys set here |
| notion_page | integrations.js |  | SKIPPED | 0 | not registered with the keys set here |
| stock_quote | integrations.js | 1 | PASS | 361 |  |
| stock_history | integrations.js | 1 | FAIL | 143 | unexpected answer: ok=false code=QUOTA message=Out of quota on the market data provider today. |
| competition_fixtures | integrations.js | 1 | PASS | 592 |  |
| football_table | integrations.js | 1 | PASS | 66 |  |
| football_live | integrations.js | 1 | PASS | 1358 |  |
| football_odds | integrations.js | 1 | PASS | 231 |  |
| now_playing | integrations.js | 1 | PASS | 408 |  |
| ocr_read | integrations.js |  | SKIPPED | 0 | not registered with the keys set here |
| uptime_status | integrations.js |  | SKIPPED | 0 | not registered with the keys set here |
| football_fixtures | betting.js | 1 | PASS | 247 |  |
| football_results | betting.js | 1 | PASS | 126 |  |
| betting_preview | betting.js | 1 | PASS | 2 |  |
| betting_analyse | betting.js | 1 | PASS | 0 |  |
| betting_slip | betting.js | 1 | PASS | 1 |  |
| betting_live | betting.js | 1 | PASS | 134 |  |
| betting_log | betting.js |  | SKIPPED | 0 | needs --writes |
| betting_bets | betting.js | 1 | PASS | 1 |  |
| betting_settle | betting.js |  | SKIPPED | 0 | needs --writes |
