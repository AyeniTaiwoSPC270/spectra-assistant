import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { apiRequest, requestBlob } from "../lib/api.js";
import { useApiResource } from "../lib/useApiResource.js";
import { useAuthStore } from "../store/useAppStore.js";
import { Badge, Button, Card, EmptyState } from "../components/ui/Primitives.jsx";
import { Icon } from "../components/Icons.jsx";
import { fromDateTimeInput, localDate, toDateTimeInput } from "../lib/format.js";
import "./ConnectedPages.css";

const SpectraAvatar = lazy(() =>
  import("../components/SpectraAvatar.jsx").then((module) => ({ default: module.SpectraAvatar })),
);

const TASKS = [
  ["chat", "Companion chat"],
  ["checkin", "Check-ins"],
  ["summarize", "Summaries"],
  ["docs", "Documents"],
  ["actions", "Actions"],
  ["initiative", "Initiative"],
  ["router", "Tool router"],
  ["plan", "Goal planning"],
  ["step", "Goal steps"],
  ["group", "Group participation gate"],
];

function Header({ eyebrow, title, description, action }) {
  return (
    <div className="page-header">
      <div>
        <div className="eyebrow">{eyebrow}</div>
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {action}
    </div>
  );
}

function DataNotice({ loading, error, demo, onRetry }) {
  if (demo)
    return (
      <div className="live-notice">
        Preview mode is read-only. Connect the authenticated API to load or change private data.
      </div>
    );
  if (loading) return <div className="live-notice">Loading private workspace data…</div>;
  if (error)
    return (
      <div className="live-notice live-notice-error" role="alert">
        {error} {onRetry && <button onClick={onRetry}>Try again</button>}
      </div>
    );
  return null;
}

function useDemo() {
  return useAuthStore((state) => state.demo);
}

