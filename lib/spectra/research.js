import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * "Research this" ends as a file, not as a wall of chat. She asks the web several ways,
 * reads the pages that look worth reading, and writes a brief with its sources and their
 * dates next to it — so the answer can be checked later instead of trusted.
 */

const MAX_QUERIES = 4;
const MAX_PAGES = 3;
const BRIEF_CHARS = 3500;

export const researchToolDefinitions = [
  {
    type: "function",
    function: {
      name: "research_brief",
      description:
        "Research a topic properly and save the result as a Markdown brief with its sources. Use it when he asks me to research, look into, dig into, compare or write up something. He gets the file, and a short answer now.",
      parameters: {
        type: "object",
        properties: {
          topic: { type: "string", description: "What to research, in his words." },
          questions: {
            type: "array",
            items: { type: "string" },
            description: "The specific questions the brief must answer, at most four.",
          },
        },
        required: ["topic"],
        additionalProperties: false,
      },
    },
  },
];

function slugify(text) {
  return (
    String(text)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "brief"
  );
}

export function createResearchTools({ env = process.env, web = null, docsRoot, db = null, now = Date.now } = {}) {
  const enabled = Boolean(web) && env.SPECTRA_RESEARCH !== "off";

  function audit(event, detail) {
    if (!db) return;
    try {
      db.prepare("INSERT INTO audit_log(ts, actor, event, detail) VALUES (?, 'owner', ?, ?)").run(
        Number(now()),
        event,
        JSON.stringify(detail),
      );
    } catch {
      // The brief matters more than the record of it.
    }
  }

  async function researchBrief(args) {
    if (!enabled) return { ok: false, code: "RESEARCH_OFF", message: "I cannot research in this setup." };
    const topic = String(args?.topic || "").trim().slice(0, 300);
    if (!topic) return { ok: false, code: "EMPTY_TOPIC", message: "I need to know what to research." };
    const questions = (Array.isArray(args?.questions) ? args.questions : [])
      .map((question) => String(question).trim())
      .filter(Boolean)
      .slice(0, MAX_QUERIES);

    const queries = [topic, ...questions].slice(0, MAX_QUERIES);
    const seen = new Set();
    const sources = [];
    const searched = [];
    for (const query of queries) {
      const result = await web.execute("web_search", { query, count: 5 }).catch(() => null);
      searched.push({ query, ok: Boolean(result?.ok) });
      for (const item of result?.results || []) {
        if (!item?.url || seen.has(item.url)) continue;
        seen.add(item.url);
        sources.push(item);
      }
    }
    if (!sources.length)
      return {
        ok: false,
        code: "NO_SOURCES",
        message: "I found nothing usable on that, so I will not write a brief out of thin air.",
      };

    // A snippet is often enough. The top pages get read when it is not.
    const pages = [];
    for (const source of sources.slice(0, MAX_PAGES)) {
      const page = await web.execute("fetch_url", { url: source.url }).catch(() => null);
      if (page?.ok && page.text) pages.push({ url: source.url, text: String(page.text).slice(0, BRIEF_CHARS) });
    }

    const written = new Date(Number(now()));
    const stamp = written.toISOString().slice(0, 10);
    const name = `${slugify(topic)}-${stamp}.md`;
    const dir = path.join(docsRoot || path.join(process.cwd(), "data", "docs"), "research");
    mkdirSync(dir, { recursive: true });
    const file = path.join(dir, name);
    const lines = [
      `# ${topic}`,
      "",
      `Researched ${stamp}. ${sources.length} sources, ${pages.length} read in full.`,
      "",
      ...(questions.length ? ["## What this answers", ...questions.map((question) => `- ${question}`), ""] : []),
      "## Sources",
      "",
      ...sources.map((source, index) => `${index + 1}. [${source.title || source.url}](${source.url})`),
      "",
      "## Notes",
      "",
      ...(pages.length
        ? pages.flatMap((page) => [`### ${page.url}`, "", page.text, ""])
        : ["Only search summaries were available; the pages themselves did not load.", ""]),
    ];
    writeFileSync(file, lines.join("\n"), "utf8");
    audit("research_brief", { topic, sources: sources.length, pages: pages.length, file: name });
    return {
      ok: true,
      topic,
      file,
      name,
      sources: sources.length,
      pagesRead: pages.length,
      topSources: sources.slice(0, 3).map((source) => ({ title: source.title, url: source.url })),
      message: `Saved the brief as ${name} (${sources.length} sources). Tell him what it says in a few lines and that the file is there; do not paste the sources as a list.`,
      confirmation: `Brief on ${topic} saved as ${name}.`,
    };
  }

  const handlers = { research_brief: researchBrief };

  return {
    toolDefinitions: researchToolDefinitions,
    handles: (name) => Object.hasOwn(handlers, name),
    enabled,
    async execute(name, args) {
      const handler = handlers[name];
      if (!handler) return { ok: false, code: "UNKNOWN_TOOL", message: `There is no tool named ${name}.` };
      try {
        return await handler(args || {});
      } catch (error) {
        return { ok: false, code: "RESEARCH_FAILED", message: `The brief could not be written: ${error.message}` };
      }
    },
  };
}
