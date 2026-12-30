import { mkdtempSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { checkRequest, loadToken } from "@/lib/server/auth";
import { MAX_BODY_BYTES, readBody } from "@/lib/server/http";
import { createProjectSchema, startRunSchema } from "@/lib/server/schemas";
import { eventStream } from "@/lib/server/sse";
import { BODY, harness } from "./stubs";

const token = "t".repeat(64);
const check = (method: string, pathname: string, headers: Record<string, string>) =>
  checkRequest({ method, pathname, search: "", headers: new Headers(headers) }, token, "3000");
const host = "127.0.0.1:3000";
const cookie = `other=1; factory_token=${token}`;
const origin = "http://127.0.0.1:3000";

describe("auth", () => {
  it("creates a private token once", () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "token-"));
    const first = loadToken(root);
    expect(first).toHaveLength(64);
    expect(loadToken(root)).toBe(first);
    expect(statSync(path.join(root, ".factory-data", "token")).mode & 0o777).toBe(0o600);
  });

  it("requires the cookie on API routes except sign-in", () => {
    expect(check("GET", "/api/projects", { host })).toMatchObject({ status: 401 });
    expect(check("GET", "/api/projects", { host, cookie: "factory_token=wrong" })).toMatchObject({ status: 401 });
    expect(check("GET", "/api/projects", { host, cookie })).toEqual({ kind: "allow" });
    expect(check("GET", "/api/auth", { host })).toEqual({ kind: "allow" });
    expect(check("GET", "/", { host })).toEqual({ kind: "allow" });
  });

  it("rejects other hosts and redirects only localhost pages", () => {
    for (const bad of ["evil.test:3000", "127.0.0.1:4100", "localhost:3000", "[::1]:3000"]) {
      expect(check("GET", "/api/projects", { host: bad, cookie }), bad).toMatchObject({ status: 403 });
    }
    expect(check("GET", "/", { host: "evil.test:3000" })).toMatchObject({ status: 403 });
    expect(check("GET", "/x", { host: "localhost:3000" })).toEqual({ kind: "redirect", location: `${origin}/x` });
  });

  it("rejects state changes with a missing or foreign origin", () => {
    for (const method of ["POST", "DELETE", "PUT"]) {
      expect(check(method, "/api/projects", { host, cookie })).toMatchObject({ status: 403 });
      expect(check(method, "/api/projects", { host, cookie, origin: "http://localhost:4100" })).toMatchObject({
        status: 403,
      });
      expect(check(method, "/api/projects", { host, cookie, origin })).toEqual({ kind: "allow" });
    }
    expect(check("POST", "/", { host })).toMatchObject({ status: 403 });
  });
});

describe("request bodies", () => {
  const post = (body: string) => new Request("http://x", { method: "POST", body });

  it("validates and bounds them", async () => {
    await expect(readBody(post(JSON.stringify(BODY)), createProjectSchema)).resolves.toEqual(BODY);
    await expect(readBody(post("{"), createProjectSchema)).rejects.toMatchObject({ status: 400 });
    await expect(readBody(post('{"kind":"iterate","request":"  "}'), startRunSchema)).rejects.toMatchObject({
      status: 400,
    });
    await expect(readBody(post('{"kind":"rebuild","x":1}'), startRunSchema)).rejects.toMatchObject({ status: 400 });
    await expect(readBody(post("x".repeat(MAX_BODY_BYTES + 1)), startRunSchema)).rejects.toMatchObject({
      status: 413,
    });
  });
});

describe("event stream", () => {
  it("replays after Last-Event-ID in SSE form", async () => {
    const { deps } = harness();
    deps.log.emit("a", "r", { type: "error", payload: { message: "one" } });
    deps.log.emit("a", "r", { type: "error", payload: { message: "two" } });
    const abort = new AbortController();
    const response = eventStream(
      deps.log,
      "a",
      new Request("http://x", { headers: { "last-event-id": "1" }, signal: abort.signal }),
    );
    abort.abort();
    const text = await response.text();
    expect(text).toContain("id: 2\nevent: error\ndata: {");
    expect(text).not.toContain("id: 1\n");
  });
});
