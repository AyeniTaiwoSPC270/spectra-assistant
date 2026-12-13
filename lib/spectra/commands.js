import dayjs from "dayjs";
import { handleCodeCommand } from "./coding/chat.js";
import { PROFILE_LIMIT, clearProfile, getProfile, listProfile, updateProfile } from "./memory.js";
import { formatUsage, openRouterUsage, usageSnapshot } from "./usage.js";
import { formatModelUsage, modelUsageReport } from "./modelUsage.js";
import utc from "dayjs/plugin/utc.js";
import timezonePlugin from "dayjs/plugin/timezone.js";
import {
  cancelRun,
  createRun,
  getRun,
  listRunSteps,
  listRuns,
  pauseRun,
  resolveBudgets,
  resumeRun,
  stopAllRuns,
} from "./runs.js";
import { addGrant, approveRunAction, listGrants, pendingActions, rejectRunAction } from "./autonomy.js";
import { decideSettingProposal, listSettings, pendingSettingProposal } from "./settings.js";
import { createAgentStore } from "./agentTeam.js";
import { getPrimaryChannel, primaryReply, setPrimaryChannel } from "./primaryChannel.js";
import { createPairingCode, listDevices, revokeDevice } from "./devices.js";
import {
  PROVIDERS,
  checkGithubSignIn,
  finishGoogleSignIn,
  listConnections,
  parseGoogleReturn,
  removeConnection,
  saveConnection,
  startGithubSignIn,
  startGoogleSignIn,
} from "./connections.js";
import { approveRoutine, deleteRoutine, listRoutines, rejectRoutine, runRoutine, saveRoutineFromRun } from "./routines.js";
import { purgeGroupData } from "./groupContext.js";
import {
  GROUP_LEVELS,
  groupSettings,
  setGroupAmbient,
  setGroupDigest,
  setGroupLevel,
  setGroupMuted,
  setGroupReactions,
} from "./groupParticipation.js";

dayjs.extend(utc);
dayjs.extend(timezonePlugin);

const HELP = [
  "Spectra direct commands (no AI call):",
  "/goals · /wins · /reminders · /events · /memories · /profile",
  "/goal <what to achieve> starts a long job · /goal --allow send_message,calendar_write --max 2 <goal> pre-approves classes · /stop stops them all.",
  "/forget <memory-id> · /done <goal-id> · /pending · /status · /chats · /docs",
  "/approve <id> sends an approved draft · /approve run <id> lets a goal continue · /reject run <id> refuses it.",
  "/reject <id> discards a draft · /edit <id> <text> replaces it · /grants <run-id> shows a run's pre-approved classes.",
  "/routines lists them · /approve routine <id> keeps a proposed one · /reject routine <id> discards it · /routine run <id> · /routine save <goal-id> keeps a finished goal as a routine.",
  "/primary telegram|whatsapp|app pins where I start things; I still answer where you write from.",
  "/pair gives a code to pair the Android app · /devices lists paired phones · /unpair <n> removes one.",
  "/connections lists signed-in accounts · /connect github|google signs one in · /disconnect <name> removes one · /restart restarts me.",
  "/chats enable <jid> [read|send|both] [retention-days] · /chats disable <jid> · /chats lists access.",
  "/group list · /group level <jid> <silent|responsive|social|active> · /group ambient <jid> on|off · /group mute <jid> on|off · /group reactions <jid> on|off · /group digest <jid> on|off · /group purge <jid>.",
  "/summarize <allowed chat name or JID> [24h|7d|today] summarizes stored messages without tools.",
  "/model shows the chat model · /model <model-id> changes it · /model reset uses the configured default.",
  "/settings lists everything configurable · /settings <key> [value] proposes a change · /settings yes|no decides the latest one.",
  "/code <what to do> starts a coding session, /code use <repo>, /code sessions, /code diff, /code mode <mode>, /code stop, /code approve|reject <id>.",
  "/usage shows scrape runs, pictures and voice notes against their caps, and each model's tokens and spend (/usage 7 for a week).",
  "/whatsapp status · /whatsapp qr sends a scannable QR here · /whatsapp link <number> sends a pairing code instead · /whatsapp reconnect retries a drop.",
].join("\n");

function local(value, timezone) {
  return dayjs(value).tz(timezone).format("ddd, D MMM HH:mm");
}

function listRows(title, rows, render) {
  if (!rows.length) return `No ${title.toLowerCase()} yet.`;
  return `${title}:\n${rows.map(render).join("\n")}`;
}

function pendingSummary(row) {
  try {
    const payload = JSON.parse(row.payload);
    const where =
      payload.recipient ||
      payload.to ||
      payload.title ||
      (payload.server && payload.tool ? `${payload.server} → ${payload.tool}` : "");
    const what = payload.subject ? `${payload.subject} — ${payload.text || ""}` : payload.text || payload.brief || "";
    return `${row.kind}: ${where} ${what}`.trim();
  } catch {
    return row.kind;
  }
}

