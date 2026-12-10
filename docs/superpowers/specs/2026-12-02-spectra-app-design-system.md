# Spectra app: design system (direction "Prism")

Status: draft. Plan 1 (foundation, pairing, Home) is built on the branch `app/plan-1-foundation-pair-home`. This document is the source the Android app (Kotlin, Jetpack Compose) is built from.

Audience: one person, sideloaded, no accounts and no store listing.
Reference board: the "Spectra Design Boards" page, direction A. Where this document and the board disagree, this document wins.

Platform: native Android, Kotlin and Jetpack Compose, `minSdk` 26, `targetSdk` 34. Plain HTTP is accepted only on the owner's own network (private ranges, Tailscale 100.64.0.0/10, `.ts.net` and `.local` names); anything else must be HTTPS.

## 1. Decisions so far

| Question | Decision |
| --- | --- |
| What she is | A living character, with a team of characters and channels around her |
| Mood | Playful and colourful |
| Themes | Light and dark, designed with equal care |
| Home | Spectra on top, then a Today strip (Needs you, Running, Done), then channels. Bottom navigation: Home, Team, Chat |
| Art | Illustrated Spectra, blob teammates |
| Direction | **A, Prism**, with three borrowings: B's boing for Needs you, C's glow for Needs you, B's pressable buttons |
| Spectra's form | A friendly spectre with a spectrum hem (final illustration to be generated and refined together) |
| Teammate look | The owner picks one of five blob shapes and one of five hues, then names them |
| Her presence | A small avatar on every screen, its face shows her state, tap to talk to her |
| Voice | Warm, witty, a little cheeky |
| Motion | Designed animation files. Code-drawn stand-ins now, Lottie later |
| Dropped | Shared channels with other people |
| Build first after the core | While-you-slept timeline and plan preview |

## 2. Principles

1. **She is a someone, not a screen.** Every state she can be in has a face.
2. **Colour is information.** A hue means a teammate. Coral means she needs you. Green means done. Nothing else uses those.
3. **Needs you is the loudest thing in the app, and only that.** Everything else is calm so it can stand out.
4. **She prepares, you decide.** Anything that spends money, sends to a person or changes something shows a plan first, and the final tap is always yours.
5. **Never only colour.** Every state also has an icon, a word or a shape.

## 3. Colour

All values are tokens. Compose reads them from one `SpectraColors` object, light and dark.

### 3.1 Core

| Token | Light | Dark | Use |
| --- | --- | --- | --- |
| `ground` | `#F5F3FF` | `#0D0A24` | Screen background |
| `surface` | `#FFFFFF` | `#1A1642` | Cards, sheets, bars |
| `ink` | `#1A1545` | `#F1EEFF` | Primary text |
| `inkSoft` | `#605C8A` | `#A8A3D8` | Secondary text, labels |
| `primary` | `#6B4EFF` | `#8D77FF` | Spectra, main buttons, active nav |
| `onPrimary` | `#FFFFFF` | `#0D0A24` | Text on primary |
| `primaryLip` | `#4A31D4` | `#6A53E6` | The 3 dp edge under a pressable button |
| `needs` | `#D92D59` | `#FF6B8A` | Needs you: badges, tile, glow |
| `onNeeds` | `#FFFFFF` | `#0D0A24` | Text on needs |
| `done` | `#08855F` | `#35D6A2` | Done: ticks, badges |
| `onDone` | `#FFFFFF` | `#0D0A24` | Text on done |
| `eye` | `#1A1545` | `#0D0A24` | Faces on characters |

### 3.2 Team hues

The owner picks one per teammate. Light and dark are tuned separately so each reads on its own ground.

| Hue | Light | Dark |
| --- | --- | --- |
| Tangerine | `#FF8A3D` | `#FF9A55` |
| Sun | `#FFC62E` | `#FFD54D` |
| Lime | `#8FD43A` | `#A6E24F` |
| Sky | `#36A2FF` | `#55B2FF` |
| Orchid | `#B65CFF` | `#C57FFF` |

Spectra herself is always `primary`. The spectrum hem uses the five hues in the order above, top to bottom.

### 3.3 Checked contrast

Computed from the values above. Text must reach 4.5:1, icons and large shapes 3:1.

| Pair | Light | Dark |
| --- | --- | --- |
| `ink` on `ground` | 15.5 | 17.0 |
| `inkSoft` on `surface` | 6.2 | 7.2 |
| `onPrimary` on `primary` | 5.1 | 5.7 |
| `onNeeds` on `needs` | 4.7 | 7.1 |
| `onDone` on `done` | 4.6 | 10.4 |
| `needs` on `ground` (icon) | 4.3 | 7.1 |
| `done` on `ground` (icon) | 4.2 | 10.4 |

