import { mcpServerOf } from "./permissions.js";

/**
 * The owner's MCP servers as seen from one coding session. The client is the shared one the rest of
 * Spectra uses, so a session never closes it; it only decides whether its tools are offered. They
 * are off unless the owner switched them on for the repository, because they are his servers, not
 * the repository's, and a repository must not be able to reach them by shipping a config.
 */
export function createCodeMcpTools({ mcp = null, enabled = false, readOnly = [] }) {
  const live = Boolean(mcp && enabled);
  return {
    enabled: live,
    readOnlyServers: readOnly,
    definitions: () => (live ? (mcp.toolDefinitions ?? []) : []),
    handles: (name) => live && Boolean(mcp.handles(name)),
    execute: (name, args) => mcp.execute(name, args),
    /** Servers that are configured but contributed no tools, so a silent gap is said out loud once. */
    unreachable() {
      if (!live) return [];
      const offered = (mcp.toolDefinitions ?? []).map((tool) => mcpServerOf(tool.function?.name));
      return (mcp.summary?.().servers ?? []).filter((server) => !offered.includes(server));
    },
  };
}
