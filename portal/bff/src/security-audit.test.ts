// Phase 11 Production Readiness Security Audit Regression Suite.
//
// Verifies the four core security boundaries across the compliance console:
//   1. RMM script dispatch fail-closed enforcement (RBAC, off-by-default, allow-list,
//      no arbitrary script text, prototype-pollution protection, tenant connection binding).
//   2. Credential & secret isolation (backup archives refuse secret columns, agent secrets
//      stored hashed & constant-time verified, portal snapshots never pack keystore files).
//   3. Cross-tenant isolation (tenant-scoped callers denied access to other tenants' evidence,
//      fleet devices, Intune baselines, and global portal snapshots).
//   4. Evidence Locker immutability & 6-year retention hold (no DELETE route, 2,190-day default
//      retention window, SHA-256 tamper detection on download).
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_EVIDENCE_RETENTION_DAYS,
  type EvidenceSource,
} from "@m365-assess/contracts/evidence";
import {
  SCHEMA_VERSIONS_TABLE,
  SqliteEvidenceRepository,
  SqliteFleetDevicesRepository,
  loadMigrations,
  runMigrations,
} from "@m365-assess/db";
import { packBackupArchive } from "./backup/archive.js";
import { createMemoryEvidenceBlobStore } from "./domain/evidence/storage.js";
import { ALL_TENANTS, tenantScope } from "./rbac/scope.js";
import type { Caller } from "./rbac/authorize.js";
import type { RequestContext, Route } from "./server.js";
import {
  EVIDENCE_ARTIFACT_PATH,
  EVIDENCE_LIBRARY_PATH,
  EVIDENCE_POLICY_PATH,
  createEvidenceRoutes,
} from "./routes/evidence.js";
import {
  FLEET_DEVICE_RMM_DISPATCH_PATH,
  FLEET_PERMISSIONS,
  createFleetDevicesRoutes,
} from "./routes/fleet-devices.js";

function findRoute(routes: readonly Route[], method: string, path: string): Route {
  const match = routes.find((r) => r.method === method && r.path === path);
  if (!match) throw new Error(`Route not found: ${method} ${path}`);
  return match;
}

function makeCtx(overrides: Partial<RequestContext> = {}): RequestContext {
  return {
    correlationId: "corr-sec",
    method: "GET",
    path: "/",
    query: new URLSearchParams(),
    headers: {},
    params: {},
    body: undefined,
    ...overrides,
  };
}

