import { mkdirSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createStore } from "@/lib/workspace/store";
import { init, tempRoot } from "./helpers";

let t: ReturnType<typeof tempRoot>;
beforeEach(() => void (t = tempRoot()));
afterEach(() => t.cleanup());

describe("store", () => {
  it("creates a project with an empty workspace and unique slug", async () => {
    const store = createStore(t.root);
    const [a, b] = await Promise.all([store.create(init), store.create(init)]);
    expect(a.slug).toMatch(/^[a-z0-9-]+$/);
    expect(a.slug).not.toBe(b.slug);
    expect(a.status).toBe("queued");
    expect(readdirSync(store.workspaceDir(a.slug))).toEqual([]);
    expect(store.dataDir(a.slug)).toBe(path.join(t.root, ".factory-data", "projects", a.slug));
    expect(await store.get(a.slug)).toEqual(a);
  });

  it("handles prompts with no usable characters", async () => {
    const p = await createStore(t.root).create({ ...init, prompt: "!!! ???" });
    expect(p.slug).toMatch(/^[a-z0-9-]+$/);
  });

  it("lists newest first and removes", async () => {
    const store = createStore(t.root);
    const a = await store.create(init);
    await new Promise((r) => setTimeout(r, 5));
    const b = await store.create(init);
    expect((await store.list()).map((p) => p.slug)).toEqual([b.slug, a.slug]);
    await store.remove(a.slug);
    expect(await store.get(a.slug)).toBeNull();
    expect((await store.list()).map((p) => p.slug)).toEqual([b.slug]);
    await expect(store.update(a.slug, { status: "failed" })).rejects.toThrow();
  });

  it("does not lose concurrent patches, across instances", async () => {
    const one = createStore(t.root);
    const two = createStore(t.root);
    const p = await one.create(init);
    await Promise.all([
      one.update(p.slug, { port: 4100 }),
      two.update(p.slug, { error: "x" }),
      one.update(p.slug, { status: "running" }),
      two.update(p.slug, { activeRunId: "r1" }),
    ]);
    expect(await one.get(p.slug)).toMatchObject({ port: 4100, error: "x", status: "running", activeRunId: "r1" });
    const cleared = await one.update(p.slug, { error: undefined, slug: "other" });
    expect(cleared.error).toBeUndefined();
    expect(cleared.slug).toBe(p.slug);
    expect(readdirSync(one.dataDir(p.slug))).toEqual(["state.json"]);
  });

  it("validates every slug argument", async () => {
    const store = createStore(t.root);
    for (const bad of ["..", "../x", "a/b", "A", "", ".hidden", "a b"]) {
      expect(() => store.workspaceDir(bad)).toThrow();
      expect(() => store.dataDir(bad)).toThrow();
      await expect(store.get(bad)).rejects.toThrow();
      await expect(store.update(bad, {})).rejects.toThrow();
      await expect(store.remove(bad)).rejects.toThrow();
      await expect(store.tree(bad)).rejects.toThrow();
      await expect(store.readFile(bad, "a")).rejects.toThrow();
    }
  });

  it("returns a tree without excluded dirs or symlinks", async () => {
    const store = createStore(t.root);
    const { slug } = await store.create(init);
    const ws = store.workspaceDir(slug);
    for (const d of ["src", "node_modules/x", ".next", ".git"]) mkdirSync(path.join(ws, d), { recursive: true });
    writeFileSync(path.join(ws, "src", "a.ts"), "a");
    writeFileSync(path.join(ws, "PRD.md"), "p");
    symlinkSync(t.root, path.join(ws, "out"));
    expect(await store.tree(slug)).toEqual([
      { name: "src", path: "src", type: "dir", children: [{ name: "a.ts", path: "src/a.ts", type: "file" }] },
      { name: "PRD.md", path: "PRD.md", type: "file" },
    ]);
  });

  it("reads files, truncating large and hiding binary content", async () => {
    const store = createStore(t.root);
    const { slug } = await store.create(init);
    const ws = store.workspaceDir(slug);
    writeFileSync(path.join(ws, "a.txt"), "hello");
    writeFileSync(path.join(ws, "big.txt"), "x".repeat(600_000));
    writeFileSync(path.join(ws, "bin"), Buffer.from([1, 0, 2]));
    symlinkSync("a.txt", path.join(ws, "inside-link"));
    expect(await store.readFile(slug, "a.txt")).toEqual({ content: "hello", truncated: false });
    expect((await store.readFile(slug, "inside-link")).content).toBe("hello");
    const big = await store.readFile(slug, "big.txt");
    expect(big.truncated).toBe(true);
    expect(big.content.length).toBe(512 * 1024);
    expect((await store.readFile(slug, "bin")).content).toBe("[binary file not shown]");
  });

  it("rejects traversal and symlink escapes", async () => {
    const store = createStore(t.root);
    const { slug } = await store.create(init);
    const ws = store.workspaceDir(slug);
    writeFileSync(path.join(t.root, "secret"), "s");
    symlinkSync(path.join(t.root, "secret"), path.join(ws, "file-link"));
    symlinkSync(t.root, path.join(ws, "dir-link"));
    mkdirSync(path.join(ws, "sub"));
    for (const bad of ["../../secret", path.join(t.root, "secret"), "file-link", "dir-link/secret", "sub", "", ".", "a\0b"]) {
      await expect(store.readFile(slug, bad), bad).rejects.toThrow();
    }
  });

  it("rejects a workspace directory swapped for a symlink", async () => {
    const store = createStore(t.root);
    const { slug } = await store.create(init);
    const ws = store.workspaceDir(slug);
    writeFileSync(path.join(t.root, "secret"), "s");
    const { rmSync } = await import("node:fs");
    rmSync(ws, { recursive: true });
    symlinkSync(t.root, ws);
    await expect(store.readFile(slug, "secret")).rejects.toThrow();
    await expect(store.tree(slug)).rejects.toThrow();
  });
});