function audit(db, now, event, detail) {
  db.prepare("INSERT INTO audit_log(ts, actor, event, detail) VALUES (?, 'owner', ?, ?)").run(
    now,
    event,
    JSON.stringify(detail),
  );
}

const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,159}$/;

function chatModelChain(db) {
  try {
    const row = db.prepare("SELECT models FROM provider_routes WHERE task = 'chat'").get();
    const stored = row ? JSON.parse(row.models) : [];
    if (Array.isArray(stored) && stored.length) return stored;
  } catch {
    // A missing or malformed row falls through to the environment default.
  }
  return String(process.env.SPECTRA_ROUTE_CHAT || "")
    .split(",")
    .map((model) => model.trim())
    .filter(Boolean);
}

/** Execute a small, fixed set of owner-only commands without invoking any model. */
export async function handleDirectCommand({
  command,
  args = [],
  db,
  now = Date.now(),
  timezone = process.env.TIMEZONE || "Africa/Lagos",
  transport = "whatsapp",
  approvalService = null,
  events = null,
  summarizeChat = null,
  runManager = null,
  // Coding sessions run on the server; /code is only a client of that runner.
  codeRunner = null,
  // Signing in to accounts: where keys live, how to reach the providers, and how to
  // restart so a new account switches on. None of these is reachable from a model.
  env = process.env,
  fetchImpl = globalThis.fetch,
  restart = null,
  // Whether a channel is up right now, so she never pins one that is not connected.
  isChannelConnected = () => true,
}) {
  const cmd = String(command || "help")
    .toLowerCase()
    .replace(/^\//, "");
  switch (cmd) {
    case "help":
      return HELP;
    case "primary": {
      const wanted = String(args[0] || "").toLowerCase();
      if (!wanted) return `I start things on ${getPrimaryChannel(db, env.SPECTRA_PRIMARY)}. Change it with /primary telegram, /primary whatsapp or /primary app.`;
      return primaryReply(setPrimaryChannel(db, wanted, { isConnected: isChannelConnected }));
    }
    case "code":
      return handleCodeCommand({ args, db, codeRunner, env, transport });
    case "goals": {
      const rows = db
        .prepare("SELECT id, title, status FROM goals WHERE status = 'open' ORDER BY created_at DESC LIMIT 30")
        .all();
      return listRows("Goals", rows, (row) => `#${row.id} ${row.title} [${row.status}]`);
    }
    case "goal": {
      const sub = String(args[0] || "").toLowerCase();
      if (["pause", "resume", "cancel", "stop", "status"].includes(sub)) {
        const id = Number(args[1]);
        if (!Number.isSafeInteger(id) || id <= 0) return `Usage: /goal ${sub} <run-id>`;
        if (sub === "status") {
          const run = getRun(db, id);
          if (!run) return `There is no goal run with id ${id}.`;
          const steps = listRunSteps(db, id);
          const done = steps.filter((step) => step.status === "done").length;
          return `Goal #${id} — ${run.state}\n${run.goal}\n${done}/${steps.length} steps${run.plan_summary ? `\nPlan: ${run.plan_summary}` : ""}${run.failure_reason ? `\nStopped: ${run.failure_reason}` : ""}${run.result ? `\n\n${run.result}` : ""}`;
        }
        const result =
          sub === "pause"
            ? pauseRun(db, id, now, "owner-command")
            : sub === "resume"
              ? resumeRun(db, id, now)
              : cancelRun(db, id, now, "owner-command");
        if (result.ok) {
          if (sub === "resume" && typeof runManager?.tick === "function")
            void Promise.resolve(runManager.tick()).catch(() => {});
          return `${sub === "pause" ? "Paused" : sub === "resume" ? "Resumed" : "Cancelled"} goal #${id}.`;
        }
        if (result.code === "RUN_OUT_OF_TIME") return `Goal #${id} is past its time limit, so it cannot resume. Start it again as a new goal.`;
        return `Goal #${id} is not in a state where it can be ${sub === "stop" ? "cancelled" : `${sub}d`}.`;
      }
      if (!args.length) {
        const rows = listRuns(db, { finishedSince: now - 24 * 60 * 60 * 1000, limit: 20 });
        return listRows(
          "Goal runs",
          rows,
          (row) => `#${row.id} [${row.state}] ${row.goal}${row.plan_summary ? ` — ${row.plan_summary}` : ""}`,
        );
      }
      // Owner-only pre-approval flags. The model cannot pass these; only the person
      // typing the command can name a class and a cap for this run.
      let autonomy = "act_with_approval";
      let grants = [];
      const rest = [...args];
      while (rest.length) {
        const flag = String(rest[0]).toLowerCase();
        if (flag === "--observe" || flag === "--draft") {
          autonomy = flag.slice(2);
          rest.shift();
        } else if (flag === "--allow") {
          rest.shift();
          const classes = String(rest.shift() || "").split(",").map((value) => value.trim()).filter(Boolean);
          if (!classes.length) return "Usage: /goal --allow send_message,calendar_write [--max 2] <what to achieve>";
          let cap = 1;
          if (String(rest[0]).toLowerCase() === "--max") {
            rest.shift();
            cap = Number(rest.shift());
            if (!Number.isSafeInteger(cap) || cap < 1 || cap > 100) return "--max must be a whole number from 1 to 100.";
          }
          autonomy = "pre_approved";
          grants = [...grants, ...classes.map((action_class) => ({ action_class, max_actions: cap }))];
        } else break;
      }
      const goal = rest.join(" ").trim();
      if (!goal) return "Usage: /goal [--observe|--draft|--allow class[,class] [--max N]] <what to achieve>";
      if (process.env.SPECTRA_AUTONOMY_KILL === "1" || process.env.SPECTRA_AUTONOMY_KILL === "true")
        return "Long-running work is switched off right now, so I have not started it.";
      const created = createRun(db, { goal, autonomy, origin: "goal", now, budgets: resolveBudgets(process.env) });
      if (!created.ok) return created.message || "That goal could not be started.";
      for (const grant of grants) {
        const added = addGrant(db, { runId: created.id, actionClass: grant.action_class, maxActions: grant.max_actions, now });
        if (!added.ok) {
          cancelRun(db, created.id, now, "invalid-grant");
          return `I cannot pre-approve ${grant.action_class}; that class always asks. Nothing was started.`;
        }
      }
      if (typeof runManager?.tick === "function") void Promise.resolve(runManager.tick()).catch(() => {});
      return `Started goal #${created.id}: ${goal}\nIt plans, works through steps, and checks the result before calling it done. /goal status ${created.id} shows progress.`;
    }
    case "wins": {
      const rows = db.prepare("SELECT id, text, created_at FROM wins ORDER BY created_at DESC LIMIT 10").all();
      return listRows("Recent wins", rows, (row) => `#${row.id} ${local(row.created_at, timezone)} — ${row.text}`);
    }
    case "reminders": {
      const rows = db
        .prepare("SELECT id, text, due_at, was_late FROM reminders WHERE sent_at IS NULL ORDER BY due_at LIMIT 30")
        .all();
      return listRows(
        "Reminders",
        rows,
        (row) => `#${row.id} ${local(row.due_at, timezone)} — ${row.text}${row.was_late ? " (late)" : ""}`,
      );
    }
    case "events": {
      const rows = db
        .prepare("SELECT id, title, starts_at, ends_at FROM events WHERE starts_at >= ? ORDER BY starts_at LIMIT 30")
        .all(now);
      return listRows("Upcoming events", rows, (row) => `#${row.id} ${local(row.starts_at, timezone)} — ${row.title}`);
    }
    case "memories": {
      const rows = db.prepare("SELECT id, content, tags FROM memories ORDER BY updated_at DESC LIMIT 30").all();
      return listRows("Memories", rows, (row) => `#${row.id} ${row.content}${row.tags ? ` [${row.tags}]` : ""}`);
    }
    case "profile": {
      const action = String(args[0] || "")
        .toLowerCase()
        .trim();
      if (!args.length) {
        const rows = listProfile(db);
        const text = getProfile(db);
        if (!rows.length)
          return `Your profile is empty (up to ${PROFILE_LIMIT} characters). Add one with /profile set <fact>.`;
        return `Profile (${text.length}/${PROFILE_LIMIT} characters):\n${rows
          .map((row) => `#${row.id} ${row.content}`)
          .join("\n")}\n\nAdd with /profile set <fact> · remove one with /forget <id>`;
      }
      if (action === "clear") {
        const result = clearProfile(db);
        audit(db, now, "profile_cleared", { cleared: result.cleared });
        return result.cleared ? `Cleared ${result.cleared} profile fact${result.cleared === 1 ? "" : "s"}.` : "Your profile was already empty.";
      }
      if (action === "set" || action === "add") {
        const fact = args.slice(1).join(" ").trim();
        const result = updateProfile(db, fact, now);
        if (!result.ok) {
          if (result.code === "PROFILE_FULL") return `The profile is full (${PROFILE_LIMIT} characters). Remove one with /profile and /forget <id>.`;
          if (result.code === "PROFILE_TOO_LONG") return "Keep one profile fact to a short sentence.";
          return result.message || "There was nothing to add.";
        }
        audit(db, now, "profile_updated", { id: result.id, duplicate: Boolean(result.duplicate) });
        return result.duplicate ? "That is already in your profile." : "Added to your profile.";
      }
      return "Usage: /profile · /profile set <fact> · /profile clear";
    }
    case "forget": {
      const id = Number(args[0]);
      if (!Number.isSafeInteger(id) || id <= 0) return "Usage: /forget <memory-id>";
      const result = db.prepare("DELETE FROM memories WHERE id = ?").run(id);
      audit(db, now, "memory_forgotten", { id, deleted: result.changes === 1 });
      return result.changes === 1 ? `Forgot memory #${id}.` : `Memory #${id} was not found.`;
    }
    case "done": {
      const id = Number(args[0]);
      if (!Number.isSafeInteger(id) || id <= 0) return "Usage: /done <goal-id>";
      const result = db
        .prepare("UPDATE goals SET status = 'done', done_at = ? WHERE id = ? AND status = 'open'")
        .run(now, id);
      audit(db, now, "goal_completed", { id, changed: result.changes === 1 });
      return result.changes === 1 ? `Marked goal #${id} done.` : `Open goal #${id} was not found.`;
    }
    case "pending": {
      const rows = db
        .prepare(
          "SELECT id, kind, payload, expires_at FROM pending_actions WHERE status = 'pending' AND expires_at > ? ORDER BY created_at",
        )
        .all(now);
      const runApprovals = pendingActions(db);
      const drafts = listRows(
        "Pending drafts",
        rows,
        (row) => `#${row.id} expires ${local(row.expires_at, timezone)} — ${pendingSummary(row)}`,
      );
      const goals = runApprovals.length
        ? `Goal approvals:\n${runApprovals.map((row) => `run ${row.id} [${row.run_id}] ${row.action_class} — ${row.summary}`).join("\n")}`
        : "No goal actions are waiting.";
      return `${drafts}\n\n${goals}`;
    }
    case "stop": {
      const stopped = stopAllRuns(db, now, "owner-stop-all");
      audit(db, now, "runs_stopped", { stopped });
      return stopped ? `Stopped ${stopped} goal run${stopped === 1 ? "" : "s"}. Nothing else will start.` : "No goal runs were active.";
    }
    case "routines":
      return listRows(
        "Routines",
        listRoutines(db),
        (row) =>
          `#${row.id} [${row.status}] ${row.name} — ${row.steps.length} steps, ${row.run_count} runs, ${row.success_count} clean${row.trigger ? `, weekly day ${row.trigger.day} at ${row.trigger.time}` : ", manual"}`,
      );
    case "pair": {
      const made = createPairingCode(db, now);
      return made.ok
        ? `Open the Spectra app, enter your server address, and type this code: ${made.code}\nIt works once and expires in 10 minutes. Never share it.`
        : made.message;
    }
    case "devices": {
      const rows = listDevices(db);
      return rows.length
        ? ["Paired phones:", ...rows.map((row) => `#${row.id} ${row.name} (paired ${local(row.pairedAt, timezone)}, last seen ${local(row.lastSeenAt, timezone)})`), "", "/unpair <number> removes one."].join("\n")
        : "No phones are paired. /pair gives a code for the app.";
    }
    case "unpair": {
      const id = Number(args[0]);
      if (!Number.isSafeInteger(id) || id <= 0) return "Usage: /unpair <device-number>. /devices lists them.";
      return revokeDevice(db, id, now) ? `Phone #${id} is unpaired. Its token no longer works.` : `There is no paired phone #${id}.`;
    }
    case "connections": {
      const rows = listConnections(db);
      return rows.length
        ? ["Connected accounts:", ...rows.map((row) => `- ${row.label} (since ${local(row.connectedAt, timezone)})`), "", "/disconnect <name> removes one."].join("\n")
        : "No accounts are connected. /connect github or /connect google signs one in; Notion and Todoist tokens go in on the dashboard's Connections page, never in chat.";
    }
    case "disconnect": {
      const name = String(args[0] || "").toLowerCase();
      if (!PROVIDERS[name]) return `Usage: /disconnect <${Object.keys(PROVIDERS).join("|")}>`;
      return removeConnection(db, name, { now })
        ? `${PROVIDERS[name].label} is disconnected. It switches off at the next restart (/restart).`
        : `${PROVIDERS[name].label} was not connected.`;
    }
    case "connect": {
      const name = String(args[0] || "").toLowerCase();
      const pendingKey = `connect:${name}`;
      const keep = (value) => db.prepare("INSERT OR REPLACE INTO state(key, value) VALUES (?, ?)").run(pendingKey, JSON.stringify(value));
      const pending = () => {
        try {
          const row = db.prepare("SELECT value FROM state WHERE key = ?").get(pendingKey);
          const value = row ? JSON.parse(row.value) : null;
          return value && Number(value.expiresAt) > Number(now) ? value : null;
        } catch {
          return null;
        }
      };
      const done = (label) => `${label} is connected, and the key is kept encrypted. Say /restart to switch it on.`;
      if (name === "notion" || name === "todoist")
        return `I never take a token in chat, where it would sit in the history. Open the dashboard, go to Connections, and paste your ${PROVIDERS[name].label} token there.`;
      if (name === "github") {
        if (String(args[1] || "").toLowerCase() === "check") {
          const waiting = pending();
          if (!waiting) return "There is no GitHub sign-in waiting. Start one with /connect github.";
          const result = await checkGithubSignIn({ env, fetchImpl, deviceCode: waiting.deviceCode });
          if (result.ok) {
            const saved = saveConnection(db, "github", { token: result.token }, { env, now });
            db.prepare("DELETE FROM state WHERE key = ?").run(pendingKey);
            return saved.ok ? done("GitHub") : saved.message;
          }
          return result.pending ? "Not approved on GitHub yet. Finish it there, then say /connect github check again." : result.message;
        }
        const started = await startGithubSignIn({ env, fetchImpl });
        if (!started.ok) return started.message;
        keep({ deviceCode: started.deviceCode, expiresAt: started.expiresAt });
        return `Open ${started.verificationUri} and enter the code ${started.userCode}. When you have approved it, say /connect github check.`;
      }
      if (name === "google") {
        const returned = args.slice(1).join(" ");
        if (!returned) {
          const started = startGoogleSignIn({ env });
          if (!started.ok) return started.message;
          keep({ verifier: started.verifier, state: started.state, expiresAt: Number(now) + 15 * 60_000 });
          return `Open this in a browser and approve calendar access:\n${started.url}\n\nThe page that follows will not load (that is expected). Copy the whole address from the address bar and send it as: /connect google <that address>`;
        }
        const waiting = pending();
        if (!waiting) return "There is no Google sign-in waiting, or it expired. Start again with /connect google.";
        const parsed = parseGoogleReturn(returned);
        if (parsed.error) return `Google said: ${parsed.error}. Nothing was connected.`;
        if (!parsed.code) return "I could not find the code in that. Send the whole address from the address bar.";
        if (parsed.state && parsed.state !== waiting.state) return "That address belongs to a different sign-in. Start again with /connect google.";
        const result = await finishGoogleSignIn({ env, fetchImpl, code: parsed.code, verifier: waiting.verifier });
        if (!result.ok) return result.message;
        const saved = saveConnection(db, "google", { refresh_token: result.refreshToken }, { env, now });
        db.prepare("DELETE FROM state WHERE key = ?").run(pendingKey);
        return saved.ok ? done("Google Calendar") : saved.message;
      }
      return `Usage: /connect <github|google>. Notion and Todoist are connected on the dashboard.`;
    }
    case "restart": {
      if (typeof restart !== "function") return "I cannot restart myself from here.";
      restart();
      return "Restarting now. I will be back in about half a minute.";
    }
    case "agents": {
      const team = createAgentStore(db).list();
      if (!team.length) return "There are no team agents yet. Ask me to add one, for example a researcher.";
      return ["Team agents:", ...team.map((agent) => `- ${agent.name} (${agent.tools.join(", ")}): ${agent.role.slice(0, 120)}`)].join("\n");
    }
    case "routine": {
      const sub = String(args[0] || "list").toLowerCase();
      if (sub === "list") return listRows("Routines", listRoutines(db), (row) => `#${row.id} [${row.status}] ${row.name}`);
      const id = Number(args[1]);
      if (!Number.isSafeInteger(id) || id <= 0) return "Usage: /routine run|delete <routine-id> · /routine save <goal-id> [name] · /routines";
      if (sub === "save") {
        const saved = saveRoutineFromRun(db, id, { name: args.slice(2).join(" ") || null, now });
        return saved.ok ? saved.confirmation : saved.message || `Goal #${id} could not be saved.`;
      }
      if (sub === "run") {
        const result = runRoutine(db, id, { now, env: process.env });
        if (!result.ok) return result.message || `Routine #${id} could not be started.`;
        if (typeof runManager?.tick === "function") void Promise.resolve(runManager.tick()).catch(() => {});
        return `Started routine #${id} as goal #${result.id} (${result.steps} fixed steps).`;
      }
      if (sub === "delete") {
        const result = deleteRoutine(db, id, now);
        return result.ok ? `Deleted routine #${id}.` : `There is no routine #${id}.`;
      }
      return "Usage: /routine run|delete <routine-id> · /routines";
    }
    case "grants": {
      const id = Number(args[0]);
      if (!Number.isSafeInteger(id) || id <= 0) return "Usage: /grants <run-id>";
      const run = getRun(db, id);
      if (!run) return `There is no goal run with id ${id}.`;
      const rows = listGrants(db, id);
      return rows.length
        ? `Goal #${id} is ${run.autonomy}. Granted classes:\n${rows
            .map((row) => `- ${row.action_class}: ${row.used}/${row.max_actions}${row.expires_at ? `, until ${local(row.expires_at, timezone)}` : ""}${row.first_use_confirmed ? "" : " (first action confirms)"}`)
            .join("\n")}`
        : `Goal #${id} is ${run.autonomy} with no pre-approved classes. Every side effect asks.`;
    }
    case "approve":
    case "reject": {
      if (args[0] === "routine") {
        const id = Number(args[1]);
        if (!Number.isSafeInteger(id) || id <= 0) return `Usage: /${cmd} routine <routine-id>`;
        const result = cmd === "approve" ? approveRoutine(db, id, now, transport) : rejectRoutine(db, id, now, transport);
        if (!result.ok) return `Routine #${id} was not found or is no longer pending.`;
        return cmd === "approve"
          ? `Routine #${id} is active. /routine run ${id} starts it now${result.routine?.trigger ? ", and it will also run on its weekly slot" : ""}.`
          : `Discarded proposed routine #${id}.`;
      }
      if (args[0] === "run") {
        const id = Number(args[1]);
        if (!Number.isSafeInteger(id) || id <= 0) return `Usage: /${cmd} run <goal-action-id>`;
        const result =
          cmd === "approve"
            ? approveRunAction(db, id, { now, via: transport })
            : rejectRunAction(db, id, { now, via: transport });
        if (!result.ok) return `Goal action ${id} was not found or was already decided.`;
        if (cmd === "approve" && typeof runManager?.tick === "function")
          void Promise.resolve(runManager.tick()).catch(() => {});
        return cmd === "approve"
          ? `Approved goal action ${id}. Goal #${result.runId} is queued to continue.`
          : `Refused goal action ${id}. Goal #${result.runId} stays paused; /goal resume ${result.runId} continues without it.`;
      }
      const id = Number(args[0]);
      if (!Number.isSafeInteger(id) || id <= 0) return `Usage: /${cmd} <pending-action-id>`;
      if (!approvalService) return "The approval service is not available. Nothing was sent.";
      let result =
        cmd === "approve" ? await approvalService.approve(id, transport) : approvalService.reject(id, transport);
      // A plain "yes 12" may refer to a goal action rather than a message draft. If the
      // draft queue does not know that id, try the run-action ledger before refusing.
      if (!result.ok && result.code === "NOT_FOUND") {
        const goalAction =
          cmd === "approve"
            ? approveRunAction(db, id, { now, via: transport })
            : rejectRunAction(db, id, { now, via: transport });
        if (goalAction.ok) {
          if (cmd === "approve" && typeof runManager?.tick === "function")
            void Promise.resolve(runManager.tick()).catch(() => {});
          return cmd === "approve"
            ? `Approved goal action ${id}. Goal #${goalAction.runId} is queued to continue.`
            : `Refused goal action ${id}. Goal #${goalAction.runId} stays paused.`;
        }
      }
      if (result.ok)
        return cmd === "approve" ? `Approved and sent pending action #${id}.` : `Rejected pending action #${id}.`;
      if (result.code === "EXPIRED") return `Pending action #${id} expired. Nothing was sent.`;
      if (result.code === "RECIPIENT_NOT_ALLOWED")
        return `Recipient for pending action #${id} is no longer allowed. Nothing was sent.`;
      if (result.code === "APPROVAL_CHANNEL_REQUIRED")
        return `Pending action #${id} needs your approval on Telegram. Nothing was sent from here.`;
      if (result.code === "TOOL_NOT_ALLOWED")
        return `Pending action #${id} is no longer in the tool allowlist. Nothing was run.`;
      if (result.code === "TRANSPORT_UNAVAILABLE")
        return "The transport for that draft is unavailable. It remains pending; nothing was sent.";
      if (result.code === "SEND_FAILED")
        return `Sending pending action #${id} failed. It will not be retried automatically.`;
      return `Pending action #${id} was not found or was already decided. Nothing was sent.`;
    }
    case "edit": {
      const id = Number(args[0]);
      const text = args.slice(1).join(" ").trim();
      if (!Number.isSafeInteger(id) || id <= 0 || !text || text.length > 4000)
        return "Usage: /edit <pending-action-id> <replacement text>";
      if (!approvalService) return "The approval service is not available. Nothing was sent.";
      const result = approvalService.edit(id, text, transport);
      if (result.ok) return `Created replacement draft #${result.id}. Review it before approving; nothing was sent.`;
      if (result.code === "EXPIRED") return `Pending action #${id} expired. Nothing was sent.`;
      return `Pending action #${id} was not found or was already decided. Nothing was sent.`;
    }
    case "settings": {
      const [first, ...rest] = args;
      const sub = String(first || "").toLowerCase();
      if (!sub || sub === "list" || sub === "show") {
        const rows = listSettings({ db, env: process.env });
        return [
          "Configurable settings — say what should change and I'll propose it, then wait for your yes:",
          ...rows.map((row) => `· ${row.key} = ${row.value} — ${row.label}`),
        ].join("\n");
      }
      if (sub === "yes" || sub === "approve" || sub === "no" || sub === "reject") {
        const pending = pendingSettingProposal(db);
        if (!pending) return "There is no setting change waiting for a decision.";
        const decided = decideSettingProposal({ db, id: pending.id, approve: sub === "yes" || sub === "approve", via: transport });
        return decided.message || "Nothing was changed.";
      }
      const value = rest.join(" ").trim();
      if (!value) {
        const row = listSettings({ db, env: process.env }).find((entry) => entry.key === sub);
        return row ? `${row.key} = ${row.value} — ${row.label}. ${row.help}` : `There is no setting called ${sub}. /settings lists them.`;
      }
      const { proposeSetting } = await import("./settings.js");
      const proposed = proposeSetting({ db, env: process.env, key: sub, value });
      return proposed.message || "That value could not be proposed.";
    }
    case "model": {
      const raw = args.join(" ").trim();
      if (!raw || raw.toLowerCase() === "show" || raw.toLowerCase() === "list") {
        const chain = chatModelChain(db);
        return `Chat model: ${chain.length ? chain.join(", ") : "not configured"}\nUse /model <model-id> to change it, or /model reset to use the configured default.`;
      }
      if (raw.toLowerCase() === "reset") {
        db.prepare("DELETE FROM provider_routes WHERE task = 'chat'").run();
        audit(db, now, "provider_routes_updated", { tasks: ["chat"], action: "reset", source: transport });
        events?.emit("event", { type: "provider_routes", ts: now, tasks: ["chat"] });
        return chatModelChain(db).length
          ? "Chat model reset. The configured SPECTRA_ROUTE_CHAT chain is used again."
          : "Chat model reset, but SPECTRA_ROUTE_CHAT is empty. Set a model with /model <model-id> before chatting.";
      }
      const models = [...new Set(raw.split(/[,\s]+/).map((model) => model.trim()).filter(Boolean))];
      if (!models.length || models.length > 5 || models.some((model) => !MODEL_ID.test(model)))
        return "Usage: /model <model-id>[,<fallback-id>] — up to five IDs, e.g. anthropic/claude-haiku-5.5.";
      db.prepare(
        "INSERT INTO provider_routes(task, models, updated_at) VALUES ('chat', ?, ?) ON CONFLICT(task) DO UPDATE SET models = excluded.models, updated_at = excluded.updated_at",
      ).run(JSON.stringify(models), now);
      audit(db, now, "provider_routes_updated", { tasks: ["chat"], models, source: transport });
      events?.emit("event", { type: "provider_routes", ts: now, tasks: ["chat"] });
      return `Chat model set to ${models.join(", ")}. The next reply uses it; /model reset undoes it.`;
    }
    case "status": {
      const providerSet = Boolean(process.env.OPENROUTER_API_KEY);
      const routeCount = db.prepare("SELECT COUNT(*) AS count FROM provider_routes WHERE models != '[]'").get().count;
      return `Spectra database: ready\nOpenRouter key configured: ${providerSet ? "yes" : "no"}\nProvider routes configured: ${routeCount}`;
    }
    case "usage": {
      const snapshot = usageSnapshot({ db, env: process.env, now, timezone });
      const spend = await openRouterUsage({ env: process.env });
      const days = Number(args[0]) > 0 ? Number(args[0]) : 30;
      return `${formatUsage({ snapshot, spend })}\n\n${formatModelUsage(modelUsageReport(db, { days, now, timezone }))}`;
    }
    case "summarize": {
      if (!summarizeChat) return "Chat summarization is unavailable.";
      if (!args[0]) return "Usage: /summarize <allowed chat name or JID> [24h|7d|today].";
      return summarizeChat(args[0], args[1] || "24h");
    }
    case "chats": {
      const subcommand = String(args[0] || "list").toLowerCase();
      const jid = String(args[1] || "").trim();
      const validJid = /^(?:[0-9]{5,25}@(s[.]whatsapp[.]net|lid)|[0-9]{5,25}(?:-[0-9]{5,25})?@g[.]us)$/i.test(jid);
      if (subcommand === "enable") {
        if (!validJid) return "Usage: /chats enable <WhatsApp JID> [read|send|both] [retention-days]";
        const mode = String(args[2] || "read").toLowerCase();
        if (!["read", "send", "both"].includes(mode)) return "Choose access mode: read, send, or both.";
        const retentionDays = args[3] === undefined ? 30 : Number(args[3]);
        if (!Number.isSafeInteger(retentionDays) || retentionDays < 1 || retentionDays > 3650)
          return "Retention must be a whole number from 1 to 3650 days.";
        const existing = db.prepare("SELECT label, can_read, can_send FROM chat_access WHERE jid = ?").get(jid);
        const canRead = mode === "read" || mode === "both" ? 1 : Number(existing?.can_read || 0);
        const canSend = mode === "send" || mode === "both" ? 1 : Number(existing?.can_send || 0);
        db.prepare(
          "INSERT INTO chat_access(jid, label, can_read, can_send, retention_days, updated_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(jid) DO UPDATE SET can_read = excluded.can_read, can_send = excluded.can_send, retention_days = excluded.retention_days, updated_at = excluded.updated_at",
        ).run(jid, existing?.label || null, canRead, canSend, retentionDays, now);
        audit(db, now, "chat_access_updated", {
          jid,
          canRead: Boolean(canRead),
          canSend: Boolean(canSend),
          retentionDays,
        });
        events?.emit("event", {
          type: "chat_access",
          ts: now,
          jid,
          canRead: Boolean(canRead),
          canSend: Boolean(canSend),
        });
        return `Enabled ${mode} access for ${jid}; retention is ${retentionDays} days.`;
      }
      if (subcommand === "disable") {
        if (!validJid) return "Usage: /chats disable <WhatsApp JID>";
        const result = db
          .prepare("UPDATE chat_access SET can_read = 0, can_send = 0, updated_at = ? WHERE jid = ?")
          .run(now, jid);
        if (!result.changes) return `No access entry exists for ${jid}.`;
        audit(db, now, "chat_access_updated", { jid, canRead: false, canSend: false });
        events?.emit("event", { type: "chat_access", ts: now, jid, canRead: false, canSend: false });
        return `Disabled Spectra access for ${jid}. Existing chat history is kept until retention or purge.`;
      }
      if (subcommand !== "list") return "Usage: /chats [list|enable|disable]";
      const rows = db
        .prepare("SELECT jid, label, can_read, can_send, retention_days FROM chat_access ORDER BY label, jid")
        .all();
      return listRows(
        "Allowed chats",
        rows,
        (row) =>
          `- ${row.label || row.jid}: read=${Boolean(row.can_read)}, send=${Boolean(row.can_send)}, retention=${row.retention_days}d`,
      );
    }
    case "group": {
      const subcommand = String(args[0] || "list").toLowerCase();
      const jid = String(args[1] || "").trim();
      const validJid = /^[0-9]{5,25}(?:-[0-9]{5,25})?@g[.]us$/i.test(jid);
      if (subcommand === "list") {
        const rows = db
          .prepare("SELECT jid, label, can_read, group_level, group_muted, group_ambient, group_digest FROM chat_access WHERE jid LIKE '%@g.us' ORDER BY label, jid")
          .all();
        return listRows("Groups", rows, (row) => {
          const settings = groupSettings(db, row.jid);
          return `- ${row.label || row.jid}: ${settings.level}${settings.muted ? " (muted)" : ""}${settings.ambient ? ", ambient" : ""}${settings.digest ? ", digest" : ""}`;
        });
      }
      if (!["level", "ambient", "mute", "reactions", "digest", "purge"].includes(subcommand))
        return "Usage: /group [list|level|ambient|mute|reactions|digest|purge]";
      if (!validJid) return `Usage: /group ${subcommand} <group JID>${subcommand === "level" ? " <silent|responsive|social|active>" : subcommand === "purge" ? "" : " on|off"}`;
      const row = db.prepare("SELECT jid FROM chat_access WHERE jid = ? AND can_read = 1").get(jid);
      if (!row) return `No enabled group exists for ${jid}.`;
      if (subcommand === "purge") {
        const counts = purgeGroupData(db, jid);
        if (!counts) return `Nothing was purged for ${jid}.`;
        audit(db, now, "group_purged", { chat: "group", ...counts });
        events?.emit("event", { type: "chats_changed", ts: now });
        return `Purged ${counts.chat} messages, ${counts.guestTurns} guest turns, ${counts.summaries} summaries and ${counts.notes} notes for ${jid}.`;
      }
      if (subcommand === "level") {
        const level = String(args[2] || "").toLowerCase();
        if (!GROUP_LEVELS.includes(level)) return "Choose a level: silent, responsive, social, or active.";
        if (!setGroupLevel(db, jid, level, now)) return `Could not set ${jid} to ${level}.`;
        audit(db, now, "group_level_changed", { chat: "group", level });
        events?.emit("event", { type: "chats_changed", ts: now });
        return `${jid} is now ${level}.`;
      }
      const value = String(args[2] || "").toLowerCase();
      if (!["on", "off"].includes(value)) return `Usage: /group ${subcommand} <group JID> on|off`;
      const on = value === "on";
      const setter = {
        ambient: setGroupAmbient,
        mute: setGroupMuted,
        reactions: setGroupReactions,
        digest: setGroupDigest,
      }[subcommand];
      const label = { ambient: "ambient speech", mute: "mute", reactions: "reactions", digest: "digest" }[subcommand];
      if (!setter(db, jid, on, now)) return `Could not change ${label} for ${jid}.`;
      audit(db, now, "group_setting_changed", { chat: "group", setting: subcommand, on });
      events?.emit("event", { type: "chats_changed", ts: now });
      return `${label[0].toUpperCase()}${label.slice(1)} is ${on ? "on" : "off"} for ${jid}.`;
    }
    case "docs": {
      const rows = db.prepare("SELECT id, title, updated_at FROM documents ORDER BY updated_at DESC LIMIT 30").all();
      return listRows(
        "Documents",
        rows,
        (row) => `#${row.id} ${row.title} (updated ${local(row.updated_at, timezone)})`,
      );
    }
    default:
      return `Unknown Spectra command: ${cmd}\n\n${HELP}`;
  }
}
