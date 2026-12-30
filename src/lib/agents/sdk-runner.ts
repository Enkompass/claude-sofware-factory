/** Runs a stage with the Claude Agent SDK, using the local Claude Code login. */
import { query, type HookCallback, type Options, type SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import type { AgentRequest, AgentResult, AgentRunner } from "../contracts";
import { childEnv, sandboxPolicy } from "../sandbox/policy";
import type { Usage } from "../types";
import { denyReason, isInside } from "./guard";

const MAX_OUTPUT = 4000;
const FILE_WRITERS = new Set(["Write", "Edit", "NotebookEdit"]);

export function pathGuardHook(cwd: string, tools: string[]): HookCallback {
  return async (input) => {
    if (input.hook_event_name !== "PreToolUse") return {};
    let reason: string | null;
    try {
      reason = denyReason(cwd, tools, input.tool_name, input.tool_input);
    } catch {
      reason = "Path check failed";
    }
    if (!reason) return {};
    return {
      hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason },
    };
  };
}

export function buildOptions(rootDir: string, claudePath: string, req: AgentRequest, abort: AbortController): Options {
  const cwd = realpathSync(req.cwd);
  const policy = sandboxPolicy(rootDir, cwd);
  let claudeMd = "";
  const claudeMdPath = path.join(cwd, "CLAUDE.md");
  // Read by the unsandboxed server, so a symlink planted by an earlier stage must not be followed out.
  if (isInside(cwd, claudeMdPath)) {
    try {
      claudeMd = readFileSync(claudeMdPath, "utf8").slice(0, 20_000);
    } catch {
      // Not written yet.
    }
  }
  return {
    cwd,
    model: req.model,
    maxTurns: req.maxTurns,
    maxBudgetUsd: req.maxBudgetUsd,
    resume: req.resume,
    abortController: abort,
    pathToClaudeCodeExecutable: claudePath,
    env: childEnv(rootDir, cwd),
    settingSources: [],
    strictMcpConfig: true,
    settingsDelivery: "initialize",
    permissionMode: "dontAsk",
    tools: req.tools,
    allowedTools: req.tools,
    systemPrompt: {
      type: "preset",
      preset: "claude_code",
      ...(claudeMd ? { append: `Project instructions (CLAUDE.md):\n${claudeMd}` } : {}),
    },
    sandbox: {
      enabled: true,
      failIfUnavailable: true,
      autoAllowBashIfSandboxed: true,
      allowUnsandboxedCommands: false,
      network: policy.network,
      filesystem: policy.filesystem,
    },
    hooks: { PreToolUse: [{ hooks: [pathGuardHook(cwd, req.tools)] }] },
  };
}

function summarize(cwd: string, tool: string, input: Record<string, unknown>): string {
  const raw = input.file_path ?? input.notebook_path ?? input.command ?? input.pattern ?? "";
  const text = String(raw);
  return (text.startsWith(`${cwd}/`) ? text.slice(cwd.length + 1) : text || tool).slice(0, 200);
}

function resultText(content: unknown): string {
  if (typeof content === "string") return content.slice(0, MAX_OUTPUT);
  if (!Array.isArray(content)) return "";
  return content
    .map((block: { type?: string; text?: string }) => (block.type === "text" ? (block.text ?? "") : ""))
    .join("\n")
    .slice(0, MAX_OUTPUT);
}

function usageOf(message: Extract<SDKMessage, { type: "result" }>): Usage {
  const models = Object.values(message.modelUsage ?? {});
  return {
    inputTokens: models.reduce((n, m) => n + m.inputTokens + m.cacheCreationInputTokens, 0),
    outputTokens: models.reduce((n, m) => n + m.outputTokens, 0),
    cacheReadTokens: models.reduce((n, m) => n + m.cacheReadInputTokens, 0),
    costUsd: message.total_cost_usd,
  };
}

export function createSdkRunner(rootDir: string): AgentRunner {
  let claudePath: string | undefined;
  return {
    async run(req) {
      const result: AgentResult = {
        ok: false,
        usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, costUsd: 0 },
      };
      const abort = new AbortController();
      const onAbort = () => abort.abort();
      req.signal.addEventListener("abort", onAbort, { once: true });
      const written = new Map<string, string>(); // toolUseId -> path
      let finished = false;
      try {
        if (req.signal.aborted) throw new Error("Aborted");
        claudePath ??= execFileSync("which", ["claude"], { encoding: "utf8" }).trim();
        const options = buildOptions(rootDir, claudePath, req, abort);
        const cwd = options.cwd!;
        for await (const message of query({ prompt: req.prompt, options })) {
          if ("session_id" in message && message.session_id) result.sessionId = message.session_id;
          if (message.type === "assistant") {
            for (const block of message.message.content) {
              if (block.type === "text" && block.text) {
                req.onEvent({ type: "agent.text", payload: { text: block.text } });
              } else if (block.type === "tool_use") {
                const input = (block.input ?? {}) as Record<string, unknown>;
                const summary = summarize(cwd, block.name, input);
                if (FILE_WRITERS.has(block.name)) written.set(block.id, summary);
                req.onEvent({ type: "agent.tool_use", payload: { toolUseId: block.id, tool: block.name, summary } });
              }
            }
          } else if (message.type === "user" && Array.isArray(message.message.content)) {
            for (const block of message.message.content) {
              if (block.type !== "tool_result") continue;
              const ok = !block.is_error;
              req.onEvent({
                type: "agent.tool_result",
                payload: { toolUseId: block.tool_use_id, ok, output: resultText(block.content) },
              });
              const file = written.get(block.tool_use_id);
              if (ok && file) req.onEvent({ type: "file.changed", payload: { path: file } });
            }
          } else if (message.type === "result") {
            finished = true;
            result.usage = usageOf(message);
            result.ok = message.subtype === "success" && !message.is_error;
            if (!result.ok) {
              result.error =
                message.subtype === "success" ? message.result : `${message.subtype}: ${message.errors.join("; ")}`;
            }
          }
        }
        if (!finished) result.error = "The agent ended without a result";
      } catch (error) {
        // The SDK also throws after an error result; keep that result's message.
        result.ok = false;
        result.error ??= error instanceof Error ? error.message : String(error);
      } finally {
        req.signal.removeEventListener("abort", onAbort);
      }
      return result;
    },
  };
}
