// Everything the model or a file says goes in with textContent, never innerHTML.
const token = new URLSearchParams(location.search).get("token") || "";
const $ = (id) => document.getElementById(id);
const api = (path, options = {}) =>
  fetch(path, { ...options, headers: { "x-spectra-token": token, ...(options.body ? { "content-type": "application/json" } : {}) } });
const post = (path, body) => api(path, { method: "POST", body: JSON.stringify(body ?? {}) });

const log = $("log");
let streaming = null;

function add(kind, text) {
  const el = document.createElement("div");
  el.className = `msg ${kind}`;
  el.textContent = text;
  log.appendChild(el);
  log.scrollTop = log.scrollHeight;
  return el;
}

function describe(event) {
  if (event.kind === "tool_call") {
    const target = event.args?.path ?? event.args?.command ?? event.args?.pattern ?? "";
    return `· ${event.tool}${target ? " " + target : ""}${event.verdict === "deny" ? "  (blocked)" : ""}`;
  }
  if (event.kind === "tool_result" && event.resultCode && event.resultCode !== "OK") return `  failed: ${event.resultCode}`;
  if (event.kind === "plan_review") return event.verdict === "approve" ? "· plan approved" : event.verdict === "edit" ? "· plan sent back" : "· plan cancelled";
  return null;
}

function button(label, onClick, primary) {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = label;
  if (primary) b.className = "primary";
  b.addEventListener("click", onClick);
  return b;
}

function showPrompt(prompt) {
  const box = $("prompt");
  box.replaceChildren();
  box.hidden = false;
  const title = document.createElement("h3");
  box.appendChild(title);
  const finish = (body) => { post(`/api/prompt/${prompt.id}`, body); };

  if (prompt.type === "approval") {
    title.textContent = "Allow this?";
    const meta = document.createElement("div");
    meta.className = "meta";
    meta.textContent = `${prompt.tool} ${prompt.args?.path ?? prompt.args?.command ?? ""}`;
    const row = document.createElement("div");
    row.className = "row";
    row.append(button("Allow", () => finish({ allow: "yes" }), true), button("Always this session", () => finish({ allow: "always" })), button("Deny", () => finish({ allow: "no" })));
    box.append(meta, row);
  } else if (prompt.type === "plan") {
    title.textContent = "Plan";
    const body = document.createElement("div");
    body.className = "msg";
    const p = prompt.plan;
    body.textContent = [p.summary, `Stack: ${p.stack}`, p.files.length ? `Files: ${p.files.join(", ")}` : "", p.commands.length ? `Commands: ${p.commands.join("; ")}` : "", `Done means: ${p.done}`].filter(Boolean).join("\n");
    const feedback = document.createElement("input");
    feedback.type = "text";
    feedback.placeholder = "What should change? (for Edit)";
    const row = document.createElement("div");
    row.className = "row";
    row.append(
      button("Approve", () => finish({ decision: "approve" }), true),
      button("Edit", () => finish({ decision: "edit", feedback: feedback.value })),
      button("Cancel", () => finish({ decision: "cancel" })),
    );
    box.append(body, feedback, row);
  } else if (prompt.type === "question") {
    title.textContent = "A few questions";
    const answers = prompt.questions.map((q) => ({ question: q.question, answer: "" }));
    prompt.questions.forEach((q, i) => {
      const label = document.createElement("div");
      label.textContent = q.question;
      const opts = document.createElement("div");
      opts.className = "opts";
      const other = document.createElement("input");
      other.type = "text";
      other.placeholder = "or type your own answer";
      other.addEventListener("input", () => { answers[i].answer = other.value; });
      q.options.forEach((o) => opts.appendChild(button(o.description ? `${o.label} — ${o.description}` : o.label, () => { answers[i].answer = o.label; other.value = o.label; })));
      box.append(label, opts, other);
    });
    box.appendChild(button("Send answers", () => finish({ answers: answers.map((a) => ({ ...a, answer: a.answer || "no preference" })) }), true));
  }
  $("input").disabled = true;
}

function hidePrompt() {
  $("prompt").hidden = true;
  $("input").disabled = false;
}

async function refreshSide() {
  const files = await (await api("/api/files")).json();
  const tree = $("tree");
  tree.replaceChildren();
  for (const file of files.files) {
    const li = document.createElement("li");
    li.textContent = file;
    li.addEventListener("click", async () => {
      const r = await api(`/api/file?path=${encodeURIComponent(file)}`);
      $("viewer").textContent = r.ok ? (await r.json()).text : "That file cannot be shown.";
    });
    tree.appendChild(li);
  }
  const diff = await (await api("/api/diff")).json();
  $("diffText").textContent = [diff.stat, diff.diff].filter(Boolean).join("\n\n") || "No changes yet (or this folder is not a git repository).";
}

