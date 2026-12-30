import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import type { Store } from "@/lib/contracts";
import type { ProjectState, TreeNode } from "@/lib/types";

const SLUG = /^[a-z0-9-]{1,64}$/;
const MAX_FILE_BYTES = 512 * 1024;
const MAX_TREE_ENTRIES = 5000;
const HIDDEN = new Set(["node_modules", ".next", ".git"]);

/** Process-global so that every store instance (and Next module reload) shares one queue per project. */
const queues: Map<string, Promise<unknown>> = ((globalThis as { __factoryStoreQueues?: Map<string, Promise<unknown>> })
  .__factoryStoreQueues ??= new Map());

function serialize<T>(key: string, task: () => Promise<T>): Promise<T> {
  const next = (queues.get(key) ?? Promise.resolve()).then(task);
  queues.set(
    key,
    next.catch(() => {}),
  );
  return next;
}

function assertSlug(slug: string): string {
  if (!SLUG.test(slug)) throw new Error(`Invalid slug: ${JSON.stringify(slug)}`);
  return slug;
}

const isCode = (e: unknown, code: string) => (e as NodeJS.ErrnoException).code === code;

async function writeAtomic(file: string, data: string) {
  const tmp = `${file}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(tmp, data);
    await fs.rename(tmp, file);
  } finally {
    await fs.rm(tmp, { force: true });
  }
}

export function createStore(rootDir: string): Store {
  const root = path.resolve(rootDir);
  const workspaces = path.join(root, "workspaces");
  const projects = path.join(root, ".factory-data", "projects");
  const workspaceDir = (slug: string) => path.join(workspaces, assertSlug(slug));
  const dataDir = (slug: string) => path.join(projects, assertSlug(slug));
  const stateFile = (slug: string) => path.join(dataDir(slug), "state.json");

  async function get(slug: string): Promise<ProjectState | null> {
    try {
      return JSON.parse(await fs.readFile(stateFile(slug), "utf8")) as ProjectState;
    } catch (e) {
      if (isCode(e, "ENOENT")) return null;
      throw e;
    }
  }

  /** The workspace's real path; throws if the directory itself has been swapped for a symlink. */
  async function realWorkspace(slug: string): Promise<string> {
    const dir = workspaceDir(slug);
    const real = await fs.realpath(dir);
    if (real !== path.join(await fs.realpath(workspaces), slug)) throw new Error("Workspace is not a real directory");
    return real;
  }

  return {
    get,
    workspaceDir,
    dataDir,

    async list() {
      const names = await fs.readdir(projects).catch((e) => {
        if (isCode(e, "ENOENT")) return [] as string[];
        throw e;
      });
      const states = await Promise.all(
        names
          .filter((n) => SLUG.test(n))
          // one corrupt state file must not take the whole list down
          .map((n) => get(n).catch((e) => (console.error(`Unreadable project ${n}:`, e), null))),
      );
      return states.filter((s) => s !== null).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },

    async create({ prompt, stack, builderModel }) {
      const name = prompt.trim().split(/\s+/).slice(0, 6).join(" ").slice(0, 60) || "Untitled app";
      const base =
        name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .slice(0, 40)
          .replace(/^-+|-+$/g, "") || "app";
      await fs.mkdir(projects, { recursive: true });
      await fs.mkdir(workspaces, { recursive: true });

      // mkdir is the atomic claim on a slug; a leftover workspace also disqualifies it
      let slug = base;
      for (let n = 2; ; n++) {
        try {
          await fs.mkdir(dataDir(slug));
          try {
            await fs.mkdir(workspaceDir(slug));
            break;
          } catch (e) {
            await fs.rmdir(dataDir(slug));
            throw e;
          }
        } catch (e) {
          if (!isCode(e, "EEXIST")) throw e;
          slug = `${base}-${n}`;
        }
      }

      const now = new Date().toISOString();
      const state: ProjectState = {
        slug,
        name,
        prompt,
        stack,
        builderModel,
        status: "queued",
        createdAt: now,
        updatedAt: now,
        usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, costUsd: 0 },
      };
      await writeAtomic(stateFile(slug), JSON.stringify(state, null, 2));
      return state;
    },

    async update(slug, patch) {
      const file = stateFile(slug);
      return serialize(file, async () => {
        const current = await get(slug);
        if (!current) throw new Error(`Unknown project: ${slug}`);
        // round-trip so that fields patched to undefined are really gone
        const next = JSON.parse(
          JSON.stringify({ ...current, ...patch, slug: current.slug, updatedAt: new Date().toISOString() }),
        ) as ProjectState;
        await writeAtomic(file, JSON.stringify(next, null, 2));
        return next;
      });
    },

    async remove(slug) {
      return serialize(stateFile(slug), async () => {
        await fs.rm(workspaceDir(slug), { recursive: true, force: true });
        await fs.rm(dataDir(slug), { recursive: true, force: true });
      });
    },

    async tree(slug) {
      const root = await realWorkspace(slug);
      let remaining = MAX_TREE_ENTRIES;
      async function walk(rel: string): Promise<TreeNode[]> {
        const entries = await fs.readdir(path.join(root, rel), { withFileTypes: true }).catch((e) => {
          if (isCode(e, "ENOENT")) return []; // removed while a build is running
          throw e;
        });
        entries.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name));
        const nodes: TreeNode[] = [];
        for (const entry of entries) {
          // symlinks are neither file nor directory here, so they are never followed or listed
          if (HIDDEN.has(entry.name) || !(entry.isFile() || entry.isDirectory()) || remaining <= 0) continue;
          remaining--;
          const child = rel ? `${rel}/${entry.name}` : entry.name;
          nodes.push(
            entry.isDirectory()
              ? { name: entry.name, path: child, type: "dir", children: await walk(child) }
              : { name: entry.name, path: child, type: "file" },
          );
        }
        return nodes;
      }
      return walk("");
    },

    async readFile(slug, relPath) {
      const root = await realWorkspace(slug);
      if (!relPath || path.isAbsolute(relPath) || relPath.includes("\0")) throw new Error("Invalid path");
      const real = await fs.realpath(path.resolve(root, relPath));
      if (!real.startsWith(root + path.sep)) throw new Error("Path is outside the workspace");
      // NOFOLLOW: the checked path must not become a link before we open it. NONBLOCK: a FIFO must not hang us.
      const handle = await fs.open(real, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        const stat = await handle.stat();
        if (!stat.isFile()) throw new Error("Not a file");
        const buffer = Buffer.alloc(Math.min(stat.size, MAX_FILE_BYTES));
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
        const data = buffer.subarray(0, bytesRead);
        if (data.includes(0)) return { content: "[binary file not shown]", truncated: false };
        return { content: data.toString("utf8"), truncated: stat.size > MAX_FILE_BYTES };
      } finally {
        await handle.close();
      }
    },
  };
}
