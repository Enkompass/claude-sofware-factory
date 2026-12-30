/** Path guard for the agents' file tools. Anything not positively proven inside the workspace is denied. */
import { lstatSync, readlinkSync } from "node:fs";
import path from "node:path";

/** Resolves like the kernel does: symlinks (dangling ones too) are followed before any ".." after them. */
function physicalPath(absolute: string): string {
  const parts = absolute.split(path.sep).filter(Boolean);
  let current: string = path.sep;
  let hops = 0;
  while (parts.length > 0) {
    const part = parts.shift()!;
    if (part === ".") continue;
    if (part === "..") {
      current = path.dirname(current);
      continue;
    }
    const next = path.join(current, part);
    let isLink = false;
    try {
      isLink = lstatSync(next).isSymbolicLink();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    if (!isLink) {
      current = next;
      continue;
    }
    if (++hops > 40) throw new Error("too many symlinks");
    const target = readlinkSync(next);
    if (path.isAbsolute(target)) current = path.sep;
    parts.unshift(...target.split(path.sep).filter(Boolean));
  }
  return current;
}

function contains(root: string, candidate: string): boolean {
  const rel = path.relative(root, candidate);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

/** True only if `target` (absolute, or relative to `root`) stays inside `root`. */
export function isInside(root: string, target: string): boolean {
  // Some tools trim or expand their arguments, so refuse anything that would change under that.
  if (!target || target !== target.trim() || target.startsWith("~") || target.includes("\0")) return false;
  try {
    const realRoot = physicalPath(path.resolve(root));
    // Both readings must be inside: the raw path, and the lexically normalised one.
    const raw = path.isAbsolute(target) ? target : `${path.resolve(root)}${path.sep}${target}`;
    return contains(realRoot, physicalPath(raw)) && contains(realRoot, physicalPath(path.resolve(root, target)));
  } catch {
    return false;
  }
}

function isSafeGlob(root: string, base: string, pattern: string): boolean {
  if (pattern !== pattern.trim() || pattern.startsWith("~") || /[\\\0]/.test(pattern)) return false;
  if (/(^|[/{,(|])\.\.($|[/},)|])/.test(pattern)) return false; // ".." segments, also inside braces
  if (/[{,(|]\s*[/~]/.test(pattern)) return false; // absolute alternative inside braces
  const segments = pattern.split("/");
  const wildcard = segments.findIndex((s) => /[*?[{(]/.test(s));
  let prefix = segments.slice(0, wildcard === -1 ? segments.length : wildcard).join("/");
  if (!prefix && pattern.startsWith("/")) prefix = "/";
  if (!prefix) return true;
  return isInside(root, path.isAbsolute(prefix) ? prefix : `${base}/${prefix}`);
}

const PATH_ARG: Record<string, string> = {
  Read: "file_path",
  Write: "file_path",
  Edit: "file_path",
  NotebookEdit: "notebook_path",
};

/** Returns why a tool call must be denied, or null to let the normal permission flow continue. */
export function denyReason(root: string, allowedTools: string[], tool: string, input: unknown): string | null {
  if (!allowedTools.includes(tool)) return `${tool} is not available in this stage`;
  if (typeof input !== "object" || input === null) return "Malformed tool input";
  const args = input as Record<string, unknown>;
  const outside = "Path is outside the workspace";

  if (tool === "Bash") {
    return args.dangerouslyDisableSandbox ? "Commands must run in the sandbox" : null;
  }
  if (Object.hasOwn(PATH_ARG, tool)) {
    const value = args[PATH_ARG[tool]];
    return typeof value === "string" && isInside(root, value) ? null : outside;
  }
  if (tool === "Glob" || tool === "Grep") {
    const dir = args.path;
    if (dir !== undefined && dir !== "" && (typeof dir !== "string" || !isInside(root, dir))) return outside;
    const base = typeof dir === "string" && dir ? path.resolve(root, dir) : path.resolve(root);
    // Grep's `pattern` is a content regex, not a path; its file filter is `glob`.
    const glob = tool === "Glob" ? args.pattern : args.glob;
    if (glob === undefined && tool === "Grep") return null;
    return typeof glob === "string" && isSafeGlob(root, base, glob) ? null : outside;
  }
  return `Unknown tool: ${tool}`;
}
