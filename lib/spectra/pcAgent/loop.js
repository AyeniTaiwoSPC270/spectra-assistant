// lib/spectra/pcAgent/loop.js
import { createHash } from "node:crypto";
import { allowedApp } from "../../../pc-helper/windows.js";
import { parsePlan, toScreen } from "./vision.js";

/** "open chrome", "launch Notepad and type hello": the first step is open_app when the program is on the list. */
// What the front window's title looks like once a program the plan opened is really up. A queued key or text goes in only
// when this matches, so it can never land in whatever was in front before (an editor, a chat).
const APP_FRONT = { chrome: / - Google Chrome(?: - .+)?$/i, msedge: /Edge/i, firefox: /Firefox/i, notepad: /Notepad/i, calc: /Calculator/i, winword: /Word/i, excel: /Excel/i, powerpnt: /PowerPoint/i, code: /Visual Studio Code/i };
// A new window is titled just "Google Chrome" until its page has loaded, and on a PC short of memory that can take well over ten seconds.
const FRONT_WAITS = 30;
// Started from fully closed, Chrome can take half a minute to put up its window on a PC short of memory, so the wait is
// judged by the clock as well as by the number of looks: up to a minute, whichever comes first.
const FRONT_WAIT_MS = 60_000;
const MAX_SAME_TYPES = 2;
const CONNECT_WAIT_MS = 15_000;
const MAX_SAME_CLICKS = 3;
// The model sometimes reports success with the word "stuck" ("the search results are already showing"). Clear wording of
// completion in a stuck reason means the task is done; anything vaguer stays a failure.
const COMPLETION_WORDING = /\b(?:already (?:showing|shown|displayed|done|complete|completed|open)|results? (?:are|is) (?:already )?(?:showing|displayed|shown|visible)|(?:task|search|request) (?:is |was )?(?:already )?(?:complete|completed|done|finished))\b/i;
const NO_EFFECT_KINDS = new Set(["click", "double_click", "right_click", "drag", "key", "scroll"]);
const POINT_KINDS = new Set(["click", "double_click", "right_click", "drag"]);
const OPEN_WORDS = /^\s*(?:(?:please|can you|could you|pls)\s+)*(?:open|launch|start|run)\s+(?:up\s+)?(?:the\s+)?(.+?)(?:\s+(?:and|then|to|so)\b.*|,.*|\s+(?:on|in)\s+my\s+(?:pc|computer|laptop))?\s*[.!?]*$/is;
export function openAppShortcut(task) {
  const match = OPEN_WORDS.exec(String(task ?? ""));
  const app = match ? allowedApp(match[1].trim().replace(/\s+(?:app|application|program|browser)$/i, "")) : null;
  return app ? { kind: "open_app", app } : null;
}

/**
 * One task on the PC: look, ask the vision model for one action, apply the rules, act, look again. It
 * stops when the model says done or stuck, after maxSteps, when the screen stops changing, or when he says
 * stop. A step that needs a yes ends the call with needs_approval and resumes when he answers.
 */

const MESSAGES = {
  NO_VISION_MODEL: "I have no model set up that can read the screen yet, so I could not look at your PC.",
  VISION_FAILED: "The model that reads the screen failed, so I stopped rather than guess a click.",
  VISION_UNREADABLE: "I could not make out what to do from the screen, so I stopped rather than guess a click.",
  PC_TIMEOUT: "Your PC did not answer in time, so I stopped.",
  SESSION_OFF: "The PC session is not on, so nothing happened.",
  PC_STOPPED: "You pressed Stop on the PC, so I stopped.",
  NEEDS_APPROVAL: "That step needed your yes and the PC refused it without one, so nothing happened.",
  NEVER_ALLOWED: "That is a payment, a password or a banking app, which I never touch. I stopped.",
  FOREGROUND_BLOCKED: "A shell, a password manager or a bank is in front, so nothing was touched.",
  FOREGROUND_UNKNOWN: "I could not tell which window is in front, so nothing was touched.",
  APP_NOT_ALLOWED: "That program is not on the list of programs I may open on your PC, so I stopped. Tell me which listed program to use.",
  FAILED: "That step did not work on the PC. I stopped.",
  BUSY: "I am already working on your PC. Say stop first if you want something else.",
  EXPIRED: "That is too old to act on. Ask me again.",
  REFUSED: "That is a payment, a password, a bank or a security screen, so I stopped and left it to you.",
};

