# Groups

Spectra is a member of a WhatsApp group, not its host. A group is read only after
the owner enables it from inside the group (`enable this group`); nobody else can
turn one on.

## Levels

| Level        | What the room gets                                              |
| ------------ | --------------------------------------------------------------- |
| `silent`     | Nothing from a member. The owner still gets his own answers.     |
| `responsive` | Answers when named or tagged. This is the default.               |
| `social`     | Tagged replies plus occasional ambient lines and reactions.      |
| `active`     | The same, with the room treated as one she is part of.           |

Ambient lines also need the per-group ambient switch, a configured gate route,
and the gate's confidence. Every level and switch is owner-only.

## Limits

- Tagged, model-backed replies: 15 per member per hour, 30 per group per hour,
  100 per group per day.
- At a cap the member gets one flat line, then silence. The line is not repeated.
- Ambient lines: 2 per hour, 8 per day, a 10-minute gap between any two lines,
  a 30-minute cooldown after an unprompted one, and a 3–8 second jitter.
- The owner never passes through these limits.

## Context and privacy

Each group gets its own profile (WhatsApp subject and description), a summary
after 40 messages or 24 hours, and a notes review queue. The owner's private
memory, mail, calendar, private chats, files and credentials are never loaded
into a group turn, and the final group output is filtered for keys, paths and
private memory lines before it leaves.

## Routes

- `SPECTRA_ROUTE_GROUP` runs the participation gate. Without it, the gate uses
  the chat route. Without either, she stays quiet.
- `SPECTRA_ROUTE_SUMMARIZE` is required for group summaries and notes. Without
  it, raw lines are kept and no summary is invented. Notes are produced as part
  of the same summarize pass.

## Owner commands

```
/group list
/group level <jid> <silent|responsive|social|active>
/group ambient <jid> on|off
/group mute <jid> on|off
/group reactions <jid> on|off
/group digest <jid> on|off
/group purge <jid>
```

The dashboard's Groups panel exposes the same settings, counters, note review,
media-reading flags and purge.

## Opt-outs

A member can say “stop” to stop replies, or “forget me” to also delete the facts
and turns kept about them. Both are checked before any model call, and the
group keeps the acknowledgement.
