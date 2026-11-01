export const EMOTION_LABELS = Object.freeze(["neutral", "happy", "sad", "angry", "surprised", "thinking"]);

export function normalizeEmotion(value) {
  const label = EMOTION_LABELS.includes(value?.label) ? value.label : "neutral";
  const intensity = Number(value?.intensity);
  return { label, intensity: Number.isFinite(intensity) ? Math.max(0, Math.min(1, intensity)) : 0.2 };
}

export function emitEmotion({
  db,
  events,
  text,
  audioUrl = null,
  emotion,
  visemes = null,
  now = Date.now(),
  recordMood = true,
} = {}) {
  const normalized = normalizeEmotion(emotion);
  const timestamp = Number(now);
  if (recordMood && db) {
    db.prepare("INSERT INTO mood_log(label, intensity, source, ts) VALUES (?, ?, 'reply', ?)").run(
      normalized.label,
      normalized.intensity,
      timestamp,
    );
  }
  const event = {
    type: "emotion",
    ts: timestamp,
    text: String(text || "").slice(0, 8000),
    audio_url: typeof audioUrl === "string" ? audioUrl : null,
    emotion: normalized,
    visemes: Array.isArray(visemes) ? visemes : null,
  };
  events?.emit("event", event);
  return event;
}
