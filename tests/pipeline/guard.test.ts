import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { denyReason, isInside } from "@/lib/agents/guard";
import { buildOptions, pathGuardHook } from "@/lib/agents/sdk-runner";

let base: string;
let ws: string;
let outside: string;
const ALL = ["Read", "Write", "Edit", "Glob", "Grep", "NotebookEdit", "Bash"];
const denied = (tool: string, input: unknown) => denyReason(ws, ALL, tool, input) !== null;

beforeAll(() => {
  base = realpathSync(mkdtempSync(path.join(os.tmpdir(), "guard-")));
  ws = path.join(base, "ws");
  outside = path.join(base, "outside");
  mkdirSync(path.join(ws, "src", "app", "[slug]"), { recursive: true });
  mkdirSync(path.join(outside, "deep"), { recursive: true });
  mkdirSync(`${ws}-sibling`);
  writeFileSync(path.join(ws, "src", "a.ts"), "");
  writeFileSync(path.join(outside, "secret"), "s");
  symlinkSync(outside, path.join(ws, "out-dir"));
  symlinkSync(path.join(outside, "secret"), path.join(ws, "out-file"));
  symlinkSync(path.join(outside, "not-yet"), path.join(ws, "dangling"));
  symlinkSync("../../outside", path.join(ws, "src", "rel-out"));
  symlinkSync(path.join(outside, "deep"), path.join(ws, "deep-link"));
  symlinkSync("dangling", path.join(ws, "chain"));
  symlinkSync("src", path.join(ws, "in-link"));
  symlinkSync("loop", path.join(ws, "loop"));
  symlinkSync(ws, path.join(base, "ws-alias"));
});
afterAll(() => rmSync(base, { recursive: true, force: true }));

describe("isInside", () => {
  it.each(["src/a.ts", "new/file.ts", ".", "src/../src/a.ts", "in-link/a.ts", "src/app/[slug]/page.tsx", "..foo"])(
    "allows %s",
    (p) => expect(isInside(ws, p)).toBe(true),
  );

  it.each([
    "..",
    "../outside/secret",
    "src/../../outside/secret",
    "nope/../../outside",
    "/etc/passwd",
    "out-dir/secret",
    "out-dir/new-file",
    "out-file",
    "dangling",
    "chain",
    "src/rel-out/secret",
    "deep-link/../secret", // the kernel follows the link first, then goes up
    "in-link/../../outside",
    "loop",
    "src/a.ts/child",
    "~/.ssh/id_rsa",
    " /etc/passwd",
    "a\0b",
    "",
  ])("denies %s", (p) => expect(isInside(ws, p)).toBe(false));

  it("compares whole path segments and accepts an aliased root", () => {
    expect(isInside(ws, `${ws}-sibling/x`)).toBe(false);
    expect(isInside(ws, path.join(ws, "src", "a.ts"))).toBe(true);
    expect(isInside(path.join(base, "ws-alias"), "src/a.ts")).toBe(true);
  });
});

