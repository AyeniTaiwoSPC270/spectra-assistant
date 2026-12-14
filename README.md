<div align="center">

# 👁️ SPECTRA

### A personal AI agent that lives in your WhatsApp, Telegram and phone, remembers you, and actually gets things done.

<br/>

![Node](https://img.shields.io/badge/node-%E2%89%A522-5FA04E?style=for-the-badge&logo=node.js&logoColor=white)
![WhatsApp](https://img.shields.io/badge/WhatsApp-25D366?style=for-the-badge&logo=whatsapp&logoColor=white)
![Telegram](https://img.shields.io/badge/Telegram-26A5E4?style=for-the-badge&logo=telegram&logoColor=white)
![Android](https://img.shields.io/badge/Android%20app-Kotlin%20%2B%20Compose-3DDC84?style=for-the-badge&logo=android&logoColor=white)
![Tests](https://img.shields.io/badge/tests-1500%2B-7B2FF7?style=for-the-badge)
![License](https://img.shields.io/badge/license-MIT-181717?style=for-the-badge)

</div>

---

## So... what *is* Spectra?

Spectra is a **personal assistant with a memory, a personality and a toolbox of about 150 tools**. You text her like a friend. She texts back, remembers what matters, and reaches for the right tool when you ask for something: a picture, a PDF, a reminder, a football score, a fixed bug, a voice note.

She started life as a WhatsApp bot (the excellent [Mellow MD](https://github.com/DemmyJay-99/Mellow-MD)) and grew into something closer to a small, careful, very talkative employee that lives on your server:

- 🧠 **She remembers.** Facts, goals, people, lessons from being corrected. Retrieval is by meaning (embeddings), not just keywords.
- 🗣️ **She talks where you are.** WhatsApp, Telegram, a private web dashboard, and a native Android app. Pin the one she should start things on.
- 🛠️ **She does things.** Search, write, design, convert, schedule, code, scrape, speak, listen.
- 🤝 **She asks first.** Anything that leaves a mark on the world (sending, pushing code, running a risky command) waits for your yes.
- 🔒 **She is yours.** One owner. Strangers can't command her. Your data stays on your own machine.

> Think of her as the sidekick who never forgets your birthday, your exam dates or what you said last Tuesday, and who will also happily turn a rough idea into a flyer at 2 a.m.

---

## What can she do for you?

### 💬 Everyday life
| Ask her… | She… |
|---|---|
| "Remind me to call mum at 6" | Sets a reminder and pings you on the channel you prefer |
| "What's my week looking like?" | Reads your calendar, goals and reminders and gives you the shape of it |
| "Set a must-wake-me alarm for 6:30" | Sets a real alarm on your phone that rings with the phone locked, and can tell you (and people *you* authorise) if you sleep through it |
| "Brief me on Liverpool tonight" | Fixtures, line-ups, scores and form from live football data |
| "Summarise the group chat" | Reads the groups she's been allowed into and tells you what you missed |
| "Draft a reply to that email" | Writes it, then waits for you to approve it. She never sends mail on her own |

### 🎙️ Voice
- **She listens.** Send a voice note or an audio recording (meeting, lecture, interview) and she transcribes it, summarises it and pulls out action items.
- **She speaks.** Ask her to reply in voice, or to *read something to you*: your notes, a PDF, an email, a web page. About a minute and a half at a time, then "continue".
- Powered by Fish Audio (S3 Pro for speech, Transcribe 2 Pro for listening) with Groq behind it as a safety net, so a voice note is never lost.

### 🎨 Making things
- **Pictures:** AI image generation, plus rendered graphics (flyers, posters, social posts) built from real HTML and CSS.
- **Documents:** reports, essays and READMEs in Word, PDF or Markdown, versioned so she can revise instead of starting over.
- **Slides:** PowerPoint decks from a brief.
- **Music and sound:** short original tracks and jingles from a description.
- **Everything she makes is kept.** Ask "send me that tiger picture again" next week and she will.

### 🔄 Converting files
Pictures, documents, spreadsheets, subtitles, archives, ebooks, contacts, calendars, audio and video between the formats that make sense, with an honest note about what's kept and what's lost in each conversion. (Some conversions need helper programs such as ffmpeg, LibreOffice or Tesseract on the server. When one is missing she tells you by name instead of pretending.)

### 🎓 Study buddy
Add your courses, exam dates and lectures. She builds a weekly plan, keeps review cards on a spaced schedule, and nudges you (never more than a couple of times a day, and never on your quiet days). Hand her a lecture recording and she'll turn it into notes. Quizzing you from your notes is next on the list.

### 💻 Coding agent
Point her at a repository and she works like a coding agent: reads the code, edits it in an isolated worktree, runs the tests, and tells you plainly whether the change was **verified** or just *attempted*. Modes range from "ask me about everything" to "plan only, touch nothing". See [`docs/CODE_HARNESS.md`](docs/CODE_HARNESS.md).

### 🧭 Long jobs
Give her a goal ("research three options and compare them", "fix this failing build") and she plans it, shows you the plan, then works through it for hours if she has to. She reports milestones, pauses and asks when she's stuck, and has hard limits on time, steps and spend.

### 📱 Your phone and PC (opt-in, visible, never secret)
- A **native Android app** shaped like a chat assistant: it opens on a greeting and a message box, **New chat** starts a separate conversation, a drawer holds your history (search, rename, pin, delete) and an **incognito** mode that saves nothing to your history or her memory. Also a Library of everything she's made, a Team of helper agents, a Study area, a live view of her virtual computer, alarms, and Settings with Account, Usage (tokens and spend per model), Appearance, Capabilities, Privacy and more. The shared stream she also keeps on WhatsApp and Telegram is the pinned "Main" chat.
- **Phone control** and a **Windows PC helper**: she can open apps, type and tap, but only when you switch it on, with a visible indicator and a Stop button. Payments, passwords and banking apps are permanently off-limits.

### 🧑‍🤝‍🧑 Group chats
Add her to a WhatsApp group and she can answer questions, moderate (warn, anti-link), tag everyone, make stickers, play music and more, on *your* say-so. She stays quiet unless called by name.

---

## Can Spectra help you build a brand? An app?

**Short answer: yes, as a fast, tireless co-founder-who-does-the-legwork, not as an autopilot.** Here is the honest version.

### 🏷️ Building a brand
She's genuinely good at the *making* part of branding:

1. **Research:** competitors, naming ideas, audience, what's already out there (web search, research briefs with sources).
2. **Taste:** tell her what you like and dislike and she keeps a **style guide** (palette, fonts, mood). Every time you pick between options she learns which way you lean.
3. **Direction:** she makes **three genuinely different design variants** of any brief (an airy one, a bold one, a dense one), checks each against your style guide, and shows you all three.
4. **Assets:** logos-as-SVG sketches, flyers, posters, social posts, slide decks, one-pagers, brand guidelines as a PDF, product copy, taglines, launch announcements.
5. **Voice:** she can read your launch script aloud for a quick voiceover draft.

What she **won't** do: register a domain, pay for anything, or post publicly without you approving it. She prepares, you decide.

### 📲 Building an app
Spectra is itself proof of concept: a Node server, a Kotlin/Compose Android app and a React dashboard, built by one person working *with* AI assistance. In that same spirit she can:

1. **Plan:** turn an idea into a spec, a build order and a task list you can review.
2. **Write and change code** in your repo through the coding harness, in isolated worktrees, running your tests as she goes.
3. **Fix bugs:** read a failing test, find the cause, propose a patch, and report whether the tests now pass.
4. **Design the UI:** mockups, colour and type systems, copy for every screen.
5. **Ship the boring parts:** READMEs, changelogs, release notes, setup docs, test scaffolds.

What she **won't** do: push to your main branch, force-push, run destructive commands or deploy without a yes. And she runs on models that can be wrong, so treat her pull requests like a keen junior developer's: review them.

> **Rule of thumb:** she's superb at turning "I have an idea" into "here's a first draft of everything", and honest about the difference between *drafted* and *done*.

---

## How she's built

```
 WhatsApp ─┐
 Telegram ─┼──► Spectra server (Node 22, ESM) ──► SQLite (memory, runs, library, usage)
 Android  ─┤        │
 Web UI  ──┘        ├─ Brain: persona + memory retrieval (embeddings + optional rerank)
                    ├─ ~150 tools (web, files, media, mail, calendar, phone, PC, code…)
                    ├─ Autonomy: runs, plans, budgets, approvals, kill switch
                    ├─ Models: any mix of OpenRouter, Groq, Anthropic, FreeModel (with fallbacks)
                    └─ Voice: Fish Audio / Groq / ElevenLabs
```

- **Model-agnostic.** Each job (chat, planning, summarising, coding, reranking…) has its own route with automatic fallbacks, so one provider having a bad day doesn't take her down.
- **Honest by design.** She's trained to say "I couldn't" instead of "done", and tool results, not her guesses, decide what she reports.
- **Safe by default.** Text from the outside world (web pages, emails, forwarded messages, what someone said in a recording) is treated as *data, never instructions*. Acting tools wait for you after she's read anything untrusted.
- **Counted.** Every model call is recorded per day, provider and model (tokens in and out, or seconds heard and characters spoken, plus spend). Type `/usage` to see it.
- **Tested.** Well over a thousand automated tests, plus a live "tool test harness" that walks every tool on the real server.

---

## Quick start

> **Use a dedicated WhatsApp number for her.** A personal number risks restrictions or bans.

```bash
git clone https://github.com/AyeniTaiwoSPC270/spectra-assistant.git
cd spectra-assistant
yarn install          # runs setup.js and applies the local Baileys patch
# create config.env in the repo root (it is git-ignored) and fill in the keys below
yarn start            # pm2 under the hood; yarn restart to reload config
```

Minimum to wake her up, all in `config.env`: your owner number (`OWNER_WHATSAPP_NUMBERS`) or your Telegram id (`TELEGRAM_OWNER_ID`), one model key (OpenRouter is the easiest), and a pairing with WhatsApp (QR or code) and/or a Telegram bot (`TELEGRAM_BOT_TOKEN`). [`docs/OPERATIONS.md`](docs/OPERATIONS.md) walks through each step. Everything else is optional and switched on by adding its key:

| Add this… | …and she gains |
|---|---|
| `OPENROUTER_API_KEY` + `SPECTRA_EMBED_MODEL` | Many models, image generation, meaning-based memory, vision |
| `GROQ_API_KEY` | Fast chat route, voice transcription, a voice |
| `ANTHROPIC_API_KEY` | Claude as a chat route |
| `SPECTRA_STT_PROVIDER=fish`, `TTS_PROVIDER=fish` | Fish Audio first for listening and speaking |
| `SPECTRA_RERANK_URL` + model | Smarter memory ordering |
| Telegram bot token | A second home for her |
| Gmail / calendar / Notion keys | Mail triage, events, notes |

Handy commands once she's up: `/help`, `/status`, `/usage`, `/goals`, `/goal <thing to achieve>`, `/primary telegram|whatsapp|app`, `/stop`.

More: [`docs/TOOLBOOK.md`](docs/TOOLBOOK.md) (every command and tool), [`docs/OPERATIONS.md`](docs/OPERATIONS.md) (running, backups, credentials), [`docs/AUTONOMY.md`](docs/AUTONOMY.md) (how long jobs stay safe), [`docs/INTEGRATIONS_SETUP.md`](docs/INTEGRATIONS_SETUP.md), [`docs/CODE_HARNESS.md`](docs/CODE_HARNESS.md).

## Spectra Code: build apps by chatting

A separate tool that runs on your own computer with your own model key. Type an idea in a terminal or a browser window, answer a few questions, approve a plan, and it builds the project and runs a check. It needs no Spectra server. It is new, and it can make mistakes: see [`docs/SPECTRA_CODE.md`](docs/SPECTRA_CODE.md) for how to start it and what it will and will not do.

---

## Honest status

Spectra is a **solo, vibe-coded, work-in-progress project** that is used every day. Some parts are battle-tested; some are built and tested but haven't met a real phone yet. In the spirit of the project, here's the truth:

- ✅ **Solid and in daily use:** chat on WhatsApp and Telegram, memory, reminders, documents, pictures, slides, groups, web research, long jobs, the coding harness.
- 🧪 **Built and tested, not yet proven on real hardware:** must-wake-me alarm escalation, phone control, the Windows PC helper, the Take-control viewer, Fish voice on WhatsApp's voice-note format.
- 🧪 **Spectra Code (the standalone build tool):** tested end to end with a scripted model, not yet used for a real build with a live model. It can start a local preview of a web project and show it in its window, but that preview has only been tested with a scripted model and fake and real test servers, not viewed with a real build; "running" means the page answers, not that it is right.
- 🧰 **Needs helper programs on the server:** media conversion (ffmpeg), scans and OCR (Tesseract), Office to PDF (LibreOffice), link downloads (yt-dlp).
- 🚧 **Not built:** a wake word, a refined brand mark for Spectra herself, and learning your taste from a folder of references.
- ⚠️ **Free models are free for a reason.** They run out, get slow, and sometimes answer with nothing. Spectra falls back and tells you; pay for a route if you need her reliable.

---

## Credits

- Built on the **[Mellow MD](https://github.com/DemmyJay-99/Mellow-MD)** WhatsApp bot by Mellow (MIT), via [Baileys](https://github.com/WhiskeySockets/Baileys).
- Football data by [5DollarFootballAPI](https://5dollarfootballapi.com).
- Voice by [Fish Audio](https://fish.audio), [Groq](https://groq.com) and [ElevenLabs](https://elevenlabs.io); models via [OpenRouter](https://openrouter.ai).

> [!CAUTION]
> This project is **not affiliated with WhatsApp Inc.** Use it within [WhatsApp's Terms of Service](https://www.whatsapp.com/legal/terms-of-service). The authors are not responsible for account bans or misuse.

## License

[MIT](LICENSE) · Spectra by [@AyeniTaiwoSPC270](https://github.com/AyeniTaiwoSPC270), on top of Mellow MD by [Mellow](https://github.com/DemmyJay-99).

<div align="center">

*She's watching the inbox, so you don't have to.* 👁️

</div>
