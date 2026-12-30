/** The one place the server modules are wired together. Kept on globalThis so dev reloads do not duplicate it. */
import { createFakeRunner } from "../agents/fake-runner";
import { createSdkRunner } from "../agents/sdk-runner";
import type { EventLog, Store } from "../contracts";
import { createEventLog } from "../events/log";
import { createOrchestrator, type Orchestrator } from "../pipeline/orchestrator";
import { createDevServers } from "../ports/dev-server";
import { createExecutor } from "../sandbox/exec";
import { createStore } from "../workspace/store";

export interface Factory {
  store: Store;
  log: EventLog;
  orchestrator: Orchestrator;
}

async function createFactory(rootDir: string): Promise<Factory> {
  const store = createStore(rootDir);
  const log = createEventLog(store);
  const budget = Number(process.env.FACTORY_MAX_BUDGET_USD);
  const orchestrator = createOrchestrator({
    rootDir,
    store,
    log,
    executor: createExecutor(rootDir),
    devServers: createDevServers(rootDir),
    runner: process.env.FACTORY_RUNNER === "fake" ? createFakeRunner() : createSdkRunner(rootDir),
    budgetUsd: Number.isFinite(budget) && budget > 0 ? budget : 5,
  });
  await orchestrator.reconcile();
  return { store, log, orchestrator };
}

const shared = globalThis as { factory?: Promise<Factory> };

export function getFactory(): Promise<Factory> {
  shared.factory ??= createFactory(process.cwd()).catch((error) => {
    shared.factory = undefined; // retry on the next request
    throw error;
  });
  return shared.factory;
}
