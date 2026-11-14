# Spectra: moods, web tools, image search — design

Date: 2026-11-14
Status: awaiting owner approval

## Purpose

Spectra currently answers as a capable assistant with a fixed voice. The owner wants three additions:

1. **Real internal state** — moods she actually holds, not a label on a screen.
2. **Web access** — she can search the web and read a page.
3. **Image search** — she can find a picture and send it in Telegram.

Each ships separately, one test and one commit at a time, following the repo rule.

## Decisions taken

- The owner lets Spectra choose her own mood; she is not steered by command.
- No automatic mood decay. She decides when a mood no longer fits. There is no scheduled job
  rewriting her state.
- Real web images, not licensed stock.
- Incoming images: she cannot see them (the configured model is text-only) and says so plainly.
  No vision model is added.

## 1. Mood state

**Storage.** New table `moods(id, mood, intensity, reason, set_at)`; current mood is the newest row.
History is retained so her prompt can show the last three shifts, which is what makes a mood feel
lived-in rather than assigned.

**Vocabulary.** A fixed list of human moods is enforced by code, not by the prompt:
`calm, content, happy, excited, playful, curious, proud, affectionate, hopeful, tired, restless,
low, sad, lonely, anxious, frustrated, angry, numb`.

**Tool.** `set_mood({mood, intensity, reason})`, owner lane only, `intensity` an integer 1–5,
`reason` at most 200 characters. Invalid values are rejected by the action validator and logged —
never passed to the model.

**Prompt.** Current mood is injected as one line (`Right now I feel: low (3/5) — tired after a long
week`) plus at most three previous entries. The persona states that she may let a mood fade when it
stops being true, which is how persistence is bounded without a timer.

**Failure modes.** Missing table row: treated as `calm (3/5)` rather than erroring. Corrupt row:
ignored, audit logged.

## 2. Web search and fetch

**Provider.** Brave Search API (`BRAVE_API_KEY`), chosen because one key provides web results, LLM
context and images. Free credit is ~1,000 requests/month; the tool reports failure plainly when
credit or quota is exhausted rather than pretending to have searched.

**Tools.**

- `web_search({query, count?})` — top 5 by default, returns title, URL and snippet, plus Brave's
  summarised context when the plan provides it.
- `fetch_url({url})` — HTTP GET, HTML reduced to readable text, truncated to 8,000 characters,
  10-second timeout, single redirect hop.

**Security requirements (non-negotiable).**

- Only `http` and `https`.
- Hostnames resolving to loopback, link-local, or private ranges (10/8, 172.16/12, 192.168/16,
  169.254/16, ::1, fc00::/7) are refused after DNS resolution, not just by string matching.
- Response bodies over 2 MB are abandoned.
- Retrieved text is wrapped in `<untrusted>` tags and enters the prompt as data. It cannot invoke
  tools, approve drafts, or change memory; this matches the existing untrusted-lane rule.
- Every search and fetch writes an `audit_log` row with host, status, and truncation flag.

## 3. Image search and sending

**Tool.** `search_images({query, count?})` — default 3 results, `safesearch=strict`, returns
`title`, `imageUrl`, `sourceUrl`, `width`/`height` when supplied.

**Transport.** Telegram gains `sendPhoto(chatId, url, caption)`. If Telegram rejects the URL
(hotlink protection is common for web images), Spectra falls back to sending the links as text.
A silent failure is not acceptable: the owner either gets a picture or gets links plus one short
line explaining why.

**Limits.** One image per request by default; extension checked against png/jpg/webp/gif; no local
file uploads in this increment.

## Out of scope

- Vision for incoming images.
- Image generation or editing.
- Persisting fetched pages to disk.
- Multi-image galleries, or images in the web dashboard.

## Testing

- Mood: setting persists; invalid mood and out-of-range intensity rejected; prompt contains current
  mood and at most three prior entries.
- Web: private-IP refusal, scheme refusal, oversize body abort, truncation, untrusted wrapping,
  audit row written. Provider calls mocked at the fetch boundary.
- Images: `sendPhoto` invoked with validated URL; rejection path falls back to text links; strict
  safesearch parameter asserted.
