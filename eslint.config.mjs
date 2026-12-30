import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Registry-sourced components are kept as shipped.
  { files: ["src/components/ui/**"], rules: { "@typescript-eslint/no-empty-object-type": "off" } },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    "workspaces/**",
    "templates/**",
    ".factory-data/**",
  ]),
]);

export default eslintConfig;
