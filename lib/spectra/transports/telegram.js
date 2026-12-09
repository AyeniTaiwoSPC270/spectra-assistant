import { readFile } from "node:fs/promises";

const MAX_MESSAGE_LENGTH = 4096;
// getUpdates holds the connection open for this many seconds. The abort must outlast it.
const LONG_POLL_SECONDS = 25;
const TEXT_OPTIONS = new Set(["message_thread_id", "disable_notification", "protect_content", "reply_parameters"]);
const FILE_OPTIONS = new Set([
  "caption",
  "disable_notification",
  "protect_content",
  "reply_parameters",
  "message_thread_id",
  "title",
  "performer",
  "duration",
]);

function splitText(text) {
  const chunks = [];
  let remaining = String(text);
  while (remaining.length > MAX_MESSAGE_LENGTH) {
    let splitAt = remaining.lastIndexOf("\n", MAX_MESSAGE_LENGTH);
    if (splitAt < MAX_MESSAGE_LENGTH / 2) splitAt = remaining.lastIndexOf(" ", MAX_MESSAGE_LENGTH);
    if (splitAt < MAX_MESSAGE_LENGTH / 2) splitAt = MAX_MESSAGE_LENGTH;
    const lastCodeUnit = remaining.charCodeAt(splitAt - 1);
    if (lastCodeUnit >= 0xd800 && lastCodeUnit <= 0xdbff) splitAt -= 1;
    chunks.push(remaining.slice(0, splitAt));
    remaining = remaining.slice(splitAt).trimStart();
  }
  if (remaining) chunks.push(remaining);
  return chunks;
}

function filterAllowed(options, allowed) {
  return Object.fromEntries(Object.entries(options || {}).filter(([key, value]) => allowed.has(key) && value != null));
}

async function asBuffer(file) {
  if (Buffer.isBuffer(file)) return file;
  if (file instanceof Uint8Array) return Buffer.from(file);
  if (typeof file === "string") return readFile(file);
  if (file?.buffer && Buffer.isBuffer(file.buffer)) return file.buffer;
  throw new TypeError("Telegram document/audio must be a file path or Buffer");
}

