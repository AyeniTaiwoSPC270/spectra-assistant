import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

/** What to run for this folder. The agent never names a command; this is the only place that decides. */
export function detectPreview(root, port) {
  const packagePath = path.join(root, "package.json");
  let pkg = null;
  if (existsSync(packagePath)) {
    try {
      pkg = JSON.parse(readFileSync(packagePath, "utf8"));
    } catch {
      return { ok: false, code: "BAD_PACKAGE_JSON", message: "package.json is not valid JSON, so I cannot tell how to start the project." };
    }
  }
  const dev = typeof pkg?.scripts?.dev === "string" ? pkg.scripts.dev : "";
  if (dev) {
    const flags = /\bvite\b/.test(dev)
      ? ["--host", "127.0.0.1", "--port", String(port), "--strictPort"]
      : /\bnext\b/.test(dev)
        ? ["-H", "127.0.0.1", "-p", String(port)]
        : [];
    const declared = Object.keys(pkg.dependencies ?? {}).length + Object.keys(pkg.devDependencies ?? {}).length;
    return {
      ok: true,
      kind: "dev-script",
      args: ["run", "dev", ...(flags.length ? ["--", ...flags] : [])],
      env: { HOST: "127.0.0.1", PORT: String(port) },
      needsInstall: declared > 0 && !existsSync(path.join(root, "node_modules")),
    };
  }
  if (existsSync(path.join(root, "index.html"))) return { ok: true, kind: "static" };
  return {
    ok: false,
    code: "NOTHING_TO_PREVIEW",
    message: "There is nothing to preview here: no `dev` script in package.json and no index.html. Add one of them first.",
  };
}
