/** In-memory Store, EventLog, Executor and DevServers over a temporary directory. */
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { mkdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createFakeRunner } from "@/lib/agents/fake-runner";
import type { CommandResult, DevServers, EventLog, Executor, ServerHandle, Store } from "@/lib/contracts";
import { createOrchestrator } from "@/lib/pipeline/orchestrator";
import type { PipelineDeps } from "@/lib/pipeline/stages";
import type { CreateProjectBody, FactoryEvent, ProjectState } from "@/lib/types";

export const BODY: CreateProjectBody = {
  prompt: "a todo app",
  stack: { dataStore: "json", charts: false, darkMode: true },
  builderModel: "sonnet",
};

export function harness(overrides: Partial<PipelineDeps> = {}) {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "factory-")));
  const templateDir = path.join(root, "template");
  mkdirSync(templateDir);
  writeFileSync(path.join(templateDir, "package.json"), JSON.stringify({ scripts: { build: "b", lint: "l" } }));
  writeFileSync(path.join(templateDir, "tsconfig.json"), "{}");

  const projects = new Map<string, ProjectState>();
  const store: Store = {
    list: async () => [...projects.values()],
    get: async (slug) => projects.get(slug) ?? null,
    async create(init) {
      const slug = `app-${projects.size + 1}`;
      await mkdir(store.workspaceDir(slug), { recursive: true });
      await mkdir(store.dataDir(slug), { recursive: true });
      const project: ProjectState = {
        ...init,
        slug,
        name: slug,
        status: "queued",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, costUsd: 0 },
      };
      projects.set(slug, project);
      return project;
    },
    async update(slug, patch) {
      const next = { ...projects.get(slug)!, ...patch };
      projects.set(slug, next);
      return next;
    },
    async remove(slug) {
      projects.delete(slug);
      await rm(store.workspaceDir(slug), { recursive: true, force: true });
    },
    workspaceDir: (slug) => path.join(root, "workspaces", slug),
    dataDir: (slug) => path.join(root, ".factory-data", slug),
    tree: async () => [],
    readFile: async (slug, rel) => ({
      content: await readFile(path.join(store.workspaceDir(slug), rel), "utf8"),
      truncated: false,
    }),
  };

  const events: FactoryEvent[] = [];
  const log: EventLog = {
    emit(_slug, runId, event) {
      const full = { ...event, runId, seq: events.length + 1, ts: Date.now() } as FactoryEvent;
      events.push(full);
      return full;
    },
    subscribe(_slug, after, listener) {
      events.filter((e) => e.seq > after).forEach(listener);
      return () => {};
    },
  };

  const commands: string[] = [];
  /** Queued results per command; anything not queued succeeds. */
  const results: Record<string, number[]> = {};
  const executor: Executor = {
    async run(_cwd, command): Promise<CommandResult> {
      commands.push(command);
      return { code: results[command]?.shift() ?? 0, output: `output of ${command}` };
    },
  };

  const alive = new Set<number>();
  const starts: ServerHandle[] = [];
  const devServers: DevServers = {
    async start(_cwd, { reserved }) {
      let port = 4100;
      while (reserved.includes(port)) port++;
      const server = { pid: 1000 + starts.length, startedAt: "now", port };
      starts.push(server);
      alive.add(server.pid);
      return server;
    },
    async stop(_cwd, server) {
      alive.delete(server.pid);
    },
    isAlive: async (_cwd, server) => alive.has(server.pid),
  };

  const deps: PipelineDeps = {
    rootDir: root,
    templateDir,
    store,
    log,
    executor,
    devServers,
    runner: createFakeRunner(),
    budgetUsd: 5,
    ...overrides,
  };
  return {
    root,
    deps,
    store,
    events,
    commands,
    results,
    alive,
    starts,
    projects,
    orchestrator: createOrchestrator(deps),
    of: <T extends FactoryEvent["type"]>(type: T) =>
      events.filter((e): e is Extract<FactoryEvent, { type: T }> => e.type === type),
  };
}
