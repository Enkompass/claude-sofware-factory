import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import path from "node:path";

/** Not under os.tmpdir(): the sandbox policy allows writes there, which would hide escapes. */
export function tempRoot(): { root: string; cleanup: () => void } {
  const base = path.resolve(__dirname, "../../.factory-data");
  mkdirSync(base, { recursive: true });
  const root = mkdtempSync(path.join(base, "test-"));
  return { root, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

export const init = {
  prompt: "Build a CRM for dentists!",
  stack: { dataStore: "sqlite" as const, charts: false, darkMode: true },
  builderModel: "sonnet" as const,
};
