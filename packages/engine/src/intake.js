import { readdirSync } from "node:fs";

const IGNORED = new Set([".git", ".gitignore", ".gitattributes", "README.md", "LICENSE", ".DS_Store"]);
const MARKERS = new Set([
  "package.json", "pyproject.toml", "requirements.txt", "Cargo.toml", "go.mod", "pom.xml", "build.gradle", "build.gradle.kts",
  "Gemfile", "composer.json", "index.html", "Makefile", "src", "app",
]);
const THINGS =
  "app|application|site|website|web ?app|webapp|game|tool|bot|api|dashboard|tracker|page|landing page|portfolio|clone|cli|script|extension|plugin|service|server|store|shop|blog|platform|calculator|chat ?app|todo|planner|manager|generator";
const BUILD_LIKE = new RegExp(
  `\\b(build|make|create|design|develop|generate|scaffold|code|write|spin up)\\b[^.?!]{0,60}\\b(${THINGS})\\b|^\\s*(i want|i need|i['’]d like)\\s+(a|an|to build|to make)\\b`,
  "i",
);
const DEFAULTS = /\b(just (build|make|create) (it|this|me|a|an|the)|no questions|use (the )?defaults|don'?t ask)\b/i;

export function inspectFolder(root, readDir = readdirSync) {
  let entries = [];
  try {
    entries = readDir(root);
  } catch {
    entries = [];
  }
  const meaningful = entries.filter((name) => !IGNORED.has(name));
  return { empty: meaningful.length === 0, hasProject: meaningful.some((name) => MARKERS.has(name)), entries: meaningful };
}

/** Rules first. "unsure" means a cheap model call should decide. */
export function classifyRequest({ message, folder }) {
  if (folder.hasProject) return "edit";
  if (BUILD_LIKE.test(String(message ?? ""))) return "build";
  return folder.empty ? "unsure" : "edit";
}

export async function classifyWithModel({ model, message }) {
  try {
    const reply = await model.generate({
      system:
        "You classify one message for a coding assistant working in an empty folder. Answer with exactly one word: build (they want a new app, site, tool or script made) or edit (anything else: a question, a chat, a small task).",
      messages: [{ role: "user", content: String(message ?? "") }],
      tools: [],
      maxTokens: 5,
    });
    return /^\s*build/i.test(String(reply?.text ?? "")) ? "build" : "edit";
  } catch {
    return "edit";
  }
}

export const wantsDefaults = (message) => DEFAULTS.test(String(message ?? ""));

export const BUILD_GUIDE = [
  "How to start: this is a new project in an empty folder.",
  "1. Do not write or install anything yet. Call ask_user with 2 to 5 short multiple-choice questions in one or two calls (stack, look and feel, the key features, where the data is stored). Put your recommended option first.",
  "2. Then call submit_plan with a summary, the stack, the files you will create, the commands you will run, and what done means. Wait for his decision.",
  "3. Once he approves, build it. Then run the project's build or test command and report what it printed.",
  "4. If that check fails, fix it. If you cannot, say plainly that the result is unverified. Never say it works unless a check passed after your last change.",
].join("\n");

export const PREVIEW_GUIDE = [
  "Preview: for a web app, once the build check has passed, call start_preview so he can see it, then call preview_status and report what it says (running, the HTTP status, and any errors in the output).",
  "A running preview only means the server answers. Say 'the preview is running', never say it works, and keep 'verified' for a build or test command that passed after your last change.",
  "If dependencies are missing, run the install command first. After a later change, call preview_status again to see compile errors.",
].join("\n");

export const YOLO_GUIDE = [
  "How to start: he asked you to build without questions.",
  "Choose sensible defaults (Vite + React for a web app unless the request says otherwise), say in your first message what you chose, then build it.",
  "Run the project's build or test command when you are done and report what it printed. If you cannot make it pass, say plainly that the result is unverified.",
].join("\n");
