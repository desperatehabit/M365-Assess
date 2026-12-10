// Phase 11: Full Portal Self-Backup & Verified Restore (SQLite DB + Evidence Locker Blobs).
//
// Produces a self-contained, offline-verifiable ZIP archive containing:
//   - snapshot-manifest.json  (schema version, timestamps, DB SHA-256, per-blob SHA-256 table, overall checksum)
//   - portal.db               (consistent WAL-safe snapshot via SQLite `VACUUM INTO`)
//   - evidence/<tenant>/blobs/<aa>/<sha256>  (all content-addressed immutable Evidence Locker artifacts)
//
// Security guarantees:
//   - NEVER packs OS keystore / credential secret files (*.pfx, *.key, *.pem, keystore/, credentials/).
//   - Refuses any zip entry containing '..' or absolute paths during verification/restore.
//   - Verifies SQLite 3 magic header, DB SHA-256, and EVERY Evidence Locker blob SHA-256 before writing anything.
//   - Restore creates an automatic pre-restore safety copy of any existing SQLite DB and cleans up stale WAL/SHM files.
import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import type Database from "better-sqlite3";
import { AppError, ErrorCodes } from "../errors.js";
import { buildZip, readZip, type ZipEntry } from "./archive.js";

export const PORTAL_SNAPSHOT_FORMAT_VERSION = 1;
export const PORTAL_SNAPSHOT_MANIFEST_FILE = "snapshot-manifest.json";
export const PORTAL_SNAPSHOT_DB_FILE = "portal.db";
export const PORTAL_SNAPSHOTS_DIR = "portal-snapshots";

const SQLITE_HEADER_MAGIC = Buffer.from("SQLite format 3\0", "ascii");
const FORBIDDEN_SECRET_PATTERNS = [
  /(^|\/)(keystore|credentials|secrets)(\/|$)/i,
  /\.(pfx|p12|key|pem|crt|cer|jks)$/i,
];

export interface PortalSnapshotBlobEntry {
  readonly path: string;
  readonly sha256: string;
  readonly sizeBytes: number;
}

export interface PortalSnapshotManifest {
  readonly formatVersion: number;
  readonly snapshotId: string;
  readonly createdAt: string;
  readonly createdBy: string;
  readonly instanceVersion: string;
  readonly schemaVersion: number;
  readonly includesSecretMaterial: false;
  readonly db: {
    readonly path: string;
    readonly sha256: string;
    readonly sizeBytes: number;
  };
  readonly evidenceBlobs: readonly PortalSnapshotBlobEntry[];
  readonly manifestChecksum: string;
}

export interface PortalSnapshotSummary {
  readonly id: string;
  readonly createdAt: string;
  readonly createdBy: string;
  readonly instanceVersion: string;
  readonly schemaVersion: number;
  readonly dbSizeBytes: number;
  readonly dbSha256: string;
  readonly evidenceBlobCount: number;
  readonly evidenceTotalBytes: number;
  readonly archiveSizeBytes: number;
  readonly archiveSha256: string;
  readonly archivePath: string;
  readonly includesSecretMaterial: false;
}

export interface PortalSnapshotVerificationResult {
  readonly valid: boolean;
  readonly manifest: PortalSnapshotManifest | null;
  readonly dbVerified: boolean;
  readonly blobsVerified: number;
  readonly blobsTotal: number;
  readonly errors: readonly string[];
}

export interface PortalSnapshotRestoreResult {
  readonly dryRun: boolean;
  readonly restored: boolean;
  readonly verification: PortalSnapshotVerificationResult;
  readonly targetDbPath: string;
  readonly targetArtifactRoot: string;
  readonly safetyBackupPath: string | null;
  readonly blobsWritten: number;
  readonly blobsAlreadyPresent: number;
}

