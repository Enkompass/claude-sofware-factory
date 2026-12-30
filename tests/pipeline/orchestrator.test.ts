import { existsSync, rmSync, symlinkSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createFakeRunner } from "@/lib/agents/fake-runner";
import type { AgentRequest } from "@/lib/contracts";
import { BODY, harness } from "./stubs";

const usage = (costUsd: number) => ({ inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, costUsd });

async function built(h: ReturnType<typeof harness>) {
  const { project } = await h.orchestrator.create(BODY);
  await h.orchestrator.idle();
  return project.slug;
}

describe("build", () => {
  it("runs the stages in order and ends running, with no QA agent when checks pass", async () => {
    const stages: string[] = [];
    const h = harness({ runner: createFakeRunner((req) => void stages.push(req.stage)) });
    const slug = await built(h);
    expect(stages).toEqual(["pm", "architect", "builder"]);
    expect(h.commands).toEqual(["npm ci", "npm run build", "npm run lint"]);
    expect(await h.store.get(slug)).toMatchObject({ status: "running", port: 4100, builderSessionId: "fake-builder" });
    expect(h.of("run.finished")[0].payload.status).toBe("succeeded");
    expect(h.events.at(-1)!.type).toBe("run.finished");
  });

  it("allows one run at a time", async () => {
    const h = harness();
    const first = h.orchestrator.create(BODY);
    await expect(h.orchestrator.create(BODY)).rejects.toMatchObject({ status: 409 });
    const { project } = await first;
    await expect(h.orchestrator.remove(project.slug)).rejects.toMatchObject({ status: 409 });
    await h.orchestrator.idle();
    await built(h);
    expect(h.starts.map((s) => s.port)).toEqual([4100, 4101]);
  });

  it("fails a stage that does not produce its files", async () => {
    const h = harness({
      runner: {
        run: async () => ({ ok: true, usage: usage(0) }),
      },
    });
    const slug = await built(h);
    expect(await h.store.get(slug)).toMatchObject({ status: "failed", error: "pm did not produce PRD.md" });
    expect(h.starts).toHaveLength(0);
  });

  it("shares one budget across stages", async () => {
    const budgets: number[] = [];
    const h = harness({
      runner: createFakeRunner((req) => {
        budgets.push(req.maxBudgetUsd);
        return { usage: usage(3) };
      }),
    });
    const slug = await built(h);
    expect(budgets).toEqual([5, 2]);
    expect(await h.store.get(slug)).toMatchObject({ status: "failed", usage: { costUsd: 6 } });
  });
});

describe("QA loop", () => {
  const qaRunner = (fix: (req: AgentRequest, n: number) => Promise<void> | void) => {
    const calls: AgentRequest[] = [];
    const runner = createFakeRunner(async (req) => {
      if (req.stage !== "qa") return;
      calls.push(req);
      await fix(req, calls.length);
    });
    return { calls, runner };
  };

  it("calls the agent with the error and re-checks", async () => {
    const { calls, runner } = qaRunner(() => {});
    const h = harness({ runner });
    h.results["npm run lint"] = [1];
    const slug = await built(h);
    expect(calls).toHaveLength(1);
    expect(calls[0].prompt).toContain("output of npm run lint");
    expect((await h.store.get(slug))!.status).toBe("running");
  });

  it("gives up after three attempts", async () => {
    const { calls, runner } = qaRunner(() => {});
    const h = harness({ runner });
    h.results["npm run build"] = [1, 1, 1, 1, 1];
    const slug = await built(h);
    expect(calls).toHaveLength(3);
    expect(await h.store.get(slug)).toMatchObject({ status: "failed", error: expect.stringContaining("after 3") });
    expect(h.starts).toHaveLength(0);
    expect(h.of("stage.started").filter((e) => e.stage === "qa").map((e) => e.payload.attempt)).toEqual([
      undefined,
      1,
      2,
      3,
    ]);
  });

  it.each([
    ["ts-ignore", "page.ts", "// @ts-ignore\n"],
    ["ignoreBuildErrors", "next.config.ts", "export default { typescript: { ignoreBuildErrors: true } };"],
    ["tsconfig", "tsconfig.json", '{"compilerOptions":{"strict":false}}'],
    ["eslint config", "eslint.config.mjs", "export default [];"],
    ["build script", "package.json", '{"scripts":{"build":"true","lint":"true"}}'],
  ])("rejects and reverts a fix via %s", async (_name, file, content) => {
    const { calls, runner } = qaRunner(async (req, n) => {
      if (n === 1) await writeFile(path.join(req.cwd, file), content);
    });
    const h = harness({ runner });
    h.results["npm run build"] = [1];
    h.results["npm run build"].push(1); // the second attempt's check still fails
    const slug = await built(h);
    expect(calls[1].prompt).toContain("rejected and reverted");
    const after = await readFile(path.join(h.store.workspaceDir(slug), file), "utf8").catch(() => null);
    expect(after).not.toBe(content);
    expect((await h.store.get(slug))!.status).toBe("running");
  });

  it("never restores through a symlink", async () => {
    let victim = "";
    const { runner } = qaRunner(async (req, n) => {
      if (n !== 1) return;
      victim = path.join(req.cwd, "..", "victim");
      await writeFile(victim, "keep");
      const config = path.join(req.cwd, "tsconfig.json");
      rmSync(config);
      symlinkSync(victim, config);
    });
    const h = harness({ runner });
    h.results["npm run build"] = [1];
    const slug = await built(h);
    expect(await readFile(victim, "utf8")).toBe("keep");
    expect(await readFile(path.join(h.store.workspaceDir(slug), "tsconfig.json"), "utf8")).toBe("{}");
  });
});

