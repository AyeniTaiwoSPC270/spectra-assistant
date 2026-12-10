# Spectra as a proactive agent: redesign, long jobs, autonomy, devices, conversion, study and taste

Date: 2026-12-10. Status: draft for owner review. This is the second of two specs written from the same conversation. The first is `2026-12-10-spectra-failures-channels-toolbook-design.md` ("the channels spec"): log mining, the group-tagging bug, the pinned primary channel, delivery tests and the generated toolbook. This spec builds on it and is built after it. A plan follows only when the owner asks for one.

## Context

The owner's goal is a fully autonomous, proactive agent in the spirit of Jarvis: it runs long jobs, acts without being asked within limits, operates the owner's devices, converts files, helps them study, has good taste, and looks like a professional app. The app today follows the "Prism" direction (`docs/superpowers/specs/2026-12-02-spectra-app-design-system.md`) and the owner says it looks like a personal project: a playful cartoon look, a rough finish, too much like a developer tool, and plain chat and task views.

Two comparison products were studied (Claude Duet and Grok Bot; sources at the end). Both are agents with their own cloud computer that keep working after the app closes, message first, show tasks and approvals as cards, and keep outputs in a dedicated place. Grok Bot adds a persistent roster of bots whose avatar motion shows state, and a three-level view of the bot's computer (status, preview, full-screen takeover). The owner's own comparison PDF (`Downloads/Grok, Claude, dots and Muse combined product spec.pdf`) is a text-only feature comparison: it has no screenshots, so it gives structure but no visual references.

## Order of work

0. The channels spec (first), including the pinned channel, the delivery matrix and the generated toolbook.
1. App redesign (this spec, Phase 1), so every later feature lands in the new look.
2. Multi-hour tasks.
3. Proactive autonomy and self-knowledge.
4. Alarms and device control.
5. File conversion.
6. Study buddy.
7. Design and taste.

Dependencies. Phase 3 needs Phase 2 (long jobs) and the generated toolbook from the channels spec. Phases 2 to 7 send things to the owner through the pinned channel from the channels spec. Phase 1 changes every screen, so its tokens and components are defined first and reused by all later phases.

## Decisions made with the owner

| Area | Decision |
|---|---|
| Look | **Refined Prism**: the same purple identity, tighter and calmer, less cartoon. |
| Character | A properly illustrated, restrained spectre mark; motion shows state (idle, working, waiting, blocked, done). Drawn as vectors by the assistant and refined with the owner. |
| Structure | Four tabs: **Home, Chat, Work, You**. Anything technical sits under one Advanced section inside You. Plain-language labels. |
| Patterns adopted | Inline cards in chat; an Artifacts area; a roster with live state; a three-level computer view. |
| Voice | Hands-free voice with an optional on-device wake word: off by default, always visible, inside her existing foreground service. |
| Proactive without being asked | A morning brief, what finished overnight, what needs the owner, alerts, all on the pinned channel and on Home. |
| Long jobs | Coding, research, monitoring and batch file work. Work jobs up to 48 hours; watches up to 14 days. |
| Interruptions | Resume from the last checkpoint on her own, retry a failed step once with a changed approach, tell the owner once; pause and ask if the same step fails twice. |
| Spend | A ceiling per job plus a daily cap; warn at 80 percent, pause at 100 percent. |
| Updates during a job | Milestones on the pinned channel; full step detail in the app. |
| Approvals during a job | Carry on with independent work, remind after one hour and then daily, park the job after 24 hours; never approve for the owner. |
| Autonomy | Without a yes she may do only low-risk, reversible things (read, organise, draft, add calendar entries, prepare files), plus anything covered by a standing rule made in Control. She never pays. |
| Self-knowledge | On every deploy she builds a "what changed" note, stores it in memory, tells the owner what she can now do, and retires old "I can't do X" memories when the fix lands. |
| Alarms | Real alarms that ring reliably, repeats, snooze, labels, escalation until dismissed, and alarms tied to jobs. |
| Device control | The owner's Android phone, the owner's Windows PC, and her own virtual desktop. A session switch, a live indicator, ordinary steps free, risky steps ask. Payments, passwords and banking apps are a permanent no-go. |
| Conversion | Documents, spreadsheets and slides, images, audio and video, plus links to files (YouTube, TikTok, Instagram, X), OCR and speech to text with subtitles, PDF tools, data, ebooks, archives, contacts and calendars. Faithful, with a loss report. |
| Study buddy | Learns from the owner's materials, plans around the timetable and exams, spaced review and quizzes, check-ins. Firm but friendly. |
| Design and taste | Apps and sites, documents, slides and PDFs, images and logos, and general taste. A taste profile, pick-the-best loops, a self-critique rubric and a review gallery. |
| Reddit and Bluesky tools | The owner will decide later; listed as open. |

