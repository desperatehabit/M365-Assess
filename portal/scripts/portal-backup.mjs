#!/usr/bin/env node
// Standalone offline/scheduled Disaster Recovery CLI for M365-Assess Portal (Phase 11).
//
// Usage:
//   node portal/scripts/portal-backup.mjs backup  --db <portal.db> --artifacts <dir> [--out <dir>]
//   node portal/scripts/portal-backup.mjs verify  --archive <snapshot.zip>
//   node portal/scripts/portal-backup.mjs restore --archive <snapshot.zip> --db <portal.db> --artifacts <dir> [--apply]
//
// By default `restore` runs in --dry-run mode and prints the verification report without touching disk.
// Pass `--apply` (with the portal BFF stopped) to execute an atomic restore with a pre-restore safety backup.
import { promises as fs } from "node:fs";
import path from "node:path";
import process from "node:process";
import Database from "better-sqlite3";
import {
  createPortalSnapshot,
  restorePortalSnapshot,
  verifyPortalSnapshot,
} from "../bff/dist/backup/portal-snapshot.js";

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token.startsWith("--")) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith("--")) {
        args[key] = next;
        i++;
      } else {
        args[key] = true;
      }
    }
  }
  return args;
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  const args = parseArgs(rest);

  if (command === "backup") {
    const dbPath = path.resolve(String(args.db || process.env.PORTAL_DB_PATH || "./portal/.data/portal.db"));
    const artifactRoot = path.resolve(String(args.artifacts || process.env.PORTAL_ARTIFACT_PATH || "./portal/.data/artifacts"));
    const outputDir = args.out ? path.resolve(String(args.out)) : undefined;

    const db = new Database(dbPath, { readonly: true });
    try {
      const { summary } = await createPortalSnapshot({
        db,
        artifactRoot,
        outputDir,
        instanceVersion: process.env.PORTAL_VERSION || "portal-cli",
        createdBy: process.env.USERNAME || process.env.USER || "cli-operator",
        includeExports: Boolean(args["include-exports"]),
      });
      console.log(JSON.stringify(summary, null, 2));
    } finally {
      db.close();
    }
    return;
  }

  if (command === "verify") {
    if (!args.archive) {
      console.error("Missing --archive <snapshot.zip>");
      process.exit(1);
    }
    const bytes = await fs.readFile(path.resolve(String(args.archive)));
    const result = verifyPortalSnapshot(bytes);
    console.log(JSON.stringify(result, null, 2));
    process.exit(result.valid ? 0 : 2);
  }

  if (command === "restore") {
    if (!args.archive) {
      console.error("Missing --archive <snapshot.zip>");
      process.exit(1);
    }
    const dbPath = path.resolve(String(args.db || process.env.PORTAL_DB_PATH || "./portal/.data/portal.db"));
    const artifactRoot = path.resolve(String(args.artifacts || process.env.PORTAL_ARTIFACT_PATH || "./portal/.data/artifacts"));
    const bytes = await fs.readFile(path.resolve(String(args.archive)));
    const result = await restorePortalSnapshot({
      archiveBytes: bytes,
      targetDbPath: dbPath,
      targetArtifactRoot: artifactRoot,
      dryRun: !args.apply,
    });
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  console.error("Usage: node portal/scripts/portal-backup.mjs <backup|verify|restore> [options]");
  process.exit(1);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
