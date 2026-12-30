/** Per-stage settings and the state shared by the steps of one run. */
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { AgentRunner, DevServers, EventLog, Executor, Store } from "../contracts";
import type { NewEvent, Stage, Usage } from "../types";

export interface PipelineDeps {
  rootDir: string;
  store: Store;
  log: EventLog;
  executor: Executor;
  devServers: DevServers;
  runner: AgentRunner;
  /** Per-run spending cap shared by all stages. */
  budgetUsd: number;
  /** Defaults to <rootDir>/templates/next-app. */
  templateDir?: string;
}

export const STAGE_CONFIG: Record<Stage, { tools: string[]; maxTurns: number; model: string; expects: string[] }> = {
  pm: { tools: ["Write"], maxTurns: 8, model: "sonnet", expects: ["PRD.md"] },
  architect: { tools: ["Read", "Write"], maxTurns: 12, model: "sonnet", expects: ["ARCHITECTURE.md", "CLAUDE.md"] },
  builder: { tools: ["Read", "Write", "Edit", "Glob", "Grep", "Bash"], maxTurns: 120, model: "sonnet", expects: [] },
  qa: { tools: ["Read", "Write", "Edit", "Glob", "Grep", "Bash"], maxTurns: 60, model: "sonnet", expects: [] },
};

export interface Run {
  slug: string;
  runId: string;
  cwd: string;
  signal: AbortSignal;
  /** Spent by this run so far. */
  usage: Usage;
}

export const zeroUsage = (): Usage => ({ inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, costUsd: 0 });

export const addUsage = (a: Usage, b: Usage): Usage => ({
  inputTokens: a.inputTokens + b.inputTokens,
  outputTokens: a.outputTokens + b.outputTokens,
  cacheReadTokens: a.cacheReadTokens + b.cacheReadTokens,
  costUsd: a.costUsd + b.costUsd,
});

export const emit = (deps: PipelineDeps, run: Run, event: NewEvent) => deps.log.emit(run.slug, run.runId, event);

export async function inStage(
  deps: PipelineDeps,
  run: Run,
  stage: Stage,
  body: () => Promise<void>,
  attempt?: number,
): Promise<void> {
  run.signal.throwIfAborted();
  const started = Date.now();
  const extra = attempt === undefined ? {} : { attempt };
  const finish = (status: "succeeded" | "failed") =>
    emit(deps, run, { type: "stage.finished", stage, payload: { status, durationMs: Date.now() - started, ...extra } });
  emit(deps, run, { type: "stage.started", stage, payload: extra });
  try {
    await body();
  } catch (error) {
    finish("failed");
    throw error;
  }
  finish("succeeded");
}

/**
 * A resumed session reports the cumulative totals of its whole transcript, so the earlier
 * calls have to be subtracted. The last totals per session are kept in the project's data dir.
 */
async function ownUsage(deps: PipelineDeps, run: Run, resume: string | undefined, sessionId: string | undefined, total: Usage) {
  const file = path.join(deps.store.dataDir(run.slug), "session-usage.json");
  let seen: Record<string, Usage> = {};
  try {
    seen = JSON.parse(await readFile(file, "utf8"));
  } catch {
    // First call.
  }
  const before = resume ? seen[resume] : undefined;
  if (sessionId) await writeFile(file, JSON.stringify({ ...seen, [sessionId]: total }));
  // A smaller total means the CLI did not carry the old one over.
  if (!before || total.costUsd < before.costUsd) return total;
  return {
    inputTokens: Math.max(0, total.inputTokens - before.inputTokens),
    outputTokens: Math.max(0, total.outputTokens - before.outputTokens),
    cacheReadTokens: Math.max(0, total.cacheReadTokens - before.cacheReadTokens),
    costUsd: total.costUsd - before.costUsd,
  };
}

export async function runAgent(
  deps: PipelineDeps,
  run: Run,
  stage: Stage,
  prompt: string,
  opts: { model?: string; resume?: string } = {},
): Promise<void> {
  run.signal.throwIfAborted();
  const remaining = deps.budgetUsd - run.usage.costUsd;
  if (remaining <= 0) throw new Error(`Run budget of $${deps.budgetUsd} is used up`);
  const config = STAGE_CONFIG[stage];
  const result = await deps.runner.run({
    stage,
    cwd: run.cwd,
    prompt,
    model: opts.model ?? config.model,
    tools: config.tools,
    maxTurns: config.maxTurns,
    maxBudgetUsd: remaining,
    resume: opts.resume,
    signal: run.signal,
    onEvent: (event) => emit(deps, run, { ...event, stage }),
  });

  const spent = await ownUsage(deps, run, opts.resume, result.sessionId, result.usage);
  run.usage = addUsage(run.usage, spent);
  const project = await deps.store.get(run.slug);
  if (project) {
    await deps.store.update(run.slug, {
      usage: addUsage(project.usage, spent),
      ...(stage === "builder" && result.sessionId ? { builderSessionId: result.sessionId } : {}),
    });
  }
  emit(deps, run, { type: "usage", stage, payload: run.usage });

  run.signal.throwIfAborted();
  if (!result.ok) throw new Error(`${stage} agent failed: ${result.error ?? "unknown error"}`);
  for (const file of config.expects) {
    const found = await deps.store.readFile(run.slug, file).catch(() => null);
    if (!found?.content.trim()) throw new Error(`${stage} did not produce ${file}`);
  }
}

/** Runs a command in the workspace, streaming its output. */
export async function command(deps: PipelineDeps, run: Run, line: string, timeoutMs: number) {
  run.signal.throwIfAborted();
  const result = await deps.executor.run(run.cwd, line, {
    signal: run.signal,
    timeoutMs,
    onOutput: (stream, chunk) => emit(deps, run, { type: "command.output", payload: { command: line, stream, chunk } }),
  });
  run.signal.throwIfAborted();
  return result;
}
