import { z } from "zod";
import { TOOL_GROUPS } from "./toolGroups.js";
import { defaultLook } from "./looks.js";

/**
 * A small team of named agents. Each has a role, a short list of what it may read or
 * make, and a notebook of its own earlier jobs, and the main turn hands work to them by
 * name through delegate_tasks.
 *
 * The limits are deliberate. An agent can only be given groups of tools that read, draft
 * or make local files: whatever it is given, the worker pool still refuses anything that
 * acts outside or changes her, so a team is more capable at looking and writing, never
 * at doing. Its notebook is replayed to it as untrusted text, because a page it read
 * once must not become an instruction it follows forever.
 */

export const AGENT_TOOL_GROUPS = ["web", "files", "email", "calendar", "browser", "git"];
export const MAX_AGENTS = 8;
export const MAX_NOTES = 20;
const NAME = /^[a-z][a-z0-9_-]{1,23}$/;
export const AGENT_NAME = NAME;

const createSchema = z
  .object({
    name: z.string().trim().toLowerCase().regex(NAME, "a short lowercase name such as researcher or analyst"),
    role: z.string().trim().min(8).max(800),
    tools: z.array(z.enum(AGENT_TOOL_GROUPS)).max(AGENT_TOOL_GROUPS.length).optional(),
  })
  .strict();

const nameSchema = z.object({ name: z.string().trim().toLowerCase().regex(NAME) }).strict();

function parseTools(row) {
  try {
    const parsed = JSON.parse(row.tools);
    return Array.isArray(parsed) ? parsed.filter((group) => AGENT_TOOL_GROUPS.includes(group)) : [];
  } catch {
    return [];
  }
}

export function createAgentStore(db) {
  if (!db) throw new TypeError("The agent team needs a database");
  const shape = (row) => (row ? { name: row.name, role: row.role, tools: parseTools(row), createdAt: row.created_at } : null);
  return {
    get: (name) => shape(db.prepare("SELECT * FROM agent_profiles WHERE name = ?").get(String(name || "").trim().toLowerCase())),
    list: () => db.prepare("SELECT * FROM agent_profiles ORDER BY name").all().map(shape),
    count: () => db.prepare("SELECT COUNT(*) n FROM agent_profiles").get().n,
    create({ name, role, tools }, now = Date.now()) {
      db.prepare("INSERT INTO agent_profiles(name, role, tools, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run(
        name,
        role,
        JSON.stringify(tools?.length ? tools : ["web"]),
        Number(now),
        Number(now),
      );
    },
    lookOf(name) {
      const key = String(name || "").trim().toLowerCase();
      const row = db.prepare("SELECT shape, hue FROM agent_looks WHERE name = ?").get(key);
      return row ? { shape: row.shape, hue: row.hue } : defaultLook(key);
    },
    setLook(name, { shape, hue }, now = Date.now()) {
      db.prepare("INSERT OR REPLACE INTO agent_looks(name, shape, hue, updated_at) VALUES (?, ?, ?, ?)").run(name, shape, hue, Number(now));
    },
    update(name, { role, tools }, now = Date.now()) {
      const existing = db.prepare("SELECT * FROM agent_profiles WHERE name = ?").get(name);
      if (!existing) return false;
      db.prepare("UPDATE agent_profiles SET role = ?, tools = ?, updated_at = ? WHERE name = ?").run(
        role ?? existing.role,
        tools ? JSON.stringify(tools) : existing.tools,
        Number(now),
        name,
      );
      return true;
    },
    drop(name) {
      const result = db.transaction(() => {
        db.prepare("DELETE FROM agent_notes WHERE agent = ?").run(name);
        db.prepare("DELETE FROM agent_looks WHERE name = ?").run(name);
        return db.prepare("DELETE FROM agent_profiles WHERE name = ?").run(name);
      })();
      return result.changes === 1;
    },
    notes: (name, limit = 8) =>
      db
        .prepare("SELECT text FROM agent_notes WHERE agent = ? ORDER BY id DESC LIMIT ?")
        .all(name, Number(limit))
        .map((row) => row.text)
        .reverse(),
    /** One line about a finished job, kept so the next one starts knowing something. */
    remember(name, text, now = Date.now()) {
      const line = String(text || "").replace(/\s+/g, " ").trim().slice(0, 300);
      if (!line) return;
      db.prepare("INSERT INTO agent_notes(agent, text, created_at) VALUES (?, ?, ?)").run(name, line, Number(now));
      db.prepare(
        "DELETE FROM agent_notes WHERE agent = ? AND id NOT IN (SELECT id FROM agent_notes WHERE agent = ? ORDER BY id DESC LIMIT ?)",
      ).run(name, name, MAX_NOTES);
    },
  };
}

