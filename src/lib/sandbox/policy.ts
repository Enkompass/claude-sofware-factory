/** One sandbox policy for both the orchestrator's commands and the agents' Bash. Values proven by the spike. */
import os from "node:os";
import path from "node:path";

export function sandboxPolicy(rootDir: string, workspaceDir: string) {
  const home = os.homedir();
  const npmCache = path.join(rootDir, ".factory-data", "npm-cache");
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
        path.join(rootDir, ".env.local"),
        path.join(rootDir, ".factory-data", "token"),
      ],
      allowWrite: [workspaceDir, npmCache, os.tmpdir(), "/tmp/claude"],
      denyWrite: [] as string[],
    },
  };
}

/** Environment for child processes: an allowlist, never the parent's secrets. */
export function childEnv(rootDir: string): Record<string, string> {
  const env: Record<string, string> = {
    npm_config_cache: path.join(rootDir, ".factory-data", "npm-cache"),
    NEXT_TELEMETRY_DISABLED: "1",
  };
  for (const key of ["PATH", "HOME", "USER", "LOGNAME", "SHELL", "LANG", "TMPDIR", "CLAUDE_CONFIG_DIR"]) {
    const value = process.env[key];
    if (value) env[key] = value;
  }
  return env;
}
