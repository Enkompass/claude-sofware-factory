/** Server-side module interfaces. Implementations live in the folders named beside each one. */
import type { FactoryEvent, NewEvent, ProjectState, Stage, TreeNode, Usage } from "./types";

/** workspace/store.ts exports `createStore(rootDir: string): Store` */
export interface Store {
  list(): Promise<ProjectState[]>;
  get(slug: string): Promise<ProjectState | null>;
  /** Picks a unique slug, creates workspaces/<slug>/ and .factory-data/projects/<slug>/. */
  create(init: Pick<ProjectState, "prompt" | "stack" | "builderModel">): Promise<ProjectState>;
  update(slug: string, patch: Partial<ProjectState>): Promise<ProjectState>;
  remove(slug: string): Promise<void>;
  workspaceDir(slug: string): string;
  dataDir(slug: string): string;
  /** Excludes node_modules, .next, .git. */
  tree(slug: string): Promise<TreeNode[]>;
  /** Throws on any path (including via symlink) that resolves outside the workspace. */
  readFile(slug: string, relPath: string): Promise<{ content: string; truncated: boolean }>;
}

/** events/log.ts exports `createEventLog(store: Store): EventLog` */
export interface EventLog {
  emit(slug: string, runId: string, event: NewEvent): FactoryEvent;
  /** Calls listener for every persisted event with seq > afterSeq, then live ones, in order, without gaps. */
  subscribe(slug: string, afterSeq: number, listener: (e: FactoryEvent) => void): () => void;
}

export interface CommandResult {
  code: number | null;
  output: string;
}

export interface ServerHandle {
  pid: number;
  startedAt: string;
  port: number;
}

/** sandbox/exec.ts exports `createExecutor(rootDir: string): Executor`. Every command runs sandboxed in the workspace. */
export interface Executor {
  run(
    cwd: string,
    command: string,
    opts: { signal?: AbortSignal; timeoutMs?: number; onOutput?: (stream: "stdout" | "stderr", chunk: string) => void },
  ): Promise<CommandResult>;
}

/** ports/dev-server.ts exports `createDevServers(rootDir: string): DevServers` */
export interface DevServers {
  /** Allocates a port in 4100-4199, starts `next dev`, resolves once it answers HTTP. Retries the next port on EADDRINUSE. */
  start(
    cwd: string,
    opts: { reserved: number[]; signal?: AbortSignal; onOutput?: (stream: "stdout" | "stderr", chunk: string) => void },
  ): Promise<ServerHandle>;
  /** Kills the process group, only if pid, start time and cwd still match. */
  stop(cwd: string, server: ServerHandle): Promise<void>;
  isAlive(cwd: string, server: ServerHandle): Promise<boolean>;
}

export interface AgentRequest {
  stage: Stage;
  cwd: string;
  prompt: string;
  model: string;
  tools: string[];
  maxTurns: number;
  maxBudgetUsd: number;
  resume?: string;
  signal: AbortSignal;
  /** agent.text, agent.tool_use, agent.tool_result, file.changed */
  onEvent: (e: NewEvent) => void;
}

export interface AgentResult {
  ok: boolean;
  sessionId?: string;
  usage: Usage;
  error?: string;
}

/** agents/sdk-runner.ts and agents/fake-runner.ts */
export interface AgentRunner {
  run(req: AgentRequest): Promise<AgentResult>;
}