## Non-goals

- Paying for anything, typing card data, or touching banking or password apps. Spectra never pays; she prepares and hands off.
- Covert operation. Every device session shows a live indicator and can be stopped with one tap.
- Contacting anyone but the owner, except an alarm escalation to a contact the owner has pre-authorised one by one.
- A full rebuild of the app. The redesign keeps the working architecture (Kotlin, Jetpack Compose, the existing API) and changes the design layer, navigation and components.
- Shared channels with other people (dropped earlier by the owner).
- Fixing `reddit_posts` and `bluesky_posts` here (the owner will decide later).

## Global constraints

- No deploy, restart or push of `main` without the owner's yes. Each phase ends with what changed shown to the owner.
- Every behavior starts with a failing test. The existing suites (about 1,430 server tests and the Android tests) stay green.
- Every new owner-facing write path goes through the CSRF and device-token path and is tested with the dashboard's no-auth mode on, because the live dashboard has no auth.
- Controls that act on the owner's devices are off by default, switch on per capability, and are never covert.
- Cost safety: every feature that makes model calls has a ceiling and a place the owner can see the spend.
- Commit messages say what changed and why, and end with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.
- Android design values follow the design-system document exactly, and any new value is added to it in the same commit.

## Phase 1: App redesign ("Refined Prism")

### What is wrong today (the owner's words, grouped)

The playful cartoon look; a rough finish (uneven spacing, mixed icon styles, placeholder art, default-looking components, screens that do not match each other); too much like a developer tool (too many screens and switches, raw labels); and chat and tasks that look plain (bubbles and walls of text, no cards, files and approvals not clear).

### Design

- **Visual language.** Keep the purple identity from the design-system document but calm it: a restrained palette where colour is information (needs-you, done, running), consistent type scale and spacing tokens, one icon family, light and dark designed with equal care. The playful elements (bounce, glow, blob shapes) are kept only where they carry state. The detailed values are written when the owner's screenshots arrive (see "Inputs needed"), and replace the corresponding sections of the design-system document.
- **Character.** A refined spectre mark drawn as vector drawables, with state variants and code-driven motion for idle, working, waiting, blocked and done. She is small in the corner, large only on empty and onboarding screens. Lottie stays a later option.
- **Navigation.** Four tabs. **Home**: a greeting, the morning brief, Needs you, Running, Done overnight. **Chat**: the main conversation with topic channels. **Work**: tasks and jobs, the Artifacts area, the roster and the computer view. **You**: the owner's profile, her personality, connections, the pinned channel (from the channels spec), and one **Advanced** section that holds permissions, Control rules, logs, connection details and anything raw. Labels are plain ("What she did while you slept", not "phone log").
- **Inline cards.** Tasks, approvals, plans, files and results appear in the conversation as cards with the buttons on the card: approval cards show the exact action, destination and content; plan cards show steps; result cards link to an Artifact. System events appear in the timeline between messages.
- **Artifacts.** A dedicated area for what she made (documents, PDFs, slides, images, files), with preview, share, and "revise this", building on the existing Library.
- **Roster.** Her and the owner's teammates as a roster; each avatar's motion shows its state, and tapping one shows what it is doing now (current step, files, spend so far).
- **Computer view.** Three levels, as in the comparison apps: a status line, a live preview panel, and full-screen takeover with the existing Take control and Teach. The same view later hosts the owner's PC and phone sessions (Phase 4).
- **Hands-free voice.** Live conversation without touching the phone. An optional on-device wake word, off by default, started from You, running inside the existing foreground service with a persistent notification and a one-tap stop. Audio never leaves the phone until the wake word is heard.
- **Brief without being asked.** The morning brief and the "what finished, what needs you" summary appear on Home and on the pinned channel at the time the owner chooses.
- **Speed and robustness.** Cold start, screen changes and scrolling feel instant; clear offline and error states on every screen; the owner's phone checklist (`android/README.md`) is re-run and passes.
- **Simplicity rule.** Borrowed from Grok Bot's team: a control or label stays only if it helps the owner delegate; otherwise it goes under Advanced or is removed.

