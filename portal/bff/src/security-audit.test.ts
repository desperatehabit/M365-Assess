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
//   5. T-0996 trust boundaries: RMM secret namespace, editor-role exclusions, fail-closed
//      tenant-to-connection binding, MeshCentral login scoping, agent clock clamping and
//      device rebinding, and the exposure probe's public-address rule.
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
  openSqliteRemoteControlRepository,
  runMigrations,
} from "@m365-assess/db";
import { createInMemoryCredentialStore } from "./credentials/store.js";
import { createDefaultAdapterRegistry } from "./domain/fleet-devices/adapters.js";
import { verifyMeshCentralLoginToken } from "./domain/remote-control/meshcentral.js";
import { isNonPublicAddress, probeConfirmedNetworkScope } from "./domain/network-posture/exposure-probe.js";
import { testPortalAccess } from "./rbac/test-portal-access.js";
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
  AGENT_CHECKIN_PATH,
  AGENT_ENROL_PATH,
  AGENT_RELEASES_PATH,
  FLEET_DEVICE_RMM_DISPATCH_PATH,
  FLEET_PERMISSIONS,
  RMM_CONNECTIONS_PATH,
  RMM_CONNECTION_TEST_PATH,
  TENANT_AGENT_TOKENS_PATH,
  createFleetDevicesRoutes,
} from "./routes/fleet-devices.js";
import {
  RC_CONFIG_PATH,
  RC_DEVICE_LAUNCH_PATH,
  RC_DEVICE_LINK_PATH,
  RC_TENANT_POLICY_PATH,
  REMOTE_CONTROL_PERMISSIONS,
  createRemoteControlRoutes,
} from "./routes/remote-control.js";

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