/** The tool names a profile's groups stand for. */
export function toolNamesFor(profile) {
  return new Set((profile?.tools || []).flatMap((group) => TOOL_GROUPS[group] || []));
}

export const agentTeamDefinitions = [
  {
    type: "function",
    function: {
      name: "create_agent",
      description:
        "Add a named agent to the team: a role and the kinds of tool it may use. Give the work to it by name with delegate_tasks. An agent can read, draft and make files; it can never send, change settings or run commands, so the main turn does that with his approval. Use it when he describes a standing helper, such as a researcher or a note-taker.",
      parameters: {
        type: "object",
        properties: {
          name: { type: "string", description: "A short lowercase name, e.g. researcher." },
          role: { type: "string", description: "What this agent is for and how it should work, in a few sentences." },
          tools: {
            type: "array",
            items: { type: "string", enum: AGENT_TOOL_GROUPS },
            description: "What it may use. web by default.",
          },
        },
        required: ["name", "role"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "list_agents",
      description: "The agents on the team, with their roles and what each may use. Use it before handing out work by name.",
      parameters: { type: "object", properties: {}, additionalProperties: false },
    },
  },
  {
    type: "function",
    function: {
      name: "drop_agent",
      description: "Remove an agent and its notebook, only when he asks.",
      parameters: {
        type: "object",
        properties: { name: { type: "string" } },
        required: ["name"],
        additionalProperties: false,
      },
    },
  },
];

export function createAgentTeamTools({ db, now = Date.now } = {}) {
  if (!db) throw new TypeError("The agent team tools need a database");
  const store = createAgentStore(db);
  const audit = (event, detail) => {
    try {
      db.prepare("INSERT INTO audit_log(ts, actor, event, detail) VALUES (?, 'owner', ?, ?)").run(Number(now()), event, JSON.stringify(detail));
    } catch {
      // The profile row is the record that matters.
    }
  };
  const handlers = {
    create_agent(args) {
      const input = createSchema.parse(args || {});
      if (store.get(input.name)) return { ok: false, code: "AGENT_EXISTS", message: `There is already an agent called ${input.name}.` };
      if (store.count() >= MAX_AGENTS)
        return { ok: false, code: "TEAM_FULL", message: `The team is full at ${MAX_AGENTS}. Drop one first.` };
      store.create(input, now());
      audit("agent_created", { name: input.name, tools: input.tools || ["web"] });
      return {
        ok: true,
        name: input.name,
        confirmation: `${input.name} is on the team (${(input.tools?.length ? input.tools : ["web"]).join(", ")}). Hand work to it with delegate_tasks.`,
      };
    },
    list_agents: () => ({ ok: true, agents: store.list().map((agent) => ({ ...agent, notes: store.notes(agent.name, 3).length })) }),
    drop_agent(args) {
      const { name } = nameSchema.parse(args || {});
      if (!store.drop(name)) return { ok: false, code: "AGENT_UNKNOWN", message: `There is no agent called ${name}.` };
      audit("agent_dropped", { name });
      return { ok: true, name, confirmation: `${name} has left the team.` };
    },
  };
  return {
    toolDefinitions: agentTeamDefinitions,
    store,
    handles: (name) => Object.hasOwn(handlers, name),
    execute(name, args) {
      try {
        return handlers[name](args);
      } catch (error) {
        if (error instanceof z.ZodError) {
          const fields = error.issues.slice(0, 3).map((issue) => `${issue.path.join(".") || "arguments"}: ${issue.message}`).join("; ");
          return { ok: false, code: "INVALID_TOOL_ARGS", message: `Those arguments were not valid (${fields}).` };
        }
        throw error;
      }
    },
  };
}