### Tests and checks

Component tests for each card type; navigation tests for four tabs; screenshot-style checks of the tokens in light and dark; accessibility (contrast, touch targets, reduced motion, never colour alone); the wake word's start, stop and visible indicator; the phone checklist.

### Inputs needed from the owner

Five to ten screenshots of screens they like (from Grok Bot, Claude Duet or any app), with a few words about what they like in each, saved in one folder (for example `Downloads\spectra-refs`). The assistant can read PNG and JPG files directly.

### Done when

The four tabs, the character with its states, the card types, the Artifacts area, the roster and the three-level computer view are built in the new tokens; the old screens are migrated; the wake word works behind its switch; and the owner has compared the result with their references and said it no longer looks like a personal project.

## Phase 2: Multi-hour tasks

### Today

Runs (`lib/spectra/runs.js`) already allow budgets up to 60 steps, 720 minutes and 100 dollars, with defaults of 25 steps, 30 minutes and 0.50 dollars; they can be paused, resumed and cancelled, and tasks (`lib/spectra/tasks.js`) clamp to the same 720 minutes. Each step has a short deadline. Coding sessions have their own caps and durable approvals.

### Design

- **Kinds.** Coding, research, monitoring and waiting, and batch work on the owner's files. A job has a goal, a plan, checkpoints, a budget and a state.
- **Limits.** Work jobs up to 48 hours; monitoring jobs ("watches") up to 14 days, renewable on request. The step cap for long jobs is raised or replaced by a time and spend cap; the plan reads the run code to settle how.
- **Checkpoints and resume.** A checkpoint after each meaningful step stores what is done, what is next and what the job knows. After a restart or a failed step she resumes from the last checkpoint on her own, retries a failed step once with a changed approach, and sends the owner one note saying what happened. If the same step fails twice she pauses and asks.
- **Spend.** Each job has a ceiling set when it starts (with a default); she warns at 80 percent and pauses at 100 percent. A separate daily cap covers everything she runs. Spend so far is visible on the job's card and in the roster.
- **Updates.** A short message at each real milestone or problem on the pinned channel; the app's Work tab shows the full plan, steps, files and spend.
- **Approvals.** Approvals are durable. While one waits she continues any part of the job that does not depend on it, reminds the owner after one hour and then daily, and parks the job after 24 hours with everything saved. She never approves anything herself.
- **Monitoring jobs.** A watch has a condition, a check interval, a lifetime and an action: tell the owner, or act within Control rules. The existing watcher tools are the starting point.

### Tests

Resume after a simulated restart at each checkpoint; the retry-once-then-ask rule; the 80 and 100 percent spend behavior and the daily cap; approval reminders and parking with a fake clock; the 48-hour and 14-day limits; a job's state surviving a process restart.

### Done when

A real coding job and a real research job of at least a few hours each complete, survive a deliberate restart in the middle, stay within their ceilings, and report as described; and a watch runs for a day and acts correctly.

## Phase 3: Proactive autonomy and self-knowledge

### Today

Her proactive side is limited: "Ideas" are off by default (a daily model call), routines run on a schedule, and the Control screen sets a rule per action type and a ceiling per app.

### Design

