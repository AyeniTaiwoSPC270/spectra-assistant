import { createApprovals } from "./approvals.js";
import { createAutoMode } from "./auto.js";
import { createPcLink } from "./link.js";
import { createPcLoop } from "./loop.js";
import { judgeAction } from "./policy.js";
import { createPcAgentTools } from "./tools.js";
import { decideNext } from "./vision.js";

/** Builds the PC agent from the environment. Off, and harmless, unless a token and a link port are set. */
export function createPcAgent({ env = process.env, db = null, provider = null, now = Date.now } = {}) {
  const token = String(env.SPECTRA_PC_TOKEN || "");
  const port = env.SPECTRA_PC_LINK_PORT;
  const enabled = token.length >= 24 && port !== undefined && String(port).trim() !== "";
  const auto = createAutoMode({ now });
  const audit = (event, detail) => {
    try {
      db?.prepare("INSERT INTO audit_log(ts, actor, event, detail) VALUES (?, 'pc_agent', ?, ?)").run(now(), event, JSON.stringify(detail));
    } catch {
      // The task matters more than its record.
    }
  };
  const link = enabled ? createPcLink({ token, port: Number(port), host: env.SPECTRA_PC_LINK_HOST || "127.0.0.1", now }) : null;
  const loop = enabled
    ? createPcLoop({ link, decide: (input) => decideNext({ provider, ...input }), judge: judgeAction, auto, approvals: createApprovals({ now }), audit, now })
    : null;
  return {
    enabled,
    auto,
    tools: createPcAgentTools({ enabled, loop, auto }),
    async start() {
      if (link) await link.listen();
    },
    async close() {
      if (link) await link.close();
    },
  };
}