function sha256Hex(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function isSafeRelativePosixPath(relPath: string): boolean {
  if (!relPath || relPath.startsWith("/") || /^[A-Za-z]:/.test(relPath)) return false;
  if (relPath.includes("\\") || relPath.includes("\0")) return false;
  const parts = relPath.split("/");
  return parts.every((seg) => seg.length > 0 && seg !== "." && seg !== "..");
}

function isForbiddenSecretPath(relPath: string): boolean {
  return FORBIDDEN_SECRET_PATTERNS.some((rx) => rx.test(relPath));
}

function computeManifestChecksum(manifestBody: Omit<PortalSnapshotManifest, "manifestChecksum">): string {
  return sha256Hex(Buffer.from(JSON.stringify(manifestBody), "utf8"));
}

async function collectEvidenceBlobs(
  artifactRoot: string,
  includeExports = false,
): Promise<{ entries: ZipEntry[]; manifestBlobs: PortalSnapshotBlobEntry[] }> {
  const evidenceRoot = path.resolve(artifactRoot, "evidence");
  const entries: ZipEntry[] = [];
  const manifestBlobs: PortalSnapshotBlobEntry[] = [];

  async function walk(currentDir: string): Promise<void> {
    let dirEntries;
    try {
      dirEntries = await fs.readdir(currentDir, { withFileTypes: true });
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === "ENOENT") return;
      throw err;
    }

    dirEntries.sort((a, b) => a.name.localeCompare(b.name));
    for (const dirent of dirEntries) {
      // Never follow symlinks during backup so nothing can escape artifactRoot.
      if (dirent.isSymbolicLink()) continue;
      const fullPath = path.join(currentDir, dirent.name);
      const relPosix = path.relative(path.resolve(artifactRoot), fullPath).split(path.sep).join("/");
      if (!isSafeRelativePosixPath(relPosix)) continue;
      if (isForbiddenSecretPath(relPosix)) continue;

      if (dirent.isDirectory()) {
        if (!includeExports && dirent.name === "exports") continue;
        await walk(fullPath);
      } else if (dirent.isFile()) {
        const bytes = await fs.readFile(fullPath);
        const digest = sha256Hex(bytes);
        entries.push({ name: relPosix, data: bytes });
        manifestBlobs.push({
          path: relPosix,
          sha256: digest,
          sizeBytes: bytes.length,
        });
      }
    }
  }

  await walk(evidenceRoot);
  return { entries, manifestBlobs };
}

function readSchemaVersion(db: Database.Database): number {
  try {
    const row = db
      .prepare("SELECT MAX(version) AS maxVer FROM schema_versions")
      .get() as { maxVer?: number } | undefined;
    return typeof row?.maxVer === "number" ? row.maxVer : 0;
  } catch {
    return 0;
  }
}

/**
 * Creates a consistent, WAL-safe point-in-time snapshot of the portal SQLite database
 * plus all content-addressed Evidence Locker blobs, excluding host keystore secrets.
 */
