import { existsSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { SandboxManager } from "@anthropic-ai/sandbox-runtime";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createExecutor } from "@/lib/sandbox/exec";
import { tempRoot } from "./helpers";

let t: ReturnType<typeof tempRoot>;
let ws: string;
beforeAll(() => {
  t = tempRoot();
  ws = path.join(t.root, "workspaces", "app");
  mkdirSync(ws, { recursive: true });
});
afterAll(async () => {
  await SandboxManager.reset();
  t.cleanup();
});

describe.runIf(process.platform === "darwin")("sandboxed executor", () => {
  const run = (cmd: string, opts = {}) => createExecutor(t.root).run(ws, cmd, opts);

  it("allows writes inside the workspace and streams output", async () => {
    const chunks: [string, string][] = [];
    const r = await run("echo hi > in.txt && cat in.txt && echo oops >&2", {
      onOutput: (s: string, c: string) => chunks.push([s, c]),
    });
    expect(r.code).toBe(0);
    expect(r.output).toContain("hi");
    expect(chunks).toContainEqual(["stdout", "hi\n"]);
    expect(chunks).toContainEqual(["stderr", "oops\n"]);
    expect(existsSync(path.join(ws, "in.txt"))).toBe(true);
  });

  it("blocks writes outside the workspace", async () => {
    const outside = path.join(t.root, "outside.txt");
    const r = await run(`echo no > '${outside}'`);
    expect(r.code).not.toBe(0);
    expect(existsSync(outside)).toBe(false);
  });

  it("blocks reading the factory token", async () => {
    writeFileSync(path.join(t.root, ".factory-data", "token"), "SECRET-VALUE");
    const r = await run(`cat '${path.join(t.root, ".factory-data", "token")}'`);
    expect(r.code).not.toBe(0);
    expect(r.output).not.toContain("SECRET-VALUE");
  });

  it("does not pass the parent environment through", async () => {
    process.env.FACTORY_TEST_SECRET = "leak";
    const r = await run('echo "[$FACTORY_TEST_SECRET]"');
    delete process.env.FACTORY_TEST_SECRET;
    expect(r.output).toContain("[]");
  });

  it("refuses a cwd that is not a workspace", async () => {
    await expect(createExecutor(t.root).run(t.root, "true", {})).rejects.toThrow();
    const link = path.join(t.root, "workspaces", "link");
    symlinkSync(t.root, link);
    await expect(createExecutor(t.root).run(link, "true", {})).rejects.toThrow();
  });

  it("keeps the tail of long output", async () => {
    const r = await run("for i in $(seq 1 30000); do echo line-$i; done");
    expect(r.output.length).toBeLessThan(110_000);
    expect(r.output).toContain("line-30000");
    expect(r.output).not.toContain("line-1\n");
  });

  it("kills the whole process group on timeout and abort", async () => {
    const r = await run("(sleep 2; touch late1) & sleep 30", { timeoutMs: 500 });
    expect(r.code).toBeNull();
    expect(r.output).toContain("timed out");
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 500);
    const a = await run("(sleep 2; touch late2) & sleep 30", { signal: ac.signal });
    expect(a.code).toBeNull();
    const pre = await run("touch never", { signal: ac.signal });
    expect(pre.code).toBeNull();
    await new Promise((done) => setTimeout(done, 2500));
    for (const f of ["late1", "late2", "never"]) expect(existsSync(path.join(ws, f))).toBe(false);
  }, 20_000);
});
