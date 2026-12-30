/** Pure view state derived from a project's event stream. No React, no DOM. */
import {
  STAGES,
  type FactoryEvent,
  type RunKind,
  type Stage,
  type Usage,
} from "@/lib/types";
import { stripAnsi } from "@/lib/highlighter-core";

export const LOG_LIMIT = 600;
const LOG_TEXT_LIMIT = 8_000;
const CHAT_LIMIT = 50;

export type StageStatus = "idle" | "active" | "succeeded" | "failed";
export interface StageState {
  status: StageStatus;
  attempt?: number;
}

export interface LogEntry {
  /** seq of the first event in this row. */
  id: number;
  kind: "run" | "stage" | "text" | "tool" | "result" | "command" | "file" | "server" | "error";
  stage?: Stage;
  label: string;
  text: string;
  failed?: boolean;
}

export interface ChatTurn {
  runId: string;
  kind: RunKind;
  prompt: string;
  reply: string;
  status: "running" | "succeeded" | "failed" | "stopped";
}

export interface RunState {
  slug: string | null;
  lastSeq: number;
  run: { id: string; kind: RunKind; status: ChatTurn["status"]; startedTs: number; durationMs?: number } | null;
  stages: Record<Stage, StageState>;
  usage: Usage;
  server: { state: "starting" | "running" | "stopped" | "failed"; port?: number } | null;
  logs: LogEntry[];
  chat: ChatTurn[];
  /** True once any run has succeeded, so there is an app to iterate on. */
  built: boolean;
  /** Bumped when the workspace may have changed. */
  filesVersion: number;
  /** Bumped when the project record may have changed. */
  projectVersion: number;
}

const zeroUsage: Usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, costUsd: 0 };

const idleStages = (): Record<Stage, StageState> =>
  Object.fromEntries(STAGES.map((s) => [s, { status: "idle" }])) as Record<Stage, StageState>;

export function initialRunState(slug: string | null): RunState {
  return {
    slug,
    lastSeq: 0,
    run: null,
    stages: idleStages(),
    usage: zeroUsage,
    server: null,
    logs: [],
    chat: [],
    built: false,
    filesVersion: 0,
    projectVersion: 0,
  };
}

const clip = (text: string) => (text.length > LOG_TEXT_LIMIT ? `…${text.slice(-LOG_TEXT_LIMIT)}` : text);

function addLog(state: RunState, event: FactoryEvent, entry: Omit<LogEntry, "id" | "stage">): LogEntry[] {
  const row: LogEntry = { ...entry, id: event.seq, text: clip(stripAnsi(entry.text)) };
  if (event.stage) row.stage = event.stage;
  const last = state.logs.at(-1);
  // Streamed text and command output arrive in chunks: keep them in one row.
  if (
    last &&
    (row.kind === "text" || row.kind === "command") &&
    last.kind === row.kind &&
    last.label === row.label &&
    last.stage === row.stage &&
    last.text.length < LOG_TEXT_LIMIT
  ) {
    return [...state.logs.slice(0, -1), { ...last, text: clip(last.text + row.text) }];
  }
  return [...state.logs, row].slice(-LOG_LIMIT);
}

const updateTurn = (chat: ChatTurn[], runId: string, patch: (turn: ChatTurn) => Partial<ChatTurn>) =>
  chat.map((turn) => (turn.runId === runId ? { ...turn, ...patch(turn) } : turn));

