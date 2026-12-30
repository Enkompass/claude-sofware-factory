/** One sandbox policy for both the orchestrator's commands and the agents' Bash. Values proven by the spike. */
import os from "node:os";
import path from "node:path";

/** Per project, so one generated app cannot tamper with another's cached packages. */
const npmCacheDir = (rootDir: string, workspaceDir: string) =>
  path.join(rootDir, ".factory-data", "npm-cache", path.basename(workspaceDir));

export function sandboxPolicy(rootDir: string, workspaceDir: string) {
  const home = os.homedir();
  const npmCache = npmCacheDir(rootDir, workspaceDir);
  return {
    npmCache,
    network: {
      allowedDomains: ["registry.npmjs.org"],
      deniedDomains: [] as string[],
      /** Needed to serve the app. It also permits connecting to localhost, hence the API auth token. */
      allowLocalBinding: true,
      /** Without this Turbopack's file watcher panics on macOS. */
      allowMachLookup: ["com.apple.FSEvents"],
    },
    filesystem: {
      denyRead: [
        path.join(home, ".ssh"),
        path.join(home, ".aws"),
        path.join(home, ".config", "gh"),
        path.join(home, ".gnupg"),
        path.join(home, ".netrc"),
        path.join(home, ".npmrc"),
        path.join(home, ".claude", "projects"),
        path.join(home, ".claude", "history.jsonl"),
        // Browser profiles hold cookies, including the factory's sign-in cookie.
        path.join(home, "Library", "Application Support"),
        path.join(home, "Library", "Cookies"),
        path.join(home, "Library", "Containers"),
        path.join(home, "Library", "Safari"),
        path.join(rootDir, ".env.local"),
        path.join(rootDir, ".factory-data", "token"),
      ],
      allowWrite: [workspaceDir, npmCache, os.tmpdir(), "/tmp/claude"],
      denyWrite: [] as string[],
    },
  };
}

/** Environment for child processes: an allowlist, never the parent's secrets. */
export function childEnv(rootDir: string, workspaceDir: string): Record<string, string> {
  const env: Record<string, string> = {
    npm_config_cache: npmCacheDir(rootDir, workspaceDir),
    // ~/.npmrc is unreadable in the sandbox and may hold tokens.
    npm_config_userconfig: "/dev/null",
    NEXT_TELEMETRY_DISABLED: "1",
  };
  for (const key of ["PATH", "HOME", "USER", "LOGNAME", "SHELL", "LANG", "TMPDIR", "CLAUDE_CONFIG_DIR"]) {
    const value = process.env[key];
    if (value) env[key] = value;
  }
  return env;
}
