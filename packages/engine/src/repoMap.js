const MAX_MAP = 1_500;
const MANIFESTS = ["package.json", "pyproject.toml", "requirements.txt", "Cargo.toml", "go.mod", "Gemfile", "composer.json"];

/** The commands a repo actually declares, and nothing guessed from its shape. */
export function detectCommands({ manifestName, manifestText }) {
  if (manifestName === "package.json") {
    try {
      const parsed = JSON.parse(manifestText);
      const scripts = parsed?.scripts ?? {};
      return Object.fromEntries(["test", "build", "lint", "typecheck"].filter((name) => typeof scripts[name] === "string").map((name) => [name, `yarn ${name}`]));
    } catch {
      return {};
    }
  }
  if (manifestName === "pyproject.toml" && /pytest/.test(manifestText)) return { test: "pytest" };
  if (manifestName === "Cargo.toml") return { test: "cargo test" };
  if (manifestName === "go.mod") return { test: "go test ./..." };
  return {};
}

/** Folders and counts, not contents: a map costs a line, an index costs a turn. */
export function buildRepoMap({ folders = [], manifests = [], commands = {} }) {
  const lines = [];
  if (manifests.length) lines.push(`manifests: ${manifests.join(", ")}`);
  const detected = Object.entries(commands);
  if (detected.length) lines.push(`commands: ${detected.map(([name, command]) => `${name}=${command}`).join(", ")}`);
  const sorted = [...folders].sort((a, b) => b.count - a.count);
  for (const folder of sorted) {
    const line = `${folder.name} (${folder.count})`;
    if ([...lines, line].join("\n").length > MAX_MAP) break;
    lines.push(line);
  }
  return lines.join("\n");
}

/** The manifest's name, text and the commands it declares; `{ manifestName: null }` when there is none. */
export function readManifest({ names, readFile }) {
  for (const manifestName of MANIFESTS) {
    if (!names.includes(manifestName)) continue;
    let manifestText = "";
    try {
      manifestText = String(readFile(manifestName) ?? "");
    } catch {
      // An unreadable manifest is the same as none: no commands are claimed from it.
    }
    return { manifestName, manifestText, commands: detectCommands({ manifestName, manifestText }) };
  }
  return { manifestName: null, manifestText: "", commands: {} };
}

/** Top-level folders with file counts, from a file list alone: no file bodies are opened. */
export function countFolders(files) {
  const counts = new Map();
  for (const file of files) {
    const [top, ...rest] = String(file).split("/");
    if (!rest.length) continue;
    counts.set(top, (counts.get(top) ?? 0) + 1);
  }
  return [...counts].map(([name, count]) => ({ name, count }));
}

/**
 * What the repo declares about itself. It reads only files whose name is in MANIFESTS, and the
 * file list comes from the caller (git ls-files in practice), so the map costs one listing.
 */
export function describeRepo({ root, lsFiles, readFile, branch = "" }) {
  const files = lsFiles(root);
  const names = files.filter((file) => !file.includes("/"));
  const manifests = names.filter((name) => MANIFESTS.includes(name));
  const manifest = readManifest({ names, readFile: (name) => readFile(`${root}/${name}`) });
  return { folders: countFolders(files), manifests, commands: manifest.commands, branch, manifest };
}