- **What she does on her own.** She prepares things before they are needed (a brief before a meeting or exam, a list before a trip, drafts of replies waiting for a yes, files ready), follows up the owner's own commitments ("I'll send that tomorrow", deadlines, unanswered messages), watches things the owner cares about and reacts, and suggests ideas and improvements, including improvements to herself, for the owner to accept or reject.
- **How far she may go.** Without a yes: read, organise, draft, add calendar entries, prepare files, anything reversible and low risk. Anything that sends to other people, deletes, spends or cannot be undone waits for the owner's yes unless a standing rule in Control covers it. She never pays. Every proactive action is logged where the owner can see it.
- **Spend and noise.** Proactive work has its own daily spend cap and a limit on how many messages she sends unprompted, so she is helpful and not noisy.
- **Self-knowledge.** On every deploy a script builds a "what changed" note from the commit messages and the toolbook diff (the generated toolbook from the channels spec), stores it in her memory as trusted release notes, and sends the owner a short summary on the pinned channel ("I can now do X; Y is fixed"). Memories that say she cannot do something are matched against the note and retired when the fix lands, with a record of what was retired. Release notes come only from the repository's own history at deploy time, never from model output.

### Tests

The low-risk and ask-first classification of each proactive action; the daily cap and message limit; commitment detection on sample messages; the release-note builder on a fixture history; retirement of a stale limitation memory; the deploy hook producing one summary message and no duplicates.

### Done when

She prepares at least one thing unprompted each day within limits; every proactive action is visible and obeys the rule above; and a deploy of a new feature produces an accurate summary and updates her memory and toolbook.

## Phase 4: Alarms and device control

### Alarms

Today `phone_set_alarm` exists among the phone tools, and the app has an alarm screen, but neither has been tested on the owner's phone.

- **Reliable ringing.** Alarms use Android's exact-alarm permission so they ring at the exact time when the phone is locked, asleep or in battery saver. They survive a reboot.
- **Features.** Repeats (daily, weekdays, custom), snooze, a label and a sound; edit and delete by chat or in the app; set by chat ("wake me at 5:30"), by the app, or by her.
- **Escalation.** If an alarm is not dismissed she rings again, then messages the owner on the pinned channel, and, only for a contact the owner has pre-authorised one by one, calls or messages that contact. The contact list is set up in advance, never improvised.
- **Tied to jobs.** "Ring me when the build finishes" and "wake me if the price drops" attach an alarm to a job or a watch from Phase 2; a morning alarm can come with the morning brief.
- **Where it lives.** The server owns the schedule and the app holds the exact-alarm copy, so a phone that is offline still rings.

### Device control

The owner wants her to operate three things: the Android phone, the Windows PC, and her own virtual desktop (which exists today as the Computer screen with Take control and Teach).

- **Rules for all three.** Off until the owner starts a session or switches it on; a visible indicator while it is on and a one-tap stop; ordinary steps (open, scroll, read, type into non-sensitive fields) run freely; risky steps (sending, deleting, installing, changing settings, anything inside a banking or password app) wait for a yes. Payments, entering passwords and banking apps are a permanent no-go whatever the owner allows.
- **The phone.** An Android accessibility service, switched on by the owner, lets her open apps, tap, type, scroll and read the screen. It follows the existing per-capability switches, shows the indicator, and logs what she did. On recent Android versions a sideloaded app may need its restricted settings allowed by hand before an accessibility service can be enabled; the plan checks this on the owner's phone.
- **The PC.** A small helper the owner installs on their Windows PC lets her open programs, use the browser, move files and click or type there, only while the owner has enabled it. It connects over the owner's private network, authenticates with a token, and shows an indicator on the PC. This is a new component on the owner's machine.
- **Her virtual desktop.** Improve reliability and speed of what exists, give the viewer a password (today it has none and is protected only by the private network, so anyone on the tailnet can see and drive her logged-in browser while it is open), and surface it through the three-level computer view from Phase 1.
- **Audit.** Every device session records who started it, how long it ran and a list of actions, without screen contents.

### Tests

Alarm scheduling with a fake clock, repeats, snooze and escalation order; the per-contact pre-authorisation rule; the session switch and indicator; the risky-step approval gate and the permanent no-go list; the phone and PC helpers' refusal when the switch is off; the audit record.

### Done when

