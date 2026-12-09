// Content-addressed, write-once Evidence Blob Store (EPIC-043, Phase 5).
//
// Artifacts are addressed by their SHA-256 hex digest under:
//   <storageRoot>/evidence/<tenantId>/blobs/<sha256[0..1]>/<sha256>
// Exports are stored under:
//   <storageRoot>/evidence/<tenantId>/exports/<exportId>.zip
//
// Every read recomputes SHA-256 and throws EvidenceIntegrityError if the bytes
// on disk do not match the expected digest, satisfying EPIC-043 US-6.
import { createHash } from "node:crypto";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";

export class EvidenceIntegrityError extends Error {
  readonly expectedSha256: string;
  readonly actualSha256: string;

  constructor(storageRef: string, expectedSha256: string, actualSha256: string) {
    super(`Evidence integrity mismatch for '${storageRef}': expected ${expectedSha256}, got ${actualSha256}`);
    this.name = "EvidenceIntegrityError";
    this.expectedSha256 = expectedSha256;
    this.actualSha256 = actualSha256;
  }
}

export interface StoredBlobResult {
  readonly sha256: string;
  readonly sizeBytes: number;
  readonly storageRef: string;
  readonly deduplicated: boolean;
}

export interface EvidenceBlobStore {
  putBlob(tenantId: string, bytes: Buffer): Promise<StoredBlobResult>;
  readVerifiedBlob(storageRef: string, expectedSha256: string): Promise<Buffer>;
  putExport(tenantId: string, exportId: string, bytes: Buffer): Promise<StoredBlobResult>;
  readVerifiedExport(storageRef: string, expectedSha256: string): Promise<Buffer>;
}

export function sha256Hex(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function sanitizeSegment(value: string): string {
  return value.replace(/[^a-zA-Z0-9._-]/g, "_");
}

function resolveSafePath(root: string, relRef: string): string {
  const rootResolved = path.resolve(root);
  const full = path.resolve(rootResolved, relRef);
  if (!full.startsWith(rootResolved + path.sep) && full !== rootResolved) {
    throw new Error(`Invalid storageRef outside storage root: ${relRef}`);
  }
  return full;
}

export function createFsEvidenceBlobStore(storageRoot: string): EvidenceBlobStore {
  return {
    async putBlob(tenantId: string, bytes: Buffer): Promise<StoredBlobResult> {
      const sha256 = sha256Hex(bytes);
      const safeTenant = sanitizeSegment(tenantId);
      const storageRef = path.posix.join("evidence", safeTenant, "blobs", sha256.slice(0, 2), sha256);
      const fullPath = resolveSafePath(storageRoot, storageRef);

      let deduplicated = false;
      try {
        await stat(fullPath);
        // Existing content-addressed blob: verify its integrity rather than overwriting.
        const existing = await readFile(fullPath);
        const existingHash = sha256Hex(existing);
        if (existingHash !== sha256) {
          throw new EvidenceIntegrityError(storageRef, sha256, existingHash);
        }
        deduplicated = true;
      } catch (err) {
        if ((err as NodeJS.ErrnoException)?.code !== "ENOENT") throw err;
        await mkdir(path.dirname(fullPath), { recursive: true });
        await writeFile(fullPath, bytes, { flag: "wx" }).catch(async (writeErr) => {
          if ((writeErr as NodeJS.ErrnoException)?.code === "EEXIST") {
            deduplicated = true;
            return;
          }
          throw writeErr;
        });
      }

      return { sha256, sizeBytes: bytes.length, storageRef, deduplicated };
    },

    async readVerifiedBlob(storageRef: string, expectedSha256: string): Promise<Buffer> {
      const fullPath = resolveSafePath(storageRoot, storageRef);
      const bytes = await readFile(fullPath);
      const actual = sha256Hex(bytes);
      if (actual !== expectedSha256) {
        throw new EvidenceIntegrityError(storageRef, expectedSha256, actual);
      }
      return bytes;
    },

    async putExport(tenantId: string, exportId: string, bytes: Buffer): Promise<StoredBlobResult> {
      const sha256 = sha256Hex(bytes);
      const safeTenant = sanitizeSegment(tenantId);
      const safeExport = sanitizeSegment(exportId);
      const storageRef = path.posix.join("evidence", safeTenant, "exports", `${safeExport}.zip`);
      const fullPath = resolveSafePath(storageRoot, storageRef);
      await mkdir(path.dirname(fullPath), { recursive: true });
      await writeFile(fullPath, bytes);
      return { sha256, sizeBytes: bytes.length, storageRef, deduplicated: false };
    },

    async readVerifiedExport(storageRef: string, expectedSha256: string): Promise<Buffer> {
      const fullPath = resolveSafePath(storageRoot, storageRef);
      const bytes = await readFile(fullPath);
      const actual = sha256Hex(bytes);
      if (actual !== expectedSha256) {
        throw new EvidenceIntegrityError(storageRef, expectedSha256, actual);
      }
      return bytes;
    },
  };
}

export function createMemoryEvidenceBlobStore(): EvidenceBlobStore & { readonly blobs: Map<string, Buffer> } {
  const blobs = new Map<string, Buffer>();
  return {
    blobs,
    async putBlob(tenantId: string, bytes: Buffer): Promise<StoredBlobResult> {
      const sha256 = sha256Hex(bytes);
      const storageRef = `evidence/${sanitizeSegment(tenantId)}/blobs/${sha256.slice(0, 2)}/${sha256}`;
      const deduplicated = blobs.has(storageRef);
      if (!deduplicated) {
        blobs.set(storageRef, Buffer.from(bytes));
      }
      return { sha256, sizeBytes: bytes.length, storageRef, deduplicated };
    },
    async readVerifiedBlob(storageRef: string, expectedSha256: string): Promise<Buffer> {
      const bytes = blobs.get(storageRef);
      if (!bytes) throw new Error(`Missing blob '${storageRef}'`);
      const actual = sha256Hex(bytes);
      if (actual !== expectedSha256) {
        throw new EvidenceIntegrityError(storageRef, expectedSha256, actual);
      }
      return bytes;
    },
    async putExport(tenantId: string, exportId: string, bytes: Buffer): Promise<StoredBlobResult> {
      const sha256 = sha256Hex(bytes);
      const storageRef = `evidence/${sanitizeSegment(tenantId)}/exports/${sanitizeSegment(exportId)}.zip`;
      blobs.set(storageRef, Buffer.from(bytes));
      return { sha256, sizeBytes: bytes.length, storageRef, deduplicated: false };
    },
    async readVerifiedExport(storageRef: string, expectedSha256: string): Promise<Buffer> {
      const bytes = blobs.get(storageRef);
      if (!bytes) throw new Error(`Missing export '${storageRef}'`);
      const actual = sha256Hex(bytes);
      if (actual !== expectedSha256) {
        throw new EvidenceIntegrityError(storageRef, expectedSha256, actual);
      }
      return bytes;
    },
  };
}