function InlineEdit({ value, onSubmit, busy, disabled, multiline = false, maxLength = 1000, label = "Edit" }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(value);
  if (!editing)
    return (
      <Button
        variant="ghost"
        onClick={() => {
          setText(value);
          setEditing(true);
        }}
        disabled={disabled}
      >
        {label}
      </Button>
    );
  return (
    <form
      className="inline-edit-form"
      onSubmit={async (event) => {
        event.preventDefault();
        if (!text.trim()) return;
        if (await onSubmit(text.trim())) setEditing(false);
      }}
    >
      {multiline ? (
        <textarea
          value={text}
          onChange={(event) => setText(event.target.value)}
          maxLength={maxLength}
          rows={2}
          required
          disabled={disabled || busy}
        />
      ) : (
        <input
          value={text}
          onChange={(event) => setText(event.target.value)}
          maxLength={maxLength}
          required
          disabled={disabled || busy}
        />
      )}
      <div className="inline-edit-actions">
        <Button type="submit" variant="soft" disabled={disabled || busy}>
          {busy ? "Saving…" : "Save"}
        </Button>
        <Button type="button" variant="ghost" onClick={() => setEditing(false)} disabled={busy}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function ErrorText({ children }) {
  return children ? (
    <div className="form-error" role="alert">
      {children}
    </div>
  ) : null;
}

function SubmitForm({ label, children, onSubmit, busy = false }) {
  return (
    <form className="inline-create-form" onSubmit={onSubmit}>
      {children}
      <Button type="submit" variant="soft" disabled={busy}>
        <Icon name="plus" size={15} /> {busy ? "Saving…" : label}
      </Button>
    </form>
  );
}

function useSaveAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = useCallback(async (path, options) => {
    setBusy(true);
    setError("");
    try {
      const result = await apiRequest(path, options);
      return result === null ? { saved: true } : result;
    } catch (cause) {
      setError(cause.message || "Could not save this change.");
      return null;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, run, setError };
}

export function CompanionPage() {
  const demo = useDemo();
  const status = useApiResource("/api/status");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [transportFilter, setTransportFilter] = useState("");
  const conversationQuery = useMemo(() => {
    const params = new URLSearchParams({ limit: "30" });
    if (search) params.set("q", search);
    if (transportFilter) params.set("transport", transportFilter);
    return params.toString();
  }, [search, transportFilter]);
  const conversations = useApiResource(`/api/conversations?${conversationQuery}`, {
    events: ["conversation", "message"],
  });
  const goals = useApiResource("/api/goals", { events: ["goal"] });
  const reminders = useApiResource("/api/reminders", { events: ["reminder"] });
  const [text, setText] = useState("");
  const [reply, setReply] = useState("");
  const [emotionEvent, setEmotionEvent] = useState(null);
  const [audioElement, setAudioElement] = useState(null);
  const [reaction, setReaction] = useState(0);
  const [voiceOn, setVoiceOn] = useState(true);
  const [voiceNotice, setVoiceNotice] = useState("");
  const [theater, setTheater] = useState(false);
  const audioRef = useRef(null);
  const [speechContext, setSpeechContext] = useState(null);
  /* Browsers only start audio from a click, so the send button opens the context the
   * avatar reads her loudness from. */
  const unlockSpeech = () => {
    if (!speechContext) {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) return;
      setSpeechContext(new AudioContextClass());
      return;
    }
    speechContext.resume().catch(() => {});
  };
  const [older, setOlder] = useState([]);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const avatarSrc = import.meta.env.VITE_SPECTRA_VRM_URL;
  const chatAction = useSaveAction();
  const items = conversations.data?.items || [];
  const visibleItems = [...older, ...items];
  useEffect(() => setOlder([]), [conversationQuery]);
  useEffect(() => setAudioElement(audioRef.current), []);
  useEffect(() => {
    if (!theater) return undefined;
    const onKey = (event) => {
      if (event.key === "Escape") setTheater(false);
    };
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [theater]);
  const speakReply = async (spoken, emotion) => {
    if (!voiceOn || !spoken) return;
    try {
      const spokenResult = await apiRequest("/api/voice", {
        method: "POST",
        body: JSON.stringify({ text: spoken, ...(emotion?.emotion ? { emotion: emotion.emotion } : {}) }),
      });
      const audio = audioRef.current;
      if (!audio || !spokenResult?.url) return;
      audio.src = spokenResult.url;
      await audio.play().catch(() => {});
      setVoiceNotice("");
    } catch (error) {
      if (["TTS_NOT_CONFIGURED", "TTS_UPSTREAM_ERROR", "TTS_QUOTA_EXCEEDED"].includes(error?.code)) {
        setVoiceOn(false);
        setVoiceNotice(error.message);
      }
    }
  };
  const loadOlder = async () => {
    if (!visibleItems.length) return;
    setLoadingOlder(true);
    try {
      const params = new URLSearchParams(conversationQuery);
      params.set("beforeId", String(visibleItems[0].id));
      const result = await apiRequest(`/api/conversations?${params.toString()}`);
      setOlder((current) => [...(result.items || []), ...current]);
    } catch {
      /* Leave the loaded window in place if an older page cannot be fetched. */
    } finally {
      setLoadingOlder(false);
    }
  };
  const send = async (event) => {
    event.preventDefault();
    if (!text.trim()) return;
    const sent = text.trim();
    setText("");
    setReply("");
    setEmotionEvent(null);
    setReaction((count) => count + 1);
    unlockSpeech();
    const result = await chatAction.run("/api/chat", { method: "POST", body: JSON.stringify({ text: sent }) });
    if (result?.text) setReply(result.text);
    if (result?.emotion) setEmotionEvent(result.emotion);
    setReaction((count) => count + 1);
    speakReply(result?.text, result?.emotion);
    if (result) conversations.reload();
  };
  return (
    <div className="page-content">
      <Header
        eyebrow="Companion"
        title="Everything in one quiet place"
        description="A private room for the conversation, the week ahead, and the one thing waiting on your judgment."
      />
      <DataNotice demo={demo} loading={status.loading} error={status.error} onRetry={status.reload} />
      <Card className="metrics-grid">
        <div className="metric-card">
          <div className="metric-value">{goals.data?.items?.filter((item) => item.status === "open").length ?? "—"}</div>
          <div className="metric-label">Open goals</div>
          <div className="metric-footnote">in your ledger</div>
        </div>
        <div className="metric-card">
          <div className="metric-value">{reminders.data?.items?.filter((item) => !item.sent_at).length ?? "—"}</div>
          <div className="metric-label">Reminders ahead</div>
          <div className="metric-footnote">still waiting</div>
        </div>
        <div className="metric-card">
          <span className={`metric-status ${status.data?.transports?.whatsapp ? "is-on" : ""}`}>
            <i />
            {status.data ? (status.data.transports.whatsapp ? "Connected" : "Offline") : "—"}
          </span>
          <div className="metric-label">WhatsApp</div>
          <div className="metric-footnote">owner self-chat</div>
        </div>
        <div className="metric-card">
          <span className={`metric-status ${status.data?.transports?.telegram ? "is-on" : ""}`}>
            <i />
            {status.data ? (status.data.transports.telegram ? "Connected" : "Offline") : "—"}
          </span>
          <div className="metric-label">Telegram</div>
          <div className="metric-footnote">optional fallback</div>
        </div>
      </Card>
      <div className="connected-grid">
        <Card className={`connected-panel companion-chat-panel${theater ? " is-theater" : ""}`}>
          <div className="section-heading">
            <div>
              <div className="eyebrow">Companion chat</div>
              <h3>The conversation, kept</h3>
            </div>
            <div className="inline-edit-actions">
              <button
                type="button"
                className={theater ? "voice-toggle is-on" : "voice-toggle"}
                aria-pressed={theater}
                onClick={() => setTheater((on) => !on)}
              >
                {theater ? "Exit full screen" : "Full screen"}
              </button>
              <button
                type="button"
                className={voiceOn ? "voice-toggle is-on" : "voice-toggle"}
                aria-pressed={voiceOn}
                onClick={() => setVoiceOn((on) => !on)}
              >
                {voiceOn ? "Voice on" : "Voice off"}
              </button>
              <Badge tone="green">Owner only</Badge>
            </div>
          </div>
          <audio ref={audioRef} hidden preload="none" />
          <DataNotice
            demo={demo}
            loading={conversations.loading}
            error={conversations.error || voiceNotice}
            onRetry={conversations.reload}
          />
          {avatarSrc ? (
            <Suspense
              fallback={
                <div className="spectra-avatar-fallback" role="status">
                  Loading avatar…
                </div>
              }
            >
              <SpectraAvatar
                src={avatarSrc}
                fullscreen={theater}
                emotion={emotionEvent}
                audioElement={audioElement}
                audioContext={speechContext}
                reaction={reaction}
              />
            </Suspense>
          ) : (
            <div className="spectra-avatar-fallback" role="img" aria-label="3D avatar not configured">
              <span className="avatar-stage" aria-hidden="true">
                <span />
              </span>
              <div>
                <strong>Text companion</strong>
                <small>
                  The room is open and chat works now. Add a VRM model with VITE_SPECTRA_VRM_URL to bring the avatar in.
                </small>
              </div>
            </div>
          )}
          <div className="conversation-toolbar">
            <form
              className="conversation-search"
              onSubmit={(event) => {
                event.preventDefault();
                setSearch(searchInput.trim());
              }}
            >
              <input
                value={searchInput}
                onChange={(event) => setSearchInput(event.target.value)}
                placeholder="Search this conversation"
                maxLength={200}
                aria-label="Search conversation"
              />
              <Button type="submit" variant="ghost" disabled={demo}>
                Search
              </Button>
              {search && (
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => {
                    setSearchInput("");
                    setSearch("");
                  }}
                >
                  Clear
                </Button>
              )}
            </form>
            <select
              value={transportFilter}
              onChange={(event) => setTransportFilter(event.target.value)}
              aria-label="Filter by transport"
              disabled={demo}
            >
              <option value="">All transports</option>
              <option value="web">Web</option>
              <option value="whatsapp">WhatsApp</option>
              <option value="telegram">Telegram</option>
            </select>
          </div>
          {conversations.data?.hasMore || older.length ? (
            <Button variant="ghost" onClick={loadOlder} disabled={demo || loadingOlder || !visibleItems.length}>
              {loadingOlder ? "Loading older…" : "Load older messages"}
            </Button>
          ) : null}
          <div className="conversation-list" aria-live="polite">
            {visibleItems.length ? (
              visibleItems.map((item) => (
                <div
                  className={`conversation-bubble ${item.role === "assistant" ? "assistant-bubble" : "owner-bubble"}`}
                  key={item.id}
                >
                  <small>
                    {item.role === "assistant" ? "Spectra" : "You"} · {localDate(item.ts, true)}
                  </small>
                  <p>{item.text}</p>
                </div>
              ))
            ) : (
              <EmptyState
                icon={<Icon name="companion" size={20} />}
                title={search || transportFilter ? "Nothing matches" : "No conversation yet"}
                description={
                  search || transportFilter
                    ? "Try a different phrase or transport."
                    : "Your private conversation history will appear here."
                }
              />
            )}
          </div>
          {reply && (
            <div className="chat-reply">
              <strong>Reply{emotionEvent?.emotion?.label ? ` · ${emotionEvent.emotion.label}` : ""}</strong>
              <p>{reply}</p>
              {emotionEvent?.audio_url && (
                <audio
                  ref={setAudioElement}
                  className="chat-audio"
                  controls
                  preload="none"
                  src={emotionEvent.audio_url}
                />
              )}
            </div>
          )}
          <ErrorText>{chatAction.error}</ErrorText>
          <form className="chat-compose" onSubmit={send}>
            <textarea
              value={text}
              onChange={(event) => setText(event.target.value)}
              placeholder="Write a message…"
              maxLength={8000}
              rows={2}
              disabled={demo}
            />
            <Button type="submit" disabled={demo || chatAction.busy || !text.trim()}>
              {chatAction.busy ? "Sending…" : "Send"}
              <Icon name="arrow" size={15} />
            </Button>
          </form>
        </Card>
        <Card className="connected-panel">
          <div className="section-heading">
            <div>
              <div className="eyebrow">Connections</div>
              <h3>Transport status</h3>
            </div>
            <Badge tone="neutral">Local session</Badge>
          </div>
          <div className="connection-item">
            <span className="transport-brand whatsapp-brand">W</span>
            <div>
              <strong>WhatsApp</strong>
              <small>Owner self-chat transport</small>
            </div>
            <Badge tone={status.data?.transports?.whatsapp ? "green" : "neutral"}>
              {status.data ? (status.data.transports.whatsapp ? "Connected" : "Disconnected") : "—"}
            </Badge>
          </div>
          <div className="connection-item">
            <span className="transport-brand telegram-brand">T</span>
            <div>
              <strong>Telegram</strong>
              <small>Optional owner-only fallback</small>
            </div>
            <Badge tone={status.data?.transports?.telegram ? "green" : "neutral"}>
              {status.data ? (status.data.transports.telegram ? "Connected" : "Disconnected") : "—"}
            </Badge>
          </div>
          <p className="muted-copy">No messages are sent to other people from this screen.</p>
        </Card>
      </div>
    </div>
  );
}

export function LifePage() {
  const demo = useDemo();
  const goals = useApiResource("/api/goals", { events: ["goal"] });
  const wins = useApiResource("/api/wins", { events: ["win"] });
  const reminders = useApiResource("/api/reminders", { events: ["reminder"] });
  const events = useApiResource("/api/events-schedule", { events: ["schedule"] });
  const goalSave = useSaveAction();
  const winSave = useSaveAction();
  const reminderSave = useSaveAction();
  const eventSave = useSaveAction();
  const [goalTitle, setGoalTitle] = useState("");
  const [winText, setWinText] = useState("");
  const [reminderText, setReminderText] = useState("");
  const [reminderTime, setReminderTime] = useState("");
  const [eventTitle, setEventTitle] = useState("");
  const [eventTime, setEventTime] = useState("");
  const [reminderEdit, setReminderEdit] = useState(null);
  const [eventEdit, setEventEdit] = useState(null);
  const renameGoal = async (item, title) => {
    const result = await goalSave.run(`/api/goals/${item.id}`, { method: "PATCH", body: JSON.stringify({ title }) });
    if (result) goals.reload();
    return Boolean(result);
  };
  const renameWin = async (item, value) => {
    const result = await winSave.run(`/api/wins/${item.id}`, { method: "PATCH", body: JSON.stringify({ text: value }) });
    if (result) wins.reload();
    return Boolean(result);
  };
  const saveReminder = async (event, item) => {
    event.preventDefault();
    const dueAt = fromDateTimeInput(reminderEdit.time);
    if (!Number.isFinite(dueAt)) return;
    const result = await reminderSave.run(`/api/reminders/${item.id}`, {
      method: "PATCH",
      body: JSON.stringify({ text: reminderEdit.text.trim(), dueAt }),
    });
    if (result) {
      setReminderEdit(null);
      reminders.reload();
    }
  };
  const saveEvent = async (event, item) => {
    event.preventDefault();
    const startsAt = fromDateTimeInput(eventEdit.time);
    if (!Number.isFinite(startsAt)) return;
    const result = await eventSave.run(`/api/events-schedule/${item.id}`, {
      method: "PATCH",
      body: JSON.stringify({ title: eventEdit.title.trim(), startsAt }),
    });
    if (result) {
      setEventEdit(null);
      events.reload();
    }
  };
  const create = async (event, action, path, body, clear) => {
    event.preventDefault();
    const result = await action.run(path, { method: "POST", body: JSON.stringify(body) });
    if (result) {
      clear();
    }
  };
  const updateGoal = async (item, statusValue) => {
    if (await goalSave.run(`/api/goals/${item.id}`, { method: "PATCH", body: JSON.stringify({ status: statusValue }) }))
      goals.reload();
  };
  const removeGoal = async (item) => {
    if (!window.confirm(`Drop "${item.title}"? It stays in the database as dropped.`)) return;
    await updateGoal(item, "dropped");
  };
  const removeReminder = async (item) => {
    if (await reminderSave.run(`/api/reminders/${item.id}`, { method: "DELETE" })) reminders.reload();
  };
  const removeEvent = async (item) => {
    if (await eventSave.run(`/api/events-schedule/${item.id}`, { method: "DELETE" })) events.reload();
  };
  return (
    <div className="page-content">
      <Header
        eyebrow="Life"
        title="The week, on one ledger"
        description="Goals, small wins, reminders, and the schedule ahead, all kept where you can see them."
      />
      <div className="life-grid connected-life-grid">
        <Card className="life-panel">
          <div className="section-heading">
            <div>
              <div className="eyebrow">Focus</div>
              <h3>Goals</h3>
            </div>
            <span className="count-pill">
              {goals.data?.items?.filter((item) => item.status === "open").length ?? "—"}
            </span>
          </div>
          <DataNotice demo={demo} loading={goals.loading} error={goals.error} onRetry={goals.reload} />
          <SubmitForm
            label="Add goal"
            busy={goalSave.busy}
            onSubmit={(event) => create(event, goalSave, "/api/goals", { title: goalTitle }, () => setGoalTitle(""))}
          >
            <input
              value={goalTitle}
              onChange={(event) => setGoalTitle(event.target.value)}
              maxLength={300}
              placeholder="A goal to move forward"
              required
              disabled={demo}
            />
          </SubmitForm>
          <ErrorText>{goalSave.error}</ErrorText>
          <ItemList
            items={goals.data?.items?.filter((item) => item.status !== "dropped") || []}
            empty="No goals yet."
            render={(item) => (
              <div className="data-row" key={item.id}>
                <div>
                  <strong>{item.title}</strong>
                  <small>{item.status === "done" ? "Completed" : "Open"}</small>
                </div>
                <div className="row-actions">
                  <InlineEdit
                    value={item.title}
                    maxLength={300}
                    onSubmit={(title) => renameGoal(item, title)}
                    busy={goalSave.busy}
                    disabled={demo}
                  />
                  {item.status === "open" && (
                    <>
                      <Button
                        variant="ghost"
                        onClick={() => updateGoal(item, "done")}
                        disabled={demo || goalSave.busy}
                      >
                        Mark done
                      </Button>
                      <Button variant="ghost" onClick={() => removeGoal(item)} disabled={demo || goalSave.busy}>
                        Drop
                      </Button>
                    </>
                  )}
                </div>
              </div>
            )}
          />
        </Card>
        <Card className="life-panel">
          <div className="section-heading">
            <div>
              <div className="eyebrow">Up next</div>
              <h3>Reminders</h3>
            </div>
            <span className="count-pill">{reminders.data?.items?.filter((item) => !item.sent_at).length ?? "—"}</span>
          </div>
          <DataNotice demo={demo} loading={reminders.loading} error={reminders.error} onRetry={reminders.reload} />
          <SubmitForm
            label="Add reminder"
            busy={reminderSave.busy}
            onSubmit={(event) =>
              create(
                event,
                reminderSave,
                "/api/reminders",
                { text: reminderText, dueAt: fromDateTimeInput(reminderTime) },
                () => {
                  setReminderText("");
                  setReminderTime("");
                },
              )
            }
          >
            <input
              value={reminderText}
              onChange={(event) => setReminderText(event.target.value)}
              placeholder="Reminder"
              maxLength={1000}
              required
              disabled={demo}
            />
            <input
              type="datetime-local"
              value={reminderTime}
              onChange={(event) => setReminderTime(event.target.value)}
              required
              disabled={demo}
              aria-label="Reminder date and time"
            />
          </SubmitForm>
          <ErrorText>{reminderSave.error}</ErrorText>
          <ItemList
            items={reminders.data?.items || []}
            empty="No reminders yet."
            render={(item) => (
              <div className="data-row" key={item.id}>
                <div>
                  <strong>{item.text}</strong>
                  <small>
                    {localDate(item.due_at, true)}
                    {item.sent_at ? " · Sent" : ""}
                  </small>
                </div>
                {reminderEdit?.id === item.id && (
                  <form className="inline-edit-form" onSubmit={(event) => saveReminder(event, item)}>
                    <input
                      value={reminderEdit.text}
                      onChange={(event) => setReminderEdit({ ...reminderEdit, text: event.target.value })}
                      maxLength={1000}
                      required
                      disabled={reminderSave.busy}
                    />
                    <input
                      type="datetime-local"
                      value={reminderEdit.time}
                      onChange={(event) => setReminderEdit({ ...reminderEdit, time: event.target.value })}
                      required
                      aria-label="Reminder date and time"
                      disabled={reminderSave.busy}
                    />
                    <div className="inline-edit-actions">
                      <Button type="submit" variant="soft" disabled={reminderSave.busy}>
                        Save
                      </Button>
                      <Button type="button" variant="ghost" onClick={() => setReminderEdit(null)}>
                        Cancel
                      </Button>
                    </div>
                  </form>
                )}
                {!item.sent_at && (
                  <div className="row-actions">
                    <Button
                      variant="ghost"
                      onClick={() =>
                        setReminderEdit({
                          id: item.id,
                          text: item.text,
                          time: toDateTimeInput(item.due_at),
                        })
                      }
                      disabled={demo || reminderSave.busy}
                    >
                      Reschedule
                    </Button>
                    <Button variant="ghost" onClick={() => removeReminder(item)} disabled={demo || reminderSave.busy}>
                      Remove
                    </Button>
                  </div>
                )}
              </div>
            )}
          />
        </Card>
        <Card className="life-panel">
          <div className="section-heading">
            <div>
              <div className="eyebrow">On the calendar</div>
              <h3>Schedule</h3>
            </div>
            <span className="count-pill">{events.data?.items?.length ?? "—"}</span>
          </div>
          <DataNotice demo={demo} loading={events.loading} error={events.error} onRetry={events.reload} />
          <SubmitForm
            label="Add event"
            busy={eventSave.busy}
            onSubmit={(event) =>
              create(
                event,
                eventSave,
                "/api/events-schedule",
                { title: eventTitle, startsAt: fromDateTimeInput(eventTime) },
                () => {
                  setEventTitle("");
                  setEventTime("");
                },
              )
            }
          >
            <input
              value={eventTitle}
              onChange={(event) => setEventTitle(event.target.value)}
              maxLength={300}
              placeholder="Event title"
              required
              disabled={demo}
            />
            <input
              type="datetime-local"
              value={eventTime}
              onChange={(event) => setEventTime(event.target.value)}
              required
              disabled={demo}
              aria-label="Event start time"
            />
          </SubmitForm>
          <ErrorText>{eventSave.error}</ErrorText>
          <ItemList
            items={events.data?.items || []}
            empty="No events scheduled."
            render={(item) => (
              <div className="data-row" key={item.id}>
                <div>
                  <strong>{item.title}</strong>
                  <small>{localDate(item.starts_at, true)}</small>
                </div>
                {eventEdit?.id === item.id && (
                  <form className="inline-edit-form" onSubmit={(event) => saveEvent(event, item)}>
                    <input
                      value={eventEdit.title}
                      onChange={(event) => setEventEdit({ ...eventEdit, title: event.target.value })}
                      maxLength={300}
                      required
                      disabled={eventSave.busy}
                    />
                    <input
                      type="datetime-local"
                      value={eventEdit.time}
                      onChange={(event) => setEventEdit({ ...eventEdit, time: event.target.value })}
                      required
                      aria-label="Event start time"
                      disabled={eventSave.busy}
                    />
                    <div className="inline-edit-actions">
                      <Button type="submit" variant="soft" disabled={eventSave.busy}>
                        Save
                      </Button>
                      <Button type="button" variant="ghost" onClick={() => setEventEdit(null)}>
                        Cancel
                      </Button>
                    </div>
                  </form>
                )}
                <div className="row-actions">
                  <Button
                    variant="ghost"
                    onClick={() =>
                      setEventEdit({ id: item.id, title: item.title, time: toDateTimeInput(item.starts_at) })
                    }
                    disabled={demo || eventSave.busy}
                  >
                    Edit
                  </Button>
                  <Button variant="ghost" onClick={() => removeEvent(item)} disabled={demo || eventSave.busy}>
                    Remove
                  </Button>
                </div>
              </div>
            )}
          />
        </Card>
        <Card className="life-panel">
          <div className="section-heading">
            <div>
              <div className="eyebrow">Momentum</div>
              <h3>Recent wins</h3>
            </div>
            <span className="count-pill">{wins.data?.items?.length ?? "—"}</span>
          </div>
          <DataNotice demo={demo} loading={wins.loading} error={wins.error} onRetry={wins.reload} />
          <SubmitForm
            label="Save win"
            busy={winSave.busy}
            onSubmit={(event) => create(event, winSave, "/api/wins", { text: winText }, () => setWinText(""))}
          >
            <input
              value={winText}
              onChange={(event) => setWinText(event.target.value)}
              placeholder="Something that went well"
              maxLength={1000}
              required
              disabled={demo}
            />
          </SubmitForm>
          <ErrorText>{winSave.error}</ErrorText>
          <ItemList
            items={wins.data?.items || []}
            empty="Small progress belongs here too."
            render={(item) => (
              <div className="data-row" key={item.id}>
                <div>
                  <strong>{item.text}</strong>
                  <small>{localDate(item.created_at)}</small>
                </div>
                <InlineEdit
                  value={item.text}
                  onSubmit={(value) => renameWin(item, value)}
                  busy={winSave.busy}
                  disabled={demo}
                />
              </div>
            )}
          />
        </Card>
      </div>
    </div>
  );
}

function ItemList({ items, empty, render }) {
  return items.length ? (
    <div className="data-list">{items.map(render)}</div>
  ) : (
    <div className="list-empty">{empty}</div>
  );
}

export function BrainPage() {
  const demo = useDemo();
  const memories = useApiResource("/api/memories", { events: ["memory"] });
  const providerStatus = useApiResource("/api/provider-status", { events: ["provider_routes"] });
  const routes = useApiResource("/api/provider-routes", { events: ["provider_routes"] });
  const access = useApiResource("/api/chat-access", { events: ["chat_access"] });
  const groups = useApiResource("/api/groups", { events: ["chat_access", "chats_changed"] });
  const [groupNotes, setGroupNotes] = useState({});
  const save = useSaveAction();
  const routeSave = useSaveAction();
  const accessSave = useSaveAction();
  const [content, setContent] = useState("");
  const [routeInputs, setRouteInputs] = useState({});
  const [newChatJid, setNewChatJid] = useState("");
  const [newChatLabel, setNewChatLabel] = useState("");
  useEffect(() => {
    if (routes.data?.routes)
      setRouteInputs(
        Object.fromEntries(TASKS.map(([key]) => [key, (routes.data.routes[key]?.models || []).join(", ")])),
      );
  }, [routes.data]);
  const createMemory = async (event) => {
    event.preventDefault();
    if (await save.run("/api/memories", { method: "POST", body: JSON.stringify({ content }) })) {
      setContent("");
      memories.reload();
    }
  };
  const deleteMemory = async (id) => {
    if (await save.run(`/api/memories/${id}`, { method: "DELETE" })) memories.reload();
  };
  const editMemory = async (item, content) => {
    const result = await save.run(`/api/memories/${item.id}`, {
      method: "PATCH",
      body: JSON.stringify({ content }),
    });
    if (result) memories.reload();
    return Boolean(result);
  };
  const saveRoutes = async (event) => {
    event.preventDefault();
    const body = Object.fromEntries(
      TASKS.map(([key]) => [
        key,
        (routeInputs[key] || "")
          .split(",")
          .map((value) => value.trim())
          .filter(Boolean),
      ]),
    );
    if (await routeSave.run("/api/provider-routes", { method: "PUT", body: JSON.stringify(body) })) routes.reload();
  };
  const updateAccess = async (item, patch) => {
    const result = await accessSave.run("/api/chat-access", {
      method: "PUT",
      body: JSON.stringify({
        jid: item.jid,
        label: item.label,
        canRead: Boolean(item.can_read),
        canSend: Boolean(item.can_send),
        retentionDays: item.retention_days,
        ...patch,
      }),
    });
    if (result) access.reload();
  };
  const addChatAccess = async (event) => {
    event.preventDefault();
    const result = await accessSave.run("/api/chat-access", {
      method: "PUT",
      body: JSON.stringify({
        jid: newChatJid.trim(),
        label: newChatLabel.trim() || null,
        canRead: false,
        canSend: false,
        retentionDays: 14,
      }),
    });
    if (result) {
      setNewChatJid("");
      setNewChatLabel("");
      access.reload();
    }
  };
  const updateGroup = async (item, patch) => {
    const result = await accessSave.run(`/api/groups/${encodeURIComponent(item.jid)}`, {
      method: "PUT",
      body: JSON.stringify(patch),
    });
    if (result) groups.reload();
  };
  const loadGroupNotes = async (jid) => {
    try {
      const data = await apiRequest(`/api/groups/${encodeURIComponent(jid)}/notes`);
      setGroupNotes((current) => ({ ...current, [jid]: data.items || [] }));
    } catch {
      setGroupNotes((current) => ({ ...current, [jid]: [] }));
    }
  };
  const decideGroupNote = async (jid, note, status) => {
    if (!window.confirm(`${status === "approved" ? "Keep" : "Dismiss"} this note?`)) return;
    const result = await accessSave.run(`/api/groups/notes/${note.id}/decision`, {
      method: "POST",
      body: JSON.stringify({ status }),
    });
    if (result) {
      await loadGroupNotes(jid);
      groups.reload();
    }
  };
  const purgeGroup = async (jid) => {
    if (!window.confirm(`Permanently delete everything stored for ${jid}?`)) return;
    const result = await accessSave.run(`/api/groups/${encodeURIComponent(jid)}/purge`, {
      method: "POST",
      body: JSON.stringify({}),
    });
    if (result) groups.reload();
  };
  const purgeChat = async (jid) => {
    if (!window.confirm(`Permanently delete stored messages for ${jid}?`)) return;
    const result = await accessSave.run(`/api/chat-access/${encodeURIComponent(jid)}/purge`, {
      method: "POST",
      body: JSON.stringify({}),
    });
    if (result) access.reload();
  };
  return (
    <div className="page-content">
      <Header
        eyebrow="Brain"
        title="What she remembers, and why"
        description="Review what she remembers and how each task is routed. Credential values never leave the server."
      />
      <div className="brain-grid connected-brain-grid">
        <Card className="brain-main">
          <div className="section-heading">
            <div>
              <div className="eyebrow">Memory</div>
              <h3>Saved memories</h3>
            </div>
            <Badge tone="neutral">Owner controlled</Badge>
          </div>
          <DataNotice demo={demo} loading={memories.loading} error={memories.error} onRetry={memories.reload} />
          <form className="inline-create-form" onSubmit={createMemory}>
            <textarea
              value={content}
              onChange={(event) => setContent(event.target.value)}
              placeholder="Add a memory you want to keep"
              maxLength={4000}
              rows={2}
              required
              disabled={demo}
            />
            <Button type="submit" variant="soft" disabled={demo || save.busy}>
              <Icon name="plus" size={15} /> Add memory
            </Button>
          </form>
          <ErrorText>{save.error}</ErrorText>
          <ItemList
            items={memories.data?.items || []}
            empty="No saved memories."
            render={(item) => (
              <div className="data-row memory-row" key={item.id}>
                <div>
                  <strong>{item.content}</strong>
                  <small>
                    {item.tags || "No tags"} · Updated {localDate(item.updated_at)}
                  </small>
                </div>
                <div className="row-actions">
                  <InlineEdit
                    value={item.content}
                    multiline
                    maxLength={4000}
                    onSubmit={(content) => editMemory(item, content)}
                    busy={save.busy}
                    disabled={demo}
                  />
                  <Button variant="ghost" onClick={() => deleteMemory(item.id)} disabled={demo || save.busy}>
                    Delete
                  </Button>
                </div>
              </div>
            )}
          />
        </Card>
        <Card className="route-card">
          <div className="eyebrow">Model routing</div>
          <h3>Provider routes</h3>
          <p className="muted-copy">
            Enter model IDs separated by commas. API keys are never displayed or edited here.
          </p>
          <div className="setting-line">
            <span>Provider key</span>
            <Badge tone={providerStatus.data?.openrouterKeySet ? "green" : "neutral"}>
              {providerStatus.data ? (providerStatus.data.openrouterKeySet ? "Configured" : "Not configured") : "—"}
            </Badge>
          </div>
          <div className="setting-line">
            <span>ElevenLabs TTS</span>
            <Badge tone={providerStatus.data?.ttsEnabled ? "green" : "neutral"}>
              {providerStatus.data ? (providerStatus.data.ttsEnabled ? "Enabled" : "Not configured") : "—"}
            </Badge>
          </div>
          <form onSubmit={saveRoutes} className="provider-route-form">
            {TASKS.map(([key, label]) => (
              <label className="route-input-row" key={key}>
                <span>{label}</span>
                <input
                  value={routeInputs[key] || ""}
                  onChange={(event) => setRouteInputs((current) => ({ ...current, [key]: event.target.value }))}
                  placeholder="No model route"
                  maxLength={800}
                  disabled={demo}
                />
              </label>
            ))}
            <ErrorText>{routeSave.error}</ErrorText>
            <Button type="submit" variant="soft" disabled={demo || routeSave.busy}>
              {routeSave.busy ? "Saving…" : "Save routes"}
            </Button>
          </form>
        </Card>
        <Card className="privacy-card">
          <div className="eyebrow">Chat access</div>
          <h3>Access starts closed</h3>
          <p className="muted-copy">
            Other people’s messages are stored locally only when read access is enabled. Sending stays off unless you
            explicitly allow it.
          </p>
          <DataNotice demo={demo} loading={access.loading} error={access.error} onRetry={access.reload} />
          <form className="inline-create-form" onSubmit={addChatAccess}>
            <input
              value={newChatJid}
              onChange={(event) => setNewChatJid(event.target.value)}
              placeholder="Group or contact JID"
              maxLength={256}
              required
              disabled={demo}
            />
            <input
              value={newChatLabel}
              onChange={(event) => setNewChatLabel(event.target.value)}
              placeholder="Label (optional)"
              maxLength={200}
              disabled={demo}
            />
            <Button type="submit" variant="soft" disabled={demo || accessSave.busy}>
              Add closed
            </Button>
          </form>
          <ErrorText>{accessSave.error}</ErrorText>
          <ItemList
            items={access.data?.items || []}
            empty="No external chats are allowed."
            render={(item) => (
              <div className="access-row" key={item.jid}>
                <div className="access-row-head">
                  <div>
                    <strong>{item.label || item.jid}</strong>
                    <small>
                      {item.jid} · keep {item.retention_days} days
                    </small>
                  </div>
                  <Button variant="danger" onClick={() => purgeChat(item.jid)} disabled={demo || accessSave.busy}>
                    Purge stored messages
                  </Button>
                </div>
                <div className="access-toggles">
                  <label>
                    <input
                      type="checkbox"
                      checked={Boolean(item.can_read)}
                      onChange={(event) => updateAccess(item, { canRead: event.target.checked })}
                      disabled={demo || accessSave.busy}
                    />{" "}
                    Allow reading and local storage
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      checked={Boolean(item.can_send)}
                      onChange={(event) => updateAccess(item, { canSend: event.target.checked })}
                      disabled={demo || accessSave.busy}
                    />{" "}
                    Allow outbound messages
                  </label>
                </div>
              </div>
            )}
          />
        </Card>
        <Card className="settings-wide groups-card">
          <div className="section-heading">
            <div>
              <div className="eyebrow">Groups</div>
              <h3>How present she is in each room</h3>
            </div>
            <Badge tone="neutral">Owner only</Badge>
          </div>
          <p className="muted-copy">
            She only speaks here on the level you choose. Ambient lines need a social or active level, the ambient
            switch, and the gate’s confidence; the caps still apply. Members can stop her with “stop” or “forget me”.
          </p>
          <DataNotice demo={demo} loading={groups.loading} error={groups.error} onRetry={groups.reload} />
          <ErrorText>{accessSave.error}</ErrorText>
          <ItemList
            items={groups.data?.items || []}
            empty="No WhatsApp groups are enabled yet."
            render={(item) => (
              <div className="access-row group-row" key={item.jid}>
                <div className="access-row-head">
                  <div>
                    <strong>{item.label || item.jid}</strong>
                    <small>
                      {item.members} members · {item.outboundHour} lines this hour · {item.outboundToday} today · keep{" "}
                      {item.retentionDays} days
                      {item.summaryAt ? ` · summary ${localDate(item.summaryAt)}` : " · no summary yet"}
                    </small>
                  </div>
                  <div className="row-actions">
                    <Button variant="ghost" onClick={() => loadGroupNotes(item.jid)} disabled={demo || accessSave.busy}>
                      Notes{item.pendingNotes ? ` (${item.pendingNotes})` : ""}
                    </Button>
                    <Button variant="danger" onClick={() => purgeGroup(item.jid)} disabled={demo || accessSave.busy}>
                      Purge group
                    </Button>
                  </div>
                </div>
                <div className="group-controls">
                  <label>
                    Level
                    <select
                      value={item.level}
                      onChange={(event) => updateGroup(item, { level: event.target.value })}
                      disabled={demo || accessSave.busy}
                    >
                      {["silent", "responsive", "social", "active"].map((level) => (
                        <option value={level} key={level}>{level}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Retention (days)
                    <input
                      type="number"
                      min="1"
                      max="3650"
                      defaultValue={item.retentionDays}
                      onBlur={(event) => {
                        const days = Number(event.target.value);
                        if (Number.isInteger(days) && days >= 1 && days !== item.retentionDays)
                          updateGroup(item, { retentionDays: days });
                      }}
                      disabled={demo || accessSave.busy}
                    />
                  </label>
                  <label className="group-check">
                    <input
                      type="checkbox"
                      checked={Boolean(item.muted)}
                      onChange={(event) => updateGroup(item, { muted: event.target.checked })}
                      disabled={demo || accessSave.busy}
                    />{" "}
                    Mute (kill switch)
                  </label>
                  <label className="group-check">
                    <input
                      type="checkbox"
                      checked={Boolean(item.ambient)}
                      onChange={(event) => updateGroup(item, { ambient: event.target.checked })}
                      disabled={demo || accessSave.busy || !["social", "active"].includes(item.level)}
                    />{" "}
                    Ambient speech
                  </label>
                  <label className="group-check">
                    <input
                      type="checkbox"
                      checked={Boolean(item.reactions)}
                      onChange={(event) => updateGroup(item, { reactions: event.target.checked })}
                      disabled={demo || accessSave.busy}
                    />{" "}
                    Reactions
                  </label>
                  <label className="group-check">
                    <input
                      type="checkbox"
                      checked={Boolean(item.imageReading)}
                      onChange={(event) => updateGroup(item, { imageReading: event.target.checked })}
                      disabled={demo || accessSave.busy}
                    />{" "}
                    Read ambient images
                  </label>
                  <label className="group-check">
                    <input
                      type="checkbox"
                      checked={Boolean(item.mediaReading)}
                      onChange={(event) => updateGroup(item, { mediaReading: event.target.checked })}
                      disabled={demo || accessSave.busy}
                    />{" "}
                    Read documents
                  </label>
                </div>
                {groupNotes[item.jid]?.length ? (
                  <div className="group-notes">
                    {groupNotes[item.jid].map((note) => (
                      <div className="group-note" key={note.id}>
                        <span>{note.note}</span>
                        <div className="row-actions">
                          <Button variant="ghost" onClick={() => decideGroupNote(item.jid, note, "approved")}>
                            Keep
                          </Button>
                          <Button variant="ghost" onClick={() => decideGroupNote(item.jid, note, "dismissed")}>
                            Dismiss
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            )}
          />
        </Card>
      </div>
    </div>
  );
}

/**
 * Work that happens without him watching: the workers a message just handed out, runs
 * that are in flight, and what is scheduled next. Read-only.
 */
export function MissionsPage() {
  const demo = useDemo();
  const missions = useApiResource("/api/missions", { events: ["schedule", "message", "agent"] });
  const goals = useApiResource("/api/runs", { events: ["schedule", "run_action"] });
  const approvals = useApiResource("/api/run-actions?status=pending", { events: ["run_action"] });
  const router = useApiResource("/api/router-stats", { events: ["message"] });
  const trail = useApiResource("/api/audit-log?event=run_&limit=12", { events: ["run_action", "schedule"] });
  const [goalBusy, setGoalBusy] = useState(null);
  const goalRuns = goals.data?.runs || [];
  const pendingRunActions = approvals.data?.items || [];
  const routerStats = router.data || null;
  const auditRows = trail.data?.items || [];
  const tasks = missions.data?.tasks || [];
  const runs = missions.data?.runs || [];
  const workers = missions.data?.workers || [];
  const zone = missions.data?.timezone || timeZone;
  const stamp = (value) =>
    value
      ? new Intl.DateTimeFormat("en-GB", {
          timeZone: zone,
          day: "numeric",
          month: "short",
          hour: "2-digit",
          minute: "2-digit",
        }).format(Number(value))
      : "—";
  const since = (value) => {
    const minutes = Math.max(0, Math.round((Date.now() - Number(value || 0)) / 60_000));
    return minutes < 1 ? "just now" : minutes === 1 ? "1 minute" : `${minutes} minutes`;
  };
  return (
    <div className="page-content">
      <Header
        eyebrow="Missions"
        title="What she is doing without being asked"
        description="Workers from this conversation, scheduled runs in flight, and what comes next."
      />
      <Card className="connected-panel">
        <div className="section-heading">
          <div>
            <div className="eyebrow">Live</div>
            <h3>Workers</h3>
          </div>
          <Badge tone={workers.length ? "positive" : "neutral"}>{workers.length} running</Badge>
        </div>
        <DataNotice demo={demo} loading={missions.loading} error={missions.error} onRetry={missions.reload} />
        {workers.length ? (
          <ul className="missions-list">
            {workers.map((job) => (
              <li key={job.id}>
                <div className="missions-line">
                  <strong>{job.titles?.join(" · ") || "job"}</strong>
                  <Badge tone="positive">started {since(job.startedAt)} ago</Badge>
                </div>
                <p className="muted">{job.destination || "no destination"}</p>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">No workers are running right now. A big request starts them, and their report arrives as its own message.</p>
        )}
      </Card>
      <Card className="connected-panel">
        <div className="section-heading">
          <div>
            <div className="eyebrow">In flight</div>
            <h3>Scheduled runs</h3>
          </div>
          <Badge tone={runs.length ? "positive" : "neutral"}>{runs.length} running</Badge>
        </div>
        {runs.length ? (
          <ul className="missions-list">
            {runs.map((run) => (
              <li key={run.id}>
                <div className="missions-line">
                  <strong>{run.title}</strong>
                  <Badge tone="positive">step {run.step}</Badge>
                </div>
                <p className="muted">
                  started {since(run.started_at)} ago{run.note ? ` — ${run.note}` : ""}
                </p>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">Nothing is mid-run. One long job at a time, on purpose.</p>
        )}
      </Card>
      <Card className="connected-panel">
        <div className="section-heading">
          <div>
            <div className="eyebrow">Goals</div>
            <h3>Long-running work</h3>
          </div>
          <Badge tone={goalRuns.some((run) => ["queued", "running"].includes(run.state)) ? "positive" : "neutral"}>
            {goalRuns.length} shown
          </Badge>
        </div>
        <DataNotice demo={demo} loading={goals.loading} error={goals.error} onRetry={goals.reload} />
        {goalRuns.length ? (
          <ul className="missions-list">
            {goalRuns.map((run) => {
              const act = async (action) => {
                setGoalBusy(`${run.id}:${action}`);
                try {
                  await apiRequest(`/api/runs/${run.id}/${action}`, { method: "POST" });
                  goals.reload();
                } finally {
                  setGoalBusy(null);
                }
              };
              const open = ["queued", "running"].includes(run.state);
              return (
                <li key={run.id}>
                  <div className="missions-line">
                    <strong>{run.goal}</strong>
                    <Badge
                      tone={run.state === "done" ? "positive" : "neutral"}
                    >
                      {run.state}
                    </Badge>
                  </div>
                  <p className="muted">
                    {run.steps_total ? `${run.steps_done}/${run.steps_total} steps` : "planning"}
                    {run.current ? ` · now: ${run.current}` : ""}
                    {run.plan ? ` · ${run.plan}` : ""}
                    {run.cost_usd !== null && run.cost_usd !== undefined ? ` · $${Number(run.cost_usd).toFixed(4)}` : ""}
                    {run.failure ? ` · stopped: ${run.failure}` : ""}
                  </p>
                  {!demo && (open || run.state === "paused") ? (
                    <div className="missions-line">
                      {open ? (
                        <Button
                          variant="ghost"
                          onClick={() => act("pause")}
                          disabled={goalBusy === `${run.id}:pause`}
                        >
                          Pause
                        </Button>
                      ) : (
                        <Button
                          variant="ghost"
                          onClick={() => act("resume")}
                          disabled={goalBusy === `${run.id}:resume`}
                        >
                          Resume
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        onClick={() => act("cancel")}
                        disabled={goalBusy === `${run.id}:cancel`}
                      >
                        Cancel
                      </Button>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="muted">
            No goals yet. Ask her to work on something that takes several steps, or type <code>/goal</code> in chat.
          </p>
        )}
      </Card>
      <Card className="connected-panel">
        <div className="section-heading">
          <div>
            <div className="eyebrow">Permission</div>
            <h3>Waiting for your yes</h3>
          </div>
          <Badge tone={pendingRunActions.length ? "warning" : "neutral"}>{pendingRunActions.length} waiting</Badge>
        </div>
        <DataNotice demo={demo} loading={approvals.loading} error={approvals.error} onRetry={approvals.reload} />
        {pendingRunActions.length ? (
          <ul className="missions-list">
            {pendingRunActions.map((action) => {
              const decide = async (decision) => {
                setGoalBusy(`action:${action.id}:${decision}`);
                try {
                  await apiRequest(`/api/run-actions/${action.id}/${decision}`, { method: "POST", body: "{}" });
                  approvals.reload();
                  goals.reload();
                } finally {
                  setGoalBusy(null);
                }
              };
              return (
                <li key={action.id}>
                  <div className="missions-line">
                    <strong>{action.action_class}</strong>
                    <Badge tone="warning">goal #{action.run_id}</Badge>
                  </div>
                  <p className="muted">{action.summary}</p>
                  {action.first_use ? <p className="muted">First action in this pre-approved class.</p> : null}
                  {!demo ? (
                    <div className="missions-line">
                      <Button variant="ghost" onClick={() => decide("approve")} disabled={goalBusy === `action:${action.id}:approve`}>
                        Approve once
                      </Button>
                      <Button variant="ghost" onClick={() => decide("reject")} disabled={goalBusy === `action:${action.id}:reject`}>
                        Refuse
                      </Button>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="muted">Nothing is waiting. A side effect outside a pre-approved class stops here until you say yes.</p>
        )}
      </Card>
      <Card className="connected-panel">
        <div className="section-heading">
          <div>
            <div className="eyebrow">Router</div>
            <h3>Today's narrowing</h3>
          </div>
          <Badge tone="neutral">{routerStats ? `${routerStats.decisions} decisions` : "off"}</Badge>
        </div>
        {routerStats && routerStats.decisions ? (
          <p className="muted">
            {routerStats.applied} turns narrowed · {routerStats.fallbacks} fell back · {routerStats.widened} widened · mean {""}
            {routerStats.meanLatencyMs}ms · ${Number(routerStats.costUsd || 0).toFixed(4)} spent · about{" "}
            {routerStats.toolSchemaTokensAvoidedEstimate} tool-schema tokens avoided (estimate).
          </p>
        ) : (
          <p className="muted">No router route is configured, or it has not decided anything today. Unset means every turn gets every tool, as before.</p>
        )}
      </Card>
      <Card className="connected-panel">
        <div className="section-heading">
          <div>
            <div className="eyebrow">Audit</div>
            <h3>What runs did</h3>
          </div>
          <Badge tone="neutral">latest {auditRows.length}</Badge>
        </div>
        {auditRows.length ? (
          <ul className="missions-list">
            {auditRows.map((row) => {
              let detail = {};
              try {
                detail = row.detail ? JSON.parse(row.detail) : {};
              } catch {
                detail = {};
              }
              return (
                <li key={row.id}>
                  <div className="missions-line">
                    <strong>{row.event}</strong>
                    <Badge tone={detail.ok === false ? "warning" : "neutral"}>{row.actor}</Badge>
                  </div>
                  <p className="muted">
                    {stamp(row.ts)}
                    {detail.tool ? ` · ${detail.tool}` : ""}
                    {detail.action_class ? ` · ${detail.action_class}` : ""}
                    {detail.code ? ` · ${detail.code}` : ""}
                    {detail.state ? ` · ${detail.state}` : ""}
                  </p>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="muted">No run actions yet. Tool calls inside a goal leave a row here, without arguments or results.</p>
        )}
      </Card>
      <Card className="connected-panel">
        <div className="section-heading">
          <div>
            <div className="eyebrow">On the clock</div>
            <h3>Scheduled tasks</h3>
          </div>
          <Badge tone="neutral">{tasks.length} shown</Badge>
        </div>
        {tasks.length ? (
          <ul className="missions-list">
            {tasks.map((task) => (
              <li key={task.id}>
                <div className="missions-line">
                  <strong>{task.title}</strong>
                  <Badge tone={task.status === "active" ? "positive" : "neutral"}>{task.status}</Badge>
                </div>
                <p className="muted">
                  {task.when} · next {stamp(task.next_run_at)} · last {stamp(task.last_run_at)}
                  {task.last_status ? ` (${task.last_status})` : ""}
                  {task.waiting_for_approval ? " · waiting for approval" : ""}
                  {task.where_it_got_to ? ` · got to: ${task.where_it_got_to}` : ""}
                </p>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">Nothing is scheduled. Ask her to run something every morning and it appears here.</p>
        )}
        <Button variant="secondary" onClick={missions.reload} disabled={missions.loading}>
          Refresh
        </Button>
      </Card>
    </div>
  );
}

export function MoodPage() {
  const demo = useDemo();
  const mood = useApiResource("/api/mood", { events: ["mood"] });
  const save = useSaveAction();
  const [label, setLabel] = useState("");
  const [intensity, setIntensity] = useState(60);
  const addCheckin = async (event) => {
    event.preventDefault();
    const result = await save.run("/api/mood", {
      method: "POST",
      body: JSON.stringify({ label: label.trim(), intensity: intensity / 100 }),
    });
    if (result) {
      setLabel("");
      setIntensity(60);
      mood.reload();
    }
  };
  const entries = mood.data?.items || [];
  const intensities = entries.map((item) => Number(item.intensity)).filter((value) => Number.isFinite(value));
  const average = intensities.length
    ? Math.round((intensities.reduce((sum, value) => sum + value, 0) / intensities.length) * 100)
    : null;
  return (
    <div className="page-content">
      <Header
        eyebrow="Mood"
        title="A record of how the days felt"
        description="Emotion check-ins over time, drawn only from entries that were actually recorded."
      />
      <Card className="mood-card">
        <div className="section-heading">
          <div>
            <div className="eyebrow">Recent history</div>
            <h3>Emotion log</h3>
          </div>
          <Badge tone="neutral">{entries.length} entries</Badge>
        </div>
        <DataNotice demo={demo} loading={mood.loading} error={mood.error} onRetry={mood.reload} />
        <form className="mood-checkin-form" onSubmit={addCheckin}>
          <input
            value={label}
            onChange={(event) => setLabel(event.target.value)}
            placeholder="How did the day feel?"
            maxLength={40}
            required
            disabled={demo}
            aria-label="Mood label"
          />
          <label className="mood-range">
            <span>{intensity}%</span>
            <input
              type="range"
              min="0"
              max="100"
              step="5"
              value={intensity}
              onChange={(event) => setIntensity(Number(event.target.value))}
              disabled={demo}
              aria-label="Mood intensity"
            />
          </label>
          <Button type="submit" variant="soft" disabled={demo || save.busy || !label.trim()}>
            <Icon name="plus" size={15} /> Log check-in
          </Button>
        </form>
        <ErrorText>{save.error}</ErrorText>
        {entries.length > 0 && (
          <div className="mood-summary">
            <div>
              <strong>{entries.length}</strong>
              <span>entries kept</span>
            </div>
            <div>
              <strong>{average === null ? "—" : `${average}%`}</strong>
              <span>average intensity</span>
            </div>
            <div>
              <strong className="mood-summary-word">{entries[0]?.label || "—"}</strong>
              <span>most recent</span>
            </div>
          </div>
        )}
        {entries.length ? (
          <div className="data-list mood-list">
            {entries.map((item) => {
              const intensity = Number(item.intensity);
              const percent = Number.isFinite(intensity) ? Math.round(intensity * 100) : null;
              return (
                <div className="data-row" key={item.id}>
                  <div>
                    <strong>{item.label}</strong>
                    <small>
                      {localDate(item.ts, true)} · {item.source === "reply" ? "Conversation" : "Owner check-in"}
                    </small>
                  </div>
                  {percent !== null ? (
                    <>
                      <div className="intensity-meter" aria-label={`Intensity ${percent} percent`}>
                        <i style={{ width: `${percent}%` }} />
                      </div>
                      <span>{percent}%</span>
                    </>
                  ) : (
                    <span>—</span>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <EmptyState
            icon={<Icon name="mood" size={22} />}
            title="No entries yet"
            description="Recorded mood check-ins will appear here."
          />
        )}
      </Card>
    </div>
  );
}

export function ApprovalsPage() {
  const demo = useDemo();
  const actions = useApiResource("/api/pending-actions", { events: ["pending_action"] });
  const [eventFilterInput, setEventFilterInput] = useState("");
  const [eventFilter, setEventFilter] = useState("");
  const [auditOlder, setAuditOlder] = useState([]);
  const [loadingAudit, setLoadingAudit] = useState(false);
  const auditPath = useMemo(() => {
    const params = new URLSearchParams({ limit: "50" });
    if (eventFilter) params.set("event", eventFilter);
    return `/api/audit-log?${params.toString()}`;
  }, [eventFilter]);
  const audit = useApiResource(auditPath, {
    events: [
      "pending_action",
      "memory",
      "goal",
      "win",
      "reminder",
      "schedule",
      "provider_routes",
      "chat_access",
      "mellow_settings",
      "document",
      "status",
      "mood",
      "whatsapp",
    ],
  });
  const save = useSaveAction();
  const [editingId, setEditingId] = useState(null);
  const [editedText, setEditedText] = useState("");
  const [now, setNow] = useState(Date.now());
  useEffect(() => setAuditOlder([]), [auditPath]);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const items = actions.data?.items || [];
  const isExpired = (item) => item.status === "pending" && item.expires_at <= now;
  const pendingCount = items.filter((item) => item.status === "pending" && !isExpired(item)).length;
  const expiredCount = items.filter((item) => isExpired(item)).length;
  const auditItems = [...auditOlder, ...(audit.data?.items || [])];
  const loadOlderAudit = async () => {
    if (!auditItems.length) return;
    setLoadingAudit(true);
    try {
      const params = new URLSearchParams({ limit: "50", beforeId: String(auditItems[0].id) });
      if (eventFilter) params.set("event", eventFilter);
      const result = await apiRequest(`/api/audit-log?${params.toString()}`);
      setAuditOlder((current) => [...(result.items || []), ...current]);
    } catch {
      /* Keep the audit window already on screen. */
    } finally {
      setLoadingAudit(false);
    }
  };
  const purgeExpired = async () => {
    if (!window.confirm(`Delete ${expiredCount} expired draft${expiredCount === 1 ? "" : "s"}?`)) return;
    if (await save.run("/api/pending-actions/purge-expired", { method: "POST", body: JSON.stringify({}) })) {
      actions.reload();
      audit.reload();
    }
  };
  const decide = async (item, decision) => {
    if (await save.run(`/api/pending-actions/${item.id}/${decision}`, { method: "POST", body: JSON.stringify({}) })) {
      actions.reload();
      audit.reload();
    }
  };
  const approve = (item) => decide(item, "approve");
  const reject = (item) => decide(item, "reject");
  const edit = async (event, item) => {
    event.preventDefault();
    if (
      await save.run(`/api/pending-actions/${item.id}/edit`, {
        method: "POST",
        body: JSON.stringify({ text: editedText }),
      })
    ) {
      setEditingId(null);
      setEditedText("");
      actions.reload();
      audit.reload();
    }
  };
  return (
    <div className="page-content">
      <Header
        eyebrow="Approvals"
        title="Nothing leaves without your say"
        description="Every outbound message is a draft first. Approval needs an explicitly allowed recipient and a connected transport."
      />
      <DataNotice demo={demo} loading={actions.loading} error={actions.error} onRetry={actions.reload} />
      <Card className="approval-card">
        <div className="section-heading">
          <div>
            <div className="eyebrow">Pending actions</div>
            <h3>Review queue</h3>
          </div>
          <div className="row-actions">
            {expiredCount > 0 && (
              <Button variant="ghost" onClick={purgeExpired} disabled={demo || save.busy}>
                Clear {expiredCount} expired
              </Button>
            )}
            <Badge tone="accent">{pendingCount} pending</Badge>
          </div>
        </div>
        <ErrorText>{save.error}</ErrorText>
        <ItemList
          items={items}
          empty="No approval items."
          render={(item) => (
            <div className="approval-row" key={item.id}>
              <div className="approval-copy">
                <div className="approval-title">
                  <strong>{item.kind.replaceAll("_", " ")}</strong>
                  <Badge
                    tone={
                      item.status !== "pending"
                        ? item.status === "approved"
                          ? "green"
                          : "neutral"
                        : isExpired(item)
                          ? "neutral"
                          : "accent"
                    }
                  >
                    {isExpired(item) ? "expired" : item.status}
                  </Badge>
                </div>
                <p>{item.payload?.text || item.payload?.summary || "Draft details are not available."}</p>
                <small>
                  {item.payload?.recipient ? `To ${item.payload.recipient} · ` : ""}
                  Created {localDate(item.created_at, true)} ·{" "}
                  {item.status === "pending" && !isExpired(item)
                    ? `Expires ${localDate(item.expires_at, true)}`
                    : item.decided_at
                      ? `Decided ${localDate(item.decided_at, true)}${item.decided_via ? ` via ${item.decided_via}` : ""}`
                      : `Expired ${localDate(item.expires_at, true)}`}
                </small>
              </div>
              {item.status === "pending" && !isExpired(item) && (
                <div className="approval-actions">
                  {editingId === item.id ? (
                    <form className="approval-edit-form" onSubmit={(event) => edit(event, item)}>
                      <textarea
                        value={editedText}
                        onChange={(event) => setEditedText(event.target.value)}
                        maxLength={4000}
                        rows={3}
                        required
                        disabled={demo || save.busy}
                      />
                      <Button type="submit" variant="soft" disabled={demo || save.busy}>
                        Save as new draft
                      </Button>
                      <Button type="button" variant="ghost" onClick={() => setEditingId(null)} disabled={save.busy}>
                        Cancel
                      </Button>
                    </form>
                  ) : (
                    <>
                      <Button onClick={() => approve(item)} disabled={demo || save.busy}>
                        Approve &amp; send
                      </Button>
                      <Button
                        variant="soft"
                        onClick={() => {
                          setEditingId(item.id);
                          setEditedText(item.payload?.text || "");
                        }}
                        disabled={demo || save.busy}
                      >
                        Edit
                      </Button>
                      <Button variant="danger" onClick={() => reject(item)} disabled={demo || save.busy}>
                        Reject
                      </Button>
                    </>
                  )}
                </div>
              )}
            </div>
          )}
        />
      </Card>
      <Card className="approval-history-card">
        <div className="section-heading">
          <div>
            <div className="eyebrow">Audit trail</div>
            <h3>Recent decisions and changes</h3>
          </div>
          <Badge tone="neutral">Metadata only</Badge>
        </div>
        <DataNotice demo={demo} loading={audit.loading} error={audit.error} onRetry={audit.reload} />
        <div className="conversation-toolbar">
          <form
            className="conversation-search"
            onSubmit={(event) => {
              event.preventDefault();
              setEventFilter(eventFilterInput.trim());
            }}
          >
            <input
              value={eventFilterInput}
              onChange={(event) => setEventFilterInput(event.target.value)}
              placeholder="Filter by event, e.g. memory"
              maxLength={80}
              aria-label="Filter audit events"
            />
            <Button type="submit" variant="ghost" disabled={demo}>
              Filter
            </Button>
            {eventFilter && (
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setEventFilterInput("");
                  setEventFilter("");
                }}
              >
                Clear
              </Button>
            )}
          </form>
        </div>
        {audit.data?.hasMore || auditOlder.length ? (
          <Button variant="ghost" onClick={loadOlderAudit} disabled={demo || loadingAudit || !auditItems.length}>
            {loadingAudit ? "Loading older…" : "Load older entries"}
          </Button>
        ) : null}
        <ItemList
          items={auditItems}
          empty={eventFilter ? "No audit entries match that filter." : "No audit entries yet."}
          render={(entry) => (
            <div className="data-row" key={entry.id}>
              <div>
                <strong>{entry.event.replaceAll("_", " ")}</strong>
                <small>
                  {entry.actor} · {localDate(entry.ts, true)}
                </small>
                {entry.detail && entry.detail !== "{}" && (
                  <code className="audit-detail">{String(entry.detail).slice(0, 400)}</code>
                )}
              </div>
            </div>
          )}
        />
      </Card>
    </div>
  );
}

export function DocsPage() {
  const demo = useDemo();
  const docs = useApiResource("/api/docs", { events: ["document"] });
  const createAction = useSaveAction();
  const reviseAction = useSaveAction();
  const renameAction = useSaveAction();
  const deleteAction = useSaveAction();
  const [error, setError] = useState("");
  const [downloading, setDownloading] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const [title, setTitle] = useState("");
  const [brief, setBrief] = useState("");
  const [instruction, setInstruction] = useState("");
  const [format, setFormat] = useState("docx");
  const detail = useApiResource(selectedId ? `/api/docs/${selectedId}` : "/api/docs/0", {
    enabled: Boolean(selectedId),
    events: ["document"],
  });
  const selected = detail.data?.id === selectedId ? detail.data : null;
  const createDocument = async (event) => {
    event.preventDefault();
    const result = await createAction.run("/api/docs", {
      method: "POST",
      body: JSON.stringify({ title, brief, format }),
    });
    if (result?.id) {
      setTitle("");
      setBrief("");
      setSelectedId(result.id);
      docs.reload();
    }
  };
  const reviseDocument = async (event) => {
    event.preventDefault();
    if (!selectedId) return;
    const result = await reviseAction.run(`/api/docs/${selectedId}/revise`, {
      method: "POST",
      body: JSON.stringify({ instruction, format }),
    });
    if (result) {
      setInstruction("");
      detail.reload();
      docs.reload();
    }
  };
  const renameDocument = async (item, nextTitle) => {
    const result = await renameAction.run(`/api/docs/${item.id}`, {
      method: "PATCH",
      body: JSON.stringify({ title: nextTitle }),
    });
    if (result) {
      docs.reload();
      if (selectedId === item.id) detail.reload();
    }
    return Boolean(result);
  };
  const deleteDocument = async (item) => {
    if (!window.confirm(`Delete "${item.title}" and every saved version? This cannot be undone.`)) return;
    if (await deleteAction.run(`/api/docs/${item.id}`, { method: "DELETE" })) {
      if (selectedId === item.id) setSelectedId(null);
      docs.reload();
    }
  };
  const download = async (id, version, selectedFormat) => {
    setError("");
    const key = `${id}-${version}-${selectedFormat}`;
    setDownloading(key);
    try {
      const blob = await requestBlob(
        `/api/docs/${id}/versions/${version}/download?format=${encodeURIComponent(selectedFormat)}`,
      );
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `document-${id}-v${version}.${selectedFormat}`;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (cause) {
      setError(cause.message);
    } finally {
      setDownloading(null);
    }
  };
  return (
    <div className="page-content">
      <Header
        eyebrow="Docs"
        title="Documents that keep their history"
        description="Start from a brief, revise it in the open, and export versioned Markdown, DOCX, or PDF files."
      />
      <DataNotice demo={demo} loading={docs.loading} error={docs.error} onRetry={docs.reload} />
      <Card className="docs-card">
        <div className="section-heading">
          <div>
            <div className="eyebrow">New document</div>
            <h3>Start from a brief</h3>
          </div>
          <Badge tone="neutral">From your brief</Badge>
        </div>
        <form className="inline-create-form docs-create-form" onSubmit={createDocument}>
          <input
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="Document title"
            maxLength={300}
            required
            disabled={demo}
          />
          <textarea
            value={brief}
            onChange={(event) => setBrief(event.target.value)}
            placeholder="What should the document cover? Include the source details to use."
            maxLength={4000}
            rows={3}
            required
            disabled={demo}
          />
          <label className="docs-format-field">
            Export format
            <select value={format} onChange={(event) => setFormat(event.target.value)} disabled={demo}>
              <option value="docx">DOCX and Markdown</option>
              <option value="md">Markdown only</option>
              <option value="pdf">PDF and Markdown</option>
            </select>
          </label>
          <Button type="submit" variant="soft" disabled={demo || createAction.busy || !title.trim() || !brief.trim()}>
            <Icon name="plus" size={15} /> {createAction.busy ? "Drafting…" : "Create document"}
          </Button>
        </form>
        <ErrorText>{createAction.error}</ErrorText>
        <p className="muted-copy">
          PDF, DOCX, and Markdown exports are versioned. Draft generation uses a no-tools, untrusted-input provider
          lane.
        </p>
      </Card>
      <Card className="docs-card">
        <div className="section-heading">
          <div>
            <div className="eyebrow">Library</div>
            <h3>Saved documents</h3>
          </div>
          <Badge tone="neutral">{docs.data?.items?.length ?? "—"}</Badge>
        </div>
        <ErrorText>{error || renameAction.error || deleteAction.error}</ErrorText>
        <ItemList
          items={docs.data?.items || []}
          empty="No documents have been saved yet."
          render={(item) => (
            <div className="data-row" key={item.id}>
              <button className="document-title-button" onClick={() => setSelectedId(item.id)} disabled={demo}>
                <strong>{item.title}</strong>
                <small>Updated {localDate(item.updated_at)} · View versions</small>
              </button>
              <div className="row-actions">
                <InlineEdit
                  value={item.title}
                  maxLength={300}
                  label="Rename"
                  onSubmit={(title) => renameDocument(item, title)}
                  busy={renameAction.busy}
                  disabled={demo}
                />
                <Button variant="soft" onClick={() => setSelectedId(item.id)} disabled={demo}>
                  Details
                </Button>
                <Button
                  variant="ghost"
                  onClick={() => deleteDocument(item)}
                  disabled={demo || deleteAction.busy}
                >
                  Delete
                </Button>
              </div>
            </div>
          )}
        />
      </Card>
      {selectedId && (
        <Card className="doc-detail-card">
          <div className="section-heading">
            <div>
              <div className="eyebrow">Version history</div>
              <h3>{selected?.title || "Loading document…"}</h3>
            </div>
            <Button variant="ghost" onClick={() => setSelectedId(null)}>
              Close
            </Button>
          </div>
          <DataNotice demo={demo} loading={detail.loading} error={detail.error} onRetry={detail.reload} />
          {selected && (
            <>
              <form className="inline-create-form docs-revise-form" onSubmit={reviseDocument}>
                <textarea
                  value={instruction}
                  onChange={(event) => setInstruction(event.target.value)}
                  placeholder="How should this document change?"
                  maxLength={2000}
                  rows={2}
                  required
                  disabled={demo}
                />
                <Button type="submit" variant="soft" disabled={demo || reviseAction.busy || !instruction.trim()}>
                  {reviseAction.busy ? "Revising…" : "Create new version"}
                </Button>
              </form>
              <ErrorText>{reviseAction.error}</ErrorText>
              <ItemList
                items={selected.versions || []}
                empty="This document has no saved versions."
                render={(version) => (
                  <div className="data-row" key={version.version}>
                    <div>
                      <strong>Version {version.version}</strong>
                      <small>
                        {version.note || "No revision note"} · {localDate(version.created_at, true)}
                      </small>
                    </div>
                    <div className="doc-download-actions">
                      {[
                        ["md", "Markdown"],
                        ["docx", "DOCX"],
                        ["pdf", "PDF"],
                      ].map(([fileFormat, label]) => {
                        const key = `${selected.id}-${version.version}-${fileFormat}`;
                        return (
                          <Button
                            key={fileFormat}
                            variant="soft"
                            onClick={() => download(selected.id, version.version, fileFormat)}
                            disabled={
                              demo ||
                              downloading === key ||
                              (fileFormat === "docx" && !version.has_docx) ||
                              (fileFormat === "pdf" && !version.has_pdf)
                            }
                          >
                            {downloading === key ? "Preparing…" : `Download ${label}`}
                          </Button>
                        );
                      })}
                    </div>
                  </div>
                )}
              />
              {selected.versions?.[0]?.markdown && (
                <details className="markdown-preview">
                  <summary>Preview latest Markdown</summary>
                  <pre>{selected.versions[0].markdown}</pre>
                </details>
              )}
            </>
          )}
        </Card>
      )}
    </div>
  );
}

function WhatsAppLinkCard({ demo }) {
  const wa = useApiResource("/api/whatsapp", { events: ["whatsapp", "status"] });
  const action = useSaveAction();
  const [phone, setPhone] = useState("");
  const [message, setMessage] = useState("");
  const [snapshot, setSnapshot] = useState(null);
  const [qrTick, setQrTick] = useState(Date.now());
  const [qrFailed, setQrFailed] = useState(false);
  const [polling, setPolling] = useState(false);
  const status = snapshot || wa.data?.status;
  const pairing = status?.pairing;
  const pairingMode = pairing?.mode;
  const pairingAt = pairing?.at;

  useEffect(() => {
    if (wa.data?.status) setSnapshot(wa.data.status);
  }, [wa.data]);
  useEffect(() => {
    setQrFailed(false);
    setQrTick(Date.now());
  }, [pairingAt]);
  // The pairing child rotates its code in the background, so the screen has to ask
  // again instead of trusting the snapshot it started with.
  useEffect(() => {
    if (!pairingMode) return undefined;
    setPolling(true);
    const timer = window.setInterval(async () => {
      setQrTick(Date.now());
      try {
        const next = await apiRequest("/api/whatsapp");
        setSnapshot(next.status);
      } catch {
        /* A failed poll must not tear down the code that is on screen. */
      }
    }, 5_000);
    return () => {
      setPolling(false);
      window.clearInterval(timer);
    };
  }, [pairingMode, pairingAt]);

  const run = async (path, body) => {
    const result = await action.run(path, { method: "POST", body: JSON.stringify(body || {}) });
    if (result) {
      setMessage(result.message || "");
      if (result.status) setSnapshot(result.status);
      wa.reload();
    }
  };

  return (
    <Card className="settings-wide whatsapp-link-card">
      <div className="section-heading">
        <div>
          <div className="eyebrow">WhatsApp device</div>
          <h3>Link or replace the phone</h3>
        </div>
        <Badge tone={status?.connected ? "green" : "neutral"}>
          {status?.connected ? "Connected" : status?.enabled === false ? "Disabled" : "Not linked"}
        </Badge>
      </div>
      <p className="muted-copy">
        {status?.connected
          ? `This host is linked${status.number ? ` as ${status.number}` : ""}. Unlinking forgets the saved device; the old session is archived, not deleted.`
          : credentialsNote(status)}
      </p>
      {status?.lastClose?.needsManualRelink && !status?.connected && (
        <p className="muted-copy">
          The last session was logged out{status.lastClose.status ? ` (status ${status.lastClose.status})` : ""}. Link again to
          bring messaging back.
        </p>
      )}
      {status?.enabled === false && (
        <p className="muted-copy">WhatsApp is off in config.env (WHATSAPP_ENABLED=false). Turn it on and restart.</p>
      )}
      {status?.enabled !== false && (
        <div className="whatsapp-link-actions">
          <Button variant="soft" onClick={() => run("/api/whatsapp/pair/qr")} disabled={demo || action.busy || Boolean(pairing)}>
            {pairingMode === "qr" ? "QR pairing running…" : "Link with QR"}
          </Button>
          <form
            className="whatsapp-code-form"
            onSubmit={(event) => {
              event.preventDefault();
              run("/api/whatsapp/pair/code", { phone: phone.trim() });
            }}
          >
            <input
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
              placeholder="Phone in international form"
              maxLength={40}
              disabled={demo || Boolean(pairing)}
              aria-label="WhatsApp phone number"
            />
            <Button type="submit" variant="ghost" disabled={demo || action.busy || !phone.trim() || Boolean(pairing)}>
              Use a code
            </Button>
          </form>
          {status?.hasSession && !status?.connected && (
            <Button variant="ghost" onClick={() => run("/api/whatsapp/reconnect")} disabled={demo || action.busy}>
              Reconnect
            </Button>
          )}
          {status?.connected && (
            <Button
              variant="danger"
              onClick={() => {
                if (window.confirm("Unlink this WhatsApp device? The saved session is archived."))
                  run("/api/whatsapp/logout");
              }}
              disabled={demo || action.busy}
            >
              Unlink device
            </Button>
          )}
        </div>
      )}
      {pairingMode === "code" && pairing?.code && (
        <div className="whatsapp-pair-notice">
          <strong>Pairing code</strong>
          <code className="pairing-code">{pairing.code}</code>
          <small>WhatsApp → Settings → Linked devices → Link with phone number.</small>
        </div>
      )}
      {pairingMode === "qr" && (
        <div className="whatsapp-qr">
          {qrFailed ? (
            <p className="muted-copy">Waiting for the first QR image. WhatsApp rotates it every 20 seconds.</p>
          ) : (
            <img
              src={`/api/whatsapp/qr.png?t=${qrTick}`}
              alt="WhatsApp pairing QR code"
              width={260}
              height={260}
              onError={() => setQrFailed(true)}
            />
          )}
          <small>
            Scan with WhatsApp → Settings → Linked devices → Link a device.{polling ? " This screen refreshes the code." : ""}
          </small>
        </div>
      )}
      {message && <p className="muted-copy whatsapp-pair-message">{message}</p>}
      <ErrorText>{action.error}</ErrorText>
      {!demo && wa.error && <ErrorText>{wa.error}</ErrorText>}
    </Card>
  );
}

function credentialsNote(status) {
  if (!status) return "Checking the linked device…";
  if (status.hasSession) return "A saved session exists but the socket is not connected. Try Reconnect, or link again if it was logged out.";
  return "No device is linked yet. Use a QR code, or a pairing code when the phone is not in hand.";
}

export function BotPage() {
  const demo = useDemo();
  const settings = useApiResource("/api/mellow/settings", { events: ["mellow_settings"] });
  const status = useApiResource("/api/status", { events: ["status"] });
  const save = useSaveAction();
  const [form, setForm] = useState(null);
  const [newGroup, setNewGroup] = useState("");
  const [newSudo, setNewSudo] = useState("");
  const current = settings.data?.settings;
  useEffect(() => {
    if (current)
      setForm({
        sudoUsers: [...current.sudoUsers],
        groupPermissions: current.groupPermissions.map((item) => ({ ...item, commands: [...item.commands] })),
        features: { ...current.features },
      });
  }, [settings.data]);
  const commandNames = useMemo(
    () => current?.commands?.filter((command) => !command.ownerOnly) || [],
    [current?.commands],
  );
  const setFeature = (key, value) =>
    setForm((valueNow) => ({ ...valueNow, features: { ...valueNow.features, [key]: value } }));
  const saveSettings = async (event) => {
    event.preventDefault();
    if (await save.run("/api/mellow/settings", { method: "PUT", body: JSON.stringify(form) })) settings.reload();
  };
  const addSudo = () => {
    const value = newSudo.trim();
    if (value && form && !form.sudoUsers.includes(value)) setForm({ ...form, sudoUsers: [...form.sudoUsers, value] });
    setNewSudo("");
  };
  const addGroup = () => {
    const jid = newGroup.trim();
    if (jid && form && !form.groupPermissions.some((group) => group.jid === jid))
      setForm({ ...form, groupPermissions: [...form.groupPermissions, { jid, commands: [] }] });
    setNewGroup("");
  };
  const updateGroupCommand = (jid, command, checked) =>
    setForm((value) => ({
      ...value,
      groupPermissions: value.groupPermissions.map((group) =>
        group.jid !== jid
          ? group
          : {
              ...group,
              commands: checked
                ? [...new Set([...group.commands, command])]
                : group.commands.filter((item) => item !== command),
            },
      ),
    }));
  return (
    <div className="page-content">
      <Header
        eyebrow="Bot settings"
        title="The controls stay with you"
        description="Owner access, per-group commands, connection health, and the automatic features you choose to keep on."
      />
      <DataNotice
        demo={demo}
        loading={settings.loading || status.loading}
        error={settings.error || status.error}
        onRetry={() => {
          settings.reload();
          status.reload();
        }}
      />
      <div className="bot-grid connected-bot-grid">
        <Card>
          <div className="section-heading">
            <div>
              <div className="eyebrow">Transports</div>
              <h3>Connection status</h3>
            </div>
            <Badge tone="accent">Local session</Badge>
          </div>
          <div className="connection-list">
            <Connection
              name="WhatsApp"
              description="Owner self-chat transport"
              connected={status.data?.transports?.whatsapp}
              brand="W"
            />
            <Connection
              name="Telegram"
              description="Owner-only fallback"
              connected={status.data?.transports?.telegram}
              brand="T"
            />
          </div>
          <div className="setting-line">
            <span>Provider key</span>
            <Badge tone={status.data?.providerKeySet ? "green" : "neutral"}>
              {status.data ? (status.data.providerKeySet ? "Configured" : "Not configured") : "—"}
            </Badge>
          </div>
        </Card>
        <WhatsAppLinkCard demo={demo} />
        <Card className="feature-card">
          <div className="eyebrow">Automatic features</div>
          <h3>Owner-controlled defaults</h3>
          <p className="muted-copy">
            Turn off behavior you do not want. Always-online presence may take effect on the next WhatsApp reconnect;
            active presence and read receipts apply to the next message she handles.
          </p>
          {form && (
            <div className="feature-list">
              <FeatureToggle
                label="Automatic status actions"
                description="Existing status view/like/download behavior."
                checked={form.features.autoStatus}
                onChange={(value) => setFeature("autoStatus", value)}
              />
              <FeatureToggle
                label="Command reactions"
                description="React to commands with the configured emoji."
                checked={form.features.reactions}
                onChange={(value) => setFeature("reactions", value)}
              />
              <FeatureToggle
                label="Always online"
                description="Keep the WhatsApp presence marked available."
                checked={form.features.alwaysOnline}
                onChange={(value) => setFeature("alwaysOnline", value)}
              />
              <FeatureToggle
                label="Active presence"
                description="Appear online while she is answering, then away again after a quiet spell."
                checked={form.features.activePresence}
                onChange={(value) => setFeature("activePresence", value)}
              />
              <FeatureToggle
                label="Read receipts"
                description="Mark messages as read (blue ticks) once she has seen them."
                checked={form.features.readReceipts}
                onChange={(value) => setFeature("readReceipts", value)}
              />
            </div>
          )}
        </Card>
        <Card className="settings-wide">
          <div className="eyebrow">Sudo access</div>
          <h3>Owner-approved sudo users</h3>
          <p className="muted-copy">
            Use a WhatsApp phone JID or LID. Only add people you trust with owner-level commands.
          </p>
          {form && (
            <>
              <div className="inline-create-form">
                <input
                  value={newSudo}
                  onChange={(event) => setNewSudo(event.target.value)}
                  placeholder="12345678901@s.whatsapp.net"
                  maxLength={100}
                  disabled={demo}
                />
                <Button type="button" variant="soft" onClick={addSudo} disabled={demo || !newSudo.trim()}>
                  Add user
                </Button>
              </div>
              <ItemList
                items={form.sudoUsers}
                empty="No sudo users configured."
                render={(user) => (
                  <div className="data-row" key={user}>
                    <strong>{user}</strong>
                    <Button
                      variant="ghost"
                      onClick={() => setForm({ ...form, sudoUsers: form.sudoUsers.filter((item) => item !== user) })}
                      disabled={demo}
                    >
                      Remove
                    </Button>
                  </div>
                )}
              />
            </>
          )}
        </Card>
        <Card className="settings-wide">
          <div className="eyebrow">Group commands</div>
          <h3>Per-group command access</h3>
          <p className="muted-copy">
            A group only receives the commands selected below. Owner-only commands cannot be enabled here.
          </p>
          {form && (
            <>
              <div className="inline-create-form">
                <input
                  value={newGroup}
                  onChange={(event) => setNewGroup(event.target.value)}
                  placeholder="120363…-123456@g.us"
                  maxLength={100}
                  disabled={demo}
                />
                <Button type="button" variant="soft" onClick={addGroup} disabled={demo || !newGroup.trim()}>
                  Add group
                </Button>
              </div>
              <div className="group-permissions-list">
                {form.groupPermissions.length ? (
                  form.groupPermissions.map((group) => (
                    <div className="group-permission" key={group.jid}>
                      <div className="group-permission-head">
                        <strong>{group.jid}</strong>
                        <Button
                          type="button"
                          variant="ghost"
                          onClick={() =>
                            setForm({
                              ...form,
                              groupPermissions: form.groupPermissions.filter((item) => item.jid !== group.jid),
                            })
                          }
                          disabled={demo}
                        >
                          Remove group
                        </Button>
                      </div>
                      <div className="command-checks">
                        {commandNames.map((command) => (
                          <label key={command.name}>
                            <input
                              type="checkbox"
                              checked={group.commands.includes(command.name.toLowerCase())}
                              onChange={(event) =>
                                updateGroupCommand(group.jid, command.name.toLowerCase(), event.target.checked)
                              }
                              disabled={demo}
                            />
                            {command.name}
                          </label>
                        ))}
                      </div>
                      {!commandNames.length && <small>No group-safe commands are registered.</small>}
                    </div>
                  ))
                ) : (
                  <div className="list-empty">No group commands are enabled.</div>
                )}
              </div>
            </>
          )}
        </Card>
        <Card className="settings-save-card">
          <div>
            <div className="eyebrow">Save changes</div>
            <p className="muted-copy">Settings apply to this Mellow instance and are stored locally.</p>
            <ErrorText>{save.error}</ErrorText>
          </div>
          <Button onClick={saveSettings} disabled={demo || save.busy || !form}>
            {save.busy ? "Saving…" : "Save settings"}
            <Icon name="arrow" size={15} />
          </Button>
        </Card>
      </div>
    </div>
  );
}

function Connection({ name, description, connected, brand }) {
  return (
    <div className="connection-item">
      <span className={`transport-brand ${brand === "W" ? "whatsapp-brand" : "telegram-brand"}`}>{brand}</span>
      <div>
        <strong>{name}</strong>
        <small>{description}</small>
      </div>
      <Badge tone={connected ? "green" : "neutral"}>
        {connected === undefined ? "—" : connected ? "Connected" : "Disconnected"}
      </Badge>
    </div>
  );
}

function FeatureToggle({ label, description, checked, onChange }) {
  return (
    <label className="feature-toggle">
      <span>
        <strong>{label}</strong>
        <small>{description}</small>
      </span>
      <input type="checkbox" checked={Boolean(checked)} onChange={(event) => onChange(event.target.checked)} />
    </label>
  );
}
export function BettingPage() {
  const demo = useDemo();
  const card = useApiResource("/api/betting/card", { events: ["bet"] });
  const bets = useApiResource("/api/bets", { events: ["bet"] });
  const refresh = useSaveAction();
  const logSave = useSaveAction();
  const settleSave = useSaveAction();
  const [selection, setSelection] = useState("");
  const [odds, setOdds] = useState("");
  const [units, setUnits] = useState("1");
  const [stake, setStake] = useState("");
  const [match, setMatch] = useState("");
  const [notice, setNotice] = useState("");
  const data = card.data?.card;
  const stats = bets.data?.stats || { open: 0, won: 0, lost: 0, profitUnits: 0, stakedUnits: 0, roiPercent: 0, profitNaira: 0 };

  const refreshCard = async () => {
    setNotice("");
    const result = await refresh.run("/api/betting/card", { method: "POST" });
    if (result) card.reload();
    else setNotice("The card could not be built. Check the football key and today's request budget.");
  };
  const logBet = async (event) => {
    event.preventDefault();
    const price = Number(odds);
    if (!(price > 1)) {
      setNotice("The price has to be above 1.00.");
      return;
    }
    const body = { selection: selection.trim(), odds: price, source: "manual" };
    const size = Number(units);
    if (Number.isFinite(size) && size > 0) body.units = size;
    const amount = Number(stake);
    if (Number.isFinite(amount) && amount > 0) body.stakeNaira = amount;
    if (match.trim()) body.notes = match.trim();
    const result = await logSave.run("/api/bets", { method: "POST", body: JSON.stringify(body) });
    if (result) {
      setSelection("");
      setOdds("");
      setUnits("1");
      setStake("");
      setMatch("");
      setNotice("");
      bets.reload();
    }
  };
  const settle = async (item, status) => {
    if (await settleSave.run(`/api/bets/${item.id}`, { method: "PATCH", body: JSON.stringify({ status }) })) bets.reload();
  };
  return (
    <div className="page-content">
      <Header
        eyebrow="Betting"
        title="The card, priced rather than guessed"
        description="A scoreline model built from both teams' seasons, compared against the prices on offer. Nothing here places a bet."
      />
      <DataNotice demo={demo} loading={card.loading} error={card.error} onRetry={card.reload} />
      <Card className="metrics-grid">
        <div className="metric-card">
          <div className="metric-value">{data?.best ? `${Math.round(data.best.edge * 100)}%` : "—"}</div>
          <div className="metric-label">Best edge</div>
          <div className="metric-footnote">
            {data?.best ? `${data.best.price.toFixed(2)} on ${data.best.selection}` : "no card yet"}
          </div>
        </div>
        <div className="metric-card">
          <div className="metric-value">{data?.fixtures?.length ?? "—"}</div>
          <div className="metric-label">Games priced</div>
          <div className="metric-footnote">
            {card.data?.callsToday ?? 0}/{card.data?.dailyCap ?? 0} requests today
          </div>
        </div>
        <div className="metric-card">
          <div className="metric-value">{stats.open}</div>
          <div className="metric-label">Open bets</div>
          <div className="metric-footnote">
            {stats.won}W · {stats.lost}L
          </div>
        </div>
        <div className="metric-card">
          <div className="metric-value">
            {stats.profitUnits >= 0 ? `+${stats.profitUnits}` : stats.profitUnits}u
          </div>
          <div className="metric-label">Profit</div>
          <div className="metric-footnote">
            {stats.stakedUnits ? `${stats.roiPercent}% ROI` : "nothing settled"}
            {stats.profitNaira ? ` · ₦${Math.round(stats.profitNaira)}` : ""}
          </div>
        </div>
      </Card>
      <Card className="life-panel">
        <div className="section-heading">
          <div>
            <div className="eyebrow">{data?.dateLabel || "Today"}</div>
            <h3>The card</h3>
          </div>
          <div className="inline-edit-actions">
            {card.data?.key ? <Badge tone="green">Football key set</Badge> : <Badge tone="muted">No football key</Badge>}
            <Button variant="soft" onClick={refreshCard} disabled={demo || refresh.busy || !card.data?.key}>
              {refresh.busy ? "Building…" : "Rebuild"}
            </Button>
          </div>
        </div>
        <DataNotice loading={refresh.busy} error={notice || refresh.error} />
        {!data ? (
          <div className="list-empty">
            {card.data?.key
              ? "No card for today yet. It is built at 08:00, or press Rebuild."
              : "Add RAPIDAPI_KEY to the host and the football tools appear."}
          </div>
        ) : !data.fixtures?.length ? (
          <div className="list-empty">{data.message || "No fixtures listed for today."}</div>
        ) : (
          <>
            {data.best && (
              <div className="data-row">
                <div>
                  <strong>
                    {data.best.selection} @ {data.best.price.toFixed(2)}
                  </strong>
                  <small>
                    {Math.round(data.best.probability * 100)}% model · fair {data.best.fairPrice.toFixed(2)} · +
                    {Math.round(data.best.edge * 100)}% edge
                    {data.best.bookmaker ? ` · ${data.best.bookmaker}` : ""}
                  </small>
                </div>
                <Badge tone="green">Best</Badge>
              </div>
            )}
            <ItemList
              items={data.fixtures}
              empty=""
              render={(item) => (
                <div className="data-row" key={item.id}>
                  <div>
                    <strong>
                      {item.home} v {item.away}
                    </strong>
                    <small>
                      {item.league} · {item.homeXg}–{item.awayXg} xG
                      {item.best ? ` · ${item.best.selection} @ ${item.best.price.toFixed(2)}` : " · no edge worth taking"}
                    </small>
                  </div>
                  <span className="count-pill">
                    {new Date(item.kickoff).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                  </span>
                </div>
              )}
            />
            {data.slip && (
              <div className="live-notice">
                {data.slip.legs.length}-leg slip at {data.slip.odds.toFixed(2)} —{" "}
                {data.slip.legs.map((leg) => leg.selection).join(" + ")}. {data.slip.units}u.
              </div>
            )}
          </>
        )}
      </Card>
      <Card className="life-panel">
        <div className="section-heading">
          <div>
            <div className="eyebrow">Your ledger</div>
            <h3>Bets you placed</h3>
          </div>
          <span className="count-pill">{stats.total ?? bets.data?.items?.length ?? 0}</span>
        </div>
        <DataNotice demo={demo} loading={bets.loading} error={bets.error} onRetry={bets.reload} />
        <SubmitForm label="Log bet" busy={logSave.busy} onSubmit={logBet}>
          <input
            value={selection}
            onChange={(event) => setSelection(event.target.value)}
            placeholder="What you backed"
            maxLength={200}
            required
            disabled={demo}
          />
          <input
            value={odds}
            onChange={(event) => setOdds(event.target.value)}
            placeholder="Odds"
            inputMode="decimal"
            required
            disabled={demo}
          />
          <input
            value={units}
            onChange={(event) => setUnits(event.target.value)}
            placeholder="Units"
            inputMode="decimal"
            disabled={demo}
            aria-label="Stake in units"
          />
          <input
            value={stake}
            onChange={(event) => setStake(event.target.value)}
            placeholder="₦ (optional)"
            inputMode="decimal"
            disabled={demo}
            aria-label="Stake in naira"
          />
          <input
            value={match}
            onChange={(event) => setMatch(event.target.value)}
            placeholder="Match (optional)"
            maxLength={120}
            disabled={demo}
          />
        </SubmitForm>
        <ErrorText>{logSave.error}</ErrorText>
        <ItemList
          items={bets.data?.items || []}
          empty="Nothing logged yet."
          render={(item) => (
            <div className="data-row" key={item.id}>
              <div>
                <strong>
                  #{item.id} {item.selection} @ {Number(item.odds).toFixed(2)}
                </strong>
                <small>
                  {item.units}u{item.stake_naira ? ` · ₦${Math.round(item.stake_naira)}` : ""} · {item.status}
                  {item.home ? ` · ${item.home} v ${item.away}` : ""}
                </small>
              </div>
              {item.status === "open" && (
                <div className="inline-edit-actions">
                  <Button variant="ghost" onClick={() => settle(item, "won")} disabled={demo || settleSave.busy}>
                    Won
                  </Button>
                  <Button variant="ghost" onClick={() => settle(item, "lost")} disabled={demo || settleSave.busy}>
                    Lost
                  </Button>
                  <Button variant="ghost" onClick={() => settle(item, "void")} disabled={demo || settleSave.busy}>
                    Void
                  </Button>
                </div>
              )}
            </div>
          )}
        />
      </Card>
    </div>
  );
}