export async function createPortalSnapshot(options: {
  readonly db: Database.Database;
  readonly artifactRoot: string;
  readonly outputDir?: string;
  readonly instanceVersion: string;
  readonly createdBy: string;
  readonly includeExports?: boolean;
  readonly now?: () => string;
}): Promise<{ summary: PortalSnapshotSummary; archiveBytes: Buffer }> {
  const createdBy = options.createdBy.trim();
  if (!createdBy) {
    throw new AppError(ErrorCodes.validationFailed, "createdBy is required", 400);
  }
  const snapshotId = `psnap_${randomUUID()}`;
  const createdAt = (options.now ?? (() => new Date().toISOString()))();
  const schemaVersion = readSchemaVersion(options.db);

  // 1. Consistent WAL-safe SQLite copy using VACUUM INTO in a temp directory.
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "m365-assess-snap-"));
  const tmpDbPath = path.join(tmpDir, PORTAL_SNAPSHOT_DB_FILE);
  let dbBytes: Buffer;
  try {
    const escapedPath = tmpDbPath.replace(/'/g, "''");
    options.db.exec(`VACUUM INTO '${escapedPath}'`);
    dbBytes = await fs.readFile(tmpDbPath);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
  }

  if (dbBytes.length < SQLITE_HEADER_MAGIC.length || !dbBytes.subarray(0, 16).equals(SQLITE_HEADER_MAGIC)) {
    throw new Error("SQLite snapshot did not produce a valid SQLite 3 database header");
  }
  const dbSha256 = sha256Hex(dbBytes);

  // 2. Collect content-addressed Evidence Locker blobs.
  const { entries: blobEntries, manifestBlobs } = await collectEvidenceBlobs(
    options.artifactRoot,
    options.includeExports === true,
  );

  const manifestBody: Omit<PortalSnapshotManifest, "manifestChecksum"> = {
    formatVersion: PORTAL_SNAPSHOT_FORMAT_VERSION,
    snapshotId,
    createdAt,
    createdBy,
    instanceVersion: options.instanceVersion,
    schemaVersion,
    includesSecretMaterial: false,
    db: {
      path: PORTAL_SNAPSHOT_DB_FILE,
      sha256: dbSha256,
      sizeBytes: dbBytes.length,
    },
    evidenceBlobs: manifestBlobs,
  };
  const manifest: PortalSnapshotManifest = {
    ...manifestBody,
    manifestChecksum: computeManifestChecksum(manifestBody),
  };

  const zipEntries: ZipEntry[] = [
    { name: PORTAL_SNAPSHOT_MANIFEST_FILE, data: Buffer.from(JSON.stringify(manifest, null, 2), "utf8") },
    { name: PORTAL_SNAPSHOT_DB_FILE, data: dbBytes },
    ...blobEntries,
  ];
  const archiveBytes = buildZip(zipEntries);
  const archiveSha256 = sha256Hex(archiveBytes);
  const evidenceTotalBytes = manifestBlobs.reduce((sum, b) => sum + b.sizeBytes, 0);

  const snapshotsDir = path.resolve(options.outputDir ?? path.join(options.artifactRoot, PORTAL_SNAPSHOTS_DIR));
  await fs.mkdir(snapshotsDir, { recursive: true });
  const archivePath = path.join(snapshotsDir, `${snapshotId}.zip`);
  await fs.writeFile(archivePath, archiveBytes);

  const summary: PortalSnapshotSummary = {
    id: snapshotId,
    createdAt,
    createdBy,
    instanceVersion: options.instanceVersion,
    schemaVersion,
    dbSizeBytes: dbBytes.length,
    dbSha256,
    evidenceBlobCount: manifestBlobs.length,
    evidenceTotalBytes,
    archiveSizeBytes: archiveBytes.length,
    archiveSha256,
    archivePath,
    includesSecretMaterial: false,
  };
  await fs.writeFile(path.join(snapshotsDir, `${snapshotId}.meta.json`), JSON.stringify(summary, null, 2), "utf8");

  return { summary, archiveBytes };
}

/**
 * Lists stored portal self-backup snapshots sorted newest first.
 */
export async function listPortalSnapshots(snapshotsDir: string): Promise<PortalSnapshotSummary[]> {
  let files: string[];
  try {
    files = await fs.readdir(snapshotsDir);
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === "ENOENT") return [];
    throw err;
  }

  const summaries: PortalSnapshotSummary[] = [];
  for (const name of files) {
    if (!name.endsWith(".meta.json")) continue;
    try {
      const raw = await fs.readFile(path.join(snapshotsDir, name), "utf8");
      const parsed = JSON.parse(raw) as PortalSnapshotSummary;
      if (parsed && typeof parsed.id === "string") {
        summaries.push(parsed);
      }
    } catch {
      // ignore corrupted metadata sidecar
    }
  }
  return summaries.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/**
 * Strictly verifies a portal self-backup ZIP archive in memory:
 * checks manifest version & checksum, SQLite 3 header & SHA-256, path safety,
 * secret exclusion, and every Evidence Locker blob's SHA-256 digest.
 */
