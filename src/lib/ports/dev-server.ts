import { execFile } from "node:child_process";
import { closeSync, openSync, readSync } from "node:fs";
import { mkdir, realpath } from "node:fs/promises";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { StringDecoder } from "node:string_decoder";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";
import type { DevServers, ServerHandle } from "@/lib/contracts";
import { signalGroup, spawnSandboxed } from "@/lib/sandbox/exec";

const FIRST_PORT = 4100;
const LAST_PORT = 4199;
const START_TIMEOUT_MS = 120_000;
const exec = promisify(execFile);

type Stream = "stdout" | "stderr";
type OnOutput = (stream: Stream, chunk: string) => void;

/** Process-global: ports being started, and the allocation queue that guards them. */
const ports = ((globalThis as { __factoryPorts?: { claimed: Set<number>; queue: Promise<unknown> } }).__factoryPorts ??= {
  claimed: new Set<number>(),
  queue: Promise.resolve(),
});

function isFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.once("error", () => resolve(false));
    probe.listen({ port, host: "127.0.0.1", exclusive: true }, () => probe.close(() => resolve(true)));
  });
}

/** Claims the first free port; the caller releases the claim once the server holds the port or has failed. */
function allocate(skip: Set<number>): Promise<number> {
  const next = ports.queue.then(async () => {
    for (let port = FIRST_PORT; port <= LAST_PORT; port++) {
      if (skip.has(port) || ports.claimed.has(port) || !(await isFree(port))) continue;
      ports.claimed.add(port);
      return port;
    }
    throw new Error(`No free port in ${FIRST_PORT}-${LAST_PORT}`);
  });
  ports.queue = next.catch(() => {});
  return next;
}

/**
 * Output goes to files, not pipes: the server outlives a factory restart, and writing to a dead pipe
 * would break it. This reads whatever was appended since the last call.
 */
function follow(file: string, stream: Stream, onChunk: OnOutput) {
  const fd = openSync(file, "r");
  const decoder = new StringDecoder("utf8");
  const buffer = Buffer.alloc(64 * 1024);
  let position = 0;
  return {
    read() {
      for (let n; (n = readSync(fd, buffer, 0, buffer.length, position)) > 0; position += n) {
        onChunk(stream, decoder.write(buffer.subarray(0, n)));
      }
    },
    close: () => closeSync(fd),
  };
}

/** True once the server answers any HTTP response. node:http on purpose: fetch failed under this setup. */
function answers(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const req = http.get({ host: "127.0.0.1", port, path: "/", agent: false, timeout: 5000 }, (res) => {
      res.resume();
      resolve(true);
    });
    req.on("timeout", () => req.destroy());
    req.on("error", () => resolve(false));
    req.on("close", () => resolve(false));
  });
}

async function identify(pid: number): Promise<{ startedAt: string; cwd: string } | null> {
  if (!Number.isInteger(pid) || pid <= 1) return null;
  const env = { ...process.env, LC_ALL: "C" };
  try {
    const [ps, lsof] = await Promise.all([
      exec("/bin/ps", ["-o", "lstart=", "-p", String(pid)], { env }),
      exec("/usr/sbin/lsof", ["-a", "-p", String(pid), "-d", "cwd", "-Fn"], { env }),
    ]);
    const startedAt = ps.stdout.trim();
    const cwd = lsof.stdout.split("\n").find((l) => l.startsWith("n"))?.slice(1);
    return startedAt && cwd ? { startedAt, cwd } : null;
  } catch {
    return null; // both exit non-zero when the process is gone
  }
}

async function killTree(pid: number) {
  if (!signalGroup(pid, "SIGTERM")) return;
  for (let i = 0; i < 30; i++) {
    await sleep(100);
    if (!signalGroup(pid, 0)) return;
  }
  signalGroup(pid, "SIGKILL");
  await sleep(100);
}

class PortInUse extends Error {}

export function createDevServers(rootDir: string): DevServers {
  const logDir = path.join(path.resolve(rootDir), ".factory-data", "logs");

  async function launch(cwd: string, port: number, signal?: AbortSignal, onOutput?: OnOutput): Promise<ServerHandle> {
    await mkdir(logDir, { recursive: true });
    const files = (["stdout", "stderr"] as const).map((stream) => ({
      stream,
      file: path.join(logDir, `${path.basename(cwd)}.${stream}.log`),
    }));
    // truncate, then append, so the child's writes always land at the end
    const fds = files.map(({ file }) => (closeSync(openSync(file, "w")), openSync(file, "a")));
    let child;
    try {
      child = await spawnSandboxed(rootDir, cwd, `exec npx --no next dev -H 127.0.0.1 -p ${port}`, ["ignore", ...fds]);
    } finally {
      fds.forEach(closeSync);
    }
    const pid = child.pid;
    let exited = false;
    let spawnError: Error | undefined;
    child.on("error", (e) => (spawnError = e));
    child.unref();

    let tail = "";
    const followers = files.map(({ file, stream }) =>
      follow(file, stream, (s, chunk) => {
        tail = (tail + chunk).slice(-4000);
        try {
          onOutput?.(s, chunk);
        } catch (e) {
          console.error("onOutput failed:", e);
        }
      }),
    );
    const pump = () => followers.forEach((f) => f.read());
    const timer = setInterval(pump, 200);
    timer.unref();
    const stopFollowing = () => {
      clearInterval(timer);
      pump();
      followers.forEach((f) => f.close());
    };
    child.once("exit", () => {
      exited = true;
      if (pid) signalGroup(pid, "SIGKILL"); // nothing of a dead server should keep the port
      stopFollowing();
    });

    try {
      const deadline = Date.now() + START_TIMEOUT_MS;
      let ready = false;
      for (;;) {
        if (spawnError) throw spawnError;
        signal?.throwIfAborted();
        if (exited) {
          if (tail.includes("EADDRINUSE")) throw new PortInUse(tail);
          throw new Error(`Dev server exited before answering:\n${tail}`);
        }
        if (Date.now() > deadline) throw new Error(`Dev server did not answer in time:\n${tail}`);
        pump();
        // "Ready in" first: otherwise a stranger on the same port could pass for our server
        ready ||= tail.includes("Ready in");
        if (ready && (await answers(port)) && !exited) break;
        await sleep(200);
      }
      const identity = pid ? await identify(pid) : null;
      if (!pid || !identity) throw new Error(`Dev server exited before it could be recorded:\n${tail}`);
      return { pid, port, startedAt: identity.startedAt };
    } catch (e) {
      if (pid && !exited) await killTree(pid);
      throw e;
    }
  }

  async function isAlive(cwd: string, server: ServerHandle): Promise<boolean> {
    const identity = await identify(server.pid);
    if (!identity || identity.startedAt !== server.startedAt) return false;
    return identity.cwd === (await realpath(cwd).catch(() => null));
  }

  return {
    isAlive,

    async start(cwd, { reserved, signal, onOutput }) {
      const skip = new Set(reserved);
      for (;;) {
        signal?.throwIfAborted();
        const port = await allocate(skip);
        try {
          return await launch(cwd, port, signal, onOutput);
        } catch (e) {
          if (!(e instanceof PortInUse)) throw e;
          skip.add(port);
        } finally {
          ports.claimed.delete(port);
        }
      }
    },

    async stop(cwd, server) {
      if (await isAlive(cwd, server)) await killTree(server.pid);
    },
  };
}