An alarm set by chat rings on the owner's real phone while it is locked, snoozes, repeats and escalates correctly; a real task is completed on the phone and on the PC inside a session, with a risky step stopping for approval; and the no-go list refuses every attempt.

## Phase 5: File conversion

### Today

She converts documents (docx, pdf, md, txt) and images (png, jpeg, webp, avif) with `convert_document` and `convert_image`; her own note says the words carry over but the layout does not. `lib/ffmpeg.js` and `lib/yt.js` exist, and `ocr_read` needs an OCR key.

### Design

- **Families.** Documents (docx, pdf, md, txt, html, odt, rtf); spreadsheets and slides (xlsx, csv, pptx); images (png, jpeg, webp, avif, svg, gif, heic, and image to pdf and back); audio and video (mp3, wav, ogg and opus, m4a, mp4, webm, extracting audio from video, video to gif).
- **Extra groups the owner asked for.** Links to files (YouTube, TikTok, Instagram and X to mp4 or mp3); reading files (OCR of scans and photos to text or a searchable PDF, speech to text, SRT and VTT subtitles); PDF tools (merge, split, compress, PDF to images and back, web page to PDF); data, ebooks, archives, contacts and calendars (csv, json and xlsx in any direction, epub, pdf and mobi, zip, 7z and rar, vcard and ics, and WhatsApp voice notes to mp3).
- **Quality bar.** Faithful: text, tables, images, headings and page layout are kept as far as the target format allows. Every conversion ends with a short loss report (for example "fonts replaced", "animations dropped"), and documents get a visual before-and-after check.
- **A format matrix.** A table of source by target with, for each pair, the engine used, what is preserved, what is lost and a fixture file with a round-trip test. The matrix is generated from the code and committed, so a gap shows.
- **Links to files.** Link downloads go against those sites' terms of service and break whenever a site changes. They are included because the owner asked, behind their own tool with a clear note in the toolbook, a clear failure message, and no promise that they keep working. Personal use only.
- **Delivery.** Results are delivered through the pinned channel and shown as cards and Artifacts in the app, with files sent through the delivery paths proven in the channels spec.

### Tests

For every supported pair, a round-trip or fidelity check on a fixture; the loss report contents; large and corrupt input handling; the delivery of each result type.

### Done when

Every pair in the matrix has a passing fixture test or a documented, tested "not supported" answer; the link downloaders work today or fail with a clear message; and the owner has converted a set of their own real files.

## Phase 6: Study buddy

### Design

- **Learn from the owner's materials.** The owner gives notes, slides, past questions or textbooks; she summarises, explains in plain words, and makes flashcards and quizzes from them. Materials stay in the owner's own data and are never shared.
- **A plan around the timetable and exams.** From the owner's courses, exam dates and free time she builds a weekly plan, adjusts it when the owner falls behind, and puts sessions on the calendar.
- **Spaced review and quizzes.** She remembers what the owner got wrong, brings it back at spaced intervals, and tracks progress per course and topic. The existing goal tools (`add_goal` and the rest) are the starting point for goals and progress.
- **Check-ins and accountability.** Daily nudges at times the owner chooses, a short end-of-day question, streaks and a weekly review, tied to the goals the owner sets. The style is firm but friendly: at most two nudges a day, a follow-up if the owner ignores one, plain words about a slipping streak, and quiet on days the owner marks off.
- **Where it lives.** A Study area under Work with courses, the plan, today's session and progress, and a Study channel in Chat.

### How the owner gives her the data

Nothing about the owner's studies is needed at build time. The owner can give her their courses, exam dates, timetable and materials at any moment, in any of three ways, and can change or remove anything later:

1. **Tell her in chat.** "My courses are MTH 301, STA 312 and CSC 305; MTH 301 exam is on 14 January" or "I have lectures Monday 8 to 10". She extracts the courses, dates and times, shows back exactly what she stored, and asks about anything unclear before saving.
2. **Upload in chat.** Photos or files of a timetable, a syllabus, notes, slides or past questions, using the existing chat attach and share-sheet paths. She reads them (with OCR where needed), says what she took from each, and files them under the right course.
3. **Add and edit by hand in the app.** The Study area has forms for courses, exams, timetable slots and materials, so the owner can enter or correct things without talking to her.