function setRunning(on) {
  $("send").disabled = on;
  $("stop").hidden = !on;
}

// The preview is model-written code, so it is framed only at a local address and always in a sandboxed iframe.
const LOCAL_URL = /^http:\/\/127\.0\.0\.1:\d+$/;
let previewUrl = null;
let logsOpen = false;

async function refreshPreviewLog() {
  if (!logsOpen) return;
  const detail = await (await api("/api/preview")).json();
  const empty = detail.kind === "static" ? "no output: the built-in server for plain HTML pages prints nothing" : "no output yet";
  $("previewLog").textContent = detail.log.join("\n") || empty;
}

function renderPreview(preview) {
  const state = preview?.state ?? "idle";
  const url = preview?.url && LOCAL_URL.test(preview.url) ? preview.url : null;
  $("previewDot").className = `dot ${state}`;
  $("previewDot").title = state;
  $("previewUrl").textContent = url ?? "no preview running";
  const frame = $("previewFrame");
  if (state === "ready" && url) {
    if (previewUrl !== url) frame.src = url;
    previewUrl = url;
    frame.hidden = false;
    $("previewMsg").textContent = "Running: the page answers. That does not mean it is right.";
  } else {
    previewUrl = null;
    frame.removeAttribute("src");
    frame.hidden = true;
    $("previewMsg").textContent =
      state === "failed" ? `The preview failed: ${preview.reason || "unknown reason"}. Open Logs for the last output.`
      : state === "starting" ? "Starting the preview…"
      : state === "stopped" ? "The preview is stopped."
      : "Ask for a web app and the preview appears here once it is running. A running preview only means the page answers, not that it is right.";
    if (state === "failed") { logsOpen = true; $("previewLog").hidden = false; }
  }
  refreshPreviewLog();
}

$("previewReload").addEventListener("click", () => { if (previewUrl) $("previewFrame").src = previewUrl; });
$("previewOpen").addEventListener("click", () => { if (previewUrl) window.open(previewUrl, "_blank", "noopener"); });
$("previewStop").addEventListener("click", async () => { await post("/api/preview/stop"); });
$("previewLogs").addEventListener("click", () => {
  logsOpen = !logsOpen;
  $("previewLog").hidden = !logsOpen;
  refreshPreviewLog();
});

function listen() {
  const source = new EventSource(`/api/events?token=${encodeURIComponent(token)}`);
  source.onmessage = (message) => {
    const data = JSON.parse(message.data);
    if (data.type === "event") {
      if (data.event.kind === "preview") {
        const state = data.event.resultCode;
        renderPreview({ state, url: data.event.args?.url, reason: data.event.args?.reason });
        if (state === "ready") { showTab("preview"); add("note", `preview running at ${data.event.args?.url}`); }
        return;
      }
      const line = describe(data.event);
      if (line) add("tool", line);
    } else if (data.type === "text") {
      if (!streaming) streaming = add("assistant", "");
      streaming.textContent += data.delta;
      log.scrollTop = log.scrollHeight;
    } else if (data.type === "prompt") showPrompt(data.prompt);
    else if (data.type === "prompt_closed") hidePrompt();
    else if (data.type === "turn_start") setRunning(true);
    else if (data.type === "turn_done") {
      if (!streaming && data.result.text) add("assistant", data.result.text);
      streaming = null;
      const v = data.result.verifyState;
      add(`note ${v === "verified" ? "verified" : v === "unverified" ? "unverified" : ""}`, `${data.result.status}${v === "verified" ? " · verified" : v === "unverified" ? " · unverified: no passing check after the last change" : ""}`);
      setRunning(false);
      refreshSide();
    } else if (data.type === "mode") $("mode").value = data.mode;
  };
}

$("form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const text = $("input").value.trim();
  if (!text) return;
  add("user", text);
  $("input").value = "";
  const response = await post("/api/message", { text, yolo: $("yolo").checked });
  if (!response.ok) add("note", (await response.json()).error || "That did not start.");
});
$("input").addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); $("form").requestSubmit(); }
});
$("stop").addEventListener("click", () => post("/api/stop"));
$("mode").addEventListener("change", (event) => post("/api/mode", { mode: event.target.value }));
function showTab(name) {
  document.querySelectorAll("nav button").forEach((x) => x.classList.toggle("on", x.dataset.tab === name));
  for (const id of ["files", "diff", "preview"]) $(id).hidden = id !== name;
}
document.querySelectorAll("nav button").forEach((b) => b.addEventListener("click", () => showTab(b.dataset.tab)));

(async () => {
  const state = await (await api("/api/state")).json();
  $("folder").textContent = state.root;
  $("model").textContent = state.label;
  $("mode").value = state.mode;
  if (state.prompt) showPrompt(state.prompt);
  setRunning(state.running);
  renderPreview(state.preview);
  listen();
  refreshSide();
})();
