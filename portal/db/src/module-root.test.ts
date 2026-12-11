import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  M365_ASSESS_MODULE_ROOT_ENV,
  resolveM365AssessModulePath,
  resolveM365AssessModuleRoot,
} from "./module-root.js";

describe("resolveM365AssessModuleRoot (private portal split support)", () => {
  it("resolves monorepo src/M365-Assess by default when no override or vendor checkout exists", () => {
    const root = resolveM365AssessModuleRoot({ env: {} });
    expect(root.endsWith(path.join("src", "M365-Assess"))).toBe(true);
    expect(resolveM365AssessModulePath("controls", "registry.json")).toBe(
      path.join(root, "controls", "registry.json"),
    );
  });

  it("prefers M365_ASSESS_MODULE_ROOT env override (direct module dir or parent repo dir)", () => {
    const tmp = mkdtempSync(path.join(tmpdir(), "m365-modroot-"));
    try {
      const nested = path.join(tmp, "src", "M365-Assess");
      mkdirSync(path.join(nested, "controls"), { recursive: true });
      writeFileSync(path.join(nested, "controls", "registry.json"), "{}", "utf8");

      // Pointing at parent checkout resolves cleanly to src/M365-Assess
      expect(
        resolveM365AssessModuleRoot({ env: { [M365_ASSESS_MODULE_ROOT_ENV]: tmp } }),
      ).toBe(nested);

      // Pointing directly at the module directory returns it directly
      expect(
        resolveM365AssessModuleRoot({ env: { [M365_ASSESS_MODULE_ROOT_ENV]: nested } }),
      ).toBe(nested);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("discovers vendored or git-submodule checkout under portalRoot/vendor/M365-Assess", () => {
    const tmpPortal = mkdtempSync(path.join(tmpdir(), "m365-split-portal-"));
    try {
      const vendored = path.join(tmpPortal, "vendor", "M365-Assess");
      mkdirSync(path.join(vendored, "controls"), { recursive: true });
      writeFileSync(path.join(vendored, "controls", "registry.json"), "{}", "utf8");

      expect(resolveM365AssessModuleRoot({ env: {}, portalRoot: tmpPortal })).toBe(vendored);

      // Git submodule layout (vendor/M365-Assess/src/M365-Assess) takes precedence over flat vendor dir
      const subMod = path.join(vendored, "src", "M365-Assess");
      mkdirSync(path.join(subMod, "controls"), { recursive: true });
      writeFileSync(path.join(subMod, "controls", "registry.json"), "{}", "utf8");

      expect(resolveM365AssessModuleRoot({ env: {}, portalRoot: tmpPortal })).toBe(subMod);
    } finally {
      rmSync(tmpPortal, { recursive: true, force: true });
    }
  });
});