Everything she stores is visible in the Study area, editable, and deletable (including "forget this course" by chat). Materials and plans stay in the owner's own data on their own server. The build and its tests use fixture data only.

### Tests

The planner on fixture timetables (a missed day, an exam moved); the spaced-review scheduler; quiz generation from a fixture document; the nudge limits and quiet days with a fake clock.

### Done when

For one real course the owner has a plan, quizzes made from their own notes, a review schedule and daily check-ins, and says it helps them keep to their goals.

## Phase 7: Design and taste

### Design

- **What she designs.** Apps and websites (screens, layout, colour, type, spacing, and critiques of the Spectra app itself); documents, slides and PDFs (professional layouts); images, logos and posters (a consistent visual identity from a brief); and taste in general (choosing between options, naming, copy, palettes, what to leave out, and knowing the owner's preferences).
- **A taste profile.** The owner shares references they like and dislike; she writes a short style guide (palette, type, spacing, tone) and checks every design against it. The profile is stored in memory and shown in You.
- **Pick-the-best loops.** For important designs she makes three variants, the owner chooses, and she records why; later picks use that history.
- **A self-critique pass.** Before showing anything she scores her own work against a rubric (hierarchy, contrast, alignment, spacing, consistency, accessibility) and fixes what fails.
- **A review gallery.** A saved set of briefs and results over time, so the owner can see whether quality is rising.
- **Tools.** She uses the existing document, slide and picture tools and the owner's connected design tools where they help; any new rendering is a plan decision.

### Tests

The rubric on fixture designs with known flaws; the style-guide check passing and failing on fixtures; the loop's recording of a choice and its effect on the next brief.

### Done when

The owner's taste profile exists, three real briefs go through the loop and the critique pass, and the gallery shows the results side by side.

## Harness follow-ups carried over

Still open from the livecheck work and not part of the phases above: the tier 3 walk through the owner and phone checklists (the owner runs it), tier 2 on the server (one image and one music call, needs a yes), the four failing tools (`reddit_posts` and `bluesky_posts` are left for the owner to decide later; `search_images` and `stock_history` are small), and keys for five tools skipped on the server (`calendar_events`, `notion_search`, `notion_page`, `ocr_read`, `uptime_status`).

## Risks and open points

- **Taste cannot be fully specified.** The redesign's done condition is the owner's own judgement against their references, so screenshots are needed before the visual details are fixed.
- **Device control is the highest-risk phase.** Accessibility on a sideloaded app may need restricted settings allowed by hand, the PC helper is a new component on the owner's machine, and the permanent no-go list must hold under every path. The plan stages it: alarms first, then the phone, then the PC.
- **Link downloaders are fragile and against site terms.** They may stop working at any time; this is accepted and documented.
- **Spend.** Long jobs, proactive work and study features all make model calls; the per-job ceiling, the daily caps and visible spend are required, not optional.
- **Noise.** Proactive messages and study nudges can annoy; the limits above are tuned with the owner after a week of use.
- **Wake word.** An always-on microphone is sensitive even with on-device detection; it stays off by default and visible whenever on.
- **Scope.** Seven phases is a lot. Each phase is built, tested and shown to the owner before the next starts, and any phase can be re-ordered or dropped by the owner.

## Sources used for the comparison

- Claude Duet: [Introducing Claude Duet](https://claude.com/blog/claude-duet), [TechCrunch](https://techcrunch.com/2026/10/22/claude-duet-app-is-anthropics-bet-on-agents/), [the chatprd.ai review](https://www.chatprd.ai/how-i-ai/claude-duet-review).
- Grok Bot: [Designing Grok Bot](https://grok.com/news/designing-grok-bot), [Use Grok Bot](https://docs.x.ai/grok-bot/mobile), [Grok Bot on Google Play](https://play.google.com/store/apps/details?id=ai.x.grok.bot).
- The owner's own comparison document: `Downloads/Grok, Claude, dots and Muse combined product spec.pdf` (text only; it states its screens are reconstructed from descriptions).