export function verifyPortalSnapshot(archive: Buffer | Uint8Array): PortalSnapshotVerificationResult {
  const errors: string[] = [];
  const buf = Buffer.isBuffer(archive) ? archive : Buffer.from(archive);

  let entries: Map<string, Buffer>;
  try {
    entries = readZip(buf);
  } catch (err) {
    return {
      valid: false,
      manifest: null,
      dbVerified: false,
      blobsVerified: 0,
      blobsTotal: 0,
      errors: [`Invalid ZIP container: ${err instanceof Error ? err.message : String(err)}`],
    };
  }

  for (const entryName of entries.keys()) {
    if (!isSafeRelativePosixPath(entryName)) {
      errors.push(`Unsafe archive entry path: '${entryName}'`);
    }
    if (isForbiddenSecretPath(entryName)) {
      errors.push(`Forbidden secret-material path present in archive: '${entryName}'`);
    }
  }

  const manifestBytes = entries.get(PORTAL_SNAPSHOT_MANIFEST_FILE);
  if (!manifestBytes) {
    return {
      valid: false,
      manifest: null,
      dbVerified: false,
      blobsVerified: 0,
      blobsTotal: 0,
      errors: [...errors, `Missing ${PORTAL_SNAPSHOT_MANIFEST_FILE}`],
    };
  }

  let manifest: PortalSnapshotManifest;
  try {
    manifest = JSON.parse(manifestBytes.toString("utf8")) as PortalSnapshotManifest;
  } catch {
    return {
      valid: false,
      manifest: null,
      dbVerified: false,
      blobsVerified: 0,
      blobsTotal: 0,
      errors: [...errors, `${PORTAL_SNAPSHOT_MANIFEST_FILE} is not valid JSON`],
    };
  }

  if (manifest.formatVersion !== PORTAL_SNAPSHOT_FORMAT_VERSION) {
    errors.push(`Unsupported snapshot formatVersion '${String(manifest.formatVersion)}'`);
  }
  if (manifest.includesSecretMaterial !== false) {
    errors.push("Manifest must declare includesSecretMaterial: false");
  }

  const { manifestChecksum, ...body } = manifest;
  const expectedManifestChecksum = computeManifestChecksum(body);
  if (manifestChecksum !== expectedManifestChecksum) {
    errors.push(`Manifest checksum mismatch (expected ${expectedManifestChecksum}, got ${manifestChecksum})`);
  }

  // Verify SQLite DB entry
  let dbVerified = false;
  const dbBytes = entries.get(manifest.db?.path ?? PORTAL_SNAPSHOT_DB_FILE);
  if (!dbBytes) {
    errors.push(`Missing SQLite database entry '${manifest.db?.path ?? PORTAL_SNAPSHOT_DB_FILE}'`);
  } else if (dbBytes.length < 16 || !dbBytes.subarray(0, 16).equals(SQLITE_HEADER_MAGIC)) {
    errors.push("SQLite database entry does not have a valid SQLite 3 magic header");
  } else {
    const actualDbHash = sha256Hex(dbBytes);
    if (actualDbHash !== manifest.db.sha256) {
      errors.push(`SQLite DB SHA-256 mismatch (expected ${manifest.db.sha256}, got ${actualDbHash})`);
    } else if (dbBytes.length !== manifest.db.sizeBytes) {
      errors.push(`SQLite DB size mismatch (expected ${manifest.db.sizeBytes}, got ${dbBytes.length})`);
    } else {
      dbVerified = true;
    }
  }

  // Verify every Evidence Locker blob
  const blobs = Array.isArray(manifest.evidenceBlobs) ? manifest.evidenceBlobs : [];
  let blobsVerified = 0;
  for (const blob of blobs) {
    if (!isSafeRelativePosixPath(blob.path) || !blob.path.startsWith("evidence/")) {
      errors.push(`Invalid evidence blob path '${blob.path}'`);
      continue;
    }
    const blobBytes = entries.get(blob.path);
    if (!blobBytes) {
      errors.push(`Missing evidence blob '${blob.path}'`);
      continue;
    }
    const actualBlobHash = sha256Hex(blobBytes);
    if (actualBlobHash !== blob.sha256) {
      errors.push(`Evidence blob SHA-256 mismatch for '${blob.path}'`);
      continue;
    }
    blobsVerified++;
  }

  return {
    valid: errors.length === 0 && dbVerified && blobsVerified === blobs.length,
    manifest,
    dbVerified,
    blobsVerified,
    blobsTotal: blobs.length,
    errors,
  };
}

