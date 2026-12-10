import { z } from "zod";
import { workingOn } from "../agentActivity.js";
import { AGENT_NAME, AGENT_TOOL_GROUPS, MAX_AGENTS, createAgentStore } from "../agentTeam.js";

/**
 * The team as the phone manages it. A teammate can only ever be given groups of tools that read,
 * draft or make local files (see agentTeam.js), so creating one here is no more powerful than
 * asking her to in chat; it just does not need a model turn.
 */

const look = z.object({ shape: z.number().int().min(0).max(4), hue: z.number().int().min(0).max(4) }).strict();
const tools = z.array(z.enum(AGENT_TOOL_GROUPS)).max(AGENT_TOOL_GROUPS.length);
const createSchema = z
  .object({
    name: z.string().trim().toLowerCase().regex(AGENT_NAME),
    role: z.string().trim().min(8).max(800),
    tools: tools.optional(),
    look: look.optional(),
  })
  .strict();
const patchSchema = z
  .object({
    role: z.string().trim().min(8).max(800).optional(),
    tools: tools.optional(),
    look: look.optional(),
  })
  .strict();

const fail = (status, code, message) => ({ ok: false, status, code, message });

function audit(db, now, event, detail) {
  try {
    db.prepare("INSERT INTO audit_log(ts, actor, event, detail) VALUES (?, 'owner', ?, ?)").run(Number(now), event, JSON.stringify(detail));
  } catch {
    // The profile row is the record that matters.
  }
}

export function buildTeam(db) {
  const store = createAgentStore(db);
  return {
    items: store.list().map((agent) => {
      const notes = store.notes(agent.name, 20);
      return {
        name: agent.name,
        role: agent.role,
        tools: agent.tools,
        look: store.lookOf(agent.name),
        notes: notes.length,
        lastJob: notes.at(-1) ?? null,
        // Null when idle; otherwise what it is on, so the Team screen can show who is busy.
        working: workingOn(agent.name),
      };
    }),
    limit: MAX_AGENTS,
    groups: AGENT_TOOL_GROUPS,
  };
}

export function createTeammate(db, input, now = Date.now()) {
  const parsed = createSchema.safeParse(input ?? {});
  if (!parsed.success) return fail(400, "INVALID_AGENT", "A teammate needs a short lowercase name and a role of a sentence or two.");
  const store = createAgentStore(db);
  const { name, role, tools: chosenTools, look: chosenLook } = parsed.data;
  if (store.get(name)) return fail(409, "AGENT_EXISTS", `There is already a teammate called ${name}.`);
  if (store.count() >= MAX_AGENTS) return fail(409, "TEAM_FULL", `The team is full at ${MAX_AGENTS}. Let one go first.`);
  db.transaction(() => {
    store.create({ name, role, tools: chosenTools }, now);
    if (chosenLook) store.setLook(name, chosenLook, now);
  })();
  audit(db, now, "agent_created", { name, tools: chosenTools?.length ? chosenTools : ["web"], via: "app" });
  return { ok: true, name };
}

export function updateTeammate(db, rawName, input, now = Date.now()) {
  const name = String(rawName || "").trim().toLowerCase();
  const parsed = patchSchema.safeParse(input ?? {});
  if (!parsed.success) return fail(400, "INVALID_AGENT", "That change did not make sense.");
  const store = createAgentStore(db);
  if (!store.get(name)) return fail(404, "AGENT_UNKNOWN", `There is no teammate called ${name}.`);
  const { role, tools: chosenTools, look: chosenLook } = parsed.data;
  db.transaction(() => {
    if (role !== undefined || chosenTools !== undefined) store.update(name, { role, tools: chosenTools }, now);
    if (chosenLook) store.setLook(name, chosenLook, now);
  })();
  audit(db, now, "agent_updated", { name, fields: Object.keys(parsed.data), via: "app" });
  return { ok: true, name };
}

export function dropTeammate(db, rawName, now = Date.now()) {
  const name = String(rawName || "").trim().toLowerCase();
  if (!createAgentStore(db).drop(name)) return fail(404, "AGENT_UNKNOWN", `There is no teammate called ${name}.`);
  audit(db, now, "agent_dropped", { name, via: "app" });
  return { ok: true, name };
}
