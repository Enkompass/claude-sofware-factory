import { SandboxManager } from "@anthropic-ai/sandbox-runtime";
import { spawn, type ChildProcess, type StdioOptions } from "node:child_process";
import { mkdir, realpath } from "node:fs/promises";
import path from "node:path";
import type { Executor } from "@/lib/contracts";
import { childEnv, sandboxPolicy } from "./policy";

const MAX_OUTPUT = 100_000;
const DEFAULT_TIMEOUT_MS = 10 * 60_000;

const shared = globalThis as { __factorySandbox?: Promise<void> };

/** SandboxManager is process-global: its proxies and network policy are set up once. */
function initialize(rootDir: string): Promise<void> {
  return (shared.__factorySandbox ??= (async () => {
    const { network, filesystem } = sandboxPolicy(rootDir, rootDir);
    // write access is granted per command, never here
    await SandboxManager.initialize({ network, filesystem: { ...filesystem, allowWrite: [] } });
  })().catch((e) => {
    shared.__factorySandbox = undefined;
    throw e;
  }));
}

/** Real path of cwd, which must be a directory directly under <root>/workspaces (not a link leading elsewhere). */
export async function resolveWorkspace(rootDir: string, cwd: string): Promise<string> {
  const real = await realpath(cwd);
  const parent = await realpath(path.join(rootDir, "workspaces"));
  if (path.dirname(real) !== parent) throw new Error(`Not a workspace directory: ${cwd}`);
  return real;
}

/** Starts `/bin/bash -c command` sandboxed to the workspace, as the leader of its own process group. */
export async function spawnSandboxed(
  rootDir: string,
  cwd: string,
  command: string,
  stdio: StdioOptions,
): Promise<ChildProcess> {
  const root = path.resolve(rootDir);
  const workspace = await resolveWorkspace(root, cwd);
  await initialize(root);
  const { npmCache, filesystem } = sandboxPolicy(root, workspace);
  await mkdir(npmCache, { recursive: true });
  await mkdir("/tmp/claude", { recursive: true }); // the sandbox's TMPDIR
  const wrapped = await SandboxManager.wrapWithSandbox(command, "/bin/bash", { filesystem });
  return spawn("/bin/bash", ["-c", wrapped], {
    cwd: workspace,
    env: childEnv(root, workspace) as NodeJS.ProcessEnv,
    detached: true,
    stdio,
  });
}

/** Signals a whole process group. False if there is no such group any more. */
export function signalGroup(pid: number, signal: NodeJS.Signals | 0): boolean {
  if (!(pid > 1)) return false; // -0 and -1 would signal far more than our group
  try {
    process.kill(-pid, signal);
    return true;
  } catch {
    return false;
  }
}

export function createExecutor(rootDir: string): Executor {
  return {
    async run(cwd, command, { signal, timeoutMs = DEFAULT_TIMEOUT_MS, onOutput }) {
      const aborted = { code: null, output: "[aborted]" };
      if (signal?.aborted) return aborted;
      const child = await spawnSandboxed(rootDir, cwd, command, ["ignore", "pipe", "pipe"]);

      return new Promise((resolve, reject) => {
        let output = "";
        let killedBy: string | undefined;
        let drainTimer: NodeJS.Timeout | undefined;
        const kill = (reason?: string) => {
          killedBy ??= reason;
          if (child.pid) signalGroup(child.pid, "SIGKILL");
        };
        for (const stream of ["stdout", "stderr"] as const) {
          child[stream]!.setEncoding("utf8").on("data", (chunk: string) => {
            output += chunk;
            if (output.length > MAX_OUTPUT * 2) output = output.slice(-MAX_OUTPUT);
            try {
              onOutput?.(stream, chunk);
            } catch (e) {
              console.error("onOutput failed:", e);
            }
          });
        }
        const timer = setTimeout(() => kill(`[timed out after ${timeoutMs}ms]`), timeoutMs);
        const onAbort = () => kill("[aborted]");
        signal?.addEventListener("abort", onAbort, { once: true });
        if (signal?.aborted) onAbort();
        const done = () => {
          clearTimeout(timer);
          clearTimeout(drainTimer);
          signal?.removeEventListener("abort", onAbort);
        };
        child.on("error", (e) => {
          done();
          reject(e);
        });
        child.on("exit", () => {
          kill(); // reap anything the command left in the background
          // a process that left the group can hold the pipes open forever
          drainTimer = setTimeout(() => {
            child.stdout!.destroy();
            child.stderr!.destroy();
          }, 2000);
        });
        child.on("close", (code) => {
          done();
          const tail = output.slice(-MAX_OUTPUT);
          resolve(killedBy ? { code: null, output: `${tail}\n${killedBy}` } : { code, output: tail });
        });
      });
    },
  };
}