describe("iterate, stop, rebuild, delete", () => {
  it("resumes the builder session and keeps the server", async () => {
    const seen: (string | undefined)[] = [];
    const h = harness({ runner: createFakeRunner((req) => void seen.push(req.resume)) });
    const slug = await built(h);
    await h.orchestrator.startRun(slug, { kind: "iterate", request: "add x" });
    await h.orchestrator.idle();
    expect(seen.at(-1)).toBe("fake-builder");
    expect(h.starts).toHaveLength(1);
    expect((await h.store.get(slug))!.status).toBe("running");
  });

  it("restarts the server when package.json changed", async () => {
    let change = false;
    const h = harness({
      runner: createFakeRunner(async (req) => {
        if (change) await writeFile(path.join(req.cwd, "package.json"), '{"dependencies":{"a":"1"}}');
      }),
    });
    const slug = await built(h);
    change = true;
    await h.orchestrator.startRun(slug, { kind: "iterate", request: "add a" });
    await h.orchestrator.idle();
    expect(h.starts).toHaveLength(2);
    expect(h.alive.size).toBe(1);
  });

  it("subtracts the cumulative cost a resumed session reports", async () => {
    let total = 0;
    const h = harness({
      runner: createFakeRunner((req) => (req.stage === "builder" ? { usage: usage((total += 1)) } : undefined)),
    });
    const slug = await built(h);
    await h.orchestrator.startRun(slug, { kind: "iterate", request: "x" });
    await h.orchestrator.idle();
    expect((await h.store.get(slug))!.usage.costUsd).toBe(2);
  });

  it("reports a failed iteration as failed", async () => {
    const h = harness();
    const slug = await built(h);
    h.results["npm run build"] = [1, 1, 1, 1];
    await h.orchestrator.startRun(slug, { kind: "iterate", request: "break it" });
    await h.orchestrator.idle();
    expect(await h.store.get(slug)).toMatchObject({
      status: "failed",
      error: expect.stringContaining("Last change failed"),
      activeRunId: undefined,
    });
  });

  it("aborts an active run", async () => {
    let entered!: () => void;
    const inBuilder = new Promise<void>((resolve) => (entered = resolve));
    const h = harness({
      runner: createFakeRunner(async (req) => {
        if (req.stage !== "builder") return;
        entered();
        await new Promise((resolve) => req.signal.addEventListener("abort", resolve));
        return { ok: false, error: "Aborted" };
      }),
    });
    const { project } = await h.orchestrator.create(BODY);
    await inBuilder;
    await h.orchestrator.stop(project.slug);
    expect(await h.store.get(project.slug)).toMatchObject({ status: "stopped", error: undefined });
    expect(h.of("run.finished")[0].payload.status).toBe("stopped");
    expect(h.starts).toHaveLength(0);
    await built(harness()); // unrelated harness still works
    await expect(h.orchestrator.startRun(project.slug, { kind: "rebuild" })).resolves.toBeDefined();
    await h.orchestrator.stop(project.slug);
  });

  it("rebuilds from a clean workspace and deletes", async () => {
    const h = harness();
    const slug = await built(h);
    const stray = path.join(h.store.workspaceDir(slug), "stray.ts");
    await writeFile(stray, "");
    await h.orchestrator.startRun(slug, { kind: "rebuild" });
    await h.orchestrator.idle();
    expect(existsSync(stray)).toBe(false);
    expect(h.alive.size).toBe(1);
    await h.orchestrator.remove(slug);
    expect(h.alive.size).toBe(0);
    expect(await h.store.get(slug)).toBeNull();
    await expect(h.orchestrator.startRun(slug, { kind: "rebuild" })).rejects.toMatchObject({ status: 404 });
  });
});

describe("reconcile", () => {
  it("fixes states left over from a previous process", async () => {
    const h = harness();
    const [alive, dead, building] = [await built(h), await built(h), await built(h)];
    h.alive.delete((await h.store.get(dead))!.server!.pid);
    await h.store.update(building, { status: "building", activeRunId: "old" });
    await h.orchestrator.reconcile();
    expect((await h.store.get(alive))!.status).toBe("running");
    expect(await h.store.get(dead)).toMatchObject({ status: "stopped", server: undefined, port: undefined });
    expect(await h.store.get(building)).toMatchObject({ status: "failed", activeRunId: undefined });
    expect(h.events.at(-1)).toMatchObject({ type: "run.finished", runId: "old" });
  });
});