Team hues are never used for text. A hue only fills a character, so it needs no text contrast; the character's name carries the meaning in `ink`.

### 3.4 Widget colours

A widget cannot read the app's theme, so its colours are a copy of the tokens above in `values/widget_colors.xml` and `values-night/widget_colors.xml`: `widget_surface` (`surface`), `widget_ink` (`ink`), `widget_ink_soft` (`inkSoft`), `widget_primary` (`primary`), `widget_on_primary` (`onPrimary`), `widget_needs` (`needs`) and `widget_on_needs` (`onNeeds`). Change a token here and in those files together. The widget's spectrum bar has three stops (tangerine, lime, orchid); a drawable gradient cannot hold five.

## 4. Type

Three families, all from Google Fonts under the SIL Open Font License, bundled in the app so it never waits on a download.

| Role | Family | Weights |
| --- | --- | --- |
| Display | Bricolage Grotesque | 800 (headings, numbers, her speech), 600 |
| Body | Instrument Sans | 400, 500, 600, 700 |
| Label | DM Mono | 400, 500 |

| Style | Size / line | Family and weight | Notes |
| --- | --- | --- | --- |
| `display` | 36 / 40 sp | Display 800 | Letter spacing −2.5%. Greetings, empty states |
| `title` | 24 / 28 sp | Display 800 | Screen titles, plan title |
| `heading` | 18 / 22 sp | Display 600 | Card titles, channel names |
| `numeral` | 28 / 28 sp | Display 800 | Today counts |
| `body` | 15 / 22 sp | Body 500 | Chat, descriptions |
| `bodySmall` | 13 / 18 sp | Body 500 | Secondary lines |
| `button` | 14 / 18 sp | Body 700 | |
| `label` | 11 / 14 sp | Label 500 | Uppercase, +8% letter spacing |

Everything scales with the system font size up to 200%. Layouts reflow; nothing is clipped.

## 5. Shape, depth and space

| Token | Value |
| --- | --- |
| `radiusSmall` | 12 dp |
| `radiusMedium` | 16 dp |
| `radiusCard` | 22 dp (soft squircle) |
| `radiusSheet` | 28 dp |
| `radiusPill` | full |

Depth is a soft shadow: y 6 dp, blur 16 dp, `ink` at 12% in light. In dark the shadow barely shows, so depth comes from the surface being lighter than the ground; keep the same shadow at 35% black.

Spacing is a 4 dp grid: 4, 8, 12, 16, 20, 24, 32, 48. Screen gutter 16 dp. Minimum touch target 48 × 48 dp, even where the visible shape is smaller.

The spectrum bar: a 4 dp strip across the top edge of the app, the five hues left to right. It is Prism's signature and shows on Home and Chat only.

## 6. Characters

### 6.1 Spectra

A friendly spectre. Flat shapes, no outline, a light sheen at the top left, a spectrum hem. Final illustration is generated and refined with the owner; until then a code-drawn stand-in (the ghost on the board) is used so every state can be built and tested.

States, each with a face and a motion:

| State | When | Face | Motion |
| --- | --- | --- | --- |
| `idle` | Nothing happening | Soft smile, one wink now and then | Slow float, 4 s loop |
| `listening` | Voice input on | Wide eyes, small "o" | Leans toward the owner |
| `thinking` | Working out a reply | Eyes up and to the side | Dots above the head |
| `working` | A run is going | Eyes down, flat mouth | Dots above the head, gentle bob |
| `needs` | Something waits for the owner | Wide eyes, small "o", coral badge with "!" | Boing, glow (section 8) |
| `done` | Something finished | Happy arcs for eyes, open smile, green tick | One bounce, then idle |
| `asleep` | Quiet hours | Closed eyes, "z" drifting | Slow breathing, dimmed |
| `oops` | Something failed | One big eye, one small, wavy mouth, sweat drop | Quick shake, then still |

### 6.2 The team

Five blob silhouettes (round, tall bean, squat cloud, droplet, wide jelly). Each has the six states `idle`, `working`, `needs`, `done`, `asleep`, `oops`, the same faces as Spectra but simpler, and the same motions at smaller scale.

Creating a teammate: pick a silhouette, pick a hue, type a name, pick a role (the roles Spectra already has: web, files, email, calendar, browser, git). The preview shows the blob waking up as the last choice is made.

### 6.3 The avatar on every screen

A 40 dp Spectra in the top-right of every screen, showing her current state. Tap it to open Chat with her. It is the one place the `needs` state is always visible, so it never relies on a notification alone. Content description reads her state in words ("Spectra, working", "Spectra, needs you").

On Home her large self in the hero is the avatar, so the corner avatar is left out there. Every other screen carries it.

## 7. Components

