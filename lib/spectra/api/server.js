import { createAgentStore } from "../agentTeam.js";
import { PROVIDERS, listConnections, removeConnection, saveConnection } from "../connections.js";
import { listDevices, redeemPairingCode, revokeDevice, verifyDeviceToken } from "../devices.js";
import { buildHome } from "./appHome.js";
import { createNoticeFeed } from "../appNotices.js";
import { createAppReads, normaliseChannelId } from "../appChat.js";
import { sharedIncognito } from "../incognito.js";
import { MAX_TITLE_CHARS } from "../channels.js";
import { createChannelStore } from "../channels.js";
import express from "express";
import path from "node:path";
import { createReadStream, existsSync } from "node:fs";
import { readFile, rm } from "node:fs/promises";
import { createDocumentFromBrief, getDocumentExport, reviseDocumentFromInstruction } from "../docs.js";
import { describeRule, listTaskRows } from "../tasks.js";
import {
  approvePlan,
  cancelRun,
  changePlan,
  createRun,
  getRun,
  listRunEvents,
  listRuns,
  listRunSteps,
  pauseRun,
  resolveBudgets,
  resumeRun,
} from "../runs.js";
import { buildApprovals, buildRunCards, buildRunDetail, buildTimeline } from "./appWork.js";
import {
  buildApprovals as buildCodeApprovals,
  buildDiff as buildCodeDiff,
  buildEvents as buildCodeEvents,
  buildRepos,
  buildSession as buildCodeSession,
  buildSessions,
  listRepoFolders,
} from "./appCode.js";
import { MODES } from "../coding/permissions.js";
import { buildTaste } from "./appTaste.js";
import { modelRequestLog, modelUsageReport, providerUsageReport } from "../modelUsage.js";
import { listChatModels } from "../providers/index.js";
import { buildTeam, createTeammate, dropTeammate, updateTeammate } from "./appTeam.js";
import { buildMemory } from "./appMemory.js";
import { buildActivity, buildApps, buildRules } from "./appControl.js";
import { buildRoutines } from "./appRoutines.js";
import { addStandingInstruction, dropStandingInstruction, readAgent, savePersonaText } from "./appAgent.js";
import { createRules, isKnownApp } from "../rules.js";
import { createPauseSwitch } from "../pause.js";
import { LEVELS as RESET_LEVELS, applyReset, previewReset } from "../reset.js";
import { dropLesson } from "../lessons.js";
import { addGrant, approveRunAction, listGrants, pendingActions, rejectRunAction } from "../autonomy.js";
import {
  approveRoutine,
  createRoutine,
  deleteRoutine,
  listRoutines,
  rejectRoutine,
  runRoutine,
  setRoutineEnabled,
} from "../routines.js";
import { BET_COLUMNS as BET_FIELDS, summariseBets } from "../betting.js";
import { EventEmitter } from "node:events";
import { z } from "zod";
import { createStudyStore } from "../studyStore.js";
import { getMellowFeatureSettings, saveMellowFeatureSettings } from "../mellow-settings.js";
import { getGroupSummary, groupCatchup, pendingGroupNotes, purgeGroupData, reviewGroupNote } from "../groupContext.js";
import {
  GROUP_LEVELS,
  groupSettings,
  setGroupAmbient,
  setGroupDigest,
  setGroupLevel,
  setGroupMuted,
  setGroupReactions,
} from "../groupParticipation.js";
import { countGroupOutbound } from "../groupStore.js";
import {
  constantTimeStringEqual,
  createSessionToken,
  csrfTokenForSession,
  hashSessionToken,
  verifyPassphrase,
  webApiEnabled,
  webAuthDisabled,
} from "./auth.js";

const SESSION_COOKIE = "spectra_session";
const LOGIN_WINDOW_MS = 15 * 60_000;
const MAX_LOGIN_ATTEMPTS = 5;
const TASKS = ["chat", "checkin", "summarize", "docs", "actions", "initiative", "router", "plan", "step", "critic", "rerank", "group"];
const emptyObject = z.object({}).strict();
const runActionSchema = z.object({}).strict();
const routineCreateSchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    phrase: z.string().trim().max(200).optional(),
    trigger: z
      .object({ kind: z.literal("weekly"), day: z.number().int().min(0).max(6), time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/) })
      .strict()
      .optional(),
    steps: z
      .array(z.object({ title: z.string().trim().min(1).max(120), instruction: z.string().trim().min(1).max(1200) }).strict())
      .min(1)
      .max(20),
    autonomy: z.enum(["observe", "draft", "act_with_approval"]).optional(),
  })
  .strict();
const watcherCreateSchema = z
  .object({
    kind: z.enum(["web", "email"]),
    target: z.string().trim().min(2).max(500),
    label: z.string().trim().max(120).optional(),
    condition: z.string().trim().max(300).optional(),
    interval_minutes: z.number().int().min(5).max(10_080).optional(),
  })
  .strict();
const runResumeSchema = z.object({ from_step: z.number().int().min(1).max(60).optional() }).strict();
const loginSchema = z.object({ passphrase: z.string().min(1).max(1024) }).strict();
const chatSchema = z.object({ text: z.string().trim().min(1).max(8000) }).strict();
const voiceSchema = z
  .object({
    text: z.string().trim().min(1).max(1200),
    emotion: z
      .object({ label: z.string().trim().max(40), intensity: z.number().min(0).max(1) })
      .strict()
      .optional(),
  })
  .strict();
const memoryCreateSchema = z
  .object({
    content: z.string().trim().min(1).max(4000),
    tags: z.array(z.string().trim().min(1).max(40)).max(10).optional(),
  })
  .strict();
