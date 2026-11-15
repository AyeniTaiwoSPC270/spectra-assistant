function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function createSendQueue({
  sendMessage,
  loopGuard,
  globalIntervalMs = 500,
  perChatIntervalMs = 1000,
  minRandomDelayMs = 100,
  maxRandomDelayMs = 400,
  maxPending = 100,
  maxRetries = 2,
  retryBaseMs = 500,
  now = Date.now,
  random = Math.random,
  wait = sleep,
} = {}) {
  if (typeof sendMessage !== "function") throw new TypeError("sendQueue requires a sendMessage function");

  let chain = Promise.resolve();
  let lastGlobalSend = 0;
  let pending = 0;
  const lastChatSend = new Map();

  function enqueue(to, content, options) {
    if (!to || typeof to !== "string") return Promise.reject(new TypeError("A destination chat is required"));
    if (pending >= maxPending) return Promise.reject(new Error("Spectra send queue is full"));
    pending += 1;

    const task = chain.then(async () => {
      const beforeWait = Number(now());
      const nextAllowed = Math.max(lastGlobalSend + globalIntervalMs, (lastChatSend.get(to) || 0) + perChatIntervalMs);
      if (nextAllowed > beforeWait) await wait(nextAllowed - beforeWait);

      const delayRange = Math.max(0, maxRandomDelayMs - minRandomDelayMs);
      const delay = minRandomDelayMs + Math.floor(random() * (delayRange + 1));
      if (delay > 0) await wait(delay);

      let response;
      for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
        try {
          response = await sendMessage(to, content, options);
          break;
        } catch (error) {
          if (attempt >= maxRetries) throw error;
          await wait(retryBaseMs * 2 ** attempt);
        }
      }
      const sentAt = Number(now());
      lastGlobalSend = sentAt;
      lastChatSend.set(to, sentAt);
      const messageId = response?.key?.id;
      if (messageId) loopGuard?.track(messageId);
      return response;
    });

    chain = task.catch(() => {});
    return task.finally(() => {
      pending -= 1;
    });
  }

  function sendText(to, text, options) {
    return enqueue(to, { text }, options);
  }

  function sendDocument(to, file, options = {}) {
    return enqueue(to, { document: file, ...options }, undefined);
  }

  function sendAudio(to, file, options = {}) {
    return enqueue(to, { audio: file, ...options }, undefined);
  }

  function sendImage(to, file, options = {}) {
    return enqueue(to, { image: file, ...options }, undefined);
  }

  return {
    enqueue,
    sendText,
    sendDocument,
    sendAudio,
    sendImage,
    get pending() {
      return pending;
    },
  };
}