| Component | Notes |
| --- | --- |
| Top bar | Screen title in `title`, avatar at the right. No back arrow on the three root screens |
| Today tile | `numeral` count and a `label`. The Needs you tile is filled `needs`; the others are `surface` |
| Channel row | Teammate blob (38 dp), channel name in `heading`, one line of preview, optional badge |
| Chat bubble | Owner: `primary` fill. Spectra: `surface`. Teammate: `surface` with their blob at the side |
| Plan preview card | Title, three to five steps, then "Go ahead" and "Change it". Step states: done (green), running (sun), your tap (coral). The last step is always "Hand it to you" when money, sending or a change to someone else is involved |
| Approval card | One card per decision when several are waiting; batched under one header |
| While-you-slept item | Time, teammate blob, one line of what happened, a state mark. Grouped by hour |
| Button, primary | `primary` fill, pill, with the 3 dp `primaryLip` below. Press: moves down 3 dp, lip closes, 90 ms, tick haptic |
| Button, secondary | `surface` fill, soft shadow, same press movement without a lip |
| Badge | Pill, `primary` for counts, `needs` for Needs you, `done` for Done |
| Bottom navigation | Home, Team, Chat, Me. Active item is a `primary` pill with an icon and a label. Four items fit 360 dp wide and each is at least 48 dp tall. Me's icon is a head (a ring) over a shoulders arc, in the same 2.2 stroke as the others |
| Empty state | A sleepy or waving character, a `display` line, one action |
| Run card | One task: its goal, a state chip (Working, Needs you, Done and so on), steps done of total and the step she is on. Opens the task |
| Run chip | In a chat bubble that started a task: "Task #12 · Working". Opens the task |
| Approval card | Names what is waiting (a plan, an action, a drafted message), shows it in plain words, and has Approve and Reject. Approve and Reject on a notification only act when exactly one thing is waiting; otherwise the notification opens the app |
| Plan preview | The plan she wrote, headed "THE PLAN, WAITING FOR YOU", with Go ahead and Change it (a note for her) |
| Switch row | A label, an optional line in `bodySmall` under it, and a 52 × 30 dp track at the right. The whole row is the target (48 dp minimum) and reads as a switch. On is `primary` with the thumb at the right and a tick in it; off is `inkSoft` at 30% with the thumb at the left, so it never relies on colour alone |
| Text action | A button that is only words, `button` style in `primary` (or `needs` for a destructive one such as Forget), 48 dp tall. For the small actions inside a card |
| Card column | A card whose content knows it is on a card. Pills inside it (a secondary button, an unselected chip) are filled `ground` instead of `surface`, so they stay visible on the card in both themes |
| Scrim | The dim behind an overlay: black at 50% in both themes. Never the `ink` colour, which is light in dark mode and would wash the screen out |
| Share sheet | Rises from the bottom over whatever app he shared from: a preview of each thing (text, link, picture or file, at most five), channel chips, a note field and Cancel and Send. Drawn in the same tree, not a dialog window |
| Live voice overlay | Full screen, `ground`: Spectra at 180 dp showing what she is doing (listening, writing it down, thinking, speaking, or a problem), the line in `title`, the sentence "Live listening is on. It stops when you leave this screen.", and one large Stop button |
| Home-screen widget | 4 × 1: a spectrum bar, a count badge in `needs` (hidden at zero), one line in bold ("Nothing needs you", "2 need you", "3 running" or, when nothing has been heard for three hours, "Tap to check on her"), and an Ask pill in `primary`. The card is `surface` at the 22 dp card radius. Only counts are shown, never what a task says. The whole widget opens Everything; Ask opens the chat |
| Quick tile | "Ask Spectra" in the quick settings, a small outlined spectre as its icon. One tap opens the chat; on a locked phone it asks for the unlock first |

## 8. Motion

| Token | Value | Use |
| --- | --- | --- |
| `instant` | 90 ms | Button press |
| `quick` | 160 ms | Fades, chips |
| `snap` | 260 ms, spring, damping 0.65 | Cards, sheets, most movement |
| `slow` | 420 ms | Screen changes, avatar to chat |
| `float` | 4 s loop | Spectra at rest |

Needs you uses two borrowed effects, only for that state:

- **Boing:** squash to 1.13 wide and 0.84 tall, jump 13 dp while stretching to 0.92 by 1.10, land and squash again, settle. About 1.9 s per cycle.
- **Glow:** a soft halo in `needs` behind the character and behind the Needs you tile, pulsing from 35% to 85% over 3 s. Drawn with a radial gradient, not a blur, so it works on every Android version.

Both loops run only while the screen is visible and stop after ten cycles, then hold the static `needs` face and badge. This keeps the battery cost near zero.