// The worst case for an act is several PowerShell calls; the loop's session stop kills any late one.
// A look is a foreground read plus a screenshot, and a cold PowerShell call can take 14 s, so a step gets a long job timeout.
export const STEP_TIMEOUT_MS = 120_000;
// A freshly opened app needs longer to draw than a click does.
export const OPEN_APP_SETTLE_MS = 2500;
// Pressing enter in a search box or address bar loads a page; looking half a second later shows the old one, and she
// would then start improvising on a search that had in fact worked.
export const SUBMIT_SETTLE_MS = 3000;

export function offlineText({ connected, lastSeenAt }, nowMs) {
  if (connected) return "The PC helper is connected but did not answer in time.";
  if (!lastSeenAt && lastSeenAt !== 0) return "Your PC helper has not connected since I started, so I could not reach it.";
  const minutes = Math.max(1, Math.round((nowMs - lastSeenAt) / 60_000));
  return `Your PC helper is not connected right now (last seen ${minutes} minute${minutes === 1 ? "" : "s"} ago), so I could not reach it.`;
}

const describe = (action) => {
  if (action.kind === "click") return `click "${action.label || "the spot I picked"}"`;
  if (action.kind === "double_click") return `double-click "${action.label || "the spot I picked"}"`;
  if (action.kind === "right_click") return `right-click "${action.label || "the spot I picked"}"`;
  if (action.kind === "drag") return `drag "${action.label || "something"}"${action.to ? ` to "${action.to}"` : ""}`;
  if (action.kind === "click_text") return `click the words "${String(action.text).slice(0, 40)}"`;
  if (action.kind === "type") return `type into ${action.field || "a field"}`;
  if (action.kind === "key") return `press ${action.text}`;
  if (action.kind === "open_app") return `open ${action.app}`;
  if (action.kind === "scroll") return `scroll ${action.text}`;
  return action.kind;
};