/**
 * Verifies and restores a portal self-backup ZIP archive onto disk (supports dryRun=true).
 * Always fails closed if verification reports any integrity error.
 */
export async function restorePortalSnapshot(options: {
  readonly archiveBytes: Buffer | Uint8Array;
  readonly targetDbPath: string;
  readonly targetArtifactRoot: string;
  readonly dryRun?: boolean;
  readonly now?: () => string;
}): Promise<PortalSnapshotRestoreResult> {
  const buf = Buffer.isBuffer(options.archiveBytes) ? options.archiveBytes : Buffer.from(options.archiveBytes);
  const verification = verifyPortalSnapshot(buf);
  const dryRun = options.dryRun === true;

  if (!verification.valid || !verification.manifest) {
    throw new AppError(
      "portal_snapshot.verification_failed",
      `Snapshot verification failed: ${verification.errors.join("; ")}`,
      400,
    );
  }

  const entries = readZip(buf);
  const dbPath = path.resolve(options.targetDbPath);
  const artifactRoot = path.resolve(options.targetArtifactRoot);

  let blobsWritten = 0;
  let blobsAlreadyPresent = 0;
  let safetyBackupPath: string | null = null;

  for (const blob of verification.manifest.evidenceBlobs) {
    const dest = path.resolve(artifactRoot, blob.path);
    if (!dest.startsWith(`${artifactRoot}${path.sep}`)) {
      throw new AppError("portal_snapshot.unsafe_path", `Refusing path outside artifactRoot: ${blob.path}`, 400);
    }
    let alreadyGood = false;
    try {
      const existing = await fs.readFile(dest);
      if (sha256Hex(existing) === blob.sha256) {
        alreadyGood = true;
      }
    } catch {
      // not present yet
    }
    if (alreadyGood) {
      blobsAlreadyPresent++;
      continue;
    }
    if (!dryRun) {
      await fs.mkdir(path.dirname(dest), { recursive: true });
      await fs.writeFile(dest, entries.get(blob.path)!);
    }
    blobsWritten++;
  }

  if (!dryRun) {
    await fs.mkdir(path.dirname(dbPath), { recursive: true });
    // Safety copy of any existing SQLite DB before overwriting.
    try {
      await fs.stat(dbPath);
      const stamp = (options.now ?? (() => new Date().toISOString()))().replace(/[:.]/g, "-");
      safetyBackupPath = `${dbPath}.pre-restore-${stamp}.bak`;
      await fs.copyFile(dbPath, safetyBackupPath);
    } catch {
      // fresh DB target
    }

    const dbBytes = entries.get(verification.manifest.db.path)!;
    const stagedDbPath = `${dbPath}.restoring-${randomUUID().slice(0, 8)}`;
    await fs.writeFile(stagedDbPath, dbBytes);
    await fs.rename(stagedDbPath, dbPath);
    // Remove stale WAL/SHM files so SQLite opens the restored snapshot cleanly.
    await fs.rm(`${dbPath}-wal`, { force: true }).catch(() => undefined);
    await fs.rm(`${dbPath}-shm`, { force: true }).catch(() => undefined);
  }

  return {
    dryRun,
    restored: !dryRun,
    verification,
    targetDbPath: dbPath,
    targetArtifactRoot: artifactRoot,
    safetyBackupPath,
    blobsWritten,
    blobsAlreadyPresent,
  };
}
