// T-0962: the BFF runs from dist/, and tsc copies no JSON. These tests pin the build step that
// copies src/**/*.json into dist/ and guard the JSON files runtime code loads beside itself.
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
// The build script is plain ESM so it runs without a compile step.
import { copyJsonAssets, findJsonAssets } from "../scripts/copy-json-assets.mjs";

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
const PACKAGE_ROOT = path.resolve(SRC_DIR, "..");

const tempDirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "bff-assets-"));
  tempDirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** Every non-test .ts file under src. */
function sourceFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) files.push(...sourceFiles(full));
    else if (entry.endsWith(".ts") && !entry.endsWith(".test.ts")) files.push(full);
  }
  return files;
}

describe("BFF JSON build assets (T-0962)", () => {
  it("finds the JSON data files that runtime code loads", () => {
    const assets = findJsonAssets(SRC_DIR);
    expect(assets).toContain("domain/baseline-catalog.json");
    expect(assets).toContain("domain/secure-score/mapping-overrides.json");
  });

  it("skips test JSON and fixture folders", () => {
    const src = tempDir();
    mkdirSync(path.join(src, "domain"), { recursive: true });
    mkdirSync(path.join(src, "fixtures"), { recursive: true });
    writeFileSync(path.join(src, "domain", "data.json"), "{}");
    writeFileSync(path.join(src, "domain", "case.test.json"), "{}");
    writeFileSync(path.join(src, "fixtures", "sample.json"), "{}");

    expect(findJsonAssets(src)).toEqual(["domain/data.json"]);
  });

  it("copies each asset to the same relative path under the output folder", () => {
    const out = tempDir();
    const copied = copyJsonAssets(SRC_DIR, out);

    expect(copied.length).toBeGreaterThanOrEqual(2);
    for (const relative of copied) {
      expect(readFileSync(path.join(out, relative), "utf8")).toBe(readFileSync(path.join(SRC_DIR, relative), "utf8"));
    }
  });

  it("covers every JSON file runtime code loads relative to its own module", () => {
    // `new URL("./x.json", import.meta.url)` resolved inside src/ must be a copied asset; a path
    // that leaves src/ (the module registry under src/M365-Assess) is read in place and is fine.
    const assets = new Set(findJsonAssets(SRC_DIR));
    const pattern = /new URL\(\s*"(\.{1,2}\/[^"]+\.json)"\s*,\s*import\.meta\.url\s*\)/g;
    const missing: string[] = [];
    for (const file of sourceFiles(SRC_DIR)) {
      for (const match of readFileSync(file, "utf8").matchAll(pattern)) {
        const resolved = path.resolve(path.dirname(file), match[1]!);
        const relative = path.relative(SRC_DIR, resolved).split(path.sep).join("/");
        if (relative.startsWith("..")) continue;
        if (!assets.has(relative)) missing.push(`${path.relative(SRC_DIR, file)} -> ${relative}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it("runs the copy step as part of npm run build", () => {
    const pkg = JSON.parse(readFileSync(path.join(PACKAGE_ROOT, "package.json"), "utf8")) as { scripts: Record<string, string> };
    expect(pkg.scripts.build).toMatch(/tsc -p tsconfig\.json && node \.\/scripts\/copy-json-assets\.mjs/);
  });
});
