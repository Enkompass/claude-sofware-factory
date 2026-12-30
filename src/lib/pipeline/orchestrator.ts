/** Owns the single active run and every project state transition. */
import { randomUUID } from "node:crypto";
import { cp, readdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { architectPrompt, builderPrompt, iterationPrompt, pmPrompt } from "../agents/prompts";
import { HttpError } from "../server/errors";
import type { CreateProjectBody, ProjectState, RunKind, StartRunBody } from "../types";
import { runQa } from "./qa";
import { command, emit, inStage, runAgent, zeroUsage, type PipelineDeps, type Run } from "./stages";

interface Active {
  slug: string;
  controller: AbortController;
  done: Promise<void>;
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function createOrchestrator(deps: PipelineDeps) {
  const { store, devServers } = deps;
  const templateDir = deps.templateDir ?? path.join(deps.rootDir, "templates", "next-app");
  let active: Active | null = null;
  const removing = new Set<string>();

  /** Takes the lock synchronously, so two requests cannot both pass the check. */
  function claim(slug: string): Active {
    if (active) throw new HttpError(409, "Another run is already active");
    active = { slug, controller: new AbortController(), done: Promise.resolve() };
    return active;
  }

  async function requireProject(slug: string): Promise<ProjectState> {
    const project = await store.get(slug);
    if (!project) throw new HttpError(404, "Project not found");
    return project;
  }

  async function stopServer(slug: string) {
    const project = await store.get(slug);
    if (!project?.server) return;
    await devServers.stop(store.workspaceDir(slug), project.server);
    await store.update(slug, { server: undefined, port: undefined });
  }

  async function copyTemplate(run: Run) {
    await cp(templateDir, run.cwd, {
      recursive: true,
      filter: (source) => !["node_modules", ".next", "next-env.d.ts"].includes(path.basename(source)),
    });
    const install = await command(deps, run, "npm ci", 10 * 60_000);
    if (install.code !== 0) throw new Error(`npm ci failed: ${install.output.slice(-500)}`);
  }

  const packageJson = (run: Run) => readFile(path.join(run.cwd, "package.json"), "utf8").catch(() => "");

  async function ensureServer(run: Run, restart: boolean) {
    const project = await requireProject(run.slug);
    if (project.server) {
      if (!restart && (await devServers.isAlive(run.cwd, project.server))) return;
      await stopServer(run.slug);
    }
    run.signal.throwIfAborted();
    emit(deps, run, { type: "server.status", payload: { state: "starting" } });
    // The server outlives the run; only its start-up output belongs in the run's log.
    let starting = true;
    try {
      const reserved = (await store.list())
        .filter((p) => p.slug !== run.slug)
        .flatMap((p) => p.server?.port ?? p.port ?? []);
      const server = await devServers.start(run.cwd, {
        reserved,
        signal: run.signal,
        onOutput: (stream, chunk) => {
          if (starting) emit(deps, run, { type: "command.output", payload: { command: "next dev", stream, chunk } });
        },
      });
      // Recorded at once, so that a stop arriving now can kill it.
      await store.update(run.slug, { server, port: server.port });
      run.signal.throwIfAborted();
      emit(deps, run, { type: "server.status", payload: { state: "running", port: server.port } });
    } catch (error) {
      emit(deps, run, { type: "server.status", payload: { state: "failed" } });
      throw error;
    } finally {
      starting = false;
    }
  }

  async function pipeline(run: Run, kind: RunKind, project: ProjectState, request: string) {
    const model = project.builderModel;
    if (kind === "iterate") {
      const before = await packageJson(run);
      await inStage(deps, run, "builder", () =>
        runAgent(deps, run, "builder", iterationPrompt(request), { model, resume: project.builderSessionId }),
      );
      await runQa(deps, run);
      await ensureServer(run, (await packageJson(run)) !== before);
      return;
    }
    if (kind === "rebuild") {
      await stopServer(run.slug);
      await store.update(run.slug, { builderSessionId: undefined });
      // A fresh build from the original prompt.
      for (const entry of await readdir(run.cwd)) await rm(path.join(run.cwd, entry), { recursive: true, force: true });
    }
    await copyTemplate(run);
    await inStage(deps, run, "pm", () => runAgent(deps, run, "pm", pmPrompt(project.prompt, project.stack)));
    await inStage(deps, run, "architect", () => runAgent(deps, run, "architect", architectPrompt()));
    await inStage(deps, run, "builder", () => runAgent(deps, run, "builder", builderPrompt(), { model }));
    await runQa(deps, run);
    await ensureServer(run, true);
  }

  async function execute(run: Run, kind: RunKind, project: ProjectState, request: string, lock: Active) {
    const started = Date.now();
    let status: "succeeded" | "failed" | "stopped" = "succeeded";
    let failure: string | undefined;
    try {
      emit(deps, run, { type: "run.started", payload: { kind, prompt: request } });
      await pipeline(run, kind, project, request);
    } catch (error) {
      status = run.signal.aborted ? "stopped" : "failed";
      if (status === "failed") {
        failure = `${kind === "iterate" ? "Last change failed: " : ""}${message(error)}`.slice(0, 2000);
      }
    }
    try {
      if (failure) emit(deps, run, { type: "error", payload: { message: failure } });
      // A failed change keeps its server recorded, but the project is not reported as healthy.
      await store.update(run.slug, {
        status: status === "succeeded" ? "running" : status,
        error: failure,
        activeRunId: undefined,
      });
    } catch (error) {
      console.error("Could not record the run result", error);
    } finally {
      if (active === lock) active = null;
      emit(deps, run, { type: "run.finished", payload: { status, usage: run.usage, durationMs: Date.now() - started } });
    }
  }

  /** Marks the project as building and lets the run continue in the background. */
  async function launch(lock: Active, project: ProjectState, kind: RunKind, request: string) {
    const run: Run = {
      slug: project.slug,
      runId: randomUUID(),
      cwd: store.workspaceDir(project.slug),
      signal: lock.controller.signal,
      usage: zeroUsage(),
    };
    const updated = await store.update(project.slug, { status: "building", activeRunId: run.runId, error: undefined });
    lock.done = execute(run, kind, project, request, lock).catch((error) => console.error("Run crashed", error));
    return { project: updated, runId: run.runId };
  }

  async function withLock<T>(slug: string, body: (lock: Active) => Promise<T>): Promise<T> {
    const lock = claim(slug);
    try {
      return await body(lock);
    } catch (error) {
      if (active === lock) active = null;
      throw error;
    }
  }

  return {
    create(body: CreateProjectBody) {
      return withLock("", async (lock) => {
        const project = await store.create(body);
        lock.slug = project.slug;
        return launch(lock, project, "build", project.prompt);
      });
    },

    startRun(slug: string, body: StartRunBody) {
      return withLock(slug, async (lock) => {
        if (removing.has(slug)) throw new HttpError(409, "Project is being deleted");
        const project = await requireProject(slug);
        if (body.kind === "iterate") {
          const built = await store.readFile(slug, "package.json").catch(() => null);
          if (!built) throw new HttpError(409, "Nothing to iterate on yet; rebuild the project first");
        }
        const request = body.kind === "iterate" ? body.request : project.prompt;
        const { runId } = await launch(lock, project, body.kind, request);
        return { runId };
      });
    },

    /** Aborts an active run for this project and stops its dev server. */
    async stop(slug: string) {
      await requireProject(slug);
      if (active?.slug === slug) {
        const running = active;
        running.controller.abort();
        await running.done;
      }
      await stopServer(slug);
      const project = await requireProject(slug);
      if (project.status !== "failed") await store.update(slug, { status: "stopped" });
    },

    async remove(slug: string) {
      await requireProject(slug);
      if (active?.slug === slug) throw new HttpError(409, "Project is building; stop it first");
      if (removing.has(slug)) throw new HttpError(409, "Project is already being deleted");
      removing.add(slug);
      try {
        await stopServer(slug);
        await store.remove(slug);
      } finally {
        removing.delete(slug);
      }
    },

    /** For server start: no run survives a restart, and a recorded server may be gone. */
    async reconcile() {
      for (const project of await store.list()) {
        const interrupted = project.status === "building" || project.status === "queued";
        if (!interrupted && project.status !== "running") continue;
        const alive = project.server
          ? await devServers.isAlive(store.workspaceDir(project.slug), project.server)
          : false;
        if (!interrupted && alive) continue;
        await store.update(project.slug, {
          status: interrupted ? "failed" : "stopped",
          error: interrupted ? "Interrupted by a factory restart" : undefined,
          activeRunId: undefined,
          ...(alive ? {} : { server: undefined, port: undefined }),
        });
        if (interrupted && project.activeRunId) {
          deps.log.emit(project.slug, project.activeRunId, {
            type: "run.finished",
            payload: { status: "failed", usage: zeroUsage(), durationMs: 0 },
          });
        }
      }
    },

    /** Resolves when no run is in progress. */
    idle: async () => {
      await active?.done;
    },
  };
}

export type Orchestrator = ReturnType<typeof createOrchestrator>;
