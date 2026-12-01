// Copies the JSON data files under src/ into dist/ at the same relative paths (T-0962).
//
// tsc compiles TypeScript only, but runtime code loads JSON beside itself through
// `new URL("./x.json", import.meta.url)` (the baseline catalog, the Secure Score mapping
// overrides). The BFF runs from dist/, so without this step those files are missing there.
// Test files and fixtures are not copied.
//
// Usage: node ./scripts/copy-json-assets.mjs [srcDir] [outDir]   (defaults: src, dist)
import { copyFileSync, mkdirSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SKIPPED_DIRECTORIES = new Set(["node_modules", "__fixtures__", "fixtures"]);

/** Returns every non-test .json path under `dir`, relative to it. */
export function findJsonAssets(dir, prefix = "") {
  const found = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (!SKIPPED_DIRECTORIES.has(entry.name)) found.push(...findJsonAssets(path.join(dir, entry.name), relative));
    } else if (entry.isFile() && entry.name.endsWith(".json") && !/\.test\.json$/.test(entry.name)) {
      found.push(relative);
    }
  }
  return found.sort();
}

/** Copies the JSON assets from `srcDir` into `outDir`; returns the relative paths copied. */
export function copyJsonAssets(srcDir, outDir) {
  const assets = findJsonAssets(srcDir);
  for (const relative of assets) {
    const target = path.join(outDir, relative);
    mkdirSync(path.dirname(target), { recursive: true });
    copyFileSync(path.join(srcDir, relative), target);
  }
  return assets;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const srcDir = path.resolve(process.argv[2] ?? path.join(packageRoot, "src"));
  const outDir = path.resolve(process.argv[3] ?? path.join(packageRoot, "dist"));
  const copied = copyJsonAssets(srcDir, outDir);
  console.log(`copy-json-assets: copied ${copied.length} JSON file(s) to ${path.relative(packageRoot, outDir) || "."}`);
}
