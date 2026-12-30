/** Local sign-in token and request checks. Used by src/proxy.ts and again by every route handler. */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

export const COOKIE = "factory_token";

export const factoryPort = () => process.env.PORT || "3000";

/** Reads .factory-data/token, creating it (mode 0600) on first use. */
export function loadToken(rootDir: string): string {
  const dir = path.join(rootDir, ".factory-data");
  const file = path.join(dir, "token");
  mkdirSync(dir, { recursive: true });
  try {
    writeFileSync(file, randomBytes(32).toString("hex"), { mode: 0o600, flag: "wx" });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
  chmodSync(file, 0o600);
  const token = readFileSync(file, "utf8").trim();
  if (token.length < 32) throw new Error(`${file} is invalid; delete it and restart`);
  return token;
}

const shared = globalThis as { factoryToken?: string };

/** The token, printing the sign-in link the first time this process needs it. */
export function sessionToken(rootDir = process.cwd()): string {
  if (!shared.factoryToken) {
    shared.factoryToken = loadToken(rootDir);
    // Not console.log: Next copies console output into .next/dev/logs, which sandboxed code can read.
    process.stdout.write(`\n  Sign in: http://127.0.0.1:${factoryPort()}/api/auth?token=${shared.factoryToken}\n\n`);
  }
  return shared.factoryToken;
}

/** Constant time: both sides are hashed to the same length first. */
export function sameToken(given: string | undefined | null, token: string): boolean {
  if (!given) return false;
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(given), digest(token));
}

export function cookieValue(header: string | null, name: string): string | undefined {
  for (const part of header?.split(";") ?? []) {
    const [key, ...value] = part.trim().split("=");
    if (key === name) return value.join("=");
  }
}

export interface RequestInfo {
  method: string;
  pathname: string;
  search: string;
  headers: Headers;
}

export type Verdict =
  | { kind: "allow" }
  | { kind: "redirect"; location: string }
  | { kind: "deny"; status: 401 | 403; error: string };

export function checkRequest(req: RequestInfo, token: string, port = factoryPort()): Verdict {
  const host = req.headers.get("host");
  const origin = `http://127.0.0.1:${port}`;
  const isApi = req.pathname === "/api" || req.pathname.startsWith("/api/");
  const isRead = req.method === "GET" || req.method === "HEAD";

  if (host !== `127.0.0.1:${port}`) {
    if (host === `localhost:${port}` && isRead && !isApi) {
      return { kind: "redirect", location: `${origin}${req.pathname}${req.search}` };
    }
    return { kind: "deny", status: 403, error: "Forbidden host" };
  }
  if (!isRead && req.method !== "OPTIONS" && req.headers.get("origin") !== origin) {
    return { kind: "deny", status: 403, error: "Forbidden origin" };
  }
  if (isApi && req.pathname !== "/api/auth" && !sameToken(cookieValue(req.headers.get("cookie"), COOKIE), token)) {
    return { kind: "deny", status: 401, error: "Sign in with the link printed in the factory terminal" };
  }
  return { kind: "allow" };
}