export function createTelegramTransport({
  token = process.env.TELEGRAM_BOT_TOKEN,
  ownerId = process.env.TELEGRAM_OWNER_ID,
  db = null,
  fetchImpl = fetch,
  apiBase = "https://api.telegram.org",
  onError = () => {},
  onStatus = () => {},
  // Only lowered in tests, so a storm of failures can be replayed in seconds.
  initialBackoffMs = 1000,
  // A poll cycle is at most the long-poll hold plus its abort margin, then a backoff of
  // up to a minute. Silence for longer than this means the loop is stuck, not waiting.
  stallMs = 150_000,
}) {
  let running = false;
  let connected = false;
  let loopPromise = null;
  const activeApiControllers = new Set();
  let cancelPollWait = null;
  // Each loop carries the generation it started in. A loop that was replaced by the
  // watchdog sees the number move on and leaves instead of polling alongside its heir.
  let generation = 0;
  let lastCycleAt = 0;
  let watchdog = null;
  let ownerIdRevealed = false;
  let lastOffset = 0;
  const ownerHandlers = new Set();
  const apiRoot = apiBase.replace(/\/+$/, "");
  const ownerIdText = ownerId === undefined || ownerId === null ? "" : String(ownerId).trim();
  const botToken = typeof token === "string" ? token.trim() : "";
  if (ownerIdText && !/^\d+$/.test(ownerIdText))
    throw new TypeError("TELEGRAM_OWNER_ID must be a numeric private user ID");
  const revealKey = "telegram:owner_id_revealed";
  const offsetKey = "telegram:update_offset";

  // The reporters write to the database and the log. If one throws inside the catch of
  // the poll loop, the loop ends and nothing says so; reporting is best-effort.
  function report(detail) {
    try {
      onError(detail);
    } catch {
      // Nothing more can be done with a reporter that is itself failing.
    }
  }
  function reportStatus(value) {
    try {
      onStatus(value);
    } catch {
      // Same reason as report().
    }
  }

  function getState(key) {
    if (!db) return null;
    const row = db.prepare("SELECT value FROM state WHERE key = ?").get(key);
    return row?.value ?? null;
  }

  function setState(key, value) {
    if (db) db.prepare("INSERT OR REPLACE INTO state(key, value) VALUES (?, ?)").run(key, String(value));
  }

  async function api(method, payload = {}, { multipart = false, timeoutMs = 35_000 } = {}) {
    if (!botToken) throw new Error("Telegram bot token is not configured");
    const url = `${apiRoot}/bot${botToken}/${method}`;
    const controller = new AbortController();
    activeApiControllers.add(controller);
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(url, {
        method: "POST",
        headers: multipart ? undefined : { "content-type": "application/json" },
        body: multipart ? payload : JSON.stringify(payload),
        signal: controller.signal,
      });
      let result;
      try {
        result = await response.json();
      } catch {
        throw new Error("Telegram returned an invalid API response");
      }
      if (!response.ok || result?.ok !== true) {
        const error = new Error(`Telegram API request failed (${response.status})`);
        error.status = response.status;
        error.retryAfter = Number(result?.parameters?.retry_after) || 0;
        throw error;
      }
      return result.result;
    } catch (error) {
      // An abort is a timeout, not a malformed Telegram answer. Naming it here is the
      // difference between "the poll failed" and "getUpdates was still holding when we
      // cut the connection", which is what the audit row used to hide.
      if (controller.signal.aborted) {
        const timeout = new Error(
          `Telegram ${method} timed out after ${Math.round(timeoutMs / 1000)}s`,
        );
        timeout.code = "TELEGRAM_TIMEOUT";
        timeout.cause = error;
        throw timeout;
      }
      throw error;
    } finally {
      clearTimeout(timer);
      activeApiControllers.delete(controller);
    }
  }

  async function sendText(to, text, options = {}) {
    const chunks = splitText(text);
    let lastResult = null;
    for (let index = 0; index < chunks.length; index += 1) {
      lastResult = await api("sendMessage", {
        chat_id: to,
        text: chunks[index],
        ...(index === 0 ? filterAllowed(options, TEXT_OPTIONS) : {}),
      });
    }
    return lastResult;
  }

  async function sendFile(method, field, to, file, options = {}) {
    const bytes = await asBuffer(file);
    const form = new FormData();
    form.append("chat_id", String(to));
    for (const [key, value] of Object.entries(filterAllowed(options, FILE_OPTIONS))) {
      form.append(key, typeof value === "object" ? JSON.stringify(value) : String(value));
    }
    const blob = new Blob([bytes], { type: options.mimetype || "application/octet-stream" });
    form.append(field, blob, options.fileName || (field === "audio" ? "audio.mp3" : "document.bin"));
    return api(method, form, { multipart: true });
  }

  /** Send a photo by public URL. Telegram fetches the image itself; it may refuse hotlinked URLs. */
  async function sendPhoto(to, photoUrl, options = {}) {
    const url = String(photoUrl || "");
    if (!/^https?:\/\//i.test(url)) throw new TypeError("Telegram sendPhoto needs an http or https URL");
    const caption = typeof options.caption === "string" ? options.caption.slice(0, 1024) : undefined;
    return api("sendPhoto", {
      chat_id: String(to),
      photo: url,
      ...(caption ? { caption } : {}),
      ...(options.disable_notification ? { disable_notification: true } : {}),
    });
  }

  /** Send a picture held in memory; sendPhoto above only takes a public URL. */
  async function sendImage(to, file, options = {}) {
    return sendFile("sendPhoto", "photo", to, file, { mimetype: "image/png", fileName: "image.png", ...options });
  }

  /**
   * The reaction she puts on a message of his. An empty emoji takes it back, which is
   * how Telegram reads an empty reaction list.
   */
  async function react(message, emoji) {
    const chatId = message?.chat?.id;
    const messageId = message?.message_id;
    if (chatId === undefined || messageId === undefined) throw new Error("Telegram has no message to react to");
    const value = String(emoji || "").trim();
    return api("setMessageReaction", {
      chat_id: String(chatId),
      message_id: Number(messageId),
      reaction: value ? [{ type: "emoji", emoji: value }] : [],
    });
  }

  /** Fetch the bytes of a file the owner sent, so it can be transcribed. */
  async function downloadFile(fileId, { maxBytes = 24 * 1024 * 1024 } = {}) {
    if (!fileId) throw new TypeError("Telegram downloadFile needs a file id");
    const info = await api("getFile", { file_id: String(fileId) });
    if (!info?.file_path) throw new Error("Telegram did not return a file path");
    const url = `${apiRoot}/file/bot${botToken}/${info.file_path}`;
    const controller = new AbortController();
    activeApiControllers.add(controller);
    const timer = setTimeout(() => controller.abort(), 60_000);
    try {
      const response = await fetchImpl(url, { signal: controller.signal });
      if (!response.ok) throw new Error(`Telegram file download failed (${response.status})`);
      const buffer = Buffer.from(await response.arrayBuffer());
      if (buffer.length > maxBytes) throw new Error("Telegram file is too large");
      return { buffer, path: info.file_path, size: buffer.length };
    } finally {
      activeApiControllers.delete(controller);
      clearTimeout(timer);
    }
  }

  async function sendTyping(to) {
    return api("sendChatAction", { chat_id: to, action: "typing" });
  }

  async function withTyping(to, operation) {
    let active = true;
    let releasePulse;
    let releaseDelay;
    let pulseTimer;
    const stopped = new Promise((resolve) => {
      releasePulse = resolve;
    });
    const pulse = async () => {
      while (active) {
        try {
          await sendTyping(to);
        } catch {
          // Typing indication is best-effort and must not block the text response.
        }
        if (active) {
          const delay = new Promise((resolve) => {
            releaseDelay = resolve;
            pulseTimer = setTimeout(resolve, 4000);
          });
          await Promise.race([delay, stopped]);
          releaseDelay = null;
          pulseTimer = null;
        }
      }
    };
    const typing = pulse();
    try {
      return await operation();
    } finally {
      active = false;
      if (pulseTimer) clearTimeout(pulseTimer);
      releaseDelay?.();
      releasePulse();
      await typing;
    }
  }

  async function handleUpdate(update) {
    const message = update?.message;
    const senderId = message?.from?.id;
    const chatId = message?.chat?.id;
    if (senderId === undefined || chatId === undefined || message.chat?.type !== "private") return;

    if (!ownerIdText) {
      if (!ownerIdRevealed && !getState(revealKey)) {
        await sendText(
          chatId,
          `Your Telegram numeric ID is ${senderId}. Set TELEGRAM_OWNER_ID to this value in the server environment.`,
        );
        ownerIdRevealed = true;
        setState(revealKey, "true");
      }
      return;
    }

    if (String(senderId) !== ownerIdText || String(chatId) !== ownerIdText) return;
    const text =
      typeof message.text === "string"
        ? message.text.trim()
        : typeof message.caption === "string"
          ? message.caption.trim()
          : "";
    // Voice notes carry no text; the owner layer transcribes them and decides what to
    // answer. A photo or a document carries none either, and it used to be dropped here
    // without a word, so the owner layer never learned it had arrived.
    const spoken = message.voice || message.audio || message.video_note;
    const carriesAttachment = Boolean(message.document) || (Array.isArray(message.photo) && message.photo.length > 0);
    if (!text && !spoken && !carriesAttachment) return;
    for (const handler of ownerHandlers) await handler(message, text);
  }

  async function pollOnce({ detach = false } = {}) {
    const savedOffset = Number(getState(offsetKey)) || 0;
    if (savedOffset > lastOffset) lastOffset = savedOffset;
    const updates = await api(
      "getUpdates",
      {
        offset: lastOffset || undefined,
        timeout: LONG_POLL_SECONDS,
        limit: 100,
        allowed_updates: ["message"],
      },
      // Telegram holds the request open for the whole long-poll window, so the abort
      // must sit beyond it. At 35s against a 25s hold, a slow cycle was cut off and
      // recorded as a poll failure with no cause.
      { timeoutMs: (LONG_POLL_SECONDS + 20) * 1000 },
    );
    if (!connected) reportStatus(true);
    connected = true;
    for (const update of updates || []) {
      if (detach) {
        // The loop must keep reading while a turn runs: a turn can take minutes or hang,
        // and a "stop" sent meanwhile has to be read to be obeyed. The offset moves on
        // now, so a turn that never ends cannot make the same message come back.
        lastOffset = Math.max(lastOffset, Number(update.update_id) + 1);
        setState(offsetKey, String(lastOffset));
        handleUpdate(update).catch(() => report({ code: "TELEGRAM_UPDATE_FAILED" }));
        continue;
      }
      try {
        await handleUpdate(update);
      } catch {
        report({ code: "TELEGRAM_UPDATE_FAILED" });
      } finally {
        lastOffset = Math.max(lastOffset, Number(update.update_id) + 1);
        setState(offsetKey, String(lastOffset));
      }
    }
    return (updates || []).length;
  }

  function waitForPoll(ms) {
    return new Promise((resolve) => {
      const finish = () => {
        clearTimeout(timer);
        if (cancelPollWait === finish) cancelPollWait = null;
        resolve();
      };
      const timer = setTimeout(finish, ms);
      cancelPollWait = finish;
    });
  }

  async function pollLoop(myGeneration) {
    let backoff = initialBackoffMs;
    let failures = 0;
    let lastFailure = "";
    while (running && myGeneration === generation) {
      lastCycleAt = Date.now();
      try {
        await pollOnce({ detach: true });
        if (myGeneration !== generation) return;
        // Recovery is news too: a day of identical failures with no closing line left
        // the operator unable to tell a flapping link from a dead one.
        if (failures) report({ code: "TELEGRAM_POLL_RECOVERED", failures });
        failures = 0;
        lastFailure = "";
        backoff = initialBackoffMs;
      } catch (error) {
        if (!running || myGeneration !== generation) return;
        if (connected) reportStatus(false);
        connected = false;
        failures += 1;
        const failure = `${error.status || ""}:${error.code || ""}`;
        // One outage wrote 161 identical rows in a day, burying everything else. The
        // first failure and a change of cause are reported at once; the same cause is
        // repeated every tenth attempt so a storm is still visible. The wait between
        // attempts still doubles up to a minute.
        if (failures === 1 || failure !== lastFailure || failures % 10 === 0)
          report({
            code: "TELEGRAM_POLL_FAILED",
            status: error.status || null,
            reason: error.code || null,
            message: String(error.message || error).slice(0, 300),
            failures,
          });
        lastFailure = failure;
        const delay = error.retryAfter ? error.retryAfter * 1000 : backoff;
        await waitForPoll(delay);
        backoff = Math.min(backoff * 2, 60_000);
      }
    }
  }

  return {
    name: "telegram",
    start() {
      if (!botToken || running) return;
      running = true;
      generation += 1;
      loopPromise = pollLoop(generation);
      // A loop can stop without throwing: a request that ignores its abort signal, or a
      // wait that is never released. That used to read as a quiet bot for a whole day.
      const interval = Math.max(10, Math.min(30_000, Math.floor(stallMs / 4)));
      watchdog = setInterval(() => {
        if (!running || Date.now() - lastCycleAt < stallMs) return;
        report({ code: "TELEGRAM_POLL_STALLED", message: "Telegram polling stalled; restarting it.", stalledMs: Date.now() - lastCycleAt });
        for (const controller of activeApiControllers) controller.abort();
        cancelPollWait?.();
        connected = false;
        generation += 1;
        lastCycleAt = Date.now();
        loopPromise = pollLoop(generation);
      }, interval);
      watchdog.unref?.();
    },
    async stop() {
      running = false;
      clearInterval(watchdog);
      watchdog = null;
      generation += 1;
      if (connected) reportStatus(false);
      connected = false;
      for (const controller of activeApiControllers) controller.abort();
      cancelPollWait?.();
      // A replaced loop may never come back; waiting on it would hang shutdown too.
      if (loopPromise) await Promise.race([loopPromise, new Promise((r) => setTimeout(r, 2000).unref?.())]);
      loopPromise = null;
    },
    isConnected: () => connected,
    onOwnerMessage(handler) {
      if (typeof handler !== "function") throw new TypeError("Owner message handler must be a function");
      ownerHandlers.add(handler);
      return () => ownerHandlers.delete(handler);
    },
    sendText,
    sendPhoto,
    sendImage,
    sendDocument(to, file, options) {
      return sendFile("sendDocument", "document", to, file, options);
    },
    sendAudio(to, file, options) {
      return sendFile("sendAudio", "audio", to, file, options);
    },
    sendVoice(to, file, options) {
      return sendFile("sendVoice", "voice", to, file, options);
    },
    react,
    downloadFile,
    sendTyping,
    withTyping,
    handleUpdate,
    pollOnce,
  };
}