Reduced motion (the system "remove animations" setting): characters hold a still pose per state, boing and glow become a single 200 ms fade, and nothing floats.

## 9. Sound and haptics

Sound is short and plays only when the app is open. It follows the phone's silent mode.

| Event | Sound | Haptic |
| --- | --- | --- |
| Tap on a button | None | Tick |
| Something finished | Glass pluck, two rising notes | Double tick |
| She needs you | One soft, higher pluck | Firm tick |
| Plan approved | Short rising pluck | Confirm |
| Something failed | One low, soft note | Reject |

Phones that cannot vibrate simply skip the haptic. Sound and haptics each have a switch in Settings.

## 10. Voice and microcopy

Rules:

1. Short and specific. One idea per message.
2. One cheeky beat at most, and never at the owner's expense.
3. No jokes when money, security, or a message to another person is involved. Those lines are plain and exact.
4. Say what happened, then what happens next.
5. No emoji.

Starter lines (to be tuned):

| Moment | Line |
| --- | --- |
| Greeting, morning | "Morning. You slept, I worked. Just one thing needs you." |
| Nothing needs you | "All quiet. I tidied while you were out. Go be a person." |
| Before she acts | "Here is my plan. Nothing happens until you say go." |
| Done | "Done, and neatly, if I say so myself." |
| Stuck | "I got stuck on the login page. Not my finest hour. Help?" |
| Money | "Your basket is ready. The paying part is yours. I never touch money." |
| Quiet hours | "Shh. I will only wake you if it really matters." |
| Offline | "I cannot reach home. I will keep trying and tell you when I do." |
| Pairing | "Type the code I sent you in chat. It works once." |

## 11. Screens, in build order

Core first, then the first feature set, then the rest.

1. **Pair and Home.** Pair with the server by one-time code. Home with Spectra, Today and channels, fed by the app API and the live notice stream.
2. **Chat.** Talk to Spectra and to a teammate in a channel.
3. **Team.** List, create (the picker in 6.2), edit.
4. **While-you-slept and plan preview.** The morning card on Home opens a timeline of the night. Anything that needs a decision opens as a plan preview with Go ahead and Change it.
5. **Built in `2026-12-03-spectra-app-agentic.md`:** the Everything screen with approvals and plan preview, messages first (notifications from a foreground connection), voice (tap to talk, and live conversation that only runs while the screen is open), share anything to Spectra, the phone powers, the Me tab with visible and editable memory, and a widget and quick tile.
6. Still later: lock-screen updates and sound and haptic polish.

## 12. Assets the owner generates

| Asset | Spec |
| --- | --- |
| Spectra, 8 states | Transparent PNG or SVG, 1024 × 1024, flat colour, no outline, light sheen top left, spectrum hem in the five hues. Same character in every state |
| Blobs | Five silhouettes, flat, one neutral grey version each so the app can tint them to any hue |
| Animations (later) | Lottie JSON per state, 60 fps, 2 s max, transparent |
| Sound | Five short files, 44.1 kHz, under 1 second each |

Until these exist the app draws the stand-ins in code, so nothing is blocked.

## 13. Accessibility

- Contrast as in section 3.3.
- Every state has an icon or word as well as colour.
- Touch targets 48 dp.
- TalkBack: the avatar, tiles and channel rows each read as one sentence.
- Font scale to 200%.
- Reduced motion as in section 8.

## 14. Open items

1. Final illustration of Spectra and the five blob silhouettes (generate and refine together).
2. Sound files.
3. Whether the spectrum bar belongs on more screens than Home and Chat.
4. Tuning of every microcopy line, once she is talking in the app.
5. A dark-mode review of the five hues on a real phone screen.

## Refined Prism update (2026-12-10)

The same purple identity, calmer. Colour is information (needs you, done, running), not decoration. These values replace the matching ones above.

| Token | Light | Dark |
|---|---|---|
| ground | #F7F7FB | #0E0E14 |
| surface | #FFFFFF | #17171F |
| ink | #16162A | #EEEEF6 |
| inkSoft | #5A5A72 | #A2A2BA |
| primary | #5B3FD9 | #9C8CFF |
| primaryLip | #3F28B0 | #7561EA |
| needs | #C4304F | #FF7A93 |
| done | #157A57 | #3FD3A0 |

Navigation: four tabs, Home, Chat, Work, You. The Team roster sits under Work. The selected tab is the primary colour with a 20 by 3 dp bar above it; nothing is filled. A hairline (ink soft at 18 percent) separates the bar from the screen. A tab shows no back arrow. Everything technical goes under You, then Advanced.

References gathered 2026-12-10: the Grok Bot product shot (roster list with a one-line status and time per bot, grey chat bubbles, a side panel with the bot's screen preview and its routines) and the Claude Duet dark palette and typography.
