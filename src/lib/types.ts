/** Shared contracts. Safe to import from client and server code: types and constants only. */

export const STAGES = ["pm", "architect", "builder", "qa"] as const;
export type Stage = (typeof STAGES)[number];

export type ProjectStatus = "queued" | "building" | "running" | "failed" | "stopped";
export type RunKind = "build" | "rebuild" | "iterate";

export interface StackOptions {
  dataStore: "sqlite" | "json";
  charts: boolean;
  darkMode: boolean;
}

export type BuilderModel = "sonnet" | "opus";

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  /** Estimate from the SDK; not a bill on subscription logins. */
  costUsd: number;
}

export interface ProjectState {
  slug: string;
  name: string;
  prompt: string;
  stack: StackOptions;
  builderModel: BuilderModel;
  status: ProjectStatus;
  port?: number;
  server?: { pid: number; startedAt: string; port: number };
  builderSessionId?: string;
  activeRunId?: string;
  createdAt: string;
  updatedAt: string;
  usage: Usage;
  error?: string;
}

interface EventBase {
  seq: number;
  runId: string;
  ts: number;
  stage?: Stage;
}

export type EventPayloads = {
  "run.started": { kind: RunKind; prompt: string };
  "run.finished": { status: "succeeded" | "failed" | "stopped"; usage: Usage; durationMs: number };
  "stage.started": { attempt?: number };
  "stage.finished": { status: "succeeded" | "failed"; durationMs: number; attempt?: number };
  "agent.text": { text: string };
  "agent.tool_use": { toolUseId: string; tool: string; summary: string };
  "agent.tool_result": { toolUseId: string; ok: boolean; output: string };
  "command.output": { command: string; stream: "stdout" | "stderr"; chunk: string };
  usage: Usage;
  "server.status": { state: "starting" | "running" | "stopped" | "failed"; port?: number };
  "file.changed": { path: string };
  error: { message: string };
};

export type EventType = keyof EventPayloads;

export type FactoryEvent = {
  [K in EventType]: EventBase & { type: K; payload: EventPayloads[K] };
}[EventType];

/** What callers pass to emit(); seq, runId and ts are assigned by the event log. */
export type NewEvent = {
  [K in EventType]: { type: K; payload: EventPayloads[K]; stage?: Stage };
}[EventType];

export interface TreeNode {
  name: string;
  /** Relative to the workspace root, "/" separated. */
  path: string;
  type: "file" | "dir";
  children?: TreeNode[];
}

/* ---- HTTP API ----
 * All routes require the auth cookie (401 otherwise). Errors: { error: string }.
 * GET    /api/projects                      -> { projects: ProjectState[] }        (newest first)
 * POST   /api/projects        CreateProject -> 201 { project, runId }              (409 if a run is active)
 * GET    /api/projects/[slug]               -> { project }
 * DELETE /api/projects/[slug]               -> { ok: true }                        (409 while that project is building)
 * POST   /api/projects/[slug]/runs StartRun -> 202 { runId }                       (409 if a run is active)
 * POST   /api/projects/[slug]/stop          -> { ok: true }   aborts an active run and stops the dev server
 * GET    /api/projects/[slug]/events        -> SSE. `id:` = seq, `event:` = type, `data:` = FactoryEvent JSON.
 *                                              Replays everything after Last-Event-ID (all if absent), then live.
 * GET    /api/projects/[slug]/files         -> { tree: TreeNode[] }
 * GET    /api/projects/[slug]/files?path=p  -> { path, content, truncated }
 * GET    /api/auth?token=t                  -> sets cookie, 303 to /
 */
export interface CreateProjectBody {
  prompt: string;
  stack: StackOptions;
  builderModel: BuilderModel;
}
export type StartRunBody = { kind: "rebuild" } | { kind: "iterate"; request: string };
