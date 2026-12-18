// MOCK-12 / UI-CMP-17 (T-0998): the Client Hub saves per-framework tenant scopes under these
// IDs and the BFF resolves them by exact match, so every ID must exist in the catalog.
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { CLIENT_SCOPE_FRAMEWORKS } from "./complianceFrameworks";

const catalogDir = join(
  dirname(fileURLToPath(import.meta.url)),
  "..", "..", "..", "..", "src", "M365-Assess", "controls", "frameworks",
);

function catalogFrameworkIds(): Set<string> {
  return new Set(
    readdirSync(catalogDir)
      .filter((name) => name.endsWith(".json"))
      .map((name) => (JSON.parse(readFileSync(join(catalogDir, name), "utf8")) as { frameworkId: string }).frameworkId),
  );
}

describe("Client Hub framework-scope IDs", () => {
  it("uses only real catalog framework IDs, including CIS M365 and CMMC", () => {
    const catalog = catalogFrameworkIds();
    const ids = CLIENT_SCOPE_FRAMEWORKS.map((f) => f.id);
    expect(ids.filter((id) => !catalog.has(id))).toEqual([]);
    expect(ids).toContain("cis-m365-v6");
    expect(ids).toContain("cmmc");
    expect(ids).not.toContain("cis-m365");
    expect(new Set(ids).size).toBe(ids.length);
  });
});
