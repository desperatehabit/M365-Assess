#!/usr/bin/env node
/**
 * Private Portal Repository Split Preparation & Staging Tool (MASTER_PLAN Phase 11).
 *
 * Implements the 2026-12-11 decision to split `portal/` into a private repository before
 * production MSP use while keeping the core PowerShell `M365-Assess` module public (MIT).
 *
 * Usage:
 *   node portal/scripts/prepare-private-split.mjs --audit
 *   node portal/scripts/prepare-private-split.mjs --stage <targetDir> [--with-vendor]
 */
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const PORTAL_ROOT = path.resolve(SCRIPT_DIR, "..");
const REPO_ROOT = path.resolve(PORTAL_ROOT, "..");
const UPSTREAM_MODULE_SRC = path.join(REPO_ROOT, "src", "M365-Assess");

const SKIP_DIRS = new Set(["node_modules", "dist", ".next", "coverage", ".git", ".turbo", ".cache", "data", "tmp", ".dev-data"]);
const SKIP_EXTENSIONS = new Set([".db", ".db-wal", ".db-shm", ".log"]);

function shouldSkipFile(name) {
  if (name === ".env" || name.startsWith(".env.")) return true;
  const ext = path.extname(name).toLowerCase();
  return SKIP_EXTENSIONS.has(ext);
}

const ALLOWED_CROSS_REPO_FILES = new Set([
  "db/src/module-root.ts",
  "db/src/module-root.test.ts",
  "workers/M365Portal.Workers/Resolve-ModuleRoot.ps1",
  "web/src/app/layout.tsx",
  "scripts/prepare-private-split.mjs",
]);

function walkFiles(dir, relBase = "") {
  const results = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      results.push(...walkFiles(full, rel));
    } else if (entry.isFile()) {
      if (shouldSkipFile(entry.name)) continue;
      results.push({ full, rel });
    }
  }
  return results;
}

export function auditPortalSplitBoundaries(portalRoot = PORTAL_ROOT) {
  const files = walkFiles(portalRoot);
  const resolved = [];
  const workerRelativeRefs = [];
  const cssImports = [];
  const unexpectedCodeLeaks = [];

  const textExts = new Set([".ts", ".tsx", ".js", ".mjs", ".cjs", ".ps1", ".psm1"]);
  const refPattern = /src[\\/]M365-Assess/;

  for (const file of files) {
    const ext = path.extname(file.rel).toLowerCase();
    if (!textExts.has(ext)) continue;
    const isTest = file.rel.endsWith(".test.ts") || file.rel.endsWith(".test.tsx") || file.rel.endsWith(".Tests.ps1");
    const content = readFileSync(file.full, "utf8");
    const lines = content.split(/\r?\n/);

    for (let idx = 0; idx < lines.length; idx++) {
      const line = lines[idx];
      if (!refPattern.test(line)) continue;
      const trimmed = line.trim();
      // Ignore pure comments
      if (trimmed.startsWith("//") || trimmed.startsWith("#") || trimmed.startsWith("*") || trimmed.startsWith("/*")) continue;

      const hit = { file: file.rel, line: idx + 1, snippet: trimmed.slice(0, 140) };
      if (file.rel === "web/src/app/layout.tsx") {
        cssImports.push(hit);
      } else if (ALLOWED_CROSS_REPO_FILES.has(file.rel)) {
        resolved.push(hit);
      } else if (file.rel.startsWith("workers/")) {
        workerRelativeRefs.push(hit);
      } else if (!isTest) {
        unexpectedCodeLeaks.push(hit);
      }
    }
  }

  return {
    portalRoot,
    totalScannedFiles: files.length,
    resolved,
    cssImports,
    workerRelativeRefs,
    unexpectedCodeLeaks,
    readyForSplit: unexpectedCodeLeaks.length === 0,
  };
}

function generatePrivateCiWorkflow() {
  return `name: Portal CI (Private)

on:
  push:
    branches: [main]
  pull_request:
    branches: [main]

jobs:
  portal:
    runs-on: ubuntu-latest
    steps:
      - name: Checkout private portal repository (with M365-Assess submodule)
        uses: actions/checkout@v4
        with:
          submodules: recursive

      - name: Setup Node.js
        uses: actions/setup-node@v4
        with:
          node-version: "22"
          cache: npm

      - name: Install dependencies
        run: npm ci

      - name: Build workspaces
        run: |
          npm run build --workspace @m365-assess/contracts
          npm run build --workspace @m365-assess/db
          npm run build --workspace @m365-assess/bff

      - name: Typecheck
        run: npm run typecheck

      - name: Run tests
        run: |
          npm test --workspace @m365-assess/contracts
          npm test --workspace @m365-assess/db
          npm test --workspace @m365-assess/bff
          npm test --workspace @m365-assess/web
`;
}

function generatePrivateGitignore() {
  return `node_modules/
dist/
.next/
coverage/
.dev-data/
*.db
*.db-wal
*.db-shm
.env
.env.local
.env.*.local
*.log
`;
}