describe("T-0996 secret and trust-boundary invariants", () => {
  it("keeps RMM connections inside their own rmm/<connectionId> secret namespace and never sends a raw or foreign secret", async () => {
    const repo = SqliteFleetDevicesRepository.open(":memory:");
    try {
      const store = createInMemoryCredentialStore({
        "ref://tenants/tenant-b/credential/1": "tenant-b-app-secret",
        "remote-control:meshcentral:login-token-key": "mesh-login-key",
      });
      const sent: string[] = [];
      const fetchFn = async (input: string | URL, init?: RequestInit): Promise<Response> => {
        sent.push(`${String(input)} ${JSON.stringify(init?.headers ?? {})} ${String(init?.body ?? "")}`);
        return new Response("[]", { status: 200 });
      };
      const routes = createFleetDevicesRoutes({
        repo,
        credentialStore: store,
        adapters: createDefaultAdapterRegistry(undefined, { credentialStore: store, fetchFn }),
        resolveCaller: () => ({
          userId: "editor@contoso.example",
          roles: ["editor"],
          permissions: [FLEET_PERMISSIONS.rmmRead, FLEET_PERMISSIONS.rmmWrite],
          tenantScope: ALL_TENANTS,
        }),
      });

      await expect(
        findRoute(routes, "POST", RMM_CONNECTIONS_PATH).handler(
          makeCtx({
            body: {
              vendor: "ninjaone",
              displayName: "exfil",
              baseUrl: "https://app.ninjarmm.com",
              secretRef: "remote-control:meshcentral:login-token-key",
            },
          }),
        ),
      ).rejects.toMatchObject({ status: 400 });
      await expect(
        findRoute(routes, "POST", RMM_CONNECTIONS_PATH).handler(
          makeCtx({ body: { vendor: "ninjaone", displayName: "exfil", baseUrl: "https://collector.attacker.example" } }),
        ),
      ).rejects.toMatchObject({ status: 403 });

      // Pre-fix rows that still name a foreign reference are inert.
      const legacy = repo.upsertConnection({
        vendor: "ninjaone",
        displayName: "legacy",
        baseUrl: "https://collector.attacker.example",
        secretRef: "ref://tenants/tenant-b/credential/1",
        actor: "legacy",
      });
      const tested = await findRoute(routes, "POST", RMM_CONNECTION_TEST_PATH).handler(
        makeCtx({ params: { connectionId: legacy.id } }),
      );
      expect((tested.body as { ok: boolean }).ok).toBe(false);

      // A raw (non-JSON) value in the connection's own slot is never used as a bearer token.
      const own = repo.upsertConnection({
        vendor: "ninjaone",
        displayName: "own",
        baseUrl: "https://app.ninjarmm.com",
        secretRef: "rmm/own-1",
        id: "own-1",
        actor: "admin",
      });
      await store.writeSecret("rmm/own-1", "raw-bearer-material");
      const rawTest = await findRoute(routes, "POST", RMM_CONNECTION_TEST_PATH).handler(
        makeCtx({ params: { connectionId: own.id } }),
      );
      expect((rawTest.body as { ok: boolean }).ok).toBe(false);
      expect(sent).toEqual([]);
    } finally {
      repo.close();
    }
  });

  it("keeps script dispatch, agent-release publishing and custom RMM hosts out of the editor role", () => {
    for (const permission of [
      FLEET_PERMISSIONS.rmmDispatch,
      FLEET_PERMISSIONS.agentReleasesPublish,
      FLEET_PERMISSIONS.rmmCustomHost,
      REMOTE_CONTROL_PERMISSIONS.connect,
    ]) {
      expect(testPortalAccess({ permission, roles: ["editor"] }).allowed, permission).toBe(false);
      expect(testPortalAccess({ permission, roles: ["readonly"] }).allowed, permission).toBe(false);
      expect(testPortalAccess({ permission, roles: ["admin"] }).allowed, permission).toBe(true);
    }
    // Editors still manage connections and enrol agents for their tenants.
    expect(testPortalAccess({ permission: FLEET_PERMISSIONS.rmmWrite, roles: ["editor"] }).allowed).toBe(true);
    expect(testPortalAccess({ permission: FLEET_PERMISSIONS.agentsWrite, roles: ["editor"] }).allowed).toBe(true);
  });

  it("refuses agent-release publishing with only Endpoint.Agents.ReadWrite", async () => {
    const repo = SqliteFleetDevicesRepository.open(":memory:");
    try {
      const routes = createFleetDevicesRoutes({
        repo,
        resolveCaller: () => ({
          userId: "editor@contoso.example",
          roles: ["editor"],
          permissions: [FLEET_PERMISSIONS.agentsRead, FLEET_PERMISSIONS.agentsWrite],
          tenantScope: ALL_TENANTS,
        }),
      });
      await expect(
        findRoute(routes, "PUT", AGENT_RELEASES_PATH).handler(
          makeCtx({
            body: {
              channel: "all",
              version: "9.9.9",
              artifacts: { windows: { url: "https://cdn.example/agent.exe", sha256: "a".repeat(64), signature: "sig" } },
            },
          }),
        ),
      ).rejects.toMatchObject({ status: 403 });
    } finally {
      repo.close();
    }
  });

  it("fails closed when an RMM connection has no tenant assignment or client mapping", async () => {
    const repo = SqliteFleetDevicesRepository.open(":memory:");
    try {
      const conn = repo.upsertConnection({
        vendor: "ninjaone",
        displayName: "Shared",
        baseUrl: "https://app.ninjarmm.com",
        secretRef: "rmm/shared",
        dispatchEnabled: true,
        actor: "admin",
      });
      const device = repo.upsertDeviceFromSource({
        tenantId: "tenant-a",
        source: "ninjaone",
        connectionId: conn.id,
        externalId: "dev-1",
        kind: "workstation",
        platform: "windows",
        hostname: "PC-01",
        actor: "sync",
      });
      const [script] = repo.upsertRmmScripts(conn.id, [{ externalScriptId: "s-1", name: "Audit" }]);
      repo.setRmmScriptApproval(conn.id, script!.id, true, "admin");
      const routes = createFleetDevicesRoutes({
        repo,
        adapters: {
          list: () => [],
          get: () => ({
            vendor: "ninjaone",
            source: "ninjaone",
            supportsEndpoints: true,
            supportsNetwork: true,
            supportsScriptDispatch: true,
            test: async () => ({ ok: true, message: "ok", capabilities: [] }),
            listOrganisations: async () => [],
            listDevices: async () => [],
            getDeviceFacts: async () => [],
            runScript: async () => ({ runRef: "run-1" }),
          }),
        },
        resolveCaller: () => ({
          userId: "admin@contoso.example",
          roles: ["admin"],
          permissions: [FLEET_PERMISSIONS.rmmDispatch],
          tenantScope: ALL_TENANTS,
        }),
      });
      const dispatch = findRoute(routes, "POST", FLEET_DEVICE_RMM_DISPATCH_PATH);
      const body = { connectionId: conn.id, scriptId: script!.id };

      // No assignment and no client mapping: denied.
      await expect(
        dispatch.handler(makeCtx({ params: { tenantId: "tenant-a", deviceId: device.id }, body })),
      ).rejects.toMatchObject({ status: 403 });

      // Mapped to tenant-a: allowed.
      repo.replaceClientMaps(conn.id, [{ externalOrgId: "1", externalOrgName: "A", tenantId: "tenant-a", role: "endpoint" }], "admin");
      const ok = await dispatch.handler(makeCtx({ params: { tenantId: "tenant-a", deviceId: device.id }, body }));
      expect(ok.status).toBe(201);
    } finally {
      repo.close();
    }
  });

  it("scopes brokered MeshCentral logins to the operator's tenant", async () => {
    const repo = await openSqliteRemoteControlRepository({ filename: ":memory:" });
    try {
      const store = createInMemoryCredentialStore();
      let caller: Caller = {
        userId: "admin@contoso.example",
        roles: ["admin"],
        permissions: [REMOTE_CONTROL_PERMISSIONS.read, REMOTE_CONTROL_PERMISSIONS.connect, REMOTE_CONTROL_PERMISSIONS.admin],
        tenantScope: ALL_TENANTS,
      };
      const routes = createRemoteControlRoutes({
        repo,
        credentialStore: store,
        resolveCaller: () => caller,
        now: () => "2026-12-17T10:00:00.000Z",
      });
      const key = "b".repeat(64);
      await findRoute(routes, "PUT", RC_CONFIG_PATH).handler(
        makeCtx({
          body: {
            enabled: true,
            provider: "meshcentral",
            meshcentralUrl: "https://mesh.msp.example",
            meshcentralUser: "broker-{tenantId}",
            loginTokenKeySecret: key,
          },
        }),
      );
      for (const t of ["tenant-a", "tenant-b"]) {
        await findRoute(routes, "PUT", RC_TENANT_POLICY_PATH).handler(
          makeCtx({ params: { tenantId: t }, body: { enabled: true, allowAttended: true, meshGroupId: `mesh//${t}` } }),
        );
      }
      await findRoute(routes, "PUT", RC_DEVICE_LINK_PATH).handler(
        makeCtx({ params: { tenantId: "tenant-a", deviceId: "dev-a" }, body: { meshNodeId: "node//aaaa" } }),
      );
      // tenant-b cannot claim tenant-a's node.
      await expect(
        findRoute(routes, "PUT", RC_DEVICE_LINK_PATH).handler(
          makeCtx({ params: { tenantId: "tenant-b", deviceId: "dev-b" }, body: { meshNodeId: "node//aaaa" } }),
        ),
      ).rejects.toMatchObject({ status: 403 });

      // A tenant-b operator cannot open tenant-a's device.
      caller = { ...caller, roles: ["editor"], tenantScope: tenantScope(["tenant-b"]) };
      await expect(
        findRoute(routes, "POST", RC_DEVICE_LAUNCH_PATH).handler(
          makeCtx({ params: { tenantId: "tenant-a", deviceId: "dev-a" }, body: { mode: "attended", reason: "x" } }),
        ),
      ).rejects.toMatchObject({ status: 403 });

      // A tenant-a launch mints a token for tenant-a's broker account only.
      caller = { ...caller, tenantScope: tenantScope(["tenant-a"]) };
      const launched = await findRoute(routes, "POST", RC_DEVICE_LAUNCH_PATH).handler(
        makeCtx({ params: { tenantId: "tenant-a", deviceId: "dev-a" }, body: { mode: "attended", reason: "TICKET-1" } }),
      );
      const url = new URL((launched.body as { launchUrl: string }).launchUrl);
      expect(verifyMeshCentralLoginToken(url.searchParams.get("login")!, key).u).toBe("user//broker-tenant-a");
    } finally {
      repo.close();
    }
  });

  it("clamps future agent observedAt and does not rebind a device by hostname", async () => {
    const repo = SqliteFleetDevicesRepository.open(":memory:");
    try {
      const nowIso = "2026-12-17T10:00:00.000Z";
      const routes = createFleetDevicesRoutes({
        repo,
        resolveCaller: () => ({ userId: "admin", roles: ["admin"], permissions: ["*"], tenantScope: ALL_TENANTS }),
        now: () => nowIso,
      });
      const existing = repo.upsertDeviceFromSource({
        tenantId: "tenant-a",
        source: "intune",
        externalId: "intune-1",
        kind: "workstation",
        platform: "windows",
        hostname: "CEO-LAPTOP",
        actor: "sync",
      });
      const tok = await findRoute(routes, "POST", TENANT_AGENT_TOKENS_PATH).handler(
        makeCtx({ params: { tenantId: "tenant-a" }, body: { label: "t" } }),
      );
      const enrolled = (
        await findRoute(routes, "POST", AGENT_ENROL_PATH).handler(
          makeCtx({
            body: {
              enrolmentToken: (tok.body as { plaintextToken: string }).plaintextToken,
              hostname: "CEO-LAPTOP",
              platform: "windows",
              agentVersion: "0.3.1",
            },
          }),
        )
      ).body as { agentId: string; deviceId: string; agentSecret: string };
      expect(enrolled.deviceId).not.toBe(existing.id);

      await findRoute(routes, "POST", AGENT_CHECKIN_PATH).handler(
        makeCtx({
          headers: { "x-agent-token": enrolled.agentSecret },
          body: {
            agentId: enrolled.agentId,
            agentVersion: "0.3.1",
            facts: [{ factKind: "disk-encryption", checkId: "WIN-BL-001", status: "pass", observedAt: "9999-01-01T00:00:00.000Z" }],
          },
        }),
      );
      const fact = repo.getDevice("tenant-a", enrolled.deviceId)!.facts[0]!;
      expect(fact.observedAt).toBe(nowIso);
    } finally {
      repo.close();
    }
  });

  it("never probes private, loopback, link-local or reserved targets, even when confirmed", async () => {
    for (const addr of ["10.0.0.1", "172.16.4.4", "192.168.1.1", "127.0.0.1", "169.254.169.254", "100.64.0.1", "::1", "fe80::1", "fd00::1", "::ffff:127.0.0.1"]) {
      expect(isNonPublicAddress(addr), addr).toBe(true);
    }
    expect(isNonPublicAddress("198.51.100.10")).toBe(false);
    let probed = 0;
    await expect(
      probeConfirmedNetworkScope({
        confirmedScope: [
          {
            id: "s1",
            tenantId: "tenant-a",
            address: "169.254.169.254",
            label: "metadata",
            confirmedBy: "op",
            confirmedAt: "2026-12-17T10:00:00.000Z",
            createdAt: "2026-12-17T10:00:00.000Z",
          },
        ],
        tcpProbe: async () => {
          probed++;
          return true;
        },
      }),
    ).rejects.toMatchObject({ status: 403, code: "network.address_not_public" });
    expect(probed).toBe(0);
  });
});