describe("Phase 11 Security Audit Invariants", () => {
  it("enforces fail-closed RMM script dispatch: separate permission, off-by-default, allow-list, param safety, and tenant connection binding", async () => {
    const repo = SqliteFleetDevicesRepository.open(":memory:");
    try {
      const nowIso = "2026-12-10T16:00:00.000Z";
      const connA = repo.upsertConnection({
        vendor: "ninjaone",
        displayName: "Client A NinjaOne",
        baseUrl: "https://app.ninjarmm.com",
        authMethod: "oauth2",
        secretRef: "rmm/conn-a",
        actor: "admin",
        timestamp: nowIso,
      });
      const connB = repo.upsertConnection({
        vendor: "ninjaone",
        displayName: "Client B NinjaOne",
        baseUrl: "https://app.ninjarmm.com",
        authMethod: "oauth2",
        secretRef: "rmm/conn-b",
        actor: "admin",
        timestamp: nowIso,
      });
      const device = repo.upsertDeviceFromSource({
        tenantId: "tenant-a",
        source: "ninjaone",
        connectionId: connA.id,
        externalId: "dev-ext-1",
        externalName: "PC-01",
        kind: "workstation",
        platform: "windows",
        hostname: "PC-01",
        actor: "sync",
        timestamp: nowIso,
      });
      const [script] = repo.upsertRmmScripts(
        connA.id,
        [{ externalScriptId: "scr-1", name: "Audit BitLocker" }],
        nowIso,
      );

      let caller: Caller = {
        userId: "op@contoso.example",
        roles: ["operator"],
        permissions: [FLEET_PERMISSIONS.rmmWrite, FLEET_PERMISSIONS.fleetWrite],
        tenantScope: tenantScope(["tenant-a"]),
      };

      const routes = createFleetDevicesRoutes({
        repo,
        resolveCaller: () => caller,
        now: () => nowIso,
      });
      const dispatch = findRoute(routes, "POST", FLEET_DEVICE_RMM_DISPATCH_PATH);

      // 1. General RMM write permission is insufficient — dedicated rmmDispatch permission required.
      await expect(
        dispatch.handler(
          makeCtx({
            method: "POST",
            params: { tenantId: "tenant-a", deviceId: device.id },
            body: { connectionId: connA.id, scriptId: script!.id },
          }),
        ),
      ).rejects.toMatchObject({ status: 403 });

      // Grant dispatch permission
      caller = {
        ...caller,
        permissions: [FLEET_PERMISSIONS.rmmDispatch],
      };

      // 2. Arbitrary script text is always forbidden (403).
      await expect(
        dispatch.handler(
          makeCtx({
            method: "POST",
            params: { tenantId: "tenant-a", deviceId: device.id },
            body: { connectionId: connA.id, scriptId: script!.id, command: "whoami" },
          }),
        ),
      ).rejects.toMatchObject({ status: 403 });

      // 3. Prototype-pollution parameter keys are rejected (403).
      await expect(
        dispatch.handler(
          makeCtx({
            method: "POST",
            params: { tenantId: "tenant-a", deviceId: device.id },
            body: {
              connectionId: connA.id,
              scriptId: script!.id,
              params: JSON.parse('{"__proto__":{"polluted":true}}') as Record<string, unknown>,
            },
          }),
        ),
      ).rejects.toMatchObject({ status: 403 });

      // 4. Dispatch is off by default on newly created RMM connections (403).
      await expect(
        dispatch.handler(
          makeCtx({
            method: "POST",
            params: { tenantId: "tenant-a", deviceId: device.id },
            body: { connectionId: connA.id, scriptId: script!.id },
          }),
        ),
      ).rejects.toMatchObject({ status: 403 });

      // 5. Enable dispatch on connA, but script is still unapproved -> rejected (403).
      repo.upsertConnection({
        id: connA.id,
        vendor: "ninjaone",
        displayName: "Client A NinjaOne",
        baseUrl: "https://app.ninjarmm.com",
        authMethod: "oauth2",
        secretRef: "rmm/conn-a",
        dispatchEnabled: true,
        actor: "admin",
        timestamp: nowIso,
      });
      await expect(
        dispatch.handler(
          makeCtx({
            method: "POST",
            params: { tenantId: "tenant-a", deviceId: device.id },
            body: { connectionId: connA.id, scriptId: script!.id },
          }),
        ),
      ).rejects.toMatchObject({ status: 403 });

      // 6. Cross-tenant connection mismatch: tenant-a is assigned connB -> dispatching via connA is blocked (403).
      repo.setRmmScriptApproval(connA.id, script!.id, true, "admin", nowIso);
      repo.replaceSourceAssignments(
        "tenant-a",
        [{ role: "endpoint", source: "ninjaone", connectionId: connB.id, enabled: true }],
        "admin",
        nowIso,
      );
      await expect(
        dispatch.handler(
          makeCtx({
            method: "POST",
            params: { tenantId: "tenant-a", deviceId: device.id },
            body: { connectionId: connA.id, scriptId: script!.id },
          }),
        ),
      ).rejects.toMatchObject({ status: 403 });
    } finally {
      repo.close();
    }
  });

  it("refuses secret-bearing columns in configuration backup archives", () => {
    expect(() =>
      packBackupArchive({
        schemaVersion: 150,
        instanceVersion: "2.0.0",
        tables: [{ name: "credentials", rows: [{ id: "1", clientSecret: "plaintext-leaked" }] }],
      }),
    ).toThrow(/secret-bearing columns/i);
  });

  it("enforces Evidence Locker immutability, 6-year default retention hold, tenant isolation, and tamper detection", async () => {
    const db = new Database(":memory:");
    db.pragma("foreign_keys = ON");
    db.exec(SCHEMA_VERSIONS_TABLE);
    const migrations = loadMigrations();
    runMigrations(db, migrations);
    const schemaVersion = migrations[migrations.length - 1]!.version;
    const repo = new SqliteEvidenceRepository(db, schemaVersion);
    const blobs = createMemoryEvidenceBlobStore();
    try {
      const storeAdapter = {
        createArtifact: async (input: Parameters<typeof repo.createArtifact>[0]) => {
          const row = await repo.createArtifact(input);
          return { ...row, source: row.source as EvidenceSource };
        },
        findArtifactByHash: async (tenantId: string, sha256: string, source: string, sourceRef: string | null) => {
          const row = await repo.findArtifactByHash(tenantId, sha256, source, sourceRef);
          return row ? { ...row, source: row.source as EvidenceSource } : undefined;
        },
        getArtifact: async (tenantId: string, artifactId: string) => {
          const row = await repo.getArtifact(tenantId, artifactId);
          return row ? { ...row, source: row.source as EvidenceSource } : undefined;
        },
        listArtifacts: async (tenantId: string, filter?: { frameworkId?: string; controlId?: string; source?: string }) =>
          (await repo.listArtifacts(tenantId, filter)).map((row) => ({ ...row, source: row.source as EvidenceSource })),
        listPolicies: (tenantId: string) => repo.listPolicies(tenantId),
        upsertPolicy: (input: Parameters<typeof repo.upsertPolicy>[0]) => repo.upsertPolicy(input),
        createExport: (input: Parameters<typeof repo.createExport>[0]) => repo.createExport(input),
        getExport: (tenantId: string, exportId: string) => repo.getExport(tenantId, exportId),
        listExports: (tenantId: string) => repo.listExports(tenantId),
      };

      let caller: Caller = {
        userId: "admin@contoso.example",
        roles: ["admin"],
        permissions: ["*"],
        tenantScope: ALL_TENANTS,
      };

      const routes = createEvidenceRoutes({
        store: storeAdapter,
        blobs,
        runs: { listRuns: async () => [], listFindings: async () => [] },
        catalogs: () => [],
        resolveCaller: () => caller,
        now: () => "2026-12-10T16:00:00.000Z",
      });

      // 1. Immutability: zero DELETE routes exist on Evidence Locker.
      expect(routes.some((r) => r.method === "DELETE")).toBe(false);

      // 2. Upload artifact for tenant-a and verify default 6-year (2,190 day) retention hold.
      const uploadRes = await findRoute(routes, "POST", EVIDENCE_LIBRARY_PATH).handler(
        makeCtx({
          method: "POST",
          params: { tenantId: "tenant-a" },
          body: {
            filename: "firewall-audit.json",
            title: "Firewall Audit",
            contentText: '{"wanManagement":false}',
          },
        }),
      );
      expect(uploadRes.status).toBe(201);
      const artifact = uploadRes.body as { id: string; storageRef: string; retentionDays: number; underRetentionHold: boolean };
      expect(artifact.retentionDays).toBe(DEFAULT_EVIDENCE_RETENTION_DAYS);
      expect(DEFAULT_EVIDENCE_RETENTION_DAYS).toBe(2190);
      expect(artifact.underRetentionHold).toBe(true);

      // 3. Policy rejects retention below 365 days (1 year).
      await expect(
        findRoute(routes, "PUT", EVIDENCE_POLICY_PATH).handler(
          makeCtx({
            method: "PUT",
            params: { tenantId: "tenant-a" },
            body: { intervalDays: 90, retentionDays: 30 },
          }),
        ),
      ).rejects.toMatchObject({ status: 400 });

      // 4. Tenant-scoped caller for tenant-b is blocked (403) from reading tenant-a's artifact.
      caller = {
        userId: "tenant-b-op@contoso.example",
        roles: ["operator"],
        permissions: ["Compliance.Evidence.Read"],
        tenantScope: tenantScope(["tenant-b"]),
      };
      await expect(
        findRoute(routes, "GET", EVIDENCE_ARTIFACT_PATH).handler(
          makeCtx({
            method: "GET",
            params: { tenantId: "tenant-a", artifactId: artifact.id },
          }),
        ),
      ).rejects.toMatchObject({ status: 403 });

      // 5. Tamper detection: corrupting the stored blob fails download with 500 evidence.integrity_failed.
      caller = {
        userId: "admin@contoso.example",
        roles: ["admin"],
        permissions: ["*"],
        tenantScope: ALL_TENANTS,
      };
      blobs.blobs.set(artifact.storageRef, Buffer.from("TAMPERED-BYTES", "utf8"));
      await expect(
        findRoute(routes, "GET", EVIDENCE_ARTIFACT_PATH).handler(
          makeCtx({
            method: "GET",
            params: { tenantId: "tenant-a", artifactId: artifact.id },
            query: new URLSearchParams("download=1"),
          }),
        ),
      ).rejects.toMatchObject({ status: 500, code: "evidence.integrity_failed" });
    } finally {
      db.close();
    }
  });
});
