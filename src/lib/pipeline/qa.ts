/** The orchestrator runs build and lint itself; the QA agent is only called to fix a failure. */
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { isInside } from "../agents/guard";
import { qaPrompt } from "../agents/prompts";
import { command, emit, inStage, runAgent, type PipelineDeps, type Run } from "./stages";

const MAX_FIXES = 3;
const CHECKS = [
  { line: "npm run build", timeoutMs: 10 * 60_000 },
  { line: "npm run lint", timeoutMs: 5 * 60_000 },
];
const SKIP = new Set(["node_modules", ".next", ".git"]);
const CONFIG = /^(\.eslintrc.*|\.eslintignore|eslint\.config\..+|(t|j)sconfig.*\.json)$/;
const CODE = /\.(ts|tsx|js|jsx|mjs|cjs|mts|cts)$/;
const MARKERS = ["ignoreBuildErrors", "@ts-ignore", "@ts-nocheck", "eslint-disable"];

/** Contents of every file a fix is judged on: code, lint/TypeScript config and package.json. */
export async function snapshot(root: string, dir = ""): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  for (const entry of await readdir(path.join(root, dir), { withFileTypes: true })) {
    const rel = dir ? `${dir}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (!SKIP.has(entry.name)) for (const [k, v] of await snapshot(root, rel)) files.set(k, v);
    } else if (entry.isFile() && entry.name !== "next-env.d.ts") {
      if (CODE.test(entry.name) || CONFIG.test(entry.name) || rel === "package.json") {
        files.set(rel, await readFile(path.join(root, rel), "utf8"));
      }
    }
  }
  return files;
}

function countMarker(files: Map<string, string>, marker: string): number {
  let n = 0;
  for (const [name, text] of files) if (CODE.test(name)) n += text.split(marker).length - 1;
  return n;
}

function checkScripts(files: Map<string, string>): string {
  try {
    const { scripts } = JSON.parse(files.get("package.json") ?? "{}");
    return JSON.stringify([scripts?.build, scripts?.lint, scripts?.prebuild, scripts?.prelint]);
  } catch {
    return "unreadable";
  }
}

/** Why a fix is not acceptable, or null. */
export function rejectionReason(before: Map<string, string>, after: Map<string, string>): string | null {
  for (const name of new Set([...before.keys(), ...after.keys()])) {
    if (CONFIG.test(path.basename(name)) && before.get(name) !== after.get(name)) {
      return `it changed ${name}`;
    }
  }
  for (const marker of MARKERS) {
    if (countMarker(after, marker) > countMarker(before, marker)) return `it added ${marker}`;
  }
  return checkScripts(before) === checkScripts(after) ? null : "it changed the build or lint script";
}

/** Undoes a rejected fix. Runs outside the sandbox, so it never writes or deletes through a symlink. */
async function restore(root: string, before: Map<string, string>, after: Map<string, string>) {
  for (const name of new Set([...before.keys(), ...after.keys()])) {
    const old = before.get(name);
    if (old === after.get(name)) continue;
    const target = path.join(root, name);
    if (!isInside(root, path.dirname(target))) throw new Error(`Cannot safely restore ${name}`);
    await rm(target, { recursive: true, force: true }); // removes a link itself, not its target
    if (old === undefined) continue;
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, old, { flag: "wx" });
  }
}

async function firstFailure(deps: PipelineDeps, run: Run) {
  for (const check of CHECKS) {
    const result = await command(deps, run, check.line, check.timeoutMs);
    if (result.code !== 0) return { line: check.line, output: result.output.slice(-8000) };
  }
  return null;
}

export async function runQa(deps: PipelineDeps, run: Run): Promise<void> {
  let failure: Awaited<ReturnType<typeof firstFailure>> = null;
  let rejection: string | undefined;

  // `failure` is non-null only while a failed check is what went wrong; any other error ends the run.
  const verify = async () => {
    failure = null;
    failure = await firstFailure(deps, run);
    if (failure) throw new Error(`${failure.line} failed`);
  };
  // A failing check marks its stage as failed but only ends the run after the last attempt.
  const attemptStage = async (body: () => Promise<void>, attempt?: number) => {
    try {
      await inStage(deps, run, "qa", body, attempt);
    } catch (error) {
      run.signal.throwIfAborted();
      if (!failure) throw error;
    }
  };

  await attemptStage(verify);
  for (let attempt = 1; failure && attempt <= MAX_FIXES; attempt++) {
    const failed: { line: string; output: string } = failure;
    await attemptStage(async () => {
      failure = null;
      const before = await snapshot(run.cwd);
      let agentError: unknown;
      try {
        await runAgent(deps, run, "qa", qaPrompt(failed.line, attempt, failed.output, rejection));
      } catch (error) {
        agentError = error;
      }
      // Judge the edits even if the agent failed or was stopped part-way.
      const after = await snapshot(run.cwd);
      const reason = rejectionReason(before, after);
      if (reason) {
        await restore(run.cwd, before, after);
        rejection = reason;
        emit(deps, run, { type: "error", stage: "qa", payload: { message: `Fix rejected: ${reason}` } });
      }
      if (agentError) throw agentError; // an agent or budget failure does not use up attempts
      if (reason) {
        failure = failed; // still the build or lint failure: try again
        throw new Error(`Fix rejected: ${reason}`);
      }
      rejection = undefined;
      await verify();
    }, attempt);
  }
  const last = failure as { line: string } | null;
  if (last) throw new Error(`${last.line} still fails after ${MAX_FIXES} fix attempts`);
}
