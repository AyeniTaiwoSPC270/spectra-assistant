/**
 * Builds every tool module the runtime wires up, on a temp database and workspace, so
 * tests and the live check (scripts/livecheck.js) share one wiring. Callers choose the
 * env, the DNS lookup and an optional database to copy in; nothing here touches the
 * default database.
 */
import { copyFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "./db.js";
import { actionTools, executeAction, actionSchemas } from "./actions.js";
import { agentToolDefinitions } from "./agents.js";
import { createWebTools } from "./web.js";
import { createToolbelt } from "./toolbelt.js";
import { createApifyTools } from "./apify.js";
import { createKnowledgeTools } from "./knowledge.js";
import { createImageTools } from "./imagery.js";
import { createMediaTools } from "./media.js";
import { createStatusTools } from "./statuses.js";
import { createSocialTools } from "./social.js";
import { createBrowserTools } from "./browser.js";
import { createShellTools } from "./shell.js";
import { createGitTools } from "./git.js";
import { createResearchTools } from "./research.js";
import { createDesktopTools } from "./desktop.js";
import { audioToolDefinitions } from "./audio.js";
import { createMusicTools } from "./music.js";
import { createMellowTools } from "./mellowTools.js";
import { createSettingsTools } from "./settings.js";
import { createGuestTools } from "./guestTools.js";
import { createTaskTools } from "./taskTools.js";
import { createRunTools } from "./runTools.js";
import { createStudyTools } from "./studyTools.js";
import { createPcTools } from "./pcControl.js";
import { createPcAgent } from "./pcAgent/index.js";
import { createDesignTools } from "./designTools.js";
import { createRoutineTools } from "./routines.js";
import { createProactivityTools } from "./proactivity.js";
import { createLessonTools } from "./lessons.js";
import { createAgentTeamTools } from "./agentTeam.js";
import { createPhoneBridge, createPhoneTools } from "./phoneBridge.js";
import { createMailTools } from "./mail.js";
import { createIntegrations } from "./integrations.js";
import { createBetting } from "./betting.js";

export const BASE_ENV = Object.freeze({ TIMEZONE: "Africa/Lagos" });

// No tool resolves a real name in tests: every link check sees one public address.
export const PUBLIC_LOOKUP = async () => [{ address: "93.184.216.34", family: 4 }];

/** Every documented key set to a dummy, so every key-gated module comes up. */
export const ALL_KEYS = Object.freeze({
  OPENROUTER_API_KEY: "test", GROQ_API_KEY: "test", ANTHROPIC_API_KEY: "test", BRAVE_API_KEY: "test",
  APIFY_TOKEN: "test", GITHUB_TOKEN: "test", GITHUB_BOT_TOKEN: "test",
  MAIL_IMAP_HOST: "127.0.0.1", MAIL_IMAP_USER: "u", MAIL_IMAP_PASS: "p",
  MAIL_SMTP_HOST: "127.0.0.1", MAIL_SMTP_USER: "u", MAIL_SMTP_PASS: "p", MAIL_FROM: "a@example.invalid",
  GMAIL_USER: "u@example.invalid", GMAIL_APP_PASSWORD: "test",
  GOOGLE_CLIENT_ID: "test", GOOGLE_CLIENT_SECRET: "test", GOOGLE_REFRESH_TOKEN: "test",
  TODOIST_TOKEN: "test", NOTION_TOKEN: "test", ALPHAVANTAGE_KEY: "test", FMP_KEY: "test",
  FOOTBALL_DATA_KEY: "test", FIVE_DOLLAR_FOOTBALL_KEY: "test", LASTFM_KEY: "test", LASTFM_USER: "u",
  OCRSPACE_KEY: "test", UPTIMEROBOT_KEY: "test", UPTIMEROBOT_MONITOR: "1",
  SPECTRA_BROWSER_TOKEN: "test", SPECTRA_BROWSER_URL: "http://127.0.0.1:9",
  SPECTRA_DESKTOP_TOKEN: "test", SPECTRA_DESKTOP_URL: "http://127.0.0.1:9",
  TELEGRAM_BOT_TOKEN: "test", TELEGRAM_OWNER_ID: "1",
});

const fakeTransport = () => ({
  name: "fake",
  sent: [],
  isConnected: () => false,
  async sendText(to, text) {
    this.sent.push({ to, text });
    return { key: { id: `fake-${this.sent.length}` } };
  },
  deleteMessage: async () => ({ ok: true }),
  isGroupAdmin: () => false,
  participatingGroups: () => [],
  onStatus: () => {},
});

/**
 * Returns { db, dir, workspace, timezone, whatsapp, telegram, sources, definitions(), names(),
 * moduleOf(name), executeTool(name, args), close() }. `sources` holds every module's tool
 * object (toolDefinitions, handles, execute) or null when the module is off. `lookup` is
 * passed to the modules that resolve names; undefined leaves each module's own resolver.
 */
export function buildToolRegistry({ env = BASE_ENV, lookup, seedDb = null } = {}) {
  if (seedDb && !existsSync(seedDb)) throw new Error(`No database file at ${seedDb}`);
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-registry-"));
  let db = null;
  try {
    return assembleRegistry();
  } catch (error) {
    try {
      db?.close();
    } catch {
      // Not open, or already closed.
    }
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }

  function assembleRegistry() {
    const dbPath = path.join(dir, "spectra.db");
    if (seedDb) copyFileSync(seedDb, dbPath);
    db = openSpectraDb(dbPath);
    const workspace = path.join(dir, "workspace");
    const fullEnv = { ...env, SPECTRA_WORKSPACE: workspace };
    const timezone = fullEnv.TIMEZONE || "Africa/Lagos";
    const whatsapp = fakeTransport();
    const telegram = fakeTransport();
    const shell = createShellTools({ env: fullEnv, db });
    const web = createWebTools({ env: fullEnv, db, lookup });
    const staticTools = (toolDefinitions) => ({ toolDefinitions, handles: () => false, execute: null });
    const sources = [
      ["actions.js", staticTools(actionTools)],
      ["agents.js", staticTools(agentToolDefinitions)],
      ["web.js", web],
      ["toolbelt.js", createToolbelt({ env: fullEnv, db, lookup })],
      ["apify.js", createApifyTools({ env: fullEnv, db })],
      ["knowledge.js", createKnowledgeTools({ env: fullEnv, db, lookup })],
      ["imagery.js", createImageTools({ env: fullEnv, db })],
      ["media.js", createMediaTools({ db })],
      ["statuses.js", createStatusTools({ db, root: path.join(dir, "statuses") })],
      ["social.js", createSocialTools({ whatsapp, telegram, turnOrigin: () => null, currentTurn: () => null, db })],
      ["browser.js", createBrowserTools({ env: fullEnv, db })],
      ["shell.js", shell],
      ["git.js", createGitTools({ env: fullEnv, db, shell })],
      ["research.js", createResearchTools({ env: fullEnv, db, web, docsRoot: path.join(dir, "docs") })],
      ["desktop.js", createDesktopTools({ env: fullEnv, db })],
      ["audio.js", staticTools(audioToolDefinitions)],
      ["music.js", createMusicTools({ env: fullEnv, db, audioRoot: path.join(dir, "audio") })],
      [
        "mellowTools.js",
        createMellowTools({
          sock: null,
          whatsapp,
          ownerJid: "",
          currentTurn: () => null,
          isOwnerPerson: () => false,
          resolveCommandHandler: async () => null,
        }),
      ],
      ["settings.js", createSettingsTools({ db, env: fullEnv })],
      [
        "guestTools.js",
        createGuestTools({
          db,
          currentTurn: () => null,
          sendText: (jid, body) => whatsapp.sendText(jid, body),
          deleteMessage: async () => ({ ok: true }),
          isGroupAdmin: () => false,
          groupMembership: () => [],
          isOwnJid: () => false,
        }),
      ],
      ["taskTools.js", createTaskTools({ db, sendText: async () => ({}), sendChat: async () => ({}) })],
      ["runTools.js", createRunTools({ db, env: fullEnv, manager: { tick() {} } })],
      ["studyTools.js", createStudyTools({ db })],
      ["designTools.js", createDesignTools({ db })],
      ["routines.js", createRoutineTools({ db, env: fullEnv, manager: { tick() {} } })],
      ["proactivity.js", createProactivityTools({ db })],
      ["lessons.js", createLessonTools({ db })],
      ["agentTeam.js", createAgentTeamTools({ db })],
      ["phoneBridge.js", createPhoneTools({ bridge: createPhoneBridge({ db, waitMs: 50 }) })],
      ["pcControl.js", createPcTools({ env: fullEnv })],
      ["pcAgent/tools.js", createPcAgent({ env: fullEnv, db, provider: null }).tools],
      ["mail.js", createMailTools({ env: fullEnv, db })],
      ["integrations.js", createIntegrations({ env: fullEnv, db, shell })],
      ["betting.js", createBetting({ env: fullEnv, db })],
    ].map(([file, source]) => ({ file, source }));

    const definitions = () =>
      sources.flatMap(({ file, source }) => (source?.toolDefinitions || []).map((definition) => ({ file, definition })));
    const index = new Map();
    for (const { file, definition } of definitions()) index.set(definition.function.name, file);

    return {
      db,
      dir,
      workspace,
      timezone,
      whatsapp,
      telegram,
      sources,
      definitions,
      names: () => new Set(index.keys()),
      moduleOf: (name) => index.get(name) ?? null,
      async executeTool(name, args) {
        const owner = sources.find(
          ({ source }) => source?.execute && (source.toolDefinitions || []).some((d) => d.function.name === name),
        );
        if (owner) return owner.source.execute(name, args);
        if (Object.hasOwn(actionSchemas, name))
          return executeAction({ db, name, args, now: Date.now(), timezone, contacts: [], mail: null });
        return { ok: false, code: "NO_EXECUTOR", message: `Nothing here runs ${name}.` };
      },
      /** Closes the database and removes the temp directory. True when the directory is gone; never throws. */
      close() {
        try {
          db.close();
        } catch {
          // Already closed.
        }
        try {
          rmSync(dir, { recursive: true, force: true });
          return true;
        } catch {
          return false;
        }
      },
    };
  }
}