export function createPcLoop({ link, decide, plan: makePlan, judge, auto, approvals, verify = null, audit = () => {}, maxSteps = 25, settleMs = 500, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), now = Date.now }) {
  let driving = false;
  let aborted = false;

  const explain = (code) => (code === "PC_OFFLINE" ? offlineText(link.status(), now()) : MESSAGES[code] ?? MESSAGES.FAILED);
  const guarded = async (fn) => {
    driving = true;
    try {
      return await fn();
    } finally {
      driving = false;
    }
  };

  async function finish(state, status, summary, code, why) {
    await link.request("session", { action: "stop" });
    audit("pc_task_end", { status, steps: state.steps, ...(code ? { code } : {}), ...(why ? { why } : {}) });
    return { status, summary, steps: state.steps };
  }
  const fail = (state, code, detail, why) => {
    // Mid-task, a session that is suddenly off means he pressed Stop on the PC window.
    if (code === "SESSION_OFF") return finish(state, "stopped", MESSAGES.PC_STOPPED, code);
    // Why a model reply was unreadable (its length and first 80 characters; never typed text) is kept for diagnosis.
    if (detail) audit("pc_vision_failed", { code, ...detail });
    return finish(state, code === "PC_OFFLINE" ? "offline" : "stuck", explain(code), code, why);
  };
  // Anything that throws mid-task (a model call, a picture with no size) ends the PC session too.
  const safely = async (state, fn) => {
    try {
      return await fn();
    } catch {
      return finish(state, "stuck", MESSAGES.FAILED);
    }
  };

  async function ask(state, action, shot) {
    if (aborted) return finish(state, "stopped", "Stopped.");
    const summary = shot.window ? `${describe(action)} in "${shot.window}"` : describe(action);
    const id = approvals.add({ kind: "action", state, action, window: shot.window, summary });
    return { status: "needs_approval", approvalId: id, summary, steps: state.steps };
  }

  async function pause(state) {
    if (aborted) return finish(state, "stopped", "Stopped.");
    const summary = "You used the PC, so I paused. Say go ahead and I will carry on from a fresh look.";
    const id = approvals.add({ kind: "pause", state, summary });
    return { status: "paused", approvalId: id, summary, steps: state.steps };
  }

  /** The step that waits for his yes, if any, so the next chat turn can name it instead of starting over. */
  function pending() {
    const [entry] = approvals.pending();
    if (!entry) return null;
    return {
      status: entry.kind === "pause" ? "paused" : "needs_approval",
      approvalId: entry.id,
      summary: entry.summary,
      task: entry.state?.task ?? "",
      steps: entry.state?.steps ?? 0,
    };
  }

  /** Runs one approved or free action. Returns a final result, or null to keep going. */
  async function perform(state, action, shot, verdict, approved) {
    if (action.kind === "wait") {
      await sleep(action.seconds * 1000);
      state.steps += 1;
      state.history.push("wait");
      return null;
    }
    const reply = await link.request("act", { ...toScreen(action, shot), risk: verdict.risk, approved }, STEP_TIMEOUT_MS);
    if (!reply.ok && reply.code === "USER_INPUT") {
      // How long ago the input was, so a false alarm can be told from real input in the log.
      audit("pc_paused", { gapMs: Number.isFinite(reply.gapMs) ? reply.gapMs : null });
      return pause(state);
    }
    if (!reply.ok) return fail(state, reply.code, undefined, reply.why);
    state.steps += 1;
    state.history.push(describe(action));
    state.lastAct = { text: describe(action), kind: action.kind };
    if (action.kind === "open_app") state.expectFront = APP_FRONT[allowedApp(action.app)] ?? null;
    // The click's label (what the thing said, never typed text) is kept so a run of useless clicks can be diagnosed.
    audit("pc_step", { kind: action.kind, ...(POINT_KINDS.has(action.kind) && action.label ? { label: String(action.label).slice(0, 40) } : {}) });
    await sleep(action.kind === "open_app" ? OPEN_APP_SETTLE_MS : action.kind === "key" && /^enter$/i.test(String(action.text)) ? SUBMIT_SETTLE_MS : settleMs);
    return null;
  }

  async function drive(state) {
    for (;;) {
      if (aborted) return finish(state, "stopped", "Stopped.");
      if (state.steps >= maxSteps) return finish(state, "stuck", `I stopped after ${maxSteps} steps without finishing.`);
      const shot = await link.request("look", {}, STEP_TIMEOUT_MS);
      if (!shot.ok) return fail(state, shot.code, undefined, shot.why);
      // A picture of a blocked, payment or security window never goes to the vision model.
      if (judge({ kind: "scroll", text: "down" }, { window: shot.window, auto: false }).verdict === "never") return finish(state, "refused", MESSAGES.REFUSED);
      const hash = createHash("sha1").update(String(shot.jpeg)).digest("hex");
      state.same = hash === state.lastHash ? state.same + 1 : 0;
      state.lastHash = hash;
      // An exact repeat only means "nothing is happening" when steps are slow. A fast helper (one that reports how much of
      // the screen changed) can look twice before a window has redrawn, so for it the change figure below decides instead.
      if (state.same >= 2 && !Number.isFinite(shot.changed)) return finish(state, "stuck", "The screen stopped changing, so I stopped rather than keep clicking.");
      // A live desktop never repeats exactly (a clock, a progress bar), so "did the last step do anything" is judged by
      // how much of the screen changed, when the helper says so. A click or key that changed nothing is told to the model.
      let feedback;
      if (state.lastAct && Number.isFinite(shot.changed)) {
        const idle = shot.changed < 0.3 && NO_EFFECT_KINDS.has(state.lastAct.kind);
        state.noEffect = idle ? state.noEffect + 1 : 0;
        feedback = { step: state.lastAct.text, screen_changed: shot.changed >= 0.3 };
        if (state.noEffect >= 3) return finish(state, "stuck", "The last three steps changed nothing on the screen, so I stopped rather than keep trying.");
      }
      state.lastAct = null;
      // One short plan for the whole task, made once, so every step knows where it is in it.
      if (state.plan === undefined) {
        try {
          state.plan = (await makePlan?.({ task: state.task })) || "";
        } catch {
          state.plan = "";
        }
        // The plan's concrete first steps (open a program, press keys, type what was asked) run as they are, with no
        // model call per step; the screen takes over at the first step that needs looking.
        state.queue = parsePlan(state.plan, state.task);
      }
      let queued = state.queue?.shift();
      // Keys and text from the plan go to the front window, so first make sure it is the program that was just opened.
      // If it is not up after a few looks (a profile chooser, a slow start), drop the plan and let the screen decide.
      if (queued && state.expectFront && (queued.kind === "key" || queued.kind === "type")) {
        state.frontSince ??= now();
        if (state.expectFront.test(String(shot.window ?? ""))) {
          state.expectFront = null;
          state.frontWaits = 0;
          state.frontSince = undefined;
        } else if ((state.frontWaits = (state.frontWaits ?? 0) + 1) <= FRONT_WAITS && now() - state.frontSince < FRONT_WAIT_MS) {
          state.queue.unshift(queued);
          await sleep(1000);
          continue;
        } else {
          state.queue = [];
          state.expectFront = null;
          state.frontWaits = 0;
          state.frontSince = undefined;
          state.history.push("the program I opened is not showing a page yet");
          audit("pc_queue_dropped", { window: String(shot.window ?? "").slice(0, 40) });
          queued = undefined;
        }
      }
      // "Open <program>" for a listed program needs no guessing from a picture: the first step is open_app itself.
      const shortcut = !queued && state.steps === 0 && !state.shortcutUsed ? openAppShortcut(state.task) : null;
      state.shortcutUsed = true;
      const next = queued ? { ok: true, action: queued } : shortcut ? { ok: true, action: shortcut } : await decide({ task: state.task, history: state.history, shot, feedback, plan: state.plan });
      if (!next.ok) return fail(state, next.code, next.detail);
      let action = next.action;
      if (action.kind === "done") return finish(state, "done", action.summary);
      if (action.kind === "stuck") {
        if (COMPLETION_WORDING.test(String(action.reason))) return finish(state, "done", action.reason);
        return finish(state, "stuck", action.reason);
      }
      // The words themselves are looked for on the screen (read on the PC), and the click goes on the spot they are at.
      if (action.kind === "click_text") {
        const found = await link.request("find_text", { text: action.text }, STEP_TIMEOUT_MS);
        if (aborted) return finish(state, "stopped", "Stopped.");
        if (!found.ok && found.code !== "OCR_UNAVAILABLE") return fail(state, found.code, undefined, found.why);
        const spot = found.ok ? found.matches?.[0] : undefined;
        if (!spot || !(found.screen?.width > 0 && found.screen?.height > 0)) {
          state.steps += 1;
          state.history.push(found.ok ? `the words "${String(action.text).slice(0, 40)}" are not on the screen` : "I cannot read words on the screen, so I have to click by looking");
          audit("pc_text_not_found", { readable: found.ok });
          continue;
        }
        action = {
          kind: "click",
          x: (spot.x / found.screen.width) * 1000,
          y: (spot.y / found.screen.height) * 1000,
          label: action.label || String(action.text).slice(0, 60),
          risk: action.risk,
          verified: true,
        };
      }
      const verdict = judge(action, { window: shot.window, auto: auto.active() });
      if (aborted) return finish(state, "stopped", "Stopped.");
      if (verdict.verdict === "never") return finish(state, "refused", MESSAGES.REFUSED);
      if (action.kind === "type") {
        // Typing the same text a third time means the first two did not take (nothing was submitted); never keep piling it on.
        const key = String(action.text ?? "").trim().toLowerCase();
        state.typeCounts ??= {};
        state.typeCounts[key] = (state.typeCounts[key] ?? 0) + 1;
        if (key && state.typeCounts[key] > MAX_SAME_TYPES) return finish(state, "stuck", "I typed the same text again and again without anything happening, so I stopped.");
      }
      if (POINT_KINDS.has(action.kind)) {
        const target = String(action.label ?? "").trim().toLowerCase();
        state.clickCounts ??= {};
        state.clickCounts[target] = (state.clickCounts[target] ?? 0) + 1;
        if (target && state.clickCounts[target] > MAX_SAME_CLICKS) return finish(state, "stuck", `I kept clicking "${String(action.label).slice(0, 40)}" without getting anywhere, so I stopped.`);
      }
      // Look before clicking: the spot is marked on the picture and checked against what was meant. A wrong spot is
      // corrected once; if the thing cannot be found, nothing is clicked and she looks again.
      if (verify && POINT_KINDS.has(action.kind) && !action.verified && !queued && String(action.label ?? "").trim()) {
        const check = await verify({ task: state.task, action, shot });
        if (aborted) return finish(state, "stopped", "Stopped.");
        if (!check.ok) {
          if (Number.isFinite(check.x) && Number.isFinite(check.y)) {
            audit("pc_click_corrected", {});
            action = { ...action, x: check.x, y: check.y };
          } else {
            state.steps += 1;
            state.history.push(`my mark was not on "${String(action.label).slice(0, 40)}", so I did not click`);
            audit("pc_click_unverified", {});
            continue;
          }
        }
      }
      if (verdict.verdict === "ask") return ask(state, action, shot);
      const stopped = await perform(state, action, shot, verdict, false);
      if (stopped) return stopped;
    }
  }

  return {
    pending,
    async run({ task }) {
      if (driving) return { status: "busy", summary: MESSAGES.BUSY, steps: 0 };
      aborted = false;
      approvals.clear();
      return guarded(async () => {
        // A line that just dropped usually comes back within seconds, so a task that arrives in that gap waits for it.
        if (!link.status().connected) await link.waitForConnection?.(CONNECT_WAIT_MS);
        const started = await link.request("session", { action: "start" });
        if (!started.ok) return { status: started.code === "PC_OFFLINE" ? "offline" : "stuck", summary: explain(started.code), steps: 0 };
        audit("pc_task_start", {});
        const state = { task, history: [], steps: 0, lastHash: null, same: 0, noEffect: 0, lastAct: null, plan: undefined };
        return safely(state, () => drive(state));
      });
    },

    async resume(id, decision) {
      if (driving) return { status: "busy", summary: MESSAGES.BUSY, steps: 0 };
      const entry = approvals.take(id);
      if (!entry) return { status: "expired", summary: MESSAGES.EXPIRED, steps: 0 };
      aborted = false;
      const { state } = entry;
      if (decision !== "yes") return guarded(() => finish(state, "stopped", "Okay, I stopped. That step was not done."));
      return guarded(() => safely(state, async () => {
        if (entry.kind === "pause") return drive(state);
        const shot = await link.request("look", {}, STEP_TIMEOUT_MS);
        if (aborted) return finish(state, "stopped", "Stopped.");
        if (!shot.ok) return fail(state, shot.code, undefined, shot.why);
        const verdict = judge(entry.action, { window: shot.window, auto: false });
        if (verdict.verdict === "never") return finish(state, "refused", MESSAGES.REFUSED);
        if (shot.window !== entry.window) {
          const again = await ask(state, entry.action, shot);
          return { ...again, summary: `${again.summary} (the window in front changed since your yes, so I am asking again)` };
        }
        const stopped = await perform(state, entry.action, shot, verdict, true);
        return stopped ?? drive(state);
      }));
    },

    async stop() {
      aborted = true;
      approvals.clear();
      const reply = await link.request("abort", {});
      const summary = reply.ok ? "Stopped. Nothing more will happen on your PC." : "Your PC helper is not connected, so nothing is running there.";
      return { status: "stopped", summary, steps: 0 };
    },
  };
}
