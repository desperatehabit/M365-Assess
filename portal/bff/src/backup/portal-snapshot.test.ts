import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { createFsEvidenceBlobStore } from "../domain/evidence/storage.js";
import { ALL_TENANTS, tenantScope } from "../rbac/scope.js";
import type { Caller } from "../rbac/authorize.js";
import type { RequestContext } from "../server.js";
import { buildZip } from "./archive.js";
import {
  PORTAL_SNAPSHOT_MANIFEST_FILE,
  createPortalSnapshot,
  listPortalSnapshots,
  restorePortalSnapshot,
  verifyPortalSnapshot,
} from "./portal-snapshot.js";
import {
  PORTAL_SNAPSHOTS_PATH,
  PORTAL_SNAPSHOT_VERIFY_PATH,
  createPortalSnapshotsRoutes,
} from "../routes/portal-snapshots.js";

function makeCtx(overrides: Partial<RequestContext> = {}): RequestContext {
  return {
    correlationId: "corr-snap",
    method: "GET",
    path: "/",
    query: new URLSearchParams(),
    headers: {},
    params: {},
    body: undefined,
    ...overrides,
  };
}

describe("Phase 11 Portal Self-Backup & Verified Restore", () => {
  it("creates a WAL-safe SQLite + Evidence Locker snapshot, verifies all digests, excludes secrets, and restores cleanly", async () => {
    const workDir = await fs.mkdtemp(path.join(os.tmpdir(), "portal-snap-test-"));
    try {
      const dbPath = path.join(workDir, "portal.db");
      const artifactRoot = path.join(workDir, "artifacts");
      const db = new Database(dbPath);
      db.pragma("journal_mode = WAL");
      db.exec(`
        CREATE TABLE schema_versions (version INTEGER PRIMARY KEY);
        INSERT INTO schema_versions VALUES (150);
        CREATE TABLE sample_items (id TEXT PRIMARY KEY, label TEXT NOT NULL);
        INSERT INTO sample_items VALUES ('item-1', 'Persisted compliance state');
      `);

      // Write an Evidence Locker blob and a decoy secret file to prove secrets are never packed.
      const blobStore = createFsEvidenceBlobStore(artifactRoot);
      const blobRes = await blobStore.putBlob("tenant-alpha", Buffer.from('{"control":"1.1","status":"Pass"}', "utf8"));
      await fs.mkdir(path.join(artifactRoot, "evidence", "tenant-alpha", "keystore"), { recursive: true });
      await fs.writeFile(path.join(artifactRoot, "evidence", "tenant-alpha", "keystore", "secret.pfx"), "DO-NOT-PACK");

      const { summary, archiveBytes } = await createPortalSnapshot({
        db,
        artifactRoot,
        instanceVersion: "2.0.0-test",
        createdBy: "admin@contoso.example",
        now: () => "2026-12-10T16:00:00.000Z",
      });
      db.close();

      expect(summary.schemaVersion).toBe(150);
      expect(summary.evidenceBlobCount).toBe(1);
      expect(summary.includesSecretMaterial).toBe(false);

      // Verify succeeds and confirms zero secret paths.
      const verification = verifyPortalSnapshot(archiveBytes);
      expect(verification.valid).toBe(true);
      expect(verification.dbVerified).toBe(true);
      expect(verification.blobsVerified).toBe(1);
      expect(verification.errors).toEqual([]);

      // List returns the created snapshot metadata.
      const listed = await listPortalSnapshots(path.join(artifactRoot, "portal-snapshots"));
      expect(listed.map((s) => s.id)).toEqual([summary.id]);

      // Dry-run restore does not write files.
      const restoreRoot = path.join(workDir, "restored");
      const restoredDbPath = path.join(restoreRoot, "portal.db");
      const restoredArtifacts = path.join(restoreRoot, "artifacts");
      const dryRes = await restorePortalSnapshot({
        archiveBytes,
        targetDbPath: restoredDbPath,
        targetArtifactRoot: restoredArtifacts,
        dryRun: true,
      });
      expect(dryRes.dryRun).toBe(true);
      expect(dryRes.restored).toBe(false);
      expect(dryRes.blobsWritten).toBe(1);
      await expect(fs.stat(restoredDbPath)).rejects.toThrow();

      // Apply restore into a target that already has a DB -> produces pre-restore safety backup + restores SQLite + blobs.
      await fs.mkdir(restoreRoot, { recursive: true });
      await fs.writeFile(restoredDbPath, "old-db-bytes");
      const applyRes = await restorePortalSnapshot({
        archiveBytes,
        targetDbPath: restoredDbPath,
        targetArtifactRoot: restoredArtifacts,
        dryRun: false,
        now: () => "2026-12-10T17:00:00.000Z",
      });
      expect(applyRes.restored).toBe(true);
      expect(applyRes.safetyBackupPath).toContain(".pre-restore-");
      expect(applyRes.blobsWritten).toBe(1);

      // Open restored SQLite DB and verify data survived intact.
      const restoredDb = new Database(restoredDbPath, { readonly: true });
      try {
        const row = restoredDb.prepare("SELECT label FROM sample_items WHERE id = 'item-1'").get() as { label: string };
        expect(row.label).toBe("Persisted compliance state");
      } finally {
        restoredDb.close();
      }

      // Verify restored Evidence Locker blob integrity.
      const restoredBlobs = createFsEvidenceBlobStore(restoredArtifacts);
      const bytes = await restoredBlobs.readVerifiedBlob(blobRes.storageRef, blobRes.sha256);
      expect(bytes.toString("utf8")).toContain("Pass");
    } finally {
      await fs.rm(workDir, { recursive: true, force: true });
    }
  });

  it("rejects tampered archives and secret-bearing archive entries", () => {
    const badZip = buildZip([
      {
        name: PORTAL_SNAPSHOT_MANIFEST_FILE,
        data: Buffer.from(JSON.stringify({ formatVersion: 1, includesSecretMaterial: false }), "utf8"),
      },
      { name: "evidence/t1/secret.pfx", data: Buffer.from("secret") },
    ]);
    const res = verifyPortalSnapshot(badZip);
    expect(res.valid).toBe(false);
    expect(res.errors.some((e) => e.includes("Forbidden secret-material path"))).toBe(true);
  });

  it("enforces global-admin scope on /v1/admin/portal-snapshots routes", async () => {
    const workDir = await fs.mkdtemp(path.join(os.tmpdir(), "portal-snap-route-"));
    const db = new Database(":memory:");
    try {
      db.exec("CREATE TABLE schema_versions (version INTEGER PRIMARY KEY); INSERT INTO schema_versions VALUES (150);");
      let currentCaller: Caller = {
        userId: "scoped@contoso.example",
        roles: ["operator"],
        permissions: ["Tenant.Backup.Read", "Tenant.Backup.ReadWrite"],
        tenantScope: tenantScope(["tenant-1"]),
      };

      const routes = createPortalSnapshotsRoutes({
        db,
        artifactRoot: workDir,
        instanceVersion: "2.0.0",
        resolveCaller: () => currentCaller,
      });

      const listRoute = routes.find((r) => r.method === "GET" && r.path === PORTAL_SNAPSHOTS_PATH)!;
      const createRoute = routes.find((r) => r.method === "POST" && r.path === PORTAL_SNAPSHOTS_PATH)!;
      const verifyRoute = routes.find((r) => r.method === "POST" && r.path === PORTAL_SNAPSHOT_VERIFY_PATH)!;

      // Tenant-scoped operator is denied (403) even with Tenant.Backup.ReadWrite.
      await expect(listRoute.handler(makeCtx())).rejects.toMatchObject({ status: 403 });
      await expect(createRoute.handler(makeCtx({ method: "POST" }))).rejects.toMatchObject({ status: 403 });

      // Global-scope admin succeeds.
      currentCaller = {
        userId: "admin@contoso.example",
        roles: ["admin"],
        permissions: ["*"],
        tenantScope: ALL_TENANTS,
      };
      const created = await createRoute.handler(makeCtx({ method: "POST" }));
      expect(created.status).toBe(201);
      const snapId = (created.body as { id: string }).id;

      const verified = await verifyRoute.handler(makeCtx({ method: "POST", params: { snapshotId: snapId } }));
      expect(verified.status).toBe(200);
      expect((verified.body as { valid: boolean }).valid).toBe(true);
    } finally {
      db.close();
      await fs.rm(workDir, { recursive: true, force: true });
    }
  });
});
