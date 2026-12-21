import { createApprovals } from "./approvals.js";
import { createAutoMode } from "./auto.js";
import { createPcLink } from "./link.js";
import { createPcLoop } from "./loop.js";
import { judgeAction } from "./policy.js";
import { createPcAgentTools } from "./tools.js";
import { createClickVerifier } from "./verify.js";
import { decideNext, planTask } from "./vision.js";

/** Builds the PC agent from the environment. Off, and harmless, unless a token and a link port are set. */
// `link` and `decide` can be passed in by tests; the server never passes them.
export function createPcAgent({ env = process.env, db = null, provider = null, now = Date.now, link: givenLink = null, decide = null } = {}) {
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
  const link = enabled ? (givenLink ?? createPcLink({ token, port: Number(port), host: env.SPECTRA_PC_LINK_HOST || "127.0.0.1", now })) : null;
  const loop = enabled
    ? createPcLoop({ link, decide: decide ?? ((input) => decideNext({ provider, ...input })), plan: decide ? undefined : (input) => planTask({ provider, ...input }), judge: judgeAction, auto, approvals: createApprovals({ now }), verify: decide || !provider ? null : createClickVerifier({ provider }), audit, now })
    : null;
  const tools = createPcAgentTools({ enabled, loop, auto });
  return {
    enabled,
    auto,
    tools,
    /** The PC step that waits for his yes, if any. */
    pending: () => tools.pending(),
    /** Answer a waiting PC step directly from his words, without a model turn. */
    answer: (id, decision) => tools.execute("pc_approve", { id, decision }),
    async start() {
      if (link) await link.listen();
    },
    /** His stop word: auto mode off, and any task on the PC aborted. Harmless when the agent is off. */
    async stopAll() {
      auto.stop();
      await loop?.stop();
    },
    async close() {
      if (link) await link.close();
    },
  };
}
