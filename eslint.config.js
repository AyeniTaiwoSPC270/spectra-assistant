import js from "@eslint/js";
import globals from "globals";
import { defineConfig } from "eslint/config";

export default defineConfig([
  {
    // web/dist is vite's build output and unslop/ is a local tool checkout, not this project's source.
    ignores: ["test/**", "setup.js", "web/dist/**", "unslop/**"],
    files: ["**/*.{js,mjs,cjs}"],
    plugins: { js },
    extends: ["js/recommended"],
    languageOptions: { globals: { ...globals.node } },
  },
  {
    // The dashboard client is browser code; it may use window and friends.
    files: ["web/src/**/*.js"],
    languageOptions: { globals: { ...globals.browser } },
  },
]);
