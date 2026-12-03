/**
 * Builds every tool module the runtime wires up, with injected fakes, so tests can
 * reason about the whole tool surface at once: names, schemas, lanes and how each
 * handler treats bad arguments. Nothing here touches the network or a real chat.
 */
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openSpectraDb } from "../../lib/spectra/db.js";
import { actionTools } from "../../lib/spectra/actions.js";
import { agentToolDefinitions } from "../../lib/spectra/agents.js";
import { createWebTools } from "../../lib/spectra/web.js";
import { createToolbelt } from "../../lib/spectra/toolbelt.js";
import { createApifyTools } from "../../lib/spectra/apify.js";
import { createKnowledgeTools } from "../../lib/spectra/knowledge.js";
import { createImageTools } from "../../lib/spectra/imagery.js";
import { createMediaTools } from "../../lib/spectra/media.js";
import { createStatusTools } from "../../lib/spectra/statuses.js";
import { createSocialTools } from "../../lib/spectra/social.js";
import { createBrowserTools } from "../../lib/spectra/browser.js";
import { createShellTools } from "../../lib/spectra/shell.js";
import { createGitTools } from "../../lib/spectra/git.js";
import { createResearchTools } from "../../lib/spectra/research.js";
import { createDesktopTools } from "../../lib/spectra/desktop.js";
import { audioToolDefinitions } from "../../lib/spectra/audio.js";
import { createMusicTools } from "../../lib/spectra/music.js";
import { createMellowTools } from "../../lib/spectra/mellowTools.js";
import { createSettingsTools } from "../../lib/spectra/settings.js";
import { createGuestTools } from "../../lib/spectra/guestTools.js";
import { createTaskTools } from "../../lib/spectra/taskTools.js";
import { createRunTools } from "../../lib/spectra/runTools.js";
import { createRoutineTools } from "../../lib/spectra/routines.js";
import { createProactivityTools } from "../../lib/spectra/proactivity.js";
import { createLessonTools } from "../../lib/spectra/lessons.js";
import { createAgentTeamTools } from "../../lib/spectra/agentTeam.js";
import { createPhoneBridge, createPhoneTools } from "../../lib/spectra/phoneBridge.js";
import { createMailTools } from "../../lib/spectra/mail.js";
import { createIntegrations } from "../../lib/spectra/integrations.js";
import { createBetting } from "../../lib/spectra/betting.js";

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
 * Returns { db, dir, sources: [{ file, source }], close() }. `sources` holds every module's
 * tool object (toolDefinitions, handles, execute) or null when the module is off.
 */
export function buildAllTools(env = BASE_ENV) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "spectra-alltools-"));
  const db = openSpectraDb(path.join(dir, "spectra.db"));
  const fullEnv = { ...env, SPECTRA_WORKSPACE: path.join(dir, "workspace") };
  const whatsapp = fakeTransport();
  const telegram = fakeTransport();
  const shell = createShellTools({ env: fullEnv, db });
  const web = createWebTools({ env: fullEnv, db, lookup: PUBLIC_LOOKUP });
  const staticTools = (toolDefinitions) => ({ toolDefinitions, handles: () => false, execute: null });
  const sources = [
    ["actions.js", staticTools(actionTools)],
    ["agents.js", staticTools(agentToolDefinitions)],
    ["web.js", web],
    ["toolbelt.js", createToolbelt({ env: fullEnv, db, lookup: PUBLIC_LOOKUP })],
    ["apify.js", createApifyTools({ env: fullEnv, db })],
    ["knowledge.js", createKnowledgeTools({ env: fullEnv, db, lookup: PUBLIC_LOOKUP })],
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
    ["routines.js", createRoutineTools({ db, env: fullEnv, manager: { tick() {} } })],
    ["proactivity.js", createProactivityTools({ db })],
    ["lessons.js", createLessonTools({ db })],
    ["agentTeam.js", createAgentTeamTools({ db })],
    ["phoneBridge.js", createPhoneTools({ bridge: createPhoneBridge({ db, waitMs: 50 }) })],
    ["mail.js", createMailTools({ env: fullEnv, db })],
    ["integrations.js", createIntegrations({ env: fullEnv, db, shell })],
    ["betting.js", createBetting({ env: fullEnv, db })],
  ].map(([file, source]) => ({ file, source }));
  return {
    db,
    dir,
    whatsapp,
    telegram,
    sources,
    definitions: () =>
      sources.flatMap(({ file, source }) => (source?.toolDefinitions || []).map((definition) => ({ file, definition }))),
    close() {
      try {
        db.close();
      } catch {
        // Already closed.
      }
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
