import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { SandboxManager } from "@anthropic-ai/sandbox-runtime";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDevServers } from "@/lib/ports/dev-server";
import type { ServerHandle } from "@/lib/contracts";
import { tempRoot } from "./helpers";

/** Stands in for `next`: same argv, same "Ready in" line, same EADDRINUSE failure. */
const fakeNext = `#!/usr/bin/env node
const http = require("node:http");
const fs = require("node:fs");
const port = Number(process.argv[process.argv.indexOf("-p") + 1]);
if (fs.existsSync("busy-once")) {
  fs.rmSync("busy-once");
  console.error("Error: listen EADDRINUSE: address already in use");
  process.exit(1);
}
if (fs.existsSync("broken")) { console.error("kaboom"); process.exit(1); }
http.createServer((q, s) => s.end("ok")).listen(port, "127.0.0.1", () => console.log("Ready in 1ms"));
`;

let t: ReturnType<typeof tempRoot>;
const started: [string, ServerHandle][] = [];

function workspace(name: string) {
  const ws = path.join(t.root, "workspaces", name);
  mkdirSync(path.join(ws, "node_modules", ".bin"), { recursive: true });
  const bin = path.join(ws, "node_modules", ".bin", "next");
  writeFileSync(bin, fakeNext);
  chmodSync(bin, 0o755);
  writeFileSync(path.join(ws, "package.json"), "{}");
  return ws;
}

beforeAll(() => void (t = tempRoot()));
afterAll(async () => {
  const servers = createDevServers(t.root);
  for (const [ws, s] of started) await servers.stop(ws, s);
  await SandboxManager.reset();
  t.cleanup();
});

describe.runIf(process.platform === "darwin")("dev servers", () => {
  it("starts on distinct free ports, skipping reserved and bound ones, and stops", async () => {
    const servers = createDevServers(t.root);
    const blocker = net.createServer();
    await new Promise<void>((r) => blocker.once("error", () => r()).listen(4101, "127.0.0.1", r));
    const [a, b] = [workspace("a"), workspace("b")];
    const output: string[] = [];
    const [sa, sb] = await Promise.all([
      servers.start(a, { reserved: [4100], onOutput: (_s, c) => output.push(c) }),
      servers.start(b, { reserved: [4100] }),
    ]);
    started.push([a, sa], [b, sb]);
    blocker.close();
    expect(sa.port).not.toBe(sb.port);
    for (const s of [sa, sb]) {
      expect(s.port).toBeGreaterThanOrEqual(4102);
      expect(s.port).toBeLessThanOrEqual(4199);
    }
    expect(output.join("")).toContain("Ready in");
    expect(await servers.isAlive(a, sa)).toBe(true);
    // any mismatch means "not ours": never signalled
    await servers.stop(b, sa);
    await servers.stop(a, { ...sa, startedAt: "Thu Jan 1 00:00:00 1970" });
    expect(await servers.isAlive(a, sa)).toBe(true);
    await servers.stop(a, sa);
    expect(await servers.isAlive(a, sa)).toBe(false);
    await expect(fetchStatus(sa.port)).rejects.toThrow();
    await servers.stop(b, sb);
  }, 40_000);

  it("retries the next port on EADDRINUSE", async () => {
    const servers = createDevServers(t.root);
    const ws = workspace("c");
    writeFileSync(path.join(ws, "busy-once"), "");
    const s = await servers.start(ws, { reserved: [] });
    started.push([ws, s]);
    expect(await fetchStatus(s.port)).toBe(200);
    await servers.stop(ws, s);
  }, 40_000);

  it("fails with the output when the server exits, and honours abort", async () => {
    const servers = createDevServers(t.root);
    const ws = workspace("d");
    writeFileSync(path.join(ws, "broken"), "");
    await expect(servers.start(ws, { reserved: [] })).rejects.toThrow(/kaboom/);
    await expect(servers.start(ws, { reserved: [], signal: AbortSignal.abort() })).rejects.toThrow();
  }, 40_000);
});

async function fetchStatus(port: number) {
  const http = await import("node:http");
  return new Promise<number>((resolve, reject) => {
    http
      .get({ host: "127.0.0.1", port, agent: false }, (res) => {
        res.resume();
        resolve(res.statusCode!);
      })
      .on("error", reject);
  });
}