describe("denyReason", () => {
  it.each(["Read", "Write", "Edit"])("guards %s", (tool) => {
    expect(denied(tool, { file_path: path.join(ws, "src/a.ts") })).toBe(false);
    expect(denied(tool, { file_path: path.join(outside, "secret") })).toBe(true);
    expect(denied(tool, { file_path: "out-dir/secret" })).toBe(true);
    expect(denied(tool, {})).toBe(true);
    expect(denied(tool, { file_path: 3 })).toBe(true);
  });

  it("guards NotebookEdit", () => {
    expect(denied("NotebookEdit", { notebook_path: "n.ipynb" })).toBe(false);
    expect(denied("NotebookEdit", { notebook_path: "../n.ipynb" })).toBe(true);
    expect(denied("NotebookEdit", { file_path: "n.ipynb" })).toBe(true);
  });

  it("allows ordinary globs", () => {
    for (const pattern of ["**/*.ts", "src/**/*.{ts,tsx}", "{src/a,src/b}/*", "src/app/[slug]/*"]) {
      expect(denied("Glob", { pattern }), pattern).toBe(false);
    }
    expect(denied("Glob", { pattern: `${ws}/src/*` })).toBe(false);
    expect(denied("Glob", { pattern: "*", path: "src" })).toBe(false);
  });

  it("denies escaping globs", () => {
    for (const pattern of [
      "../*",
      "src/../../*",
      "{..,src}/*",
      "src/{a,..}/b",
      "{/etc,src}/*",
      "{src,/etc}/*",
      "/etc/*",
      "/*",
      `${outside}/*`,
      "~/*",
      "out-dir/*",
      "deep-link/**",
      "\\.\\./x",
    ]) {
      expect(denied("Glob", { pattern }), pattern).toBe(true);
    }
    expect(denied("Glob", { pattern: "*", path: outside })).toBe(true);
    expect(denied("Glob", { pattern: "*", path: "out-dir" })).toBe(true);
    expect(denied("Glob", {})).toBe(true);
  });

  it("guards Grep path and glob but not its regex", () => {
    expect(denied("Grep", { pattern: "../\\.\\./etc" })).toBe(false);
    expect(denied("Grep", { pattern: "x", path: "src", glob: "*.ts" })).toBe(false);
    expect(denied("Grep", { pattern: "x", path: "/etc" })).toBe(true);
    expect(denied("Grep", { pattern: "x", path: "src/rel-out" })).toBe(true);
    expect(denied("Grep", { pattern: "x", glob: "../*" })).toBe(true);
    expect(denied("Grep", { pattern: "x", path: ["/etc"] })).toBe(true);
  });

  it("denies unknown and unlisted tools and unsandboxed Bash", () => {
    expect(denied("WebFetch", { url: "http://x" })).toBe(true);
    expect(denyReason(ws, ["Task"], "Task", {})).not.toBeNull();
    expect(denyReason(ws, ["Write"], "Bash", { command: "ls" })).not.toBeNull();
    expect(denied("Bash", { command: "ls" })).toBe(false);
    expect(denied("Bash", { command: "ls", dangerouslyDisableSandbox: true })).toBe(true);
    expect(denied("Read", null)).toBe(true);
  });
});

describe("SDK options", () => {
  const request = () => ({
    stage: "builder" as const,
    cwd: ws,
    prompt: "p",
    model: "sonnet",
    tools: ["Read"],
    maxTurns: 3,
    maxBudgetUsd: 1,
    signal: new AbortController().signal,
    onEvent: () => {},
  });

  it("turns a guard verdict into a PreToolUse denial", async () => {
    const hook = pathGuardHook(ws, ["Read"]);
    const call = (file_path: string) =>
      hook(
        { hook_event_name: "PreToolUse", tool_name: "Read", tool_input: { file_path } } as never,
        "id",
        { signal: new AbortController().signal },
      );
    expect(await call("src/a.ts")).toEqual({});
    expect(await call("out-file")).toMatchObject({ hookSpecificOutput: { permissionDecision: "deny" } });
  });

  it("is isolated, sandboxed and hooked", () => {
    const options = buildOptions("/root/factory", "/bin/claude", request(), new AbortController());
    expect(options).toMatchObject({
      settingSources: [],
      strictMcpConfig: true,
      permissionMode: "dontAsk",
      settingsDelivery: "initialize",
      tools: ["Read"],
      allowedTools: ["Read"],
      sandbox: { enabled: true, failIfUnavailable: true, allowUnsandboxedCommands: false },
    });
    expect(options.hooks?.PreToolUse).toHaveLength(1);
  });

  it("does not pull a CLAUDE.md that links out of the workspace into the prompt", () => {
    symlinkSync(path.join(outside, "secret"), path.join(ws, "CLAUDE.md"));
    const options = buildOptions("/root/factory", "/bin/claude", request(), new AbortController());
    expect(options.systemPrompt).not.toHaveProperty("append");
    rmSync(path.join(ws, "CLAUDE.md"));
  });
});