const memoryPatchSchema = z
  .object({
    content: z.string().trim().min(1).max(4000).optional(),
    tags: z.array(z.string().trim().min(1).max(40)).max(10).optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0);
const goalCreateSchema = z.object({ title: z.string().trim().min(1).max(300) }).strict();
const runCreateSchema = z
  .object({
    goal: z.string().trim().min(1).max(2000),
    autonomy: z.enum(["observe", "draft", "act_with_approval", "pre_approved"]).optional(),
    max_steps: z.number().int().min(1).max(300).optional(),
    max_minutes: z.number().int().min(1).max(2880).optional(),
    deadline: z.string().datetime({ offset: true }).optional(),
    grants: z
      .array(
        z
          .object({
            action_class: z.enum([
              "draft",
              "write_local_files",
              "send_message",
              "send_email",
              "calendar_write",
              "external_mcp_write",
            ]),
            max_actions: z.number().int().min(1).max(100).optional(),
            expires_in_minutes: z.number().int().min(1).max(1440).optional(),
          })
          .strict(),
      )
      .max(6)
      .optional(),
  })
  .strict();
const goalPatchSchema = z
  .object({
    title: z.string().trim().min(1).max(300).optional(),
    status: z.enum(["open", "done", "dropped"]).optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0);
const winCreateSchema = z.object({ text: z.string().trim().min(1).max(1000) }).strict();
const betCreateSchema = z
  .object({
    selection: z.string().trim().min(2).max(200),
    odds: z.number().min(1.01).max(1000),
    market: z.string().trim().max(40).optional(),
    home: z.string().trim().max(80).optional(),
    away: z.string().trim().max(80).optional(),
    league: z.string().trim().max(80).optional(),
    kickoff: z.number().int().safe().optional(),
    units: z.number().min(0.1).max(20).optional(),
    stakeNaira: z.number().min(1).max(10_000_000).optional(),
    modelProb: z.number().min(0).max(1).optional(),
    edge: z.number().min(-1).max(10).optional(),
    notes: z.string().trim().max(300).optional(),
    source: z.enum(["manual", "chat", "preview"]).optional(),
  })
  .strict();
const betSettleSchema = z.object({ status: z.enum(["won", "lost", "void", "open"]) }).strict();
const winPatchSchema = z.object({ text: z.string().trim().min(1).max(1000) }).strict();
const reminderCreateSchema = z
  .object({ text: z.string().trim().min(1).max(1000), dueAt: z.number().int().safe() })
  .strict();
const reminderPatchSchema = z
  .object({ text: z.string().trim().min(1).max(1000).optional(), dueAt: z.number().int().safe().optional() })
  .strict()
  .refine((value) => Object.keys(value).length > 0);
const eventCreateSchema = z
  .object({
    title: z.string().trim().min(1).max(300),
    startsAt: z.number().int().safe(),
    endsAt: z.number().int().safe().nullable().optional(),
    notes: z.string().max(2000).nullable().optional(),
  })
  .strict();
const eventPatchSchema = z
  .object({
    title: z.string().trim().min(1).max(300).optional(),
    startsAt: z.number().int().safe().optional(),
    endsAt: z.number().int().safe().nullable().optional(),
    notes: z.string().max(2000).nullable().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0);
const providerRoutesSchema = z
  .object(Object.fromEntries(TASKS.map((task) => [task, z.array(z.string().trim().min(1).max(160)).max(5).optional()])))
  .strict();
const chatAccessSchema = z
  .object({
    jid: z.string().trim().min(1).max(256),
    label: z.string().trim().max(200).nullable().optional(),
    canRead: z.boolean().optional(),
    canSend: z.boolean().optional(),
    retentionDays: z.number().int().min(0).max(3650).optional(),
  })
  .strict();
const groupSettingsSchema = z
  .object({
    level: z.enum(GROUP_LEVELS).optional(),
    muted: z.boolean().optional(),
    ambient: z.boolean().optional(),
    reactions: z.boolean().optional(),
    digest: z.boolean().optional(),
    retentionDays: z.number().int().min(1).max(3650).optional(),
    imageReading: z.boolean().optional(),
    mediaReading: z.boolean().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0);
const groupNoteDecisionSchema = z.object({ status: z.enum(["approved", "dismissed"]) }).strict();
const documentCreateSchema = z
  .object({
    title: z.string().trim().min(1).max(300),
    brief: z.string().trim().min(1).max(4000),
    format: z.enum(["docx", "pdf", "md"]).optional(),
  })
  .strict();
const documentReviseSchema = z
  .object({ instruction: z.string().trim().min(1).max(2000), format: z.enum(["docx", "pdf", "md"]).optional() })
  .strict();
const documentRenameSchema = z.object({ title: z.string().trim().min(1).max(300) }).strict();
const moodCreateSchema = z
  .object({ label: z.string().trim().min(1).max(40), intensity: z.number().min(0).max(1) })
  .strict();
const mellowSettingsSchema = z
  .object({
    sudoUsers: z
      .array(
        z
          .string()
          .trim()
          .regex(/^(?:\d{5,20}|\d{5,20}@(s\.whatsapp\.net|lid))$/i),
      )
      .max(200),
    groupPermissions: z
      .array(
        z
          .object({
            jid: z
              .string()
              .trim()
              .regex(/^[0-9]{5,25}(?:-[0-9]{5,25})?@g[.]us$/i),
            commands: z.array(z.string().trim().min(1).max(64)).max(200),
          })
          .strict(),
      )
      .max(300),
    features: z
      .object({
        autoStatus: z.boolean(),
        reactions: z.boolean(),
        alwaysOnline: z.boolean(),
        activePresence: z.boolean(),
        readReceipts: z.boolean(),
      })
      .strict(),
  })
  .strict()
  .refine(
    (value) =>
      new Set(value.sudoUsers).size === value.sudoUsers.length &&
      new Set(value.groupPermissions.map(({ jid }) => jid)).size === value.groupPermissions.length,
  );

function sendError(res, status, code, message) {
  return res.status(status).json({ error: { code, message } });
}

function validateBody(schema, req, res) {
  const result = schema.safeParse(req.body);
  if (!result.success) {
    sendError(res, 400, "INVALID_REQUEST", "Request body did not match the expected schema.");
    return null;
  }
  return result.data;
}

function parseId(value) {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function parseLimit(value, fallback = 50, maximum = 100) {
  if (value === undefined) return fallback;
  const limit = Number(value);
  return Number.isSafeInteger(limit) && limit > 0 ? Math.min(limit, maximum) : null;
}

function audit(db, timestamp, actor, event, detail = {}) {
  db.prepare("INSERT INTO audit_log(ts, actor, event, detail) VALUES (?, ?, ?, ?)").run(
    timestamp,
    actor,
    event,
    JSON.stringify(detail),
  );
}

function parseCookies(header = "") {
  const cookies = new Map();
  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 1) continue;
    const name = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();
    try {
      cookies.set(name, decodeURIComponent(value));
    } catch {
      // Ignore malformed cookie values.
    }
  }
  return cookies;
}

function setSessionCookie(res, token, ttlSeconds, secure) {
  const attributes = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    "Path=/api",
    "HttpOnly",
    "SameSite=Strict",
    `Max-Age=${ttlSeconds}`,
  ];
  if (secure) attributes.push("Secure");
  res.setHeader("Set-Cookie", attributes.join("; "));
}

function clearSessionCookie(res, secure) {
  const attributes = [`${SESSION_COOKIE}=`, "Path=/api", "HttpOnly", "SameSite=Strict", "Max-Age=0"];
  if (secure) attributes.push("Secure");
  res.setHeader("Set-Cookie", attributes.join("; "));
}

function csrfMatches(actual, expected) {
  return constantTimeStringEqual(actual, expected);
}

function publicError(error) {
  if (error?.code === "NO_MODEL_CONFIGURED")
    return { status: 503, code: "NO_MODEL_CONFIGURED", message: "No model is configured for this task." };
  if (error?.code === "INVALID_ACTION")
    return { status: 400, code: "INVALID_ACTION", message: "The requested action was invalid." };
  return { status: 500, code: "INTERNAL_ERROR", message: "The request could not be completed." };
}

export function createSpectraApi({
  db,
  runtime = null,
  env = process.env,
  now = Date.now,
  secureCookie = true,
  mellow = {},
  docsRoot,
  audioRoot,
  whatsapp = null,
  betting = null,
  webRoot = null,
  appFiles = null,
  library = null,
  feed = null,
  computer = null,
  brief = null,
} = {}) {
  if (!db) throw new TypeError("Spectra API requires a database");
  async function getMellowAdapter() {
    const required = [
      "loadSudoUsers",
      "saveSudoUsers",
      "getAllPermissions",
      "replaceAllPermissions",
      "loadStatusConfig",
      "setStatusConfig",
      "getCommands",
    ];
    if (required.every((key) => typeof mellow[key] === "function")) return mellow;
    const [commandModule, permissionModule, sudoModule, utilsModule] = await Promise.all([
      import("../../command.js"),
      import("../../perm.js"),
      import("../../sudo.js"),
      import("../../index.js"),
    ]);
    return {
      loadSudoUsers: sudoModule.loadSudoUsers,
      saveSudoUsers: sudoModule.saveSudoUsers,
      getAllPermissions: permissionModule.getAllPermissions,
      replaceAllPermissions: permissionModule.replaceAllPermissions,
      loadStatusConfig: utilsModule.loadStatusConfig,
      setStatusConfig: utilsModule.setStatusConfig,
      getCommands: () => Array.from(commandModule.commandHandler.commands.values()).map(({ command }) => command),
      ...mellow,
    };
  }
  const app = express();
  const events = new EventEmitter();
  const loginAttempts = new Map();
  let activeRuntime = runtime;
  const sessionDays = Math.max(1, Math.min(30, Number.parseInt(env.SPECTRA_WEB_SESSION_DAYS || "7", 10) || 7));
  const sessionTtlSeconds = sessionDays * 24 * 60 * 60;
  const passphraseHash = env.SPECTRA_WEB_PASSPHRASE_HASH || "";
  // Local mode is an explicit opt-in for a single owner on his own machine: the API
  // still refuses cross-origin writes (a CSRF header is required), but it no longer
  // asks for a passphrase. It is never the default, since everything behind /api is
  // private and approving a draft can send a real message.
  const authDisabled = webAuthDisabled(env);
  const localToken = "local-owner";
  const csrfSecret = passphraseHash || (authDisabled ? "spectra-local-mode" : "spectra-web-auth-not-configured");
  const localSession = () => ({
    token: localToken,
    id: localToken,
    expiresAt: null,
    csrfToken: csrfTokenForSession(localToken, csrfSecret),
  });
  const allowedOrigin = String(env.SPECTRA_WEB_ORIGIN || "").trim();
  let latestWhatsAppQr = null;

  function emit(type, detail = {}) {
    const event = { type, ts: Number(now()), ...detail };
    (activeRuntime?.events || events).emit("event", event);
  }

  function currentIp(req) {
    return String(req.socket?.remoteAddress || "unknown").slice(0, 128);
  }

  const bearerTokenOf = (req) => /^Bearer\s+(spd_[a-f0-9]{64})$/i.exec(String(req.get("authorization") || ""))?.[1]?.toLowerCase() ?? "";

  function requireSession(req, res, next) {
    if (authDisabled) {
      // Reads are open here, but a write still has to prove it is not a stray web page: a browser
      // sends the CSRF header, and a paired phone sends its token. A token that does not check out
      // is treated as no token, so it never makes a write easier than it was.
      const token = bearerTokenOf(req);
      const device = token ? verifyDeviceToken(db, token, Number(now())) : null;
      req.spectraSession = device ? { bearer: true, device, id: `device:${device.id}`, csrfToken: "" } : localSession();
      return next();
    }
    // A paired phone signs in with its own bearer token instead of a cookie. It is not a
    // browser, so there is no CSRF to guard against; the token is what it proves.
    const bearer = bearerTokenOf(req);
    if (bearer) {
      const device = verifyDeviceToken(db, bearer, Number(now()));
      if (!device) return sendError(res, 401, "UNAUTHORIZED", "This phone is no longer paired.");
      req.spectraSession = { bearer: true, device, id: `device:${device.id}`, csrfToken: "" };
      return next();
    }
    const token = parseCookies(req.headers.cookie).get(SESSION_COOKIE);
    if (!token || !/^[a-f\d]{64}$/i.test(token)) {
      clearSessionCookie(res, secureCookie);
      return sendError(res, 401, "UNAUTHORIZED", "Authentication is required.");
    }
    const tokenHash = hashSessionToken(token);
    const session = db
      .prepare("SELECT id, expires_at FROM web_sessions WHERE id = ? AND expires_at > ?")
      .get(tokenHash, Number(now()));
    if (!session) {
      clearSessionCookie(res, secureCookie);
      return sendError(res, 401, "UNAUTHORIZED", "Authentication is required.");
    }
    req.spectraSession = {
      token,
      id: tokenHash,
      expiresAt: session.expires_at,
      csrfToken: csrfTokenForSession(token, csrfSecret),
    };
    return next();
  }

  function requireCsrf(req, res, next) {
    if (req.spectraSession?.bearer) return next();
    if (!req.spectraSession || !csrfMatches(req.get("X-Spectra-CSRF"), req.spectraSession.csrfToken)) {
      return sendError(res, 403, "CSRF_REQUIRED", "A valid X-Spectra-CSRF header is required.");
    }
    return next();
  }

  app.disable("x-powered-by");
  app.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Cache-Control", "no-store");
    const origin = req.get("Origin");
    if (origin) {
      // The page the owner is looking at is always allowed to fetch its own files: Chrome
      // sends Origin even for a module script it asks for from the very same server, and
      // refusing that made the dashboard a blank screen whenever no allowed origin was
      // configured. Only a genuinely foreign origin is turned away.
      const originHost = (() => {
        try {
          return new URL(origin).host.toLowerCase();
        } catch {
          return "";
        }
      })();
      const sameHost = originHost !== "" && originHost === String(req.get("host") || "").toLowerCase();
      const configured = allowedOrigin && origin === allowedOrigin;
      if (!sameHost && !configured)
        return sendError(res, 403, "ORIGIN_NOT_ALLOWED", "This origin is not allowed.");
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Access-Control-Allow-Credentials", "true");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Spectra-CSRF");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
      res.setHeader("Vary", "Origin");
    }
    if (req.method === "OPTIONS") return res.sendStatus(204);
    return next();
  });
  app.use(express.json({ limit: "64kb", strict: true }));

  app.post("/api/login", async (req, res) => {
    if (authDisabled) {
      const session = localSession();
      return res.json({ authenticated: true, csrfToken: session.csrfToken, expiresAt: null, authDisabled: true });
    }
    if (!passphraseHash) return sendError(res, 503, "WEB_AUTH_NOT_CONFIGURED", "Web authentication is not configured.");
    const body = validateBody(loginSchema, req, res);
    if (!body) return;
    const ip = currentIp(req);
    const timestamp = Number(now());
    let state = loginAttempts.get(ip);
    if (state?.lockedUntil > timestamp) {
      return sendError(res, 429, "RATE_LIMITED", "Too many failed login attempts. Try again later.");
    }
    if (!state || timestamp - state.windowStart >= LOGIN_WINDOW_MS) {
      state = { count: 0, windowStart: timestamp, lockedUntil: 0 };
      loginAttempts.set(ip, state);
    }
    if (state.count >= MAX_LOGIN_ATTEMPTS) {
      state.lockedUntil = timestamp + LOGIN_WINDOW_MS;
      audit(db, timestamp, "system", "login_lockout", { ip });
      return sendError(res, 429, "RATE_LIMITED", "Too many failed login attempts. Try again later.");
    }
    state.count += 1;

    const valid = await verifyPassphrase(body.passphrase, passphraseHash);
    if (!valid) {
      if (state.count >= MAX_LOGIN_ATTEMPTS) {
        state.lockedUntil = timestamp + LOGIN_WINDOW_MS;
        audit(db, timestamp, "system", "login_lockout", { ip });
      } else {
        audit(db, timestamp, "system", "login_failed", { ip, attempts: state.count });
      }
      return sendError(res, 401, "INVALID_CREDENTIALS", "Passphrase was not accepted.");
    }

    loginAttempts.delete(ip);
    db.prepare("DELETE FROM web_sessions WHERE expires_at <= ?").run(timestamp);
    const token = createSessionToken();
    const expiresAt = timestamp + sessionTtlSeconds * 1000;
    const tokenHash = hashSessionToken(token);
    db.prepare("INSERT INTO web_sessions(id, created_at, expires_at, ip, user_agent) VALUES (?, ?, ?, ?, ?)").run(
      tokenHash,
      timestamp,
      expiresAt,
      ip,
      String(req.get("User-Agent") || "").slice(0, 512),
    );
    audit(db, timestamp, "owner", "login_success", { ip });
    setSessionCookie(res, token, sessionTtlSeconds, secureCookie);
    return res.json({ authenticated: true, csrfToken: csrfTokenForSession(token, csrfSecret), expiresAt });
  });

  // Pairing is the one call a phone makes before it has a token, so it sits before the
  // session check, with its own limit: five tries a minute from one address, and the
  // code store locks everyone out after ten wrong guesses in ten minutes.
  const pairAttempts = new Map();
  app.post("/api/pair", (req, res) => {
    const ip = currentIp(req);
    const stamp = Number(now());
    const window = pairAttempts.get(ip);
    if (!window || stamp - window.start >= 60_000) pairAttempts.set(ip, { start: stamp, count: 1 });
    else if (++window.count > 5) return sendError(res, 429, "RATE_LIMITED", "Too many tries. Wait a minute.");
    if (pairAttempts.size > 500) pairAttempts.delete(pairAttempts.keys().next().value);
    const body = validateBody(z.object({ code: z.string().min(4).max(20), name: z.string().max(60).optional() }).strict(), req, res);
    if (!body) return;
    const paired = redeemPairingCode(db, body.code, body.name, stamp);
    if (!paired.ok) return sendError(res, paired.code === "PAIRING_LOCKED" ? 429 : 401, paired.code, paired.message);
    return res.json({ ok: true, token: paired.token, deviceId: paired.deviceId, name: paired.name });
  });

  app.use("/api", requireSession);
  app.get("/api/audio/:filename", async (req, res) => {
    const filename = String(req.params.filename || "");
    /* The providers disagree on the container: ElevenLabs and OpenRouter write MP3,
     * Groq writes WAV, so both are first-class here. */
    if (!/^[0-9a-f-]{36}\.(mp3|wav)$/i.test(filename))
      return sendError(res, 400, "INVALID_AUDIO_ID", "Audio file name is invalid.");
    const root = path.resolve(audioRoot || path.resolve(process.cwd(), "data/audio"));
    const filePath = path.resolve(root, filename);
    if (path.dirname(filePath) !== root) return sendError(res, 400, "INVALID_AUDIO_ID", "Audio file name is invalid.");
    try {
      const audio = await readFile(filePath);
      res.setHeader("Content-Type", /\.wav$/i.test(filename) ? "audio/wav" : "audio/mpeg");
      res.setHeader("Cache-Control", "private, no-store");
      res.setHeader("X-Content-Type-Options", "nosniff");
      return res.send(audio);
    } catch {
      return sendError(res, 404, "AUDIO_NOT_FOUND", "Audio file was not found.");
    }
  });
  app.post("/api/logout", requireCsrf, (req, res) => {
    // There is no session to end in local mode; signing out would only hide the
    // dashboard from the one person allowed to use it.
    if (authDisabled) return res.json({ authenticated: true, authDisabled: true });
    const timestamp = Number(now());
    db.prepare("DELETE FROM web_sessions WHERE id = ?").run(req.spectraSession.id);
    audit(db, timestamp, "owner", "logout", {});
    clearSessionCookie(res, secureCookie);
    emit("auth", { authenticated: false });
    return res.json({ authenticated: false });
  });
  app.get("/api/me", (req, res) =>
    res.json({
      authenticated: true,
      csrfToken: req.spectraSession.csrfToken,
      expiresAt: req.spectraSession.expiresAt,
      authDisabled,
    }),
  );

  app.get("/api/status", (req, res) => {
    const current = activeRuntime;
    return res.json({
      enabled: env.SPECTRA_ENABLED !== "false",
      transports: {
        whatsapp: Boolean(current?.whatsapp?.isConnected?.()),
        telegram: Boolean(current?.telegram?.isConnected?.()),
      },
      providerKeySet: Boolean(env.OPENROUTER_API_KEY),
      ttsConfigured: Boolean(current?.tts && env.ELEVENLABS_API_KEY && env.ELEVENLABS_VOICE_ID),
      uptimeSeconds: Math.floor(process.uptime()),
      authDisabled,
      webApiEnabled: webApiEnabled(env),
    });
  });

  /**
   * Work that is running without him watching: scheduled tasks with the run in flight,
   * and the background workers a message just handed out. Read-only, like the rest of
   * the dashboard's view of her.
   */
  app.get("/api/missions", (req, res) => {
    const timezone = env.TIMEZONE || "Africa/Lagos";
    const tasks = (() => {
      try {
        return listTaskRows(db, { finishedSince: Date.now() - 24 * 60 * 60 * 1000 }).map((row) => ({
          id: row.id,
          title: row.title,
          when: describeRule(row.rule, timezone),
          status: row.status,
          next_run_at: row.next_run_at || null,
          last_run_at: row.last_run_at || null,
          last_status: row.last_status || null,
          runs: row.run_count,
          output: row.output,
          target: row.target_label || null,
          waiting_for_approval: Boolean(row.progress?.pending),
          where_it_got_to: row.progress?.steps?.length ? row.progress.steps[row.progress.steps.length - 1].note : null,
        }));
      } catch {
        return [];
      }
    })();
    const runs = (() => {
      try {
        return db
          .prepare(
            "SELECT r.id, r.task_id, r.started_at, r.status, r.step, r.note, t.title " +
              "FROM task_runs r JOIN tasks t ON t.id = r.task_id WHERE r.status = 'running' ORDER BY r.started_at DESC LIMIT 10",
          )
          .all();
      } catch {
        return [];
      }
    })();
    const workers = activeRuntime?.background?.running?.() || [];
    return res.json({ tasks, runs, workers, timezone });
  });

  /** Long goal runs, the owner's own view. Read-only except for pause/resume/cancel. */
  app.get("/api/runs", (req, res) => {
    const rows = listRuns(db, { finishedSince: Date.now() - 24 * 60 * 60 * 1000, limit: 20 }).map((row) => {
      const steps = listRunSteps(db, row.id);
      return {
        id: row.id,
        goal: row.goal,
        state: row.state,
        plan: row.plan_summary,
        steps_done: steps.filter((step) => step.status === "done").length,
        steps_total: steps.length,
        current: steps.find((step) => step.status === "active")?.title || null,
        failure: row.failure_reason,
        result: row.result ? row.result.slice(0, 1200) : null,
        cost_usd: row.cost_known ? Number(Number(row.cost_usd).toFixed(4)) : null,
        deadline_at: row.deadline_at,
        created_at: row.created_at,
        updated_at: row.updated_at,
      };
    });
    return res.json({ runs: rows });
  });

  app.get("/api/runs/:id", (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) return res.status(400).json({ error: { code: "BAD_ID", message: "Unknown run id." } });
    const run = getRun(db, id);
    if (!run) return res.status(404).json({ error: { code: "RUN_UNKNOWN", message: "That goal run does not exist." } });
    return res.json({
      run: {
        ...run,
        cost_usd: run.cost_known ? Number(Number(run.cost_usd).toFixed(4)) : null,
      },
      events: listRunEvents(db, id, 40),
      grants: listGrants(db, id),
      actions: pendingActions(db, id),
    });
  });

  /** The owner's queue of goal actions that need a yes. */
  app.get("/api/run-actions", (req, res) => {
    const status = ["pending", "approved", "rejected", "executed", "failed"].includes(String(req.query.status || ""))
      ? String(req.query.status)
      : "pending";
    const items = db.prepare("SELECT * FROM run_actions WHERE status = ? ORDER BY id DESC LIMIT 100").all(status);
    return res.json({ items });
  });

  for (const [action, handler] of [
    ["approve", approveRunAction],
    ["reject", rejectRunAction],
  ]) {
    app.post(`/api/run-actions/:id/${action}`, requireCsrf, (req, res) => {
      if (!validateBody(runActionSchema, req, res)) return;
      const id = parseId(req.params.id);
      if (!id) return sendError(res, 400, "INVALID_ID", "id must be a positive integer.");
      const result = handler(db, id, { now: Date.now(), via: "web" });
      if (!result.ok) {
        return sendError(
          res,
          result.code === "ACTION_UNKNOWN" ? 404 : 409,
          result.code,
          result.code === "ACTION_UNKNOWN" ? "Goal action was not found." : "That goal action was already decided.",
        );
      }
      if (action === "approve" && typeof activeRuntime?.runs?.tick === "function")
        void Promise.resolve(activeRuntime.runs.tick()).catch(() => {});
      emit("run_action", { id, status: action === "approve" ? "approved" : "rejected", runId: result.runId });
      return res.json({ ok: true, id, runId: result.runId });
    });
  }

  app.post("/api/runs", requireCsrf, (req, res) => {
    const parsed = runCreateSchema.safeParse(req.body ?? {});
    if (!parsed.success)
      return res.status(400).json({ error: { code: "INVALID_RUN", message: "A goal needs a sentence saying what to achieve." } });
    if (env.SPECTRA_AUTONOMY_KILL === "1" || env.SPECTRA_AUTONOMY_KILL === "true")
      return res.status(409).json({ error: { code: "AUTONOMY_OFF", message: "Long-running work is switched off." } });
    const defaults = resolveBudgets(env);
    const autonomy = parsed.data.autonomy || "act_with_approval";
    const grants = parsed.data.grants || [];
    if (autonomy === "pre_approved" && !grants.length)
      return res.status(400).json({
        error: { code: "AUTONOMY_NO_GRANTS", message: "A pre-approved run needs at least one action class the owner names." },
      });
    const created = createRun(db, {
      goal: parsed.data.goal,
      autonomy,
      origin: "goal",
      deadlineAt: parsed.data.deadline ? Date.parse(parsed.data.deadline) : null,
      budgets: {
        ...defaults,
        ...(parsed.data.max_steps ? { maxSteps: Math.min(parsed.data.max_steps, defaults.maxSteps) } : {}),
        ...(parsed.data.max_minutes ? { maxMinutes: Math.min(parsed.data.max_minutes, defaults.maxMinutes) } : {}),
      },
    });
    if (!created.ok) return res.status(400).json({ error: { code: created.code, message: created.message } });
    for (const grant of grants) {
      const added = addGrant(db, {
        runId: created.id,
        actionClass: grant.action_class,
        maxActions: grant.max_actions ?? 1,
        expiresAt: grant.expires_in_minutes ? Date.now() + grant.expires_in_minutes * 60_000 : null,
        now: Date.now(),
      });
      if (!added.ok) {
        cancelRun(db, created.id, Date.now(), "invalid-grant");
        return res.status(400).json({ error: { code: added.code, message: "That action class cannot be pre-approved." } });
      }
    }
    if (typeof activeRuntime?.runs?.tick === "function") void Promise.resolve(activeRuntime.runs.tick()).catch(() => {});
    return res.status(201).json({ ok: true, id: created.id, autonomy, grants: listGrants(db, created.id).length });
  });

  for (const [action, handler] of [
    ["pause", pauseRun],
    ["resume", resumeRun],
    ["cancel", cancelRun],
  ]) {
    app.post(`/api/runs/:id/${action}`, requireCsrf, (req, res) => {
      const id = Number(req.params.id);
      if (!Number.isSafeInteger(id) || id <= 0) return res.status(400).json({ error: { code: "BAD_ID", message: "Unknown run id." } });
      let fromStep = null;
      if (action === "resume") {
        const parsed = runResumeSchema.safeParse(req.body ?? {});
        if (!parsed.success)
          return res.status(400).json({ error: { code: "INVALID_RESUME", message: "from_step must be a step number." } });
        fromStep = parsed.data.from_step || null;
      }
      const result =
        action === "resume"
          ? resumeRun(db, id, Date.now(), { fromStep, owner: true })
          : handler(db, id, Date.now(), `web:${action}`);
      if (!result.ok) {
        const reasons = {
          RUN_NOT_PAUSED: "That task is not paused or failed, so there is nothing to pick up.",
          PLAN_NOT_APPROVED: "Its plan has not been approved yet. Go ahead on the plan first.",
          RUN_OUT_OF_TIME: "That task ran out of time and cannot be extended.",
        };
        return res.status(409).json({ error: { code: result.code, message: reasons[result.code] ?? "That goal run is not in a state where that is possible." } });
      }
      if (action === "resume" && typeof activeRuntime?.runs?.tick === "function") void Promise.resolve(activeRuntime.runs.tick()).catch(() => {});
      return res.json({ ok: true, id });
    });
  }

  /* ------------------------------------------------------------- routines ---- */
  app.get("/api/routines", (req, res) => res.json({ items: listRoutines(db) }));
  app.post("/api/routines", requireCsrf, (req, res) => {
    const body = validateBody(routineCreateSchema, req, res);
    if (!body) return;
    const result = createRoutine(db, body, Number(now()));
    if (!result.ok) return sendError(res, 400, result.code, result.message || "That routine was not valid.");
    return res.status(201).json({ id: result.id, status: "pending", confirmation: result.confirmation });
  });
  for (const [action, handler] of [
    ["approve", approveRoutine],
    ["reject", rejectRoutine],
    ["delete", deleteRoutine],
  ]) {
    app.post(`/api/routines/:id/${action}`, requireCsrf, (req, res) => {
      const id = parseId(req.params.id);
      if (!id) return sendError(res, 400, "INVALID_ID", "id must be a positive integer.");
      const result = handler(db, id, Number(now()), "web");
      if (!result.ok) return sendError(res, result.code === "ROUTINE_UNKNOWN" ? 404 : 409, result.code, "That routine cannot do that now.");
      return res.json({ ok: true, id, routine: result.routine || null });
    });
  }
  app.post("/api/routines/:id/run", requireCsrf, (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return sendError(res, 400, "INVALID_ID", "id must be a positive integer.");
    const result = runRoutine(db, id, { now: Number(now()), env });
    if (!result.ok) return sendError(res, result.code === "ROUTINE_UNKNOWN" ? 404 : 409, result.code, result.message || "That routine cannot run now.");
    if (typeof activeRuntime?.runs?.tick === "function") void Promise.resolve(activeRuntime.runs.tick()).catch(() => {});
    return res.status(201).json({ ok: true, runId: result.id });
  });

  /* ------------------------------------------------------------ watchers ---- */
  // Which phones are paired. Managing them takes a browser session: a phone cannot
  // revoke the others, so a stolen one cannot lock the owner out of his own devices.
  app.get("/api/devices", (req, res) => res.json({ items: listDevices(db) }));
  app.delete("/api/devices/:id", requireCsrf, (req, res) => {
    if (req.spectraSession?.bearer) return sendError(res, 403, "FORBIDDEN", "A paired phone cannot unpair another.");
    const id = parseId(req.params.id);
    if (!id) return sendError(res, 400, "INVALID_ID", "That is not a device number.");
    return res.json({ ok: true, removed: revokeDevice(db, id, Number(now())) });
  });
  app.get("/api/agents", (req, res) => res.json({ items: createAgentStore(db).list() }));
  // What she told him without being asked, with a cursor so a phone that was asleep can catch up.
  app.get("/api/app/notices", (req, res) => {
    const after = req.query.after === undefined ? 0 : Number(req.query.after);
    if (!Number.isSafeInteger(after) || after < 0) return sendError(res, 400, "INVALID_QUERY", "after must be a number from 0 up.");
    const limit = parseLimit(req.query.limit, 50, 200);
    if (!limit) return sendError(res, 400, "INVALID_QUERY", "limit must be a positive integer.");
    const feed = activeRuntime?.notices ?? createNoticeFeed(db, { now: () => Number(now()) });
    return res.json({ items: feed.since(after, limit), latestId: feed.latestId() });
  });
  // Her work, as the phone shows it: what happened, what is running, what waits for a yes.
  app.get("/api/app/timeline", (req, res) =>
    res.json(buildTimeline(db, { since: Number(req.query.since) || 0, now: Number(now()), timezone: env.TIMEZONE || "Africa/Lagos" })),
  );
  app.get("/api/app/runs", (req, res) => res.json({ items: buildRunCards(db, { now: Number(now()) }) }));
  app.get("/api/app/runs/:id", (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return sendError(res, 400, "INVALID_ID", "id must be a positive integer.");
    const detail = buildRunDetail(db, id);
    return detail ? res.json(detail) : sendError(res, 404, "RUN_UNKNOWN", "That task does not exist.");
  });
  app.get("/api/app/approvals", (req, res) => res.json({ items: buildApprovals(db, { now: Number(now()) }) }));


  /* Coding sessions: the loop lives in the runner on the runtime; these routes only read its
     state and send it the owner's answers. */
  const codeRunner = () => activeRuntime?.codeRunner ?? null;
  const codeOff = (res) => sendError(res, 503, "CODE_OFF", "Coding is not running on this server.");
  const codeStartSchema = z
    .object({ repo: z.string().trim().min(1).max(120), mode: z.enum(MODES).optional(), goal: z.string().trim().min(1).max(2000) })
    .strict();
  const codeModeSchema = z.object({ mode: z.enum(MODES) }).strict();
  const codeAllowSchema = z.object({ allow: z.boolean() }).strict();
  const codeWorkspace = () => env.SPECTRA_WORKSPACE || null;
  /** A repo is a folder directly under the workspace; a name with a separator is never one. */
  const codeRepoPath = (name) => {
    const root = codeWorkspace();
    if (!root || !/^[\w.-]+$/.test(name) || name === "." || name === "..") return null;
    return listRepoFolders(root).includes(name) ? path.join(root, name) : null;
  };

  app.get("/api/code/repos", (req, res) => {
    if (!codeRunner()) return codeOff(res);
    return res.json({ items: buildRepos(db, { root: codeWorkspace() }) });
  });
  app.get("/api/code/sessions", (req, res) => {
    if (!codeRunner()) return codeOff(res);
    return res.json({ items: buildSessions(db, { limit: req.query.limit }) });
  });
  app.post("/api/code/sessions", requireCsrf, (req, res) => {
    const runner = codeRunner();
    if (!runner) return codeOff(res);
    const body = validateBody(codeStartSchema, req, res);
    if (!body) return;
    if (typeof runner.hasRoute === "function" && !runner.hasRoute())
      return sendError(res, 409, "NO_CODE_ROUTE", "No model is set for coding. Set SPECTRA_ROUTE_CODE first.");
    const repoPath = codeRepoPath(body.repo);
    if (!repoPath) return sendError(res, 404, "NO_SUCH_REPO", "That is not a repository under the workspace.");
    const started = runner.start({ repoPath, repo: body.repo, mode: body.mode, goal: body.goal, origin: "app" });
    if (!started.ok)
      return sendError(res, started.code === "SESSION_ACTIVE" ? 400 : started.code === "NO_SUCH_REPO" ? 404 : 409, started.code, started.message);
    return res.status(202).json({ sessionId: started.sessionId });
  });
  const codeSessionId = (req, res) => {
    const id = parseId(req.params.id);
    if (!id) sendError(res, 400, "INVALID_ID", "id must be a positive integer.");
    return id;
  };
  app.get("/api/code/sessions/:id", (req, res) => {
    if (!codeRunner()) return codeOff(res);
    const id = codeSessionId(req, res);
    if (!id) return;
    const session = buildCodeSession(db, id);
    return session ? res.json(session) : sendError(res, 404, "SESSION_UNKNOWN", "That session does not exist.");
  });
  app.get("/api/code/sessions/:id/events", (req, res) => {
    if (!codeRunner()) return codeOff(res);
    const id = codeSessionId(req, res);
    if (!id) return;
    return res.json({ items: buildCodeEvents(db, id, { afterSeq: req.query.afterSeq }) });
  });
  app.get("/api/code/sessions/:id/diff", (req, res) => {
    if (!codeRunner()) return codeOff(res);
    const id = codeSessionId(req, res);
    if (!id) return;
    const session = buildCodeSession(db, id, { events: 1 });
    if (!session) return sendError(res, 404, "SESSION_UNKNOWN", "That session does not exist.");
    if (!session.repoPath) return sendError(res, 409, "NO_REPO_PATH", "That session has no repository folder.");
    try {
      return res.json(buildCodeDiff(session.repoPath));
    } catch {
      return sendError(res, 409, "DIFF_FAILED", "I could not read the diff for that repository.");
    }
  });
  app.post("/api/code/sessions/:id/mode", requireCsrf, (req, res) => {
    const runner = codeRunner();
    if (!runner) return codeOff(res);
    const id = codeSessionId(req, res);
    if (!id) return;
    const body = validateBody(codeModeSchema, req, res);
    if (!body) return;
    const changed = runner.setMode(id, body.mode);
    return changed.ok ? res.json({ ok: true }) : sendError(res, 409, changed.code, changed.message);
  });
  app.post("/api/code/sessions/:id/stop", requireCsrf, (req, res) => {
    const runner = codeRunner();
    if (!runner) return codeOff(res);
    const id = codeSessionId(req, res);
    if (!id) return;
    const stopped = runner.stop(id);
    return stopped.ok ? res.status(202).json({ ok: true }) : sendError(res, 409, stopped.code, stopped.message);
  });
  app.get("/api/code/approvals", (req, res) => {
    if (!codeRunner()) return codeOff(res);
    return res.json({ items: buildCodeApprovals(db, { status: String(req.query.status || "pending") }) });
  });
  app.post("/api/code/approvals/:id", requireCsrf, (req, res) => {
    const runner = codeRunner();
    if (!runner) return codeOff(res);
    const id = codeSessionId(req, res);
    if (!id) return;
    const body = validateBody(codeAllowSchema, req, res);
    if (!body) return;
    const decided = runner.decide(id, body.allow, "app");
    if (decided.ok) return res.json({ ok: true, allow: decided.allow });
    const status = decided.code === "EXPIRED" ? 410 : decided.code === "NO_SUCH_APPROVAL" ? 404 : 409;
    return sendError(res, status, decided.code, "That request can no longer be answered.");
  });

  const tickRuns = () => {
    if (typeof activeRuntime?.runs?.tick === "function") void Promise.resolve(activeRuntime.runs.tick()).catch(() => {});
  };
  const appRunSchema = z.object({ goal: z.string().trim().min(1).max(2000), review_plan: z.boolean().optional() }).strict();
  app.post("/api/app/runs", requireCsrf, (req, res) => {
    const parsed = appRunSchema.safeParse(req.body ?? {});
    if (!parsed.success) return sendError(res, 400, "INVALID_RUN", "A task needs a sentence saying what to do.");
    if (env.SPECTRA_AUTONOMY_KILL === "1" || env.SPECTRA_AUTONOMY_KILL === "true")
      return sendError(res, 409, "AUTONOMY_OFF", "Long-running work is switched off.");
    const created = createRun(db, {
      goal: parsed.data.goal,
      origin: "goal",
      planReview: parsed.data.review_plan !== false,
      budgets: resolveBudgets(env),
      now: Number(now()),
    });
    if (!created.ok) return sendError(res, 400, created.code, created.message);
    tickRuns();
    return res.status(201).json({ id: created.id });
  });
  app.post("/api/app/runs/:id/go", requireCsrf, (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return sendError(res, 400, "INVALID_ID", "id must be a positive integer.");
    const result = approvePlan(db, id, Number(now()));
    if (!result.ok) return sendError(res, result.code === "RUN_UNKNOWN" ? 404 : 409, result.code, "That plan is not waiting for a go-ahead.");
    tickRuns();
    return res.json({ ok: true, id });
  });
  app.post("/api/app/runs/:id/change", requireCsrf, (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return sendError(res, 400, "INVALID_ID", "id must be a positive integer.");
    const parsed = z.object({ note: z.string().trim().min(1).max(600) }).strict().safeParse(req.body ?? {});
    if (!parsed.success) return sendError(res, 400, "INVALID_REQUEST", "Say what to change.");
    const result = changePlan(db, id, parsed.data.note, Number(now()));
    if (!result.ok) return sendError(res, result.code === "RUN_UNKNOWN" ? 404 : 409, result.code, "That plan cannot be changed now.");
    tickRuns();
    return res.json({ ok: true, id });
  });
  // A recording from the app becomes words. The audio is read from the request, handed to the
  // transcriber and dropped: it is never written to disk, and only its size is logged.
  const AUDIO_FILES = {
    "audio/mp4": "voice.m4a",
    "audio/mpeg": "voice.mp3",
    "audio/wav": "voice.wav",
    "audio/x-wav": "voice.wav",
    "audio/ogg": "voice.ogg",
    "audio/webm": "voice.webm",
  };
  app.post("/api/app/voice/transcribe", requireCsrf, express.raw({ type: () => true, limit: "12mb" }), async (req, res) => {
    const mimetype = String(req.get("content-type") || "").split(";")[0].trim().toLowerCase();
    if (!AUDIO_FILES[mimetype]) return sendError(res, 415, "UNSUPPORTED_AUDIO", "That is not a kind of recording I can listen to.");
    const bytes = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (!bytes.length) return sendError(res, 400, "EMPTY_AUDIO", "That recording was empty.");
    const transcriber = activeRuntime?.transcriber;
    if (!transcriber) return sendError(res, 503, "STT_NOT_CONFIGURED", "Set GROQ_API_KEY on this host so she can listen.");
    try {
      const heard = await transcriber.transcribe(bytes, { filename: AUDIO_FILES[mimetype], mimetype });
      audit(db, Number(now()), "owner", "voice_transcribed", { bytes: bytes.length, seconds: heard.durationSeconds ?? null });
      return res.json({ text: heard.text, language: heard.language || "", durationSeconds: heard.durationSeconds ?? null });
    } catch (error) {
      const code = String(error?.code || "TRANSCRIBE_FAILED");
      if (code === "TRANSCRIBE_EMPTY") return res.json({ text: "", language: "", durationSeconds: null });
      if (code === "EMPTY_AUDIO") return sendError(res, 400, code, "That recording was empty.");
      if (code === "AUDIO_TOO_LARGE") return sendError(res, 413, code, "That recording is too long.");
      return sendError(res, 502, code, "I could not make out that recording just now.");
    }
  });
  // Things she asked his phone for. The app lists what is waiting and answers each once, for the
  // powers he has switched on; a denied or unanswered request is explained to him, never forced.
  app.get("/api/app/phone/requests", (req, res) => res.json({ items: activeRuntime?.phoneBridge?.pending() ?? [] }));
  app.post("/api/app/phone/requests/:id/answer", requireCsrf, (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return sendError(res, 400, "INVALID_ID", "id must be a positive integer.");
    const parsed = z.object({ status: z.enum(["answered", "denied"]), result: z.unknown().optional() }).strict().safeParse(req.body ?? {});
    if (!parsed.success) return sendError(res, 400, "INVALID_REQUEST", "Answer with answered or denied.");
    const bridge = activeRuntime?.phoneBridge;
    if (!bridge) return sendError(res, 503, "PHONE_UNAVAILABLE", "The phone bridge is not active.");
    const result = bridge.answer(id, parsed.data);
    if (!result.ok) return sendError(res, result.code === "NOT_FOUND" ? 404 : 409, result.code, "That request is closed.");
    return res.json({ ok: true, id });
  });
  // Something handed over from the phone's share sheet. JSON is a text or a link; anything else is
  // the file itself, with its name, channel and note in headers. Only the kind and size are logged.
  const shareJson = z
    .object({
      channel: z.string().max(12).optional(),
      text: z.string().max(8000).optional(),
      url: z.string().url().max(2000).optional(),
      title: z.string().max(200).optional(),
      note: z.string().max(1000).optional(),
    })
    .strict();
  const decodeHeader = (value) => {
    try {
      return decodeURIComponent(String(value || ""));
    } catch {
      return "";
    }
  };
  app.post("/api/app/share", requireCsrf, express.raw({ type: (req) => !req.is("json"), limit: "16mb" }), async (req, res) => {
    const share = activeRuntime?.share;
    if (!share) return sendError(res, 503, "SHARE_UNAVAILABLE", "Sharing is not available right now.");
    let entry;
    let size;
    if (req.is("json")) {
      const parsed = shareJson.safeParse(req.body ?? {});
      if (!parsed.success || (!parsed.data.text?.trim() && !parsed.data.url))
        return sendError(res, 400, "INVALID_SHARE", "Share some text, a link or a file.");
      const { channel, text, url, title, note } = parsed.data;
      entry = {
        kind: url && !text?.trim() ? "link" : "text",
        channel: channel ?? "general",
        ...(text?.trim() ? { text } : {}),
        ...(url ? { url } : {}),
        ...(title ? { title } : {}),
        ...(note ? { note } : {}),
      };
      size = Buffer.byteLength(text?.trim() ? text : url);
    } else {
      const mimetype = String(req.get("content-type") || "").split(";")[0].trim().toLowerCase();
      const bytes = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      const note = decodeHeader(req.get("x-share-note"));
      entry = {
        kind: mimetype.startsWith("image/") ? "image" : mimetype.startsWith("audio/") ? "audio" : "file",
        channel: decodeHeader(req.get("x-share-channel")) || "general",
        name: decodeHeader(req.get("x-share-name")),
        mimetype,
        bytes,
        ...(note ? { note } : {}),
      };
      size = bytes.length;
    }
    try {
      const result = await share.handle(entry);
      if (!result?.ok) return sendError(res, result?.status || 502, result?.code || "SHARE_FAILED", result?.message || "I could not take that just now.");
      audit(db, Number(now()), "owner", "share_received", { kind: entry.kind, bytes: size });
      return res.status(202).json({ accepted: true, channel: result.channel, messageId: result.messageId ?? null });
    } catch {
      return sendError(res, 502, "SHARE_FAILED", "I could not take that just now.");
    }
  });
  // What she remembers, with where each fact came from. Editing or forgetting one fact uses
  // /api/memories; these are the view, the one-call undo for what she picked up, and lessons.
  app.get("/api/app/memory", (req, res) => res.json(buildMemory(db, { now: Number(now()) })));

  // The morning brief as it would read right now, and the senders and events he has muted from it.
  app.get("/api/app/brief", async (req, res) => {
    if (!brief) return sendError(res, 503, "NO_BRIEF", "The morning brief is not available on this server.");
    const { generatedAt, sections, notes, muted } = await brief.compose();
    return res.json({ generatedAt, sections, notes, muted });
  });
  for (const action of ["mute", "unmute"]) {
    app.post(`/api/app/brief/${action}`, requireCsrf, (req, res) => {
      if (!brief) return sendError(res, 503, "NO_BRIEF", "The morning brief is not available on this server.");
      const key = brief[action](req.body?.key);
      if (!key) return sendError(res, 400, "INVALID_KEY", "Mute a sender (from:name@example.com), an event (event:title) or a task (task:12).");
      audit(db, Number(now()), "owner", `brief_${action}`, { source: "app" });
      return res.json({ muted: brief.muted() });
    });
  }

  // A file she made for the phone. The id is unguessable and the answer is always an attachment that
  // the browser may not sniff, so a stored file can never run as a page.
  app.get("/api/app/files/:id", (req, res) => {
    const found = appFiles?.get(req.params.id);
    if (!found) return sendError(res, 404, "NO_FILE", "That file is gone or never existed.");
    const ascii = found.name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\\\]/g, "_");
    res.set({
      "Content-Type": found.mime,
      "Content-Length": String(found.size),
      "Content-Disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(found.name)}`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    });
    return createReadStream(found.file).pipe(res);
  });
  app.delete("/api/app/memory", requireCsrf, (req, res) => {
    if (req.query.source !== "auto") return sendError(res, 400, "INVALID_QUERY", "Say which memories to forget: source=auto.");
    const result = db.prepare("DELETE FROM memories WHERE source = 'auto' AND kind != 'profile'").run();
    audit(db, Number(now()), "owner", "memories_forgotten_auto", { deleted: result.changes, source: "app" });
    emit("memory", { action: "deleted_auto", deleted: result.changes });
    return res.json({ deleted: result.changes });
  });
  app.delete("/api/app/memory/lessons/:id", requireCsrf, (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return sendError(res, 400, "INVALID_ID", "id must be a positive integer.");
    const result = dropLesson(db, { id }, Number(now()));
    if (!result.ok) return sendError(res, 404, "NOT_FOUND", "That lesson was not found.");
    audit(db, Number(now()), "owner", "app_lesson_dropped", { id, source: "app" });
    return res.json({ id });
  });
  // The team, as the phone manages it: who is on it, how they look, and making or letting one go.
  const teamError = (res, result) => sendError(res, result.status, result.code, result.message);
  app.get("/api/app/team", (req, res) => res.json(buildTeam(db)));
  app.post("/api/app/team", requireCsrf, (req, res) => {
    const result = createTeammate(db, req.body, Number(now()));
    return result.ok ? res.status(201).json({ name: result.name }) : teamError(res, result);
  });
  app.patch("/api/app/team/:name", requireCsrf, (req, res) => {
    const result = updateTeammate(db, req.params.name, req.body, Number(now()));
    return result.ok ? res.json({ name: result.name }) : teamError(res, result);
  });
  app.delete("/api/app/team/:name", requireCsrf, (req, res) => {
    const result = dropTeammate(db, req.params.name, Number(now()));
    return result.ok ? res.json({ name: result.name }) : teamError(res, result);
  });
  // ----- Control: standing rules, app ceilings, pause, reset and what happened -----
  // Everything here is stored in the database, so this instance and the one the run gate reads agree
  // without sharing memory. Only the owner, through a paired phone or a session, ever writes it.
  const rulesStore = createRules(db, { now: () => Number(now()) });
  const pauseSwitch = createPauseSwitch({ db, now: () => Number(now()) });
  const mcpServers = () => activeRuntime?.mcp?.summary?.().servers ?? [];
  const MODE_MESSAGE = {
    UNKNOWN_CLASS: [400, "That is not a kind of action I know."],
    INVALID_MODE: [400, "Choose act freely, ask first or hand off."],
    LOCKED_CLASS: [409, "That one can never be made looser. It stays as it is."],
  };
  app.get("/api/app/rules", (req, res) => res.json(buildRules(rulesStore)));
  app.put("/api/app/rules/:class", requireCsrf, (req, res) => {
    const body = validateBody(z.object({ mode: z.string() }).strict(), req, res);
    if (!body) return;
    const result = rulesStore.setMode(String(req.params.class), body.mode, Number(now()));
    if (!result.ok) {
      const [status, message] = MODE_MESSAGE[result.code] ?? [400, "That did not work."];
      return sendError(res, status, result.code, message);
    }
    audit(db, Number(now()), "owner", "rules_changed", { actionClass: result.id, mode: result.mode, source: "app" });
    return res.json({ id: result.id, mode: result.mode });
  });
  app.get("/api/app/apps", (req, res) => res.json(buildApps({ db, env, rules: rulesStore, mcpServers: mcpServers() })));
  app.put("/api/app/apps/:id/ceiling", requireCsrf, (req, res) => {
    const body = validateBody(z.object({ ceiling: z.string() }).strict(), req, res);
    if (!body) return;
    const id = String(req.params.id);
    if (!isKnownApp(id, mcpServers())) return sendError(res, 404, "UNKNOWN_APP", "I do not know that app.");
    const result = rulesStore.setCeiling(id, body.ceiling, Number(now()));
    if (!result.ok) return sendError(res, 400, result.code, "Choose read only, draft only, ask first or act.");
    audit(db, Number(now()), "owner", "ceiling_changed", { app: id, ceiling: result.ceiling, source: "app" });
    return res.json({ id, ceiling: result.ceiling });
  });
  app.get("/api/app/pause", (req, res) => res.json({ paused: pauseSwitch.isPaused(), since: pauseSwitch.since() }));
  app.post("/api/app/pause", requireCsrf, (req, res) => {
    const body = validateBody(z.object({ paused: z.boolean() }).strict(), req, res);
    if (!body) return;
    const result = pauseSwitch.set(body.paused);
    if (!body.paused) tickRuns();
    return res.json(result);
  });
  app.get("/api/app/reset/preview", (req, res) => {
    const preview = previewReset(db, String(req.query.level || ""));
    if (!preview.ok) return sendError(res, 400, preview.code, `Reset has two levels: ${RESET_LEVELS.join(" or ")}.`);
    return res.json({ level: preview.level, counts: preview.counts });
  });
  app.post("/api/app/reset", requireCsrf, (req, res) => {
    const body = validateBody(z.object({ level: z.string(), confirm: z.boolean() }).strict(), req, res);
    if (!body) return;
    if (body.confirm !== true) return sendError(res, 400, "CONFIRM_REQUIRED", "Say you are sure, after looking at what will go.");
    const result = applyReset(db, body.level, Number(now()));
    if (!result.ok) return sendError(res, 400, result.code, `Reset has two levels: ${RESET_LEVELS.join(" or ")}.`);
    emit("memory", { action: "reset", level: result.level });
    return res.json({ level: result.level, deleted: result.deleted });
  });
  app.get("/api/app/activity", (req, res) => {
    const limit = parseLimit(req.query.limit, 30, 100);
    const before = req.query.before === undefined ? null : parseId(req.query.before);
    if (!limit || (req.query.before !== undefined && !before)) return sendError(res, 400, "INVALID_QUERY", "limit and before must be positive integers.");
    return res.json(buildActivity(db, { before, limit }));
  });

  // The agent: her persona and his standing instructions. Her name and fixed identity are not here, and
  // the nickname she uses for him is hers to choose, so it is shown and never written from the app.
  const AGENT_REFUSAL = {
    PERSONA_EMPTY: [400, "Her persona cannot be empty."],
    PERSONA_TOO_LONG: [400, "That persona is too long. Keep it under 8,000 characters."],
    INSTRUCTION_EMPTY: [400, "Write the instruction first."],
    INSTRUCTION_TOO_LONG: [400, "Keep an instruction under 200 characters."],
    INSTRUCTION_LIMIT: [409, "That is as many standing instructions as she can hold. Remove one first."],
    INSTRUCTION_UNKNOWN: [404, "That instruction is not there any more."],
  };
  const agentRefused = (res, result) => {
    const [status, message] = AGENT_REFUSAL[result.code] ?? [400, "That did not work."];
    return sendError(res, status, result.code, message);
  };
  app.get("/api/app/agent", (req, res) => res.json(readAgent(db, { env })));
  app.put("/api/app/agent/persona", requireCsrf, (req, res) => {
    const body = validateBody(z.object({ text: z.string() }).strict(), req, res);
    if (!body) return;
    const result = savePersonaText(db, body.text, Number(now()), { env });
    return result.ok ? res.json({ chars: result.chars }) : agentRefused(res, result);
  });
  app.post("/api/app/agent/instructions", requireCsrf, (req, res) => {
    const body = validateBody(z.object({ text: z.string() }).strict(), req, res);
    if (!body) return;
    const result = addStandingInstruction(db, body.text, Number(now()));
    return result.ok ? res.status(201).json({ id: result.id }) : agentRefused(res, result);
  });
  app.delete("/api/app/agent/instructions/:id", requireCsrf, (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return sendError(res, 400, "INVALID_ID", "That is not an instruction number.");
    const result = dropStandingInstruction(db, id, Number(now()));
    return result.ok ? res.json({ ok: true }) : agentRefused(res, result);
  });

  // Routines: saved methods he can approve, pause, run and delete. Activation stays his alone.
  const ROUTINE_REFUSAL = {
    ROUTINE_UNKNOWN: [404, "There is no routine with that number."],
    ROUTINE_NOT_PENDING: [409, "That routine is not waiting for an answer."],
    ROUTINE_PENDING: [409, "Approve it first; a new routine cannot just be switched on."],
    ROUTINE_NOT_ACTIVE: [409, "That routine is not switched on."],
    ROUTINE_EMPTY: [409, "That routine has no steps."],
    AUTONOMY_OFF: [409, "Long-running work is switched off right now."],
  };
  const routineRefused = (res, result) => {
    const [status, message] = ROUTINE_REFUSAL[result.code] ?? [400, "That did not work."];
    return sendError(res, status, result.code, message);
  };
  app.get("/api/app/routines", (req, res) => res.json(buildRoutines(db)));
  app.post("/api/app/routines/:id/:action", requireCsrf, (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return sendError(res, 400, "INVALID_ID", "That is not a routine number.");
    const action = String(req.params.action);
    const at = Number(now());
    let result;
    if (action === "approve") result = approveRoutine(db, id, at);
    else if (action === "reject") result = rejectRoutine(db, id, at);
    else if (action === "enable") result = setRoutineEnabled(db, id, true, at);
    else if (action === "disable") result = setRoutineEnabled(db, id, false, at);
    else if (action === "run") result = runRoutine(db, id, { now: at, env });
    else return sendError(res, 404, "UNKNOWN_ACTION", "I do not know that action.");
    if (!result.ok) return routineRefused(res, result);
    if (action === "run") {
      tickRuns();
      return res.status(201).json({ ok: true, runId: result.id });
    }
    return res.json({ ok: true, id });
  });
  app.delete("/api/app/routines/:id", requireCsrf, (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return sendError(res, 400, "INVALID_ID", "That is not a routine number.");
    const result = deleteRoutine(db, id, Number(now()));
    return result.ok ? res.json({ ok: true }) : routineRefused(res, result);
  });

  // The computer: a still of her browser, taking the screen over to sign in, and handing it back. The
  // owner types any password into her real browser himself; nothing here ever carries one.
  const noComputer = (res) => sendError(res, 503, "COMPUTER_UNAVAILABLE", "Her computer is not available right now.");
  app.get("/api/app/computer", async (req, res) => (computer ? res.json(await computer.state()) : noComputer(res)));
  app.get("/api/app/computer/screenshot", async (req, res) => {
    if (!computer) return noComputer(res);
    const found = await computer.shot();
    if (!found) return sendError(res, 404, "NO_SHOT", "She isn't using the browser right now.");
    res.set({
      "Content-Type": "image/jpeg",
      "Content-Length": String(found.bytes.length),
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Shot-Age-Seconds": String(found.ageSeconds),
    });
    return res.end(found.bytes);
  });
  app.post("/api/app/computer/control", requireCsrf, async (req, res) => {
    if (!computer) return noComputer(res);
    const result = await computer.control();
    if (!result.ok) return sendError(res, result.code === "DESKTOP_NOT_CONFIGURED" ? 503 : 502, result.code, result.message);
    audit(db, Number(now()), "owner", "computer_control", {});
    return res.json({ url: result.url, reachable: result.reachable, note: result.note });
  });
  app.post("/api/app/computer/release", requireCsrf, async (req, res) => {
    if (!computer) return noComputer(res);
    const result = await computer.release();
    if (!result.ok) return sendError(res, result.code === "DESKTOP_NOT_CONFIGURED" ? 503 : 502, result.code, result.message);
    audit(db, Number(now()), "owner", "computer_release", {});
    return res.json({ ok: true });
  });

  // Where she starts things: the pinned channel. The runtime knows which channels are connected, so it
  // is the one that checks a change; a channel that is down is refused and the pin stays where it was.
  const noPin = (res) => sendError(res, 503, "PIN_UNAVAILABLE", "She can't change this right now.");
  app.get("/api/app/primary-channel", (req, res) => {
    const pin = activeRuntime?.primaryChannel;
    if (!pin) return noPin(res);
    const connected = new Set(pin.connected());
    return res.json({ primary: pin.get(), options: ["telegram", "whatsapp", "app"].map((channel) => ({ channel, connected: connected.has(channel) })) });
  });
  app.post("/api/app/primary-channel", requireCsrf, (req, res) => {
    const pin = activeRuntime?.primaryChannel;
    if (!pin) return noPin(res);
    const body = validateBody(z.object({ channel: z.enum(["telegram", "whatsapp", "app"]) }).strict(), req, res);
    if (!body) return undefined;
    const result = pin.set(body.channel);
    if (!result.ok) return sendError(res, 409, result.code, result.message);
    audit(db, Number(now()), "owner", "primary_channel_set", { channel: body.channel });
    return res.json({ ok: true, primary: pin.get() });
  });

  // The phone reports an alarm he marked "must wake me": that it rang, and that he dismissed or snoozed it.
  // Escalation only ever acts on alarms that said escalate, and a dismissal from the phone ends it.
  app.post("/api/app/alarm-events", requireCsrf, (req, res) => {
    const escalation = activeRuntime?.alarmEscalation;
    if (!escalation) return sendError(res, 503, "ALARMS_UNAVAILABLE", "She can't track alarms right now.");
    const body = validateBody(
      z
        .object({
          alarmId: z.number().int(),
          event: z.enum(["rang", "dismissed", "snoozed"]),
          label: z.string().max(80).optional(),
          ringAt: z.number().optional(),
          escalate: z.boolean().optional(),
        })
        .strict(),
      req,
      res,
    );
    if (!body) return undefined;
    const result = body.event === "rang" ? escalation.rang(body) : escalation.settled(body.alarmId);
    return res.json(result);
  });

  // His taste profile, read only: the style guide she designs to and which way his picks lean.
  app.get("/api/app/taste", (req, res) => res.json(buildTaste(db)));

  // The chat models he can pick from in the composer.
  app.get("/api/app/models", (req, res) => res.json({ items: listChatModels(db, env) }));

  // Per provider usage with its quota where the provider reports one, and one model's recent requests.
  app.get("/api/app/model-usage/providers", (req, res) =>
    res.json(providerUsageReport(db, { days: Number(req.query.days) || 30, timezone: process.env.TIMEZONE || "Africa/Lagos" })),
  );
  app.get("/api/app/model-usage/requests", (req, res) =>
    res.json({ items: modelRequestLog(db, { provider: String(req.query.provider || ""), model: String(req.query.model || ""), limit: Number(req.query.limit) || 50 }) }),
  );

  // What each model route has used: tokens in and out and spend, per provider and model. Numbers only.
  app.get("/api/app/model-usage", (req, res) =>
    res.json(modelUsageReport(db, { days: Number(req.query.days) || 30, timezone: process.env.TIMEZONE || "Africa/Lagos" })),
  );

  // The Study area: the owner's own courses, exam dates and lectures, entered by hand. Everything is his,
  // visible, editable and deletable, and nothing here is shared.
  const study = createStudyStore(db, { now });
  const studyWrite = (res, result, done) => (result.ok ? res.json(done ?? { ok: true }) : sendError(res, result.code === "COURSE_UNKNOWN" && done === "forget" ? 404 : 400, result.code, result.message || "That did not look right."));
  app.get("/api/app/study", (req, res) => {
    const overview = study.overview();
    res.json({ ...overview, dueCards: study.dueCards(100).length, plan: study.plan() });
  });
  app.post("/api/app/study/course", requireCsrf, (req, res) => {
    const body = validateBody(z.object({ code: z.string().trim().min(1).max(20), title: z.string().trim().max(120).optional() }).strict(), req, res);
    if (!body) return undefined;
    const result = study.addCourse(body);
    if (result.ok) audit(db, Number(now()), "owner", "study_course_added", {});
    return studyWrite(res, result);
  });
  app.post("/api/app/study/exam", requireCsrf, (req, res) => {
    const body = validateBody(z.object({ course: z.string().trim().min(1).max(20), date: z.string().trim().max(10) }).strict(), req, res);
    if (!body) return undefined;
    return studyWrite(res, study.addExam(body));
  });
  app.post("/api/app/study/slot", requireCsrf, (req, res) => {
    const body = validateBody(
      z.object({ course: z.string().trim().max(20).optional(), weekday: z.number().int(), start_hour: z.number().int(), end_hour: z.number().int() }).strict(),
      req,
      res,
    );
    if (!body) return undefined;
    return studyWrite(res, study.addSlot({ course: body.course || null, weekday: body.weekday, startHour: body.start_hour, endHour: body.end_hour }));
  });
  app.post("/api/app/study/forget", requireCsrf, (req, res) => {
    const body = validateBody(z.object({ code: z.string().trim().min(1).max(20) }).strict(), req, res);
    if (!body) return undefined;
    const result = study.forgetCourse(body.code);
    if (result.ok) audit(db, Number(now()), "owner", "study_course_forgotten", {});
    return studyWrite(res, result, result.ok ? { ok: true } : "forget");
  });

  // Teach by demonstration: he does something in her browser and it is written down as a routine
  // that waits for his approval. Failures from the browser service keep their own plain reason.
  const teachFailure = (res, error) =>
    sendError(res, error?.code === "NOT_TEACHING" || error?.code === "ALREADY_TEACHING" ? 409 : error?.code === "BROWSER_NOT_CONFIGURED" ? 503 : 502, String(error?.code || "TEACH_FAILED"), String(error?.message || "I could not do that just now."));
  app.post("/api/app/computer/teach/start", requireCsrf, async (req, res) => {
    if (!computer?.canTeach) return noComputer(res);
    try {
      await computer.teachStart();
    } catch (error) {
      return teachFailure(res, error);
    }
    audit(db, Number(now()), "owner", "teach_started", {});
    return res.json({ ok: true });
  });
  app.post("/api/app/computer/teach/stop", requireCsrf, async (req, res) => {
    if (!computer?.canTeach) return noComputer(res);
    const body = validateBody(z.object({ name: z.string().trim().min(2).max(120) }).strict(), req, res);
    if (!body) return;
    let result;
    try {
      result = await computer.teachStop({ name: body.name });
    } catch (error) {
      return teachFailure(res, error);
    }
    if (!result.ok) return sendError(res, result.code === "NOTHING_RECORDED" ? 422 : 400, result.code, result.message);
    return res.json({ routineId: result.routineId, steps: result.steps });
  });

  // Feed and Ideas: a short daily list of things she could help with. An idea only suggests; Do it
  // starts an ordinary goal whose plan he reviews first.
  const noFeed = (res) => sendError(res, 503, "FEED_UNAVAILABLE", "Ideas are not available right now.");
  const feedMiss = (res, result) =>
    sendError(res, result.code === "NOT_FOUND" ? 404 : result.code === "NOT_AVAILABLE" ? 409 : 400, result.code, "That idea is not available any more.");
  app.get("/api/app/feed", (req, res) => (feed ? res.json(feed.list()) : noFeed(res)));
  app.post("/api/app/feed/refresh", requireCsrf, async (req, res) => {
    if (!feed) return noFeed(res);
    const result = await feed.generate({ manual: true });
    if (!result.ok) {
      if (result.code === "REFRESH_LIMIT") return sendError(res, 429, result.code, "That is enough refreshes for today.");
      if (result.code === "OFF") return sendError(res, 409, result.code, "Ideas are switched off.");
      if (result.code === "PAUSED") return sendError(res, 409, result.code, "She is paused, so no new ideas.");
      return sendError(res, 502, result.code, "I could not think of anything just now.");
    }
    audit(db, Number(now()), "owner", "feed_refreshed", { added: result.added, source: "app" });
    return res.json({ added: result.added });
  });
  app.put("/api/app/feed/settings", requireCsrf, (req, res) => {
    if (!feed) return noFeed(res);
    const body = validateBody(z.object({ enabled: z.boolean() }).strict(), req, res);
    if (!body) return;
    feed.setEnabled(body.enabled);
    audit(db, Number(now()), "owner", "feed_switched", { enabled: body.enabled, source: "app" });
    return res.json({ enabled: feed.enabled() });
  });
  app.post("/api/app/feed/:id/vote", requireCsrf, (req, res) => {
    if (!feed) return noFeed(res);
    const id = parseId(req.params.id);
    const body = validateBody(z.object({ vote: z.enum(["up", "down"]) }).strict(), req, res);
    if (!body) return;
    if (!id) return sendError(res, 400, "INVALID_ID", "That is not an idea number.");
    const result = feed.vote(id, body.vote);
    if (!result.ok) return feedMiss(res, result);
    audit(db, Number(now()), "owner", "feed_voted", { id, vote: body.vote, source: "app" });
    return res.json({ id: result.id, status: result.status });
  });
  app.post("/api/app/feed/:id/dismiss", requireCsrf, (req, res) => {
    if (!feed) return noFeed(res);
    const id = parseId(req.params.id);
    if (!id) return sendError(res, 400, "INVALID_ID", "That is not an idea number.");
    const result = feed.dismiss(id);
    if (!result.ok) return feedMiss(res, result);
    audit(db, Number(now()), "owner", "feed_dismissed", { id, source: "app" });
    return res.json({ id: result.id, status: result.status });
  });
  app.post("/api/app/feed/:id/start", requireCsrf, (req, res) => {
    if (!feed) return noFeed(res);
    const id = parseId(req.params.id);
    if (!id) return sendError(res, 400, "INVALID_ID", "That is not an idea number.");
    if (env.SPECTRA_AUTONOMY_KILL === "1" || env.SPECTRA_AUTONOMY_KILL === "true")
      return sendError(res, 409, "AUTONOMY_OFF", "Long-running work is switched off.");
    const result = feed.start(id);
    if (!result.ok) return feedMiss(res, result);
    audit(db, Number(now()), "owner", "feed_started", { id, run: result.runId, source: "app" });
    tickRuns();
    return res.status(201).json({ runId: result.runId });
  });

  // The Library: what she made and what he sent, until he deletes it. The bytes come from /api/app/files/:id.
  app.get("/api/app/library", (req, res) => {
    if (!library) return sendError(res, 503, "LIBRARY_UNAVAILABLE", "The Library is not available right now.");
    const limit = parseLimit(req.query.limit, 30, 100);
    const before = req.query.before === undefined ? null : parseId(req.query.before);
    const kind = req.query.kind === undefined ? null : String(req.query.kind);
    if (!limit || (req.query.before !== undefined && !before) || (kind !== null && !["image", "document", "other"].includes(kind)))
      return sendError(res, 400, "INVALID_QUERY", "kind is image, document or other; limit and before are positive integers.");
    return res.json(library.list({ kind, before, limit }));
  });
  app.delete("/api/app/library/:id", requireCsrf, (req, res) => {
    if (!library) return sendError(res, 503, "LIBRARY_UNAVAILABLE", "The Library is not available right now.");
    const id = parseId(req.params.id);
    if (!id) return sendError(res, 400, "INVALID_ID", "That is not an item number.");
    const item = library.get(id);
    const removed = library.remove(id);
    if (removed) audit(db, Number(now()), "owner", "library_deleted", { kind: item?.kind ?? "other", source: "app" });
    return res.json({ ok: true, removed });
  });

  // The phone's Home screen: counts, her mood, and her channels.
  app.get("/api/app/home", (req, res) =>
    res.json(
      buildHome(db, {
        now: Number(now()),
        timezone: env.TIMEZONE || "Africa/Lagos",
        env,
        working: activeRuntime?.appChat?.working?.() ?? new Set(),
        pause: pauseSwitch,
      }),
    ),
  );

  // ----- Channels and chat for the phone app -----
  const appReads = createAppReads(db);
  const channelStore = createChannelStore(db);
  const createChannelSchema = z.object({ name: z.string().max(60), agent: z.string().max(40).nullish() }).strict();
  const sendSchema = z
    .object({ text: z.string(), model: z.string().max(200).optional(), effort: z.enum(["low", "medium", "high"]).optional() })
    .strict();
  const readSchema = z.object({ through: z.number().int().min(0) }).strict();
  const noChannel = (res) => sendError(res, 404, "NO_CHANNEL", "That channel does not exist.");

  // ----- Chats: the app's separate conversations (see the chats design spec) -----
  const createChatSchema = z.object({ incognito: z.boolean().optional() }).strict();
  const patchChatSchema = z
    .object({ title: z.string().max(MAX_TITLE_CHARS * 4).optional(), pinned: z.boolean().optional() })
    .strict()
    .refine((body) => body.title !== undefined || body.pinned !== undefined, { message: "Give a title or pinned." });
  const noChat = (res) => sendError(res, 404, "NO_CHANNEL", "That chat does not exist.");

  app.get("/api/app/chats", (req, res) => {
    const q = typeof req.query.q === "string" ? req.query.q.slice(0, 200) : "";
    return res.json({ items: appReads.listChats({ q }) });
  });

  app.post("/api/app/chats", requireCsrf, (req, res) => {
    const body = validateBody(createChatSchema, req, res);
    if (!body) return;
    if (body.incognito) {
      const id = sharedIncognito.create();
      return res.status(201).json({ id, title: "Incognito", incognito: true });
    }
    const made = channelStore.createChat(Number(now()));
    if (!made.ok) return sendError(res, 400, made.code, made.message);
    emit("chat", { action: "created", id: String(made.id) });
    return res.status(201).json({ id: String(made.id), title: "New chat", incognito: false });
  });

  app.patch("/api/app/chats/:id", requireCsrf, (req, res) => {
    const body = validateBody(patchChatSchema, req, res);
    if (!body) return;
    const id = parseId(req.params.id);
    if (!id || !channelStore.getChat(id)) return noChat(res);
    if (body.title !== undefined) {
      const renamed = channelStore.renameChat(id, body.title, Number(now()));
      if (!renamed.ok) return sendError(res, renamed.code === "NO_CHANNEL" ? 404 : 400, renamed.code, renamed.message);
    }
    if (body.pinned !== undefined) channelStore.pinChat(id, body.pinned);
    emit("chat", { action: "updated", id: String(id) });
    const chat = channelStore.getChat(id);
    return res.json({ id: String(id), title: chat.title || "New chat", pinned: chat.pinned });
  });

  app.delete("/api/app/chats/:id", requireCsrf, (req, res) => {
    const id = normaliseChannelId(req.params.id);
    if (id === null || id === "general") return noChat(res);
    if (typeof id === "string") return res.json({ ok: true, removed: sharedIncognito.drop(id) });
    if (!channelStore.getChat(id)) return noChat(res);
    const removed = channelStore.archive(id, Number(now()));
    if (removed) emit("chat", { action: "archived", id: String(id) });
    return res.json({ ok: true, removed });
  });

  app.post("/api/app/channels", requireCsrf, (req, res) => {
    const body = validateBody(createChannelSchema, req, res);
    if (!body) return;
    const made = channelStore.create({ name: body.name, agent: body.agent || null }, Number(now()));
    if (!made.ok) return sendError(res, 400, made.code, made.message);
    emit("channel", { action: "created", id: made.id });
    return res.status(201).json({ id: made.id, name: made.name, agent: made.agent });
  });

  app.delete("/api/app/channels/:id", requireCsrf, (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return sendError(res, 400, "INVALID_ID", "That is not a channel number.");
    const removed = channelStore.archive(id, Number(now()));
    if (removed) emit("channel", { action: "archived", id });
    return res.json({ ok: true, removed });
  });

  app.get("/api/app/channels/:id/messages", (req, res) => {
    const id = normaliseChannelId(req.params.id);
    if (id === null) return noChannel(res);
    const limit = parseLimit(req.query.limit, 50, 200);
    if (!limit) return sendError(res, 400, "INVALID_QUERY", "limit must be a positive integer.");
    const beforeId = req.query.beforeId === undefined ? null : parseId(req.query.beforeId);
    const afterId = req.query.afterId === undefined ? null : parseId(req.query.afterId);
    if ((req.query.beforeId !== undefined && !beforeId) || (req.query.afterId !== undefined && !afterId))
      return sendError(res, 400, "INVALID_QUERY", "beforeId and afterId must be positive integers.");
    const page = appReads.messages(id, { beforeId, afterId, limit });
    return page ? res.json(page) : noChannel(res);
  });

  app.post("/api/app/channels/:id/messages", requireCsrf, async (req, res) => {
    const body = validateBody(sendSchema, req, res);
    if (!body) return;
    const id = normaliseChannelId(req.params.id);
    if (id === null) return noChannel(res);
    const pipeline = activeRuntime?.appChat;
    if (typeof pipeline?.send !== "function") return sendError(res, 503, "CHAT_UNAVAILABLE", "Chat is not available right now.");
    // A pick must be one of the chat models she is set up with; anything else is refused, not guessed at.
    let pin = null;
    if (body.model || body.effort) {
      const chosen = body.model ? listChatModels(db, env).find((m) => m.route === body.model) : null;
      if (body.model && !chosen) return sendError(res, 400, "UNKNOWN_MODEL", "That model is not one of hers.");
      pin = { model: chosen?.route || null, effort: !chosen || chosen.supportsEffort ? body.effort || null : null };
    }
    const result = await pipeline.send(id, body.text, pin);
    if (!result.ok) return sendError(res, result.status || 400, result.code, result.message);
    return res.status(202).json({ accepted: true, messageId: result.messageId ?? null });
  });

  app.post("/api/app/channels/:id/read", requireCsrf, (req, res) => {
    const body = validateBody(readSchema, req, res);
    if (!body) return;
    const id = normaliseChannelId(req.params.id);
    if (id === null || !appReads.markRead(id, body.through)) return noChannel(res);
    return res.json({ ok: true });
  });
  // Accounts she is signed in to. The secret goes in through here and is never read back.
  const tokenProvider = (name) => Boolean(PROVIDERS[name] && Object.keys(PROVIDERS[name].env).includes("token"));
  app.get("/api/connections", (req, res) =>
    res.json({
      items: listConnections(db),
      providers: Object.entries(PROVIDERS).map(([id, spec]) => ({ id, label: spec.label, tokenEntry: tokenProvider(id) })),
    }),
  );
  app.put("/api/connections/:provider", requireCsrf, (req, res) => {
    const provider = String(req.params.provider || "");
    if (!tokenProvider(provider))
      return sendError(res, 400, "NOT_A_TOKEN_PROVIDER", "That account signs in from chat with /connect, not with a token.");
    const body = validateBody(z.object({ token: z.string().min(8).max(4000) }).strict(), req, res);
    if (!body) return;
    const saved = saveConnection(db, provider, { token: body.token }, { env, now: Number(now()) });
    if (!saved.ok) return sendError(res, 400, saved.code, saved.message);
    emit("connection", { provider });
    return res.json({ ok: true, provider, label: saved.label, restartNeeded: true });
  });
  app.delete("/api/connections/:provider", requireCsrf, (req, res) => {
    if (!PROVIDERS[String(req.params.provider)]) return sendError(res, 404, "UNKNOWN_PROVIDER", "That account is not one I know.");
    const removed = removeConnection(db, String(req.params.provider), { now: Number(now()) });
    if (removed) emit("connection", { provider: req.params.provider });
    return res.json({ ok: true, removed, restartNeeded: removed });
  });
  app.get("/api/watchers", (req, res) =>
    res.json({ items: db.prepare("SELECT * FROM watchers ORDER BY id").all() }),
  );
  app.post("/api/watchers", requireCsrf, (req, res) => {
    const body = validateBody(watcherCreateSchema, req, res);
    if (!body) return;
    if (body.kind === "web" && !/^https?:\/\//i.test(body.target))
      return sendError(res, 400, "INVALID_WATCHER_URL", "A web watcher needs an http or https URL.");
    const timestamp = Number(now());
    const result = db
      .prepare("INSERT INTO watchers(kind, target, label, condition, interval_minutes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(body.kind, body.target, body.label || null, body.condition || null, body.interval_minutes || 60, timestamp, timestamp);
    audit(db, timestamp, "owner", "watcher_added", { id: Number(result.lastInsertRowid), kind: body.kind, source: "web" });
    return res.status(201).json({ id: Number(result.lastInsertRowid) });
  });
  app.delete("/api/watchers/:id", requireCsrf, (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return sendError(res, 400, "INVALID_ID", "id must be a positive integer.");
    const result = db.prepare("DELETE FROM watchers WHERE id = ?").run(id);
    if (!result.changes) return sendError(res, 404, "WATCHER_UNKNOWN", "That watcher was not found.");
    audit(db, Number(now()), "owner", "watcher_removed", { id, source: "web" });
    return res.sendStatus(204);
  });

  /** Router accuracy and what it cost/saved today. No message text is returned. */
  app.get("/api/router-stats", (req, res) => {
    const timezone = env.TIMEZONE || "Africa/Lagos";
    const day = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(
      new Date(Number(now())),
    );
    const start = new Date(`${day}T00:00:00`).getTime();
    const rows = db
      .prepare(
        "SELECT event, detail FROM audit_log WHERE event IN ('router_decision','router_fallback','router_applied','router_widened') AND ts >= ?",
      )
      .all(start);
    const stats = { decisions: 0, fallbacks: 0, widened: 0, applied: 0, latencyMs: 0, costUsd: 0, kept: 0, offered: 0 };
    for (const row of rows) {
      let detail;
      try {
        detail = row.detail ? JSON.parse(row.detail) : {};
      } catch {
        continue;
      }
      if (row.event === "router_decision") {
        stats.decisions += 1;
        stats.latencyMs += Number(detail.latency_ms) || 0;
        stats.costUsd += Number(detail.cost_usd) || 0;
      }
      if (row.event === "router_fallback") stats.fallbacks += 1;
      if (row.event === "router_widened") stats.widened += 1;
      if (row.event === "router_applied") {
        stats.applied += 1;
        stats.kept += Number(detail.kept) || 0;
        stats.offered += Number(detail.offered) || 0;
      }
    }
    return res.json({
      date: day,
      ...stats,
      meanLatencyMs: stats.decisions ? Math.round(stats.latencyMs / stats.decisions) : 0,
      fallbackRate: stats.decisions ? Number((stats.fallbacks / stats.decisions).toFixed(3)) : 0,
      // Tokens of tool schema never sent. A planning estimate, not a measured saving.
      toolSchemaTokensAvoidedEstimate: Math.max(0, stats.offered - stats.kept) * 35,
      note: "Cost is the router's own calls. Avoided tokens are an estimate from the tools it removed.",
    });
  });

  app.get("/api/provider-status", (req, res) => {
    const routes = db.prepare("SELECT task, models FROM provider_routes ORDER BY task").all();
    return res.json({
      openrouterKeySet: Boolean(env.OPENROUTER_API_KEY),
      elevenLabsKeySet: Boolean(env.ELEVENLABS_API_KEY),
      ttsEnabled: env.TTS_PROVIDER === "elevenlabs" && Boolean(env.ELEVENLABS_API_KEY && env.ELEVENLABS_VOICE_ID),
      routes: Object.fromEntries(routes.map((row) => [row.task, JSON.parse(row.models).length > 0])),
    });
  });

  app.get("/api/events", (req, res) => {
    res.status(200);
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders?.();
    const write = (event) => {
      const type = /^[a-z][a-z0-9_-]{0,40}$/i.test(event.type) ? event.type : "message";
      res.write(`event: ${type}\ndata: ${JSON.stringify(event)}\n\n`);
    };
    const eventBus = activeRuntime?.events || events;
    eventBus.on("event", write);
    // A paired phone holding this stream is how her requests reach it, so the bridge keeps count.
    const phoneLink = req.spectraSession?.bearer ? activeRuntime?.phoneBridge : null;
    phoneLink?.linkOpened?.();
    write({ type: "ready", ts: Number(now()) });
    const heartbeat = setInterval(() => res.write(": keepalive\n\n"), 25_000);
    heartbeat.unref?.();
    req.on("close", () => {
      clearInterval(heartbeat);
      eventBus.off("event", write);
      phoneLink?.linkClosed?.();
    });
  });

  app.post("/api/chat", requireCsrf, async (req, res) => {
    const body = validateBody(chatSchema, req, res);
    if (!body) return;
    if (typeof activeRuntime?.chatText !== "function")
      return sendError(res, 503, "CHAT_UNAVAILABLE", "Web chat is not available.");
    try {
      // The model command works in the chat itself, like it does on Telegram and
      // WhatsApp; every other slash command still needs the messaging channels.
      if (/^\/(model|code)(?:\s|$)/i.test(body.text) && typeof activeRuntime.runCommand === "function") {
        const [raw, ...args] = body.text.slice(1).trim().split(/\s+/);
        const reply = await activeRuntime.runCommand({ command: raw, args, transport: "web" });
        emit("conversation", { transport: "web" });
        return res.json({ text: reply, emotion: null });
      }
      const response = await activeRuntime.chatText(body.text, "web");
      emit("conversation", { transport: "web" });
      return res.json({ text: response.text, emotion: response.emotionEvent || null });
    } catch (error) {
      const mapped = publicError(error);
      return sendError(res, mapped.status, mapped.code, mapped.message);
    }
  });

  /* The voice chain from the runtime, so the dashboard speaks with the same
   * provider as her voice notes. The key never leaves the host; the browser only
   * receives the private audio file the provider already wrote. */
  app.post("/api/voice", requireCsrf, async (req, res) => {
    const body = validateBody(voiceSchema, req, res);
    if (!body) return;
    const voice = activeRuntime?.tts;
    if (typeof voice?.synthesize !== "function")
      return sendError(res, 503, "TTS_NOT_CONFIGURED", "Set TTS_PROVIDER on this host to give her a voice.");
    try {
      const spoken = await voice.synthesize({ text: body.text, emotion: body.emotion });
      const filename = path.basename(String(spoken?.audioPath || ""));
      if (!/^[0-9a-f-]{36}\.(mp3|wav)$/i.test(filename))
        return sendError(res, 502, "TTS_FAILED", "The voice did not produce a playable file.");
      return res.json({
        url: `/api/audio/${filename}`,
        durationMs: spoken.durationMs ?? null,
        provider: voice.name || null,
        fallbackFrom: spoken.fallbackFrom || null,
      });
    } catch (error) {
      const code = String(error?.code || "TTS_FAILED");
      if (code === "INVALID_TTS_TEXT") return sendError(res, 400, code, "There is nothing to say.");
      return sendError(res, 502, code, "The voice could not be generated just now.");
    }
  });

  app.get("/api/conversations", (req, res) => {
    const limit = parseLimit(req.query.limit, 50, 200);
    if (!limit) return sendError(res, 400, "INVALID_QUERY", "limit must be a positive integer.");
    const beforeId = req.query.beforeId === undefined ? null : parseId(req.query.beforeId);
    if (req.query.beforeId !== undefined && !beforeId)
      return sendError(res, 400, "INVALID_QUERY", "beforeId must be a positive integer.");
    const transport = String(req.query.transport || "").trim().toLowerCase();
    if (transport && !["whatsapp", "telegram", "web"].includes(transport))
      return sendError(res, 400, "INVALID_QUERY", "transport must be whatsapp, telegram, or web.");
    const q = String(req.query.q || "").trim().slice(0, 200);
    const clauses = [];
    const params = [];
    if (beforeId) {
      clauses.push("id < ?");
      params.push(beforeId);
    }
    if (transport) {
      clauses.push("transport = ?");
      params.push(transport);
    }
    if (q) {
      clauses.push("text LIKE ? ESCAPE '\\'");
      params.push(`%${q.replace(/[\\%_]/g, (match) => `\\${match}`)}%`);
    }
    const rows = db
      .prepare(
        `SELECT id, role, text, transport, ts FROM conversations${clauses.length ? ` WHERE ${clauses.join(" AND ")}` : ""} ORDER BY ts DESC, id DESC LIMIT ?`,
      )
      .all(...params, limit)
      .reverse();
    return res.json({ items: rows, hasMore: rows.length === limit });
  });

  app.get("/api/memories", (req, res) =>
    res.json({
      items: db
        .prepare("SELECT id, content, tags, created_at, updated_at FROM memories ORDER BY updated_at DESC, id DESC")
        .all(),
    }),
  );
  app.post("/api/memories", requireCsrf, (req, res) => {
    const body = validateBody(memoryCreateSchema, req, res);
    if (!body) return;
    const timestamp = Number(now());
    const result = db
      .prepare("INSERT INTO memories(content, tags, created_at, updated_at) VALUES (?, ?, ?, ?)")
      .run(body.content, body.tags?.join(",") || null, timestamp, timestamp);
    audit(db, timestamp, "owner", "memory_created", { id: Number(result.lastInsertRowid), source: "web" });
    emit("memory", { action: "created", id: Number(result.lastInsertRowid) });
    return res.status(201).json({ id: Number(result.lastInsertRowid) });
  });
  app.patch("/api/memories/:id", requireCsrf, (req, res) => {
    const id = parseId(req.params.id);
    const body = validateBody(memoryPatchSchema, req, res);
    if (!id) return sendError(res, 400, "INVALID_ID", "id must be a positive integer.");
    if (!body) return;
    const existing = db.prepare("SELECT id, content, tags FROM memories WHERE id = ?").get(id);
    if (!existing) return sendError(res, 404, "NOT_FOUND", "Memory was not found.");
    const content = body.content ?? existing.content;
    const tags = body.tags === undefined ? existing.tags : body.tags.join(",") || null;
    db.prepare("UPDATE memories SET content = ?, tags = ?, updated_at = ? WHERE id = ?").run(
      content,
      tags,
      Number(now()),
      id,
    );
    audit(db, Number(now()), "owner", "memory_updated", { id, source: "web" });
    emit("memory", { action: "updated", id });
    return res.json({ id });
  });
  app.delete("/api/memories/:id", requireCsrf, (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return sendError(res, 400, "INVALID_ID", "id must be a positive integer.");
    const result = db.prepare("DELETE FROM memories WHERE id = ?").run(id);
    if (!result.changes) return sendError(res, 404, "NOT_FOUND", "Memory was not found.");
    audit(db, Number(now()), "owner", "memory_deleted", { id, source: "web" });
    emit("memory", { action: "deleted", id });
    return res.sendStatus(204);
  });

  app.get("/api/goals", (req, res) =>
    res.json({
      items: db
        .prepare("SELECT id, title, status, created_at, done_at FROM goals ORDER BY created_at DESC, id DESC")
        .all(),
    }),
  );
  app.post("/api/goals", requireCsrf, (req, res) => {
    const body = validateBody(goalCreateSchema, req, res);
    if (!body) return;
    const timestamp = Number(now());
    const result = db.prepare("INSERT INTO goals(title, created_at) VALUES (?, ?)").run(body.title, timestamp);
    audit(db, timestamp, "owner", "goal_created", { id: Number(result.lastInsertRowid), source: "web" });
    emit("goal", { action: "created", id: Number(result.lastInsertRowid) });
    return res.status(201).json({ id: Number(result.lastInsertRowid) });
  });
  app.patch("/api/goals/:id", requireCsrf, (req, res) => {
    const id = parseId(req.params.id);
    const body = validateBody(goalPatchSchema, req, res);
    if (!id) return sendError(res, 400, "INVALID_ID", "id must be a positive integer.");
    if (!body) return;
    const existing = db.prepare("SELECT id, title, status, done_at FROM goals WHERE id = ?").get(id);
    if (!existing) return sendError(res, 404, "NOT_FOUND", "Goal was not found.");
    const status = body.status ?? existing.status;
    const doneAt =
      status === "done" ? (existing.status === "done" && existing.done_at ? existing.done_at : Number(now())) : null;
    db.prepare("UPDATE goals SET title = ?, status = ?, done_at = ? WHERE id = ?").run(
      body.title ?? existing.title,
      status,
      doneAt,
      id,
    );
    audit(db, Number(now()), "owner", "goal_updated", { id, status, source: "web" });
    emit("goal", { action: "updated", id });
    return res.json({ id, status });
  });

  app.get("/api/wins", (req, res) =>
    res.json({ items: db.prepare("SELECT id, text, created_at FROM wins ORDER BY created_at DESC, id DESC").all() }),
  );
  app.post("/api/wins", requireCsrf, (req, res) => {
    const body = validateBody(winCreateSchema, req, res);
    if (!body) return;
    const timestamp = Number(now());
    const result = db.prepare("INSERT INTO wins(text, created_at) VALUES (?, ?)").run(body.text, timestamp);
    audit(db, timestamp, "owner", "win_created", { id: Number(result.lastInsertRowid), source: "web" });
    emit("win", { action: "created", id: Number(result.lastInsertRowid) });
    return res.status(201).json({ id: Number(result.lastInsertRowid) });
  });
  app.patch("/api/wins/:id", requireCsrf, (req, res) => {
    const id = parseId(req.params.id);
    const body = validateBody(winPatchSchema, req, res);
    if (!id) return sendError(res, 400, "INVALID_ID", "id must be a positive integer.");
    if (!body) return;
    const result = db.prepare("UPDATE wins SET text = ? WHERE id = ?").run(body.text, id);
    if (!result.changes) return sendError(res, 404, "NOT_FOUND", "Win was not found.");
    audit(db, Number(now()), "owner", "win_updated", { id, source: "web" });
    emit("win", { action: "updated", id });
    return res.json({ id });
  });

  /* --------------------------------------------------------------- betting ---- */

  // The card is generated once by the 08:00 job and kept in `state`, so opening the
  // page never spends a request. Refreshing it is an explicit, CSRF-protected ask.
  function storedCard(date) {
    try {
      const row = db.prepare("SELECT value FROM state WHERE key = ?").get(`betting:preview:${date}`);
      return row ? JSON.parse(row.value) : null;
    } catch {
      return null;
    }
  }

  app.get("/api/betting/card", (req, res) => {
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.date || ""))
      ? String(req.query.date)
      : new Intl.DateTimeFormat("en-CA", { timeZone: env.TIMEZONE || "Africa/Lagos" }).format(new Date(Number(now())));
    const card = storedCard(date);
    return res.json({
      key: Boolean(betting?.enabled),
      date,
      card,
      callsToday: betting?.callsToday?.() ?? 0,
      dailyCap: betting?.dailyCap ?? 0,
    });
  });
  app.post("/api/betting/card", requireCsrf, async (req, res) => {
    if (!betting?.enabled) return sendError(res, 503, "NO_KEY", "No football API key is set on this host.");
    try {
      const card = await betting.preview({ force: true });
      if (!card.ok) return sendError(res, 502, card.code || "BETTING_FAILED", card.message || "The card could not be built.");
      return res.json({ card, callsToday: betting.callsToday(), dailyCap: betting.dailyCap });
    } catch (error) {
      return sendError(res, 502, "BETTING_FAILED", error?.message ? String(error.message).slice(0, 300) : "The card could not be built.");
    }
  });

  app.get("/api/bets", (req, res) => {
    const status = ["open", "won", "lost", "void"].includes(String(req.query.status || "")) ? String(req.query.status) : null;
    const items = status
      ? db.prepare(`SELECT ${BET_FIELDS} FROM bets WHERE status = ? ORDER BY created_at DESC, id DESC LIMIT 100`).all(status)
      : db.prepare(`SELECT ${BET_FIELDS} FROM bets ORDER BY created_at DESC, id DESC LIMIT 100`).all();
    return res.json({ items, stats: summariseBets(db.prepare(`SELECT ${BET_FIELDS} FROM bets`).all()) });
  });
  app.post("/api/bets", requireCsrf, (req, res) => {
    const body = validateBody(betCreateSchema, req, res);
    if (!body) return;
    if (!betting) return sendError(res, 503, "UNAVAILABLE", "The betting log is not running.");
    const result = betting.addBet(body);
    if (!result.ok) return sendError(res, 400, result.code || "BAD_ARGS", result.message);
    emit("bet", { action: "created", id: result.id });
    return res.status(201).json({ id: result.id });
  });
  app.patch("/api/bets/:id", requireCsrf, (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return sendError(res, 400, "INVALID_ID", "id must be a positive integer.");
    const body = validateBody(betSettleSchema, req, res);
    if (!body) return;
    const row = db.prepare(`SELECT ${BET_FIELDS} FROM bets WHERE id = ?`).get(id);
    if (!row) return sendError(res, 404, "NOT_FOUND", "Bet was not found.");
    if (body.status === "open") {
      db.prepare("UPDATE bets SET status = 'open', settled_at = NULL, payout_naira = NULL WHERE id = ?").run(id);
      audit(db, Number(now()), "owner", "bet_reopened", { id, source: "web" });
      emit("bet", { action: "updated", id });
      return res.json({ id, status: "open" });
    }
    const result = betting.settleBet({ id, result: body.status });
    if (!result.ok) return sendError(res, 400, result.code || "BAD_ARGS", result.message);
    emit("bet", { action: "updated", id });
    return res.json({ id, status: body.status });
  });
  app.delete("/api/bets/:id", requireCsrf, (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return sendError(res, 400, "INVALID_ID", "id must be a positive integer.");
    const result = db.prepare("DELETE FROM bets WHERE id = ?").run(id);
    if (!result.changes) return sendError(res, 404, "NOT_FOUND", "Bet was not found.");
    audit(db, Number(now()), "owner", "bet_deleted", { id, source: "web" });
    emit("bet", { action: "deleted", id });
    return res.sendStatus(204);
  });

  app.get("/api/reminders", (req, res) =>
    res.json({
      items: db
        .prepare("SELECT id, text, due_at, sent_at, was_late, created_at FROM reminders ORDER BY due_at, id")
        .all(),
    }),
  );
  app.post("/api/reminders", requireCsrf, (req, res) => {
    const body = validateBody(reminderCreateSchema, req, res);
    if (!body) return;
    const timestamp = Number(now());
    const result = db
      .prepare("INSERT INTO reminders(text, due_at, created_at) VALUES (?, ?, ?)")
      .run(body.text, body.dueAt, timestamp);
    audit(db, timestamp, "owner", "reminder_created", { id: Number(result.lastInsertRowid), source: "web" });
    emit("reminder", { action: "created", id: Number(result.lastInsertRowid) });
    return res.status(201).json({ id: Number(result.lastInsertRowid) });
  });
  app.patch("/api/reminders/:id", requireCsrf, (req, res) => {
    const id = parseId(req.params.id);
    const body = validateBody(reminderPatchSchema, req, res);
    if (!id) return sendError(res, 400, "INVALID_ID", "id must be a positive integer.");
    if (!body) return;
    const existing = db.prepare("SELECT id, text, due_at, sent_at FROM reminders WHERE id = ?").get(id);
    if (!existing) return sendError(res, 404, "NOT_FOUND", "Reminder was not found.");
    if (existing.sent_at !== null) return sendError(res, 409, "ALREADY_SENT", "A sent reminder cannot be edited.");
    db.prepare("UPDATE reminders SET text = ?, due_at = ? WHERE id = ?").run(
      body.text ?? existing.text,
      body.dueAt ?? existing.due_at,
      id,
    );
    audit(db, Number(now()), "owner", "reminder_updated", { id, source: "web" });
    emit("reminder", { action: "updated", id });
    return res.json({ id });
  });
  app.delete("/api/reminders/:id", requireCsrf, (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return sendError(res, 400, "INVALID_ID", "id must be a positive integer.");
    const result = db.prepare("DELETE FROM reminders WHERE id = ? AND sent_at IS NULL").run(id);
    if (!result.changes) return sendError(res, 404, "NOT_FOUND", "Unsent reminder was not found.");
    audit(db, Number(now()), "owner", "reminder_deleted", { id, source: "web" });
    emit("reminder", { action: "deleted", id });
    return res.sendStatus(204);
  });

  app.get("/api/events-schedule", (req, res) =>
    res.json({
      items: db
        .prepare("SELECT id, title, starts_at, ends_at, notes, created_at FROM events ORDER BY starts_at, id")
        .all(),
    }),
  );
  app.post("/api/events-schedule", requireCsrf, (req, res) => {
    const body = validateBody(eventCreateSchema, req, res);
    if (!body) return;
    if (body.endsAt != null && body.endsAt <= body.startsAt)
      return sendError(res, 400, "INVALID_TIME_RANGE", "Event end must be after its start.");
    const timestamp = Number(now());
    const result = db
      .prepare("INSERT INTO events(title, starts_at, ends_at, notes, created_at) VALUES (?, ?, ?, ?, ?)")
      .run(body.title, body.startsAt, body.endsAt ?? null, body.notes ?? null, timestamp);
    audit(db, timestamp, "owner", "event_created", { id: Number(result.lastInsertRowid), source: "web" });
    emit("schedule", { action: "created", id: Number(result.lastInsertRowid) });
    return res.status(201).json({ id: Number(result.lastInsertRowid) });
  });
  app.patch("/api/events-schedule/:id", requireCsrf, (req, res) => {
    const id = parseId(req.params.id);
    const body = validateBody(eventPatchSchema, req, res);
    if (!id) return sendError(res, 400, "INVALID_ID", "id must be a positive integer.");
    if (!body) return;
    const existing = db.prepare("SELECT id, title, starts_at, ends_at, notes FROM events WHERE id = ?").get(id);
    if (!existing) return sendError(res, 404, "NOT_FOUND", "Event was not found.");
    const startsAt = body.startsAt ?? existing.starts_at;
    const endsAt = body.endsAt === undefined ? existing.ends_at : body.endsAt;
    if (endsAt != null && endsAt <= startsAt)
      return sendError(res, 400, "INVALID_TIME_RANGE", "Event end must be after its start.");
    db.prepare("UPDATE events SET title = ?, starts_at = ?, ends_at = ?, notes = ? WHERE id = ?").run(
      body.title ?? existing.title,
      startsAt,
      endsAt ?? null,
      body.notes === undefined ? existing.notes : body.notes,
      id,
    );
    audit(db, Number(now()), "owner", "event_updated", { id, source: "web" });
    emit("schedule", { action: "updated", id });
    return res.json({ id });
  });
  app.delete("/api/events-schedule/:id", requireCsrf, (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return sendError(res, 400, "INVALID_ID", "id must be a positive integer.");
    const result = db.prepare("DELETE FROM events WHERE id = ?").run(id);
    if (!result.changes) return sendError(res, 404, "NOT_FOUND", "Event was not found.");
    audit(db, Number(now()), "owner", "event_deleted", { id, source: "web" });
    emit("schedule", { action: "deleted", id });
    return res.sendStatus(204);
  });

  app.get("/api/provider-routes", (req, res) => {
    const rows = db.prepare("SELECT task, models, updated_at FROM provider_routes ORDER BY task").all();
    return res.json({
      routes: Object.fromEntries(
        rows.map((row) => [row.task, { models: JSON.parse(row.models), updatedAt: row.updated_at }]),
      ),
    });
  });
  app.put("/api/provider-routes", requireCsrf, (req, res) => {
    const body = validateBody(providerRoutesSchema, req, res);
    if (!body) return;
    const timestamp = Number(now());
    const update = db.prepare(
      "INSERT INTO provider_routes(task, models, updated_at) VALUES (?, ?, ?) ON CONFLICT(task) DO UPDATE SET models = excluded.models, updated_at = excluded.updated_at",
    );
    const transaction = db.transaction(() => {
      for (const task of TASKS) {
        if (body[task] !== undefined) update.run(task, JSON.stringify(body[task]), timestamp);
      }
      audit(db, timestamp, "owner", "provider_routes_updated", { tasks: Object.keys(body) });
    });
    transaction();
    emit("provider_routes", { tasks: Object.keys(body) });
    return res.json({ routes: body });
  });

  app.get("/api/chat-access", (req, res) =>
    res.json({
      items: db
        .prepare(
          "SELECT jid, label, can_read, can_send, retention_days, updated_at FROM chat_access ORDER BY label, jid",
        )
        .all(),
    }),
  );
  app.put("/api/chat-access", requireCsrf, (req, res) => {
    const body = validateBody(chatAccessSchema, req, res);
    if (!body) return;
    const existing = db
      .prepare("SELECT can_read, can_send, retention_days FROM chat_access WHERE jid = ?")
      .get(body.jid);
    const timestamp = Number(now());
    const canRead = body.canRead === undefined ? (existing?.can_read ?? 0) : Number(body.canRead);
    const canSend = body.canSend === undefined ? (existing?.can_send ?? 0) : Number(body.canSend);
    const retentionDays = body.retentionDays ?? existing?.retention_days ?? 14;
    db.prepare(
      "INSERT INTO chat_access(jid, label, can_read, can_send, retention_days, updated_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(jid) DO UPDATE SET label = excluded.label, can_read = excluded.can_read, can_send = excluded.can_send, retention_days = excluded.retention_days, updated_at = excluded.updated_at",
    ).run(body.jid, body.label ?? existing?.label ?? null, canRead, canSend, retentionDays, timestamp);
    audit(db, timestamp, "owner", "chat_access_updated", {
      jid: body.jid,
      canRead: Boolean(canRead),
      canSend: Boolean(canSend),
      retentionDays,
    });
    emit("chat_access", { jid: body.jid, canRead: Boolean(canRead), canSend: Boolean(canSend) });
    return res.json({ jid: body.jid, canRead: Boolean(canRead), canSend: Boolean(canSend), retentionDays });
  });
  app.post("/api/chat-access/:jid/purge", requireCsrf, (req, res) => {
    const jid = String(req.params.jid || "");
    if (!jid || jid.length > 256) return sendError(res, 400, "INVALID_JID", "jid is invalid.");
    const result = db.prepare("DELETE FROM chat_log WHERE jid = ?").run(jid);
    audit(db, Number(now()), "owner", "chat_log_purged", { jid, deleted: result.changes });
    emit("chat_access", { jid, action: "purged" });
    return res.json({ jid, deleted: result.changes });
  });

  app.get("/api/groups", (req, res) => {
    const timestamp = Number(now());
    const rows = db
      .prepare(
        "SELECT jid, label, can_read, can_send, retention_days, image_reading, media_reading, updated_at FROM chat_access WHERE jid LIKE '%@g.us' ORDER BY label, jid",
      )
      .all();
    const items = rows.map((row) => {
      const settings = groupSettings(db, row.jid);
      const summary = getGroupSummary(db, row.jid);
      return {
        jid: row.jid,
        label: row.label,
        canRead: Boolean(row.can_read),
        canSend: Boolean(row.can_send),
        retentionDays: row.retention_days,
        imageReading: Boolean(row.image_reading),
        mediaReading: Boolean(row.media_reading),
        ...settings,
        members: Number(db.prepare("SELECT COUNT(*) AS n FROM group_members WHERE chat_jid = ? AND role <> 'left'").get(row.jid).n) || 0,
        pendingNotes: Number(db.prepare("SELECT COUNT(*) AS n FROM group_notes WHERE chat_jid = ? AND status = 'pending'").get(row.jid).n) || 0,
        summaryAt: summary?.ts || null,
        outboundToday: countGroupOutbound(db, { chatJid: row.jid, since: timestamp - 86_400_000 }),
        outboundHour: countGroupOutbound(db, { chatJid: row.jid, since: timestamp - 3_600_000 }),
        updatedAt: row.updated_at,
      };
    });
    return res.json({ items });
  });

  app.put("/api/groups/:jid", requireCsrf, (req, res) => {
    const jid = String(req.params.jid || "");
    if (!/^[0-9]{5,25}(?:-[0-9]{5,25})?@g[.]us$/i.test(jid))
      return sendError(res, 400, "INVALID_GROUP", "That is not a WhatsApp group id.");
    const body = validateBody(groupSettingsSchema, req, res);
    if (!body) return;
    const row = db.prepare("SELECT jid FROM chat_access WHERE jid = ? AND can_read = 1").get(jid);
    if (!row) return sendError(res, 404, "GROUP_NOT_FOUND", "No enabled group exists for that id.");
    const timestamp = Number(now());
    const changed = [];
    if (body.level !== undefined && setGroupLevel(db, jid, body.level, timestamp)) changed.push("level");
    if (body.muted !== undefined && setGroupMuted(db, jid, body.muted, timestamp)) changed.push("muted");
    if (body.ambient !== undefined && setGroupAmbient(db, jid, body.ambient, timestamp)) changed.push("ambient");
    if (body.reactions !== undefined && setGroupReactions(db, jid, body.reactions, timestamp)) changed.push("reactions");
    if (body.digest !== undefined && setGroupDigest(db, jid, body.digest, timestamp)) changed.push("digest");
    const fields = [];
    const values = [];
    if (body.retentionDays !== undefined) {
      fields.push("retention_days = ?");
      values.push(body.retentionDays);
      changed.push("retentionDays");
    }
    if (body.imageReading !== undefined) {
      fields.push("image_reading = ?");
      values.push(body.imageReading ? 1 : 0);
      changed.push("imageReading");
    }
    if (body.mediaReading !== undefined) {
      fields.push("media_reading = ?");
      values.push(body.mediaReading ? 1 : 0);
      changed.push("mediaReading");
    }
    if (fields.length) {
      db.prepare(`UPDATE chat_access SET ${fields.join(", ")}, updated_at = ? WHERE jid = ?`).run(
        ...values,
        timestamp,
        jid,
      );
    }
    audit(db, timestamp, "owner", "group_settings_updated", { chat: "group", changed });
    emit("chats_changed", { jid });
    const settings = groupSettings(db, jid);
    const saved = db
      .prepare("SELECT retention_days, image_reading, media_reading FROM chat_access WHERE jid = ?")
      .get(jid);
    return res.json({
      jid,
      ...settings,
      retentionDays: saved?.retention_days,
      imageReading: Boolean(saved?.image_reading),
      mediaReading: Boolean(saved?.media_reading),
      changed,
    });
  });

  app.get("/api/groups/:jid/notes", (req, res) => {
    const jid = String(req.params.jid || "");
    if (!/^[0-9]{5,25}(?:-[0-9]{5,25})?@g[.]us$/i.test(jid))
      return sendError(res, 400, "INVALID_GROUP", "That is not a WhatsApp group id.");
    return res.json({ items: pendingGroupNotes(db, jid, 50) });
  });

  app.post("/api/groups/notes/:id/decision", requireCsrf, (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) return sendError(res, 400, "INVALID_NOTE", "note id is invalid.");
    const body = validateBody(groupNoteDecisionSchema, req, res);
    if (!body) return;
    if (!reviewGroupNote(db, { id, status: body.status }, Number(now())))
      return sendError(res, 404, "NOTE_NOT_FOUND", "No pending note has that id.");
    audit(db, Number(now()), "owner", "group_note_reviewed", { status: body.status });
    emit("chats_changed", { note: id });
    return res.json({ id, status: body.status });
  });

  app.get("/api/groups/:jid/catchup", (req, res) => {
    const jid = String(req.params.jid || "");
    if (!/^[0-9]{5,25}(?:-[0-9]{5,25})?@g[.]us$/i.test(jid))
      return sendError(res, 400, "INVALID_GROUP", "That is not a WhatsApp group id.");
    const catchup = groupCatchup(db, { chatJid: jid, limit: 30 });
    if (!catchup) return sendError(res, 404, "NOTHING_TO_CATCH_UP", "Nothing is stored for that group yet.");
    return res.json(catchup);
  });

  app.post("/api/groups/:jid/purge", requireCsrf, (req, res) => {
    const jid = String(req.params.jid || "");
    if (!/^[0-9]{5,25}(?:-[0-9]{5,25})?@g[.]us$/i.test(jid))
      return sendError(res, 400, "INVALID_GROUP", "That is not a WhatsApp group id.");
    const counts = purgeGroupData(db, jid);
    if (!counts) return sendError(res, 500, "PURGE_FAILED", "The group could not be purged.");
    audit(db, Number(now()), "owner", "group_purged", { chat: "group" });
    emit("chats_changed", { jid, action: "purged" });
    return res.json({ jid, ...counts });
  });

  app.get("/api/pending-actions", (req, res) => {
    const rows = db
      .prepare(
        "SELECT id, kind, payload, status, created_at, expires_at, decided_at, decided_via FROM pending_actions ORDER BY created_at DESC LIMIT 200",
      )
      .all();
    return res.json({ items: rows.map((row) => ({ ...row, payload: JSON.parse(row.payload) })) });
  });
  function approvalError(res, result) {
    const messages = {
      NOT_FOUND: "Pending action was not found.",
      ALREADY_DECIDED: "Pending action was already decided.",
      EXPIRED: "Pending action expired; nothing was sent.",
      UNSUPPORTED_ACTION: "This pending action type cannot be processed by the messaging flow.",
      INVALID_DRAFT: "The draft is invalid; nothing was sent.",
      INVALID_TEXT: "Replacement text must contain 1 to 4000 characters.",
      RECIPIENT_NOT_ALLOWED: "The recipient is no longer allowed for outbound messages.",
      TRANSPORT_UNAVAILABLE: "WhatsApp is disconnected; the draft remains pending.",
      SEND_FAILED: "The send failed and will not be retried automatically.",
    };
    return sendError(
      res,
      result.status || 409,
      result.code || "ACTION_FAILED",
      messages[result.code] || "The pending action could not be processed.",
    );
  }
  app.post("/api/pending-actions/purge-expired", requireCsrf, (req, res) => {
    if (!validateBody(emptyObject, req, res)) return;
    const timestamp = Number(now());
    // Only pending drafts that deadline has passed: sent, failed, rejected, and
    // approved rows stay as the record of what was decided.
    const result = db
      .prepare("DELETE FROM pending_actions WHERE status = 'pending' AND expires_at <= ?")
      .run(timestamp);
    audit(db, timestamp, "owner", "pending_actions_expired_purged", { deleted: result.changes, source: "web" });
    emit("pending_action", { action: "expired_purged", deleted: result.changes });
    return res.json({ deleted: result.changes });
  });
  app.post("/api/pending-actions/:id/reject", requireCsrf, (req, res) => {
    if (!validateBody(emptyObject, req, res)) return;
    const id = parseId(req.params.id);
    if (!id) return sendError(res, 400, "INVALID_ID", "id must be a positive integer.");
    if (!activeRuntime?.approvals)
      return sendError(res, 503, "APPROVALS_UNAVAILABLE", "The approval service is not active.");
    const result = activeRuntime.approvals.reject(id, "web");
    if (!result.ok) return approvalError(res, result);
    return res.json({ id, status: "rejected" });
  });
  app.post("/api/pending-actions/:id/approve", requireCsrf, async (req, res) => {
    if (!validateBody(emptyObject, req, res)) return;
    const id = parseId(req.params.id);
    if (!id) return sendError(res, 400, "INVALID_ID", "id must be a positive integer.");
    if (!activeRuntime?.approvals)
      return sendError(res, 503, "APPROVALS_UNAVAILABLE", "The approval service is not active.");
    const result = await activeRuntime.approvals.approve(id, "web");
    if (!result.ok) return approvalError(res, result);
    return res.json({ id, status: result.status });
  });
  app.post("/api/pending-actions/:id/edit", requireCsrf, (req, res) => {
    const body = validateBody(z.object({ text: z.string().trim().min(1).max(4000) }).strict(), req, res);
    if (!body) return;
    const id = parseId(req.params.id);
    if (!id) return sendError(res, 400, "INVALID_ID", "id must be a positive integer.");
    if (!activeRuntime?.approvals)
      return sendError(res, 503, "APPROVALS_UNAVAILABLE", "The approval service is not active.");
    const result = activeRuntime.approvals.edit(id, body.text, "web");
    if (!result.ok) return approvalError(res, result);
    return res.json({ id: result.id, status: result.status, replaces: id });
  });

  app.get("/api/audit-log", (req, res) => {
    const limit = parseLimit(req.query.limit, 100, 500);
    if (!limit) return sendError(res, 400, "INVALID_QUERY", "limit must be a positive integer.");
    const beforeId = req.query.beforeId === undefined ? null : parseId(req.query.beforeId);
    if (req.query.beforeId !== undefined && !beforeId)
      return sendError(res, 400, "INVALID_QUERY", "beforeId must be a positive integer.");
    const event = String(req.query.event || "").trim().slice(0, 80);
    const actor = String(req.query.actor || "").trim().slice(0, 80);
    const clauses = [];
    const params = [];
    if (beforeId) {
      clauses.push("id < ?");
      params.push(beforeId);
    }
    if (event) {
      clauses.push("event LIKE ? ESCAPE '\\'");
      params.push(`%${event.replace(/[\\%_]/g, (match) => `\\${match}`)}%`);
    }
    if (actor) {
      clauses.push("actor = ?");
      params.push(actor);
    }
    const rows = db
      .prepare(
        `SELECT id, ts, actor, event, detail FROM audit_log${clauses.length ? ` WHERE ${clauses.join(" AND ")}` : ""} ORDER BY id DESC LIMIT ?`,
      )
      .all(...params, limit);
    return res.json({ items: rows, hasMore: rows.length === limit });
  });

  app.get("/api/mood", (req, res) =>
    res.json({
      items: db.prepare("SELECT id, label, intensity, source, ts FROM mood_log ORDER BY ts DESC LIMIT 100").all(),
    }),
  );
  app.post("/api/mood", requireCsrf, (req, res) => {
    const body = validateBody(moodCreateSchema, req, res);
    if (!body) return;
    const timestamp = Number(now());
    // `owner_message` is the existing source for a check-in the owner records himself;
    // replies are written by the conversation path with `reply`.
    const result = db
      .prepare("INSERT INTO mood_log(label, intensity, source, ts) VALUES (?, ?, 'owner_message', ?)")
      .run(body.label, body.intensity, timestamp);
    audit(db, timestamp, "owner", "mood_logged", { id: Number(result.lastInsertRowid), source: "web" });
    emit("mood", { action: "created", id: Number(result.lastInsertRowid) });
    return res.status(201).json({ id: Number(result.lastInsertRowid) });
  });
  app.get("/api/docs", (req, res) =>
    res.json({
      items: db
        .prepare("SELECT id, title, created_at, updated_at FROM documents ORDER BY updated_at DESC, id DESC")
        .all(),
    }),
  );
  app.post("/api/docs", requireCsrf, async (req, res) => {
    const body = validateBody(documentCreateSchema, req, res);
    if (!body) return;
    if (typeof activeRuntime?.provider?.generate !== "function")
      return sendError(
        res,
        503,
        "DOCS_UNAVAILABLE",
        "Document generation is not available without a configured provider.",
      );
    try {
      const result = await createDocumentFromBrief({
        db,
        provider: activeRuntime.provider,
        title: body.title,
        brief: body.brief,
        format: body.format || "docx",
        docsRoot,
        now: Number(now()),
      });
      emit("document", { id: result.id, version: result.version });
      return res
        .status(201)
        .json({ id: result.id, version: result.version, format: result.format, warning: result.warning });
    } catch (error) {
      const mapped = publicError(error);
      return sendError(res, mapped.status, mapped.code, mapped.message);
    }
  });
  app.post("/api/docs/:id/revise", requireCsrf, async (req, res) => {
    const body = validateBody(documentReviseSchema, req, res);
    if (!body) return;
    const id = parseId(req.params.id);
    if (!id) return sendError(res, 400, "INVALID_ID", "id must be a positive integer.");
    if (typeof activeRuntime?.provider?.generate !== "function")
      return sendError(
        res,
        503,
        "DOCS_UNAVAILABLE",
        "Document revision is not available without a configured provider.",
      );
    try {
      const result = await reviseDocumentFromInstruction({
        db,
        provider: activeRuntime.provider,
        id,
        instruction: body.instruction,
        format: body.format || "docx",
        docsRoot,
        now: Number(now()),
      });
      emit("document", { id: result.id, version: result.version });
      return res
        .status(201)
        .json({ id: result.id, version: result.version, format: result.format, warning: result.warning });
    } catch (error) {
      if (error?.message === "DOCUMENT_NOT_FOUND") return sendError(res, 404, "NOT_FOUND", "Document was not found.");
      if (error?.message === "DOCUMENT_VERSION_NOT_FOUND")
        return sendError(res, 404, "DOCUMENT_VERSION_NOT_FOUND", "Document version was not found.");
      const mapped = publicError(error);
      return sendError(res, mapped.status, mapped.code, mapped.message);
    }
  });
  app.get("/api/docs/:id", (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return sendError(res, 400, "INVALID_ID", "id must be a positive integer.");
    const document = db.prepare("SELECT id, title, created_at, updated_at FROM documents WHERE id = ?").get(id);
    if (!document) return sendError(res, 404, "NOT_FOUND", "Document was not found.");
    const versions = db
      .prepare(
        "SELECT version, markdown, note, created_at, CASE WHEN docx_path IS NULL THEN 0 ELSE 1 END AS has_docx, CASE WHEN pdf_path IS NULL THEN 0 ELSE 1 END AS has_pdf FROM document_versions WHERE document_id = ? ORDER BY version DESC",
      )
      .all(id);
    return res.json({ ...document, versions });
  });
  async function downloadDocumentVersion(req, res, versionNumber = null) {
    const id = parseId(req.params.id);
    if (!id) return sendError(res, 400, "INVALID_ID", "id must be a positive integer.");
    if (!db.prepare("SELECT id FROM documents WHERE id = ?").get(id))
      return sendError(res, 404, "NOT_FOUND", "Document was not found.");
    const requestedVersion = versionNumber === null ? null : parseId(versionNumber);
    if (versionNumber !== null && !requestedVersion)
      return sendError(res, 400, "INVALID_VERSION", "version must be a positive integer.");
    const version = requestedVersion
      ? db
          .prepare("SELECT version FROM document_versions WHERE document_id = ? AND version = ?")
          .get(id, requestedVersion)
      : db.prepare("SELECT version FROM document_versions WHERE document_id = ? ORDER BY version DESC LIMIT 1").get(id);
    if (!version) return sendError(res, 404, "DOCUMENT_VERSION_NOT_FOUND", "Document version was not found.");
    const format = String(req.query.format || "md").toLowerCase();
    if (!["md", "docx", "pdf"].includes(format))
      return sendError(res, 400, "INVALID_FORMAT", "format must be md, docx, or pdf.");
    try {
      const exported = await getDocumentExport({ db, id, version: version.version, format, docsRoot });
      if (!exported)
        return sendError(
          res,
          501,
          "FORMAT_NOT_AVAILABLE",
          `The ${format.toUpperCase()} export is not available for this version.`,
        );
      res.setHeader("Content-Type", exported.mimetype);
      res.setHeader("Content-Disposition", `attachment; filename="${exported.fileName}"`);
      return res.send(exported.buffer);
    } catch (error) {
      if (error?.message === "Stored document path is invalid")
        return sendError(res, 500, "INVALID_DOCUMENT_PATH", "Stored document path is invalid.");
      return sendError(res, 404, "DOCUMENT_FILE_NOT_FOUND", "The exported document file is missing.");
    }
  }
  app.patch("/api/docs/:id", requireCsrf, (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return sendError(res, 400, "INVALID_ID", "id must be a positive integer.");
    const body = validateBody(documentRenameSchema, req, res);
    if (!body) return;
    const result = db.prepare("UPDATE documents SET title = ?, updated_at = ? WHERE id = ?").run(
      body.title,
      Number(now()),
      id,
    );
    if (!result.changes) return sendError(res, 404, "NOT_FOUND", "Document was not found.");
    audit(db, Number(now()), "owner", "document_renamed", { id, source: "web" });
    emit("document", { action: "renamed", id });
    return res.json({ id, title: body.title });
  });
  app.delete("/api/docs/:id", requireCsrf, async (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return sendError(res, 400, "INVALID_ID", "id must be a positive integer.");
    const document = db.prepare("SELECT id, title FROM documents WHERE id = ?").get(id);
    if (!document) return sendError(res, 404, "NOT_FOUND", "Document was not found.");
    db.transaction(() => {
      db.prepare("DELETE FROM document_versions WHERE document_id = ?").run(id);
      db.prepare("DELETE FROM documents WHERE id = ?").run(id);
    })();
    // Exports live under a directory named after the numeric id, so nothing else can
    // be caught by this path.
    if (docsRoot) await rm(path.resolve(docsRoot, String(id)), { recursive: true, force: true }).catch(() => {});
    audit(db, Number(now()), "owner", "document_deleted", { id, source: "web" });
    emit("document", { action: "deleted", id });
    return res.sendStatus(204);
  });
  app.get("/api/docs/:id/download", (req, res) => downloadDocumentVersion(req, res));
  app.get("/api/docs/:id/versions/:version/download", (req, res) =>
    downloadDocumentVersion(req, res, req.params.version),
  );

  app.get("/api/mellow/settings", async (req, res) => {
    const mellowAdapter = await getMellowAdapter();
    const statusConfig = await mellowAdapter.loadStatusConfig();
    const permissions = mellowAdapter.getAllPermissions();
    const sudoUsers = await mellowAdapter.loadSudoUsers();
    const features = getMellowFeatureSettings(db, env);
    const commands = mellowAdapter
      .getCommands()
      .map((command) => ({ name: command.name, ownerOnly: Boolean(command.ownerOnly) }))
      .filter(({ name }) => typeof name === "string")
      .sort((a, b) => a.name.localeCompare(b.name));
    return res.json({
      available: true,
      settings: {
        sudoUsers,
        groupPermissions: Object.entries(permissions).map(([jid, enabledCommands]) => ({
          jid,
          commands: enabledCommands,
        })),
        features: { ...features, autoStatus: Boolean(statusConfig.enabled) },
        commands,
      },
    });
  });
  app.put("/api/mellow/settings", requireCsrf, async (req, res) => {
    const body = validateBody(mellowSettingsSchema, req, res);
    if (!body) return;
    const mellowAdapter = await getMellowAdapter();
    const commands = mellowAdapter.getCommands();
    if (!commands.length) return sendError(res, 503, "COMMANDS_NOT_READY", "Mellow command plugins are not ready yet.");
    const allowedCommands = new Map(commands.map((command) => [String(command.name).toLowerCase(), command]));
    const normalizedSudoUsers = body.sudoUsers.map((user) =>
      user.includes("@") ? user.toLowerCase() : `${user}@s.whatsapp.net`,
    );
    if (new Set(normalizedSudoUsers).size !== normalizedSudoUsers.length)
      return sendError(res, 400, "DUPLICATE_SUDO_USER", "A sudo user was listed more than once.");
    const requestedPermissions = {};
    for (const group of body.groupPermissions) {
      const commands = [];
      for (const name of group.commands) {
        const command = allowedCommands.get(name.toLowerCase());
        if (!command || command.ownerOnly)
          return sendError(res, 400, "INVALID_GROUP_COMMAND", "A selected command is missing or owner-only.");
        commands.push(String(command.name).toLowerCase());
      }
      requestedPermissions[group.jid] = [...new Set(commands)];
    }
    const timestamp = Number(now());
    try {
      await mellowAdapter.replaceAllPermissions(requestedPermissions);
      await mellowAdapter.saveSudoUsers(normalizedSudoUsers);
      saveMellowFeatureSettings(
        db,
        {
          reactions: body.features.reactions,
          alwaysOnline: body.features.alwaysOnline,
          activePresence: body.features.activePresence,
          readReceipts: body.features.readReceipts,
        },
        env,
      );
      const statusConfig = await mellowAdapter.loadStatusConfig();
      await mellowAdapter.setStatusConfig({ ...statusConfig, enabled: body.features.autoStatus });
      if (activeRuntime?.sock?.sendPresenceUpdate) {
        await activeRuntime.sock
          .sendPresenceUpdate(body.features.alwaysOnline ? "available" : "unavailable")
          .catch(() => {});
      }
      audit(db, timestamp, "owner", "mellow_settings_updated", {
        groupCount: Object.keys(requestedPermissions).length,
        sudoCount: normalizedSudoUsers.length,
        features: body.features,
      });
      emit("mellow_settings", { features: body.features });
      return res.json({
        saved: true,
        groupCount: Object.keys(requestedPermissions).length,
        sudoCount: normalizedSudoUsers.length,
      });
    } catch {
      return sendError(res, 500, "SETTINGS_SAVE_FAILED", "Mellow settings could not be saved.");
    }
  });

  // Linking a device is the one operation the dashboard could not do before: it needs
  // the live runtime, because the socket that carried the pairing has to be replaced
  // once the link succeeds. The transport module owns that lifecycle; these routes
  // only carry the code or image to the browser.
  function requireWhatsApp(res) {
    if (!whatsapp || typeof whatsapp !== "object") {
      sendError(res, 503, "WHATSAPP_CONTROL_UNAVAILABLE", "WhatsApp control is not wired on this host.");
      return false;
    }
    return true;
  }
  function whatsappStatus() {
    if (typeof whatsapp?.snapshot === "function") return whatsapp.snapshot();
    return { available: Boolean(whatsapp) };
  }
  app.get("/api/whatsapp", (req, res) => res.json({ available: Boolean(whatsapp), status: whatsappStatus() }));
  app.post("/api/whatsapp/pair/qr", requireCsrf, async (req, res) => {
    if (!requireWhatsApp(res)) return;
    if (typeof whatsapp.qr !== "function")
      return sendError(res, 503, "WHATSAPP_CONTROL_UNAVAILABLE", "QR pairing is not available.");
    try {
      const message = await whatsapp.qr({
        notify: async () => {},
        sendQr: async (png) => {
          latestWhatsAppQr = { png, at: Date.now() };
          emit("whatsapp", { action: "qr", at: latestWhatsAppQr.at });
        },
      });
      audit(db, Number(now()), "owner", "whatsapp_pairing_started", { mode: "qr", source: "web" });
      emit("whatsapp", { action: "pairing_started", mode: "qr" });
      return res.json({ message, status: whatsappStatus() });
    } catch (error) {
      return sendError(
        res,
        500,
        "WHATSAPP_PAIRING_FAILED",
        String(error?.message || "Pairing could not be started.").slice(0, 200),
      );
    }
  });
  app.get("/api/whatsapp/qr.png", (req, res) => {
    // The payload is a live login credential; it is only ever served to the owner's
    // authenticated session and never cached.
    if (!latestWhatsAppQr || Date.now() - latestWhatsAppQr.at > 120_000)
      return sendError(res, 404, "QR_NOT_AVAILABLE", "No live QR code is available.");
    res.setHeader("Content-Type", "image/png");
    res.setHeader("Cache-Control", "no-store");
    return res.send(latestWhatsAppQr.png);
  });
  app.post("/api/whatsapp/pair/code", requireCsrf, async (req, res) => {
    if (!requireWhatsApp(res)) return;
    const body = validateBody(z.object({ phone: z.string().trim().min(8).max(40) }).strict(), req, res);
    if (!body) return;
    const digits = body.phone.replace(/[^0-9]/g, "");
    if (digits.length < 8 || digits.length > 15)
      return sendError(res, 400, "INVALID_PHONE", "Use the number in international form, digits only.");
    if (typeof whatsapp.link !== "function")
      return sendError(res, 503, "WHATSAPP_CONTROL_UNAVAILABLE", "Pairing codes are not available.");
    try {
      const message = await whatsapp.link(digits, { notify: async () => {} });
      audit(db, Number(now()), "owner", "whatsapp_pairing_started", { mode: "code", source: "web" });
      emit("whatsapp", { action: "pairing_started", mode: "code" });
      return res.json({ message, status: whatsappStatus() });
    } catch (error) {
      return sendError(
        res,
        500,
        "WHATSAPP_PAIRING_FAILED",
        String(error?.message || "Pairing could not be started.").slice(0, 200),
      );
    }
  });
  app.post("/api/whatsapp/reconnect", requireCsrf, async (req, res) => {
    if (!requireWhatsApp(res)) return;
    if (typeof whatsapp.reconnect !== "function")
      return sendError(res, 503, "WHATSAPP_CONTROL_UNAVAILABLE", "Reconnect is not available.");
    const message = await whatsapp.reconnect();
    emit("whatsapp", { action: "reconnect" });
    emit("status", { transport: "whatsapp" });
    return res.json({ message, status: whatsappStatus() });
  });
  app.post("/api/whatsapp/logout", requireCsrf, async (req, res) => {
    if (!requireWhatsApp(res)) return;
    if (typeof whatsapp.unlink !== "function")
      return sendError(res, 503, "WHATSAPP_CONTROL_UNAVAILABLE", "Unlinking is not available.");
    const result = await whatsapp.unlink();
    if (!result?.ok) return sendError(res, 409, "WHATSAPP_UNLINK_FAILED", result?.message || "WhatsApp could not be unlinked.");
    latestWhatsAppQr = null;
    audit(db, Number(now()), "owner", "whatsapp_unlinked", { source: "web", archived: Boolean(result.archived) });
    emit("whatsapp", { action: "unlinked" });
    emit("status", { transport: "whatsapp", connected: false });
    return res.json({ message: result.message, archived: result.archived || null, status: whatsappStatus() });
  });

  app.use("/api", (req, res) => sendError(res, 404, "NOT_FOUND", "API route was not found."));
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error?.type === "entity.parse.failed")
      return sendError(res, 400, "INVALID_JSON", "Request body is not valid JSON.");
    if (error?.type === "entity.too.large")
      return sendError(res, 413, "REQUEST_TOO_LARGE", "Request body exceeds the size limit.");
    const mapped = publicError(error);
    return sendError(res, mapped.status, mapped.code, mapped.message);
  });

  // Serving the built dashboard from the same process means the owner has one command
  // to run and one origin to trust. Every client route falls back to index.html, so a
  // refresh on /brain is not a 404.
  const distRoot = path.resolve(webRoot || path.join(process.cwd(), "web", "dist"));
  const builtIndex = path.join(distRoot, "index.html");
  if (existsSync(builtIndex)) {
    app.use(
      express.static(distRoot, {
        index: false,
        setHeaders(res, filePath) {
          if (filePath.includes(`${path.sep}assets${path.sep}`))
            res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
        },
      }),
    );
    app.get(/^(?!\/api(?:\/|$)).*/, (req, res, next) => {
      if (req.method !== "GET" && req.method !== "HEAD") return next();
      return res.sendFile(builtIndex);
    });
  }

  return {
    app,
    events,
    setRuntime(nextRuntime) {
      activeRuntime = nextRuntime;
    },
    listen(port = Number(env.SPECTRA_WEB_PORT) || 3000, host = env.SPECTRA_WEB_HOST || "127.0.0.1") {
      // With sign-in off, anyone who reaches the port is the owner: approve actions, read
      // memory, talk as him. That used to be a warning and then a listening server.
      if (authDisabled && !/^(127\.0\.0\.1|localhost|::1)$/i.test(String(host).trim())) {
        process.stderr.write(
          `Spectra: SPECTRA_WEB_NO_AUTH is on, so the API will only listen on 127.0.0.1, not ${host}. Set a passphrase to serve it further.\n`,
        );
        return Promise.reject(
          Object.assign(new Error("Sign-in is off; the dashboard only listens on this machine."), { code: "WEB_NO_AUTH_PUBLIC" }),
        );
      }
      return new Promise((resolve, reject) => {
        const server = app.listen(port, host, () => resolve(server));
        server.once("error", reject);
      });
    },
  };
}