function apply(state: RunState, event: FactoryEvent): RunState {
  const next: RunState = { ...state, lastSeq: event.seq };
  const stage = event.stage;
  switch (event.type) {
    case "run.started": {
      const { kind, prompt } = event.payload;
      next.run = { id: event.runId, kind, status: "running", startedTs: event.ts };
      next.stages = idleStages();
      next.usage = zeroUsage;
      // A rebuild wipes the workspace, so there is no app until it succeeds.
      if (kind === "rebuild") next.built = false;
      next.chat = [
        ...state.chat,
        { runId: event.runId, kind, prompt, reply: "", status: "running" as const },
      ].slice(-CHAT_LIMIT);
      next.logs = addLog(state, event, { kind: "run", label: `${kind} started`, text: prompt });
      next.projectVersion++;
      break;
    }
    case "run.finished": {
      const { status, usage, durationMs } = event.payload;
      if (state.run?.id === event.runId) next.run = { ...state.run, status, durationMs };
      next.usage = usage;
      // A stopped or crashed run may never close its stage.
      next.stages = { ...state.stages };
      for (const s of STAGES) {
        if (next.stages[s].status === "active") {
          next.stages[s] = { ...next.stages[s], status: status === "succeeded" ? "succeeded" : "failed" };
        }
      }
      next.chat = updateTurn(state.chat, event.runId, () => ({ status }));
      next.built = state.built || status === "succeeded";
      next.logs = addLog(state, event, {
        kind: "run",
        label: `run ${status}`,
        text: "",
        failed: status === "failed",
      });
      next.filesVersion++;
      next.projectVersion++;
      break;
    }
    case "stage.started": {
      if (!stage) break;
      const { attempt } = event.payload;
      next.stages = { ...state.stages, [stage]: { status: "active", ...(attempt ? { attempt } : {}) } };
      next.logs = addLog(state, event, {
        kind: "stage",
        label: `${stage} started`,
        text: attempt ? `attempt ${attempt}` : "",
      });
      next.projectVersion++;
      break;
    }
    case "stage.finished": {
      if (!stage) break;
      const { status, attempt = state.stages[stage].attempt } = event.payload;
      next.stages = { ...state.stages, [stage]: { status, ...(attempt ? { attempt } : {}) } };
      next.logs = addLog(state, event, {
        kind: "stage",
        label: `${stage} ${status}`,
        text: "",
        failed: status === "failed",
      });
      next.filesVersion++;
      break;
    }
    case "agent.text": {
      const { text } = event.payload;
      next.chat = updateTurn(state.chat, event.runId, (turn) => ({ reply: clip(turn.reply + text) }));
      next.logs = addLog(state, event, { kind: "text", label: "agent", text });
      break;
    }
    case "agent.tool_use":
      next.logs = addLog(state, event, { kind: "tool", label: event.payload.tool, text: event.payload.summary });
      break;
    case "agent.tool_result":
      next.logs = addLog(state, event, {
        kind: "result",
        label: event.payload.ok ? "ok" : "failed",
        text: event.payload.output,
        failed: !event.payload.ok,
      });
      break;
    case "command.output":
      next.logs = addLog(state, event, {
        kind: "command",
        label: event.payload.command,
        text: event.payload.chunk,
      });
      break;
    case "usage":
      // The running total for the run, not an increment.
      next.usage = event.payload;
      break;
    case "server.status":
      next.server = event.payload;
      next.logs = addLog(state, event, {
        kind: "server",
        label: "server",
        text: `${event.payload.state}${event.payload.port ? ` on port ${event.payload.port}` : ""}`,
        failed: event.payload.state === "failed",
      });
      next.projectVersion++;
      break;
    case "file.changed":
      next.logs = addLog(state, event, { kind: "file", label: "changed", text: event.payload.path });
      next.filesVersion++;
      break;
    case "error":
      next.logs = addLog(state, event, { kind: "error", label: "error", text: event.payload.message, failed: true });
      next.projectVersion++;
      break;
  }
  return next;
}

export type RunAction = { type: "events"; slug: string; events: FactoryEvent[] } | { type: "reset" };

export function runReducer(state: RunState, action: RunAction): RunState {
  if (action.type === "reset") return initialRunState(null);
  let next = state.slug === action.slug ? state : initialRunState(action.slug);
  for (const event of action.events) {
    // Reconnects replay history: seq is strictly increasing per project.
    if (event.seq > next.lastSeq) next = apply(next, event);
  }
  return next;
}
