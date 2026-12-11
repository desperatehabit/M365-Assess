// Centralized M365-Assess PowerShell module root resolver (MASTER_PLAN Phase 11 — Private Portal Split).
//
// Enables the portal (`portal/`) to run seamlessly either inside the public M365-Assess monorepo
// OR extracted into a private standalone repository with the public module pinned at `vendor/M365-Assess`
// or pointed to via `M365_ASSESS_MODULE_ROOT`.
//
// Resolution priority:
//   1. `env.M365_ASSESS_MODULE_ROOT` (accepts either the module directory containing `controls/registry.json`
//      or a parent checkout directory containing `src/M365-Assess/controls/registry.json`).
//   2. `<portalRoot>/vendor/M365-Assess/src/M365-Assess` (git submodule of the public repo in a split private repo).
//   3. `<portalRoot>/vendor/M365-Assess` (vendored module release directory in a split private repo).
//   4. `<portalRoot>/../src/M365-Assess` (default monorepo layout).
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const M365_ASSESS_MODULE_ROOT_ENV = "M365_ASSESS_MODULE_ROOT";

const DEFAULT_PORTAL_ROOT = path.resolve(fileURLToPath(new URL("../..", import.meta.url)));

function normalizeCandidate(candidate: string): string {
  const resolved = path.resolve(candidate);
  const nested = path.join(resolved, "src", "M365-Assess");
  if (existsSync(path.join(nested, "controls", "registry.json"))) {
    return nested;
  }
  return resolved;
}

export interface ResolveModuleRootOptions {
  readonly env?: NodeJS.ProcessEnv;
  readonly portalRoot?: string;
}

/** Resolves the filesystem path to the M365-Assess module root directory (containing `controls/`, `Remediate/`, `assets/`). */
export function resolveM365AssessModuleRoot(options: ResolveModuleRootOptions = {}): string {
  const env = options.env ?? process.env;
  const portalRoot = path.resolve(options.portalRoot ?? DEFAULT_PORTAL_ROOT);

  const override = env[M365_ASSESS_MODULE_ROOT_ENV]?.trim();
  if (override) {
    return normalizeCandidate(override);
  }

  const submoduleModuleDir = path.join(portalRoot, "vendor", "M365-Assess", "src", "M365-Assess");
  if (existsSync(path.join(submoduleModuleDir, "controls", "registry.json"))) {
    return submoduleModuleDir;
  }

  const vendoredModuleDir = path.join(portalRoot, "vendor", "M365-Assess");
  if (existsSync(path.join(vendoredModuleDir, "controls", "registry.json"))) {
    return vendoredModuleDir;
  }

  return path.resolve(portalRoot, "..", "src", "M365-Assess");
}

/** Joins path segments relative to the resolved M365-Assess module root. */
export function resolveM365AssessModulePath(...segments: string[]): string {
  return path.join(resolveM365AssessModuleRoot(), ...segments);
}
