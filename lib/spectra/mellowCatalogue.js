/** The commands she is allowed to know about, in a shape a model can read. */
export function listCommands(commandHandler, limit = 80) {
  const entries = commandHandler?.getCommands?.() || [];
  return entries
    .map((command) => ({
      name: String(command?.name || command?.command?.name || "").toLowerCase(),
      description: String(command?.description || "").slice(0, 160),
      usage: String(command?.usage || "").slice(0, 160),
    }))
    .filter((entry) => entry.name)
    .slice(0, limit);
}
