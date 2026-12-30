import type {
  CreateProjectBody,
  ProjectState,
  StartRunBody,
  TreeNode,
} from "@/lib/types";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { cache: "no-store", ...init });
  } catch (error) {
    if (init?.signal?.aborted) throw error;
    throw new ApiError("Could not reach the factory server. Is it still running?", 0);
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new ApiError(body?.error ?? `Request failed (${res.status})`, res.status);
  }
  return (await res.json()) as T;
}

const json = (body: unknown): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

const project = (slug: string) => `/api/projects/${encodeURIComponent(slug)}`;

export const api = {
  list: () => request<{ projects: ProjectState[] }>("/api/projects"),
  create: (body: CreateProjectBody) =>
    request<{ project: ProjectState; runId: string }>("/api/projects", json(body)),
  remove: (slug: string) => request<{ ok: true }>(project(slug), { method: "DELETE" }),
  run: (slug: string, body: StartRunBody) => request<{ runId: string }>(`${project(slug)}/runs`, json(body)),
  stop: (slug: string) => request<{ ok: true }>(`${project(slug)}/stop`, { method: "POST" }),
  eventsUrl: (slug: string) => `${project(slug)}/events`,
  tree: (slug: string, signal: AbortSignal) =>
    request<{ tree: TreeNode[] }>(`${project(slug)}/files`, { signal }),
  file: (slug: string, path: string, signal: AbortSignal) =>
    request<{ path: string; content: string; truncated: boolean }>(
      `${project(slug)}/files?path=${encodeURIComponent(path)}`,
      { signal },
    ),
};
