/** Spends no tokens: writes the expected documents and reports zero usage. For tests and FACTORY_RUNNER=fake. */
import { writeFile } from "node:fs/promises";
import path from "node:path";
import type { AgentRequest, AgentResult, AgentRunner } from "../contracts";
import type { Stage } from "../types";

const FILES: Record<Stage, string[]> = {
  pm: ["PRD.md"],
  architect: ["ARCHITECTURE.md", "CLAUDE.md"],
  builder: [],
  qa: [],
};

/** `override` may act on the request and replace parts of the result. */
export function createFakeRunner(
  override?: (req: AgentRequest) => Partial<AgentResult> | void | Promise<Partial<AgentResult> | void>,
): AgentRunner {
  return {
    async run(req) {
      req.onEvent({ type: "agent.text", payload: { text: `[fake] ${req.stage}` } });
      for (const file of FILES[req.stage]) {
        await writeFile(path.join(req.cwd, file), `# ${file}\n\nPlaceholder from the fake runner.\n`, { flag: "w" });
        req.onEvent({ type: "file.changed", payload: { path: file } });
      }
      const extra = await override?.(req);
      return {
        ok: true,
        sessionId: req.resume ?? `fake-${req.stage}`,
        usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, costUsd: 0 },
        ...extra,
      };
    },
  };
}