function generatePrivateReadme() {
  return `# M365-Assess Portal (Private MSP Edition)

This private repository hosts the multi-tenant M365-Assess MSP compliance and operations portal.
The open-source PowerShell assessment engine lives publicly at \`desperatehabit/M365-Assess\` (MIT)
and is consumed read-only via \`vendor/M365-Assess\` (git submodule) or \`M365_ASSESS_MODULE_ROOT\`.

## Quick Start

\`\`\`bash
# 1. Initialize the public M365-Assess submodule (if cloned without --recurse-submodules)
git submodule update --init --recursive

# 2. Install and build all portal workspaces
npm ci
npm run build --workspace @m365-assess/contracts
npm run build --workspace @m365-assess/db
npm run build --workspace @m365-assess/bff
npm run typecheck
\`\`\`

## Updating the Upstream M365-Assess Module

\`\`\`bash
git -C vendor/M365-Assess fetch origin main
git -C vendor/M365-Assess checkout <release-tag-or-sha>
cp vendor/M365-Assess/src/M365-Assess/assets/report-themes.css web/src/styles/upstream/
cp vendor/M365-Assess/src/M365-Assess/assets/report-shell.css web/src/styles/upstream/
git add vendor/M365-Assess web/src/styles/upstream
git commit -m "chore(upstream): bump M365-Assess module"
\`\`\`

See \`docs/portal/PRODUCTION-READINESS-RUNBOOK.md\` and \`docs/portal/PRIVATE-REPO-SPLIT-GUIDE.md\`
for hosting, backup/DR, and client onboarding procedures.
`;
}

export function stagePrivatePortalRepo(targetDir, options = {}) {
  const outRoot = path.resolve(targetDir);
  mkdirSync(outRoot, { recursive: true });

  // 1. Copy portal workspace files (excluding build outputs, node_modules, local DBs)
  const files = walkFiles(PORTAL_ROOT);
  let copiedCount = 0;
  for (const f of files) {
    const dest = path.join(outRoot, f.rel);
    mkdirSync(path.dirname(dest), { recursive: true });
    cpSync(f.full, dest);
    copiedCount++;
  }

  // 2. Copy portal runbooks from docs/portal/**
  const docsPortalSrc = path.join(REPO_ROOT, "docs", "portal");
  if (existsSync(docsPortalSrc)) {
    const docsDest = path.join(outRoot, "docs", "portal");
    mkdirSync(docsDest, { recursive: true });
    cpSync(docsPortalSrc, docsDest, { recursive: true });
  }

  // 3. Sync upstream CSS theme files locally and rewrite web/src/app/layout.tsx imports
  const upstreamCssDir = path.join(outRoot, "web", "src", "styles", "upstream");
  mkdirSync(upstreamCssDir, { recursive: true });
  for (const cssFile of ["report-themes.css", "report-shell.css"]) {
    const srcCss = path.join(UPSTREAM_MODULE_SRC, "assets", cssFile);
    if (existsSync(srcCss)) {
      cpSync(srcCss, path.join(upstreamCssDir, cssFile));
    }
  }
  const stagedLayoutPath = path.join(outRoot, "web", "src", "app", "layout.tsx");
  if (existsSync(stagedLayoutPath)) {
    const layoutContent = readFileSync(stagedLayoutPath, "utf8")
      .replace(/["']\.\.\/\.\.\/\.\.\/\.\.\/src\/M365-Assess\/assets\/report-themes\.css["']/g, '"../styles/upstream/report-themes.css"')
      .replace(/["']\.\.\/\.\.\/\.\.\/\.\.\/src\/M365-Assess\/assets\/report-shell\.css["']/g, '"../styles/upstream/report-shell.css"');
    writeFileSync(stagedLayoutPath, layoutContent, "utf8");
  }

  // 4. Optionally vendor src/M365-Assess into vendor/M365-Assess for standalone builds/tests
  let vendoredModule = false;
  if (options.withVendor && existsSync(UPSTREAM_MODULE_SRC)) {
    const vendorDest = path.join(outRoot, "vendor", "M365-Assess");
    mkdirSync(vendorDest, { recursive: true });
    cpSync(UPSTREAM_MODULE_SRC, vendorDest, { recursive: true });
    vendoredModule = true;
  }

  // 5. Generate standalone CI workflow, .gitignore, and README.md
  const workflowDir = path.join(outRoot, ".github", "workflows");
  mkdirSync(workflowDir, { recursive: true });
  writeFileSync(path.join(workflowDir, "portal-ci.yml"), generatePrivateCiWorkflow(), "utf8");
  writeFileSync(path.join(outRoot, ".gitignore"), generatePrivateGitignore(), "utf8");
  writeFileSync(path.join(outRoot, "README.md"), generatePrivateReadme(), "utf8");

  return {
    outputDir: outRoot,
    copiedPortalFiles: copiedCount,
    vendoredModule,
    syncedCssFiles: ["report-themes.css", "report-shell.css"],
  };
}

function main() {
  const args = process.argv.slice(2);
  const stageIdx = args.indexOf("--stage");
  const withVendor = args.includes("--with-vendor");

  if (stageIdx !== -1) {
    const targetDir = args[stageIdx + 1];
    if (!targetDir) {
      console.error("Usage: node portal/scripts/prepare-private-split.mjs --stage <targetDir> [--with-vendor]");
      process.exit(1);
    }
    const audit = auditPortalSplitBoundaries();
    if (!audit.readyForSplit) {
      console.error("Refusing to stage: unexpected cross-repo code leaks detected:", audit.unexpectedCodeLeaks);
      process.exit(2);
    }
    const staged = stagePrivatePortalRepo(targetDir, { withVendor });
    console.log(JSON.stringify({ status: "staged", ...staged }, null, 2));
    return;
  }

  const audit = auditPortalSplitBoundaries();
  console.log(JSON.stringify(audit, null, 2));
  if (!audit.readyForSplit) {
    process.exit(2);
  }
}

const isEntrypoint =
  process.argv[1] && statSync(process.argv[1], { throwIfNoEntry: false }) &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isEntrypoint) {
  main();
}
