import { execSync } from "child_process";

// Install-time setup must not fetch and install executables from remote URLs.
// sharp is a declared dependency and is installed through the normal package manager.
try {
  execSync("patch-package", { stdio: "inherit" });
} catch (error) {
  console.error("Failed to apply locally bundled patches:", error.message);
  process.exit(1);
}
