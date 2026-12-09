// End-to-End Integration Smoke Test (Phase 7B / EPIC-048):
//
// Exercises the exact Track C Go agent wire protocol (agent/internal/portal/wire.go)
// against the real portal BFF routes, SQLite migrations (0001..0148), Evidence Locker,
// and CIS Controls v8 multi-surface rollup engine:
//   1. Confirms WIN-*, SVR-*, LNX-* controls start as `manual` in /frameworks/cis-controls-v8.
//   2. Issues a tenant enrolment token and enrols Windows Workstation, Windows Server, and Linux Server agents.
//   3. Submits live check-in facts & findings with X-Agent-Token.
//   4. Uploads an on-device evidence artifact via POST /v1/agent/evidence straight into Evidence Locker.
//   5. Publishes a signed release to `pilot` and promotes `pilot -> all` via PUT /v1/agent-releases.
//   6. Confirms WIN-DISK-001, SVR-PATCH-001, and LNX-SSH-001 flip from `manual` -> `automated` (`source: "agent"`).
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { defaultTenantEnvironmentProfile } from "@m365-assess/contracts/environment-profile";
import type {
  DeviceFactRecord,
  DeviceKind,
  DevicePlatform,
  DeviceSourceKind,
  FleetDeviceView,
} from "@m365-assess/contracts/fleet-devices";
import type { FrameworkWorksheetView } from "@m365-assess/contracts/frameworks";
import {
  SCHEMA_VERSIONS_TABLE,
  SqliteEvidenceRepository,
  SqliteFleetDevicesRepository,
  loadMigrations,
  runMigrations,
} from "@m365-assess/db";
import { createFsEvidenceBlobStore } from "../domain/evidence/storage.js";
import { buildDeviceFactFindings } from "../domain/fleet-devices/rollup-bridge.js";
import { loadAllFrameworkCatalogs } from "../domain/frameworks/catalog.js";
import type { Caller } from "../rbac/authorize.js";
import { ALL_TENANTS } from "../rbac/scope.js";
import type { RequestContext, Route } from "../server.js";
import {
  AGENT_CHECKIN_PATH,
  AGENT_ENROL_PATH,
  AGENT_EVIDENCE_PATH,
  AGENT_RELEASES_PATH,
  TENANT_AGENT_TOKENS_PATH,
  createFleetDevicesRoutes,
} from "./fleet-devices.js";
import {
  FRAMEWORK_WORKSHEET_PATH,
  createFrameworksRoutes,
} from "./frameworks.js";

const ADMIN: Caller = {
  userId: "admin@contoso.example",
  roles: ["admin"],
  permissions: ["*"],
  tenantScope: ALL_TENANTS,
};

function findRoute(routes: readonly Route[], method: string, path: string): Route {
  const match = routes.find((r) => r.method === method && r.path === path);
  if (!match) throw new Error(`Route not found: ${method} ${path}`);
  return match;
}

function makeCtx(overrides: Partial<RequestContext> = {}): RequestContext {
  return {
    correlationId: "corr-e2e",
    method: "GET",
    path: "/",
    query: new URLSearchParams(),
    headers: {},
    params: {},
    body: undefined,
    ...overrides,
  };
}

describe("Track C Agent <-> Portal BFF End-to-End Integration (Phase 7B / EPIC-048)", () => {
  it("enrols WIN/SVR/LNX agents, uploads evidence into Evidence Locker, promotes signed releases, and flips CIS v8 controls manual -> automated", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "m365-agent-e2e-"));
    const db = new Database(":memory:");
    db.pragma("foreign_keys = ON");
    db.exec(SCHEMA_VERSIONS_TABLE);
    const migrations = loadMigrations();
    runMigrations(db, migrations);
    const schemaVersion = Math.max(...migrations.map((m) => m.version));

    try {
      const fleetRepo = new SqliteFleetDevicesRepository(db);
      const evidenceRepo = new SqliteEvidenceRepository(db, schemaVersion);
      const evidenceBlobs = createFsEvidenceBlobStore(join(tmpDir, "blobs"));
      const evidenceStore = {
        listArtifacts: (t: string, f?: Parameters<SqliteEvidenceRepository["listArtifacts"]>[1]) =>
          evidenceRepo.listArtifacts(t, f),
        getArtifact: (t: string, id: string) => evidenceRepo.getArtifact(t, id),
        getArtifactsByControl: (t: string, fw: string, cid: string) =>
          evidenceRepo.getArtifactsByControl(t, fw, cid),
        createArtifact: (input: Parameters<SqliteEvidenceRepository["createArtifact"]>[0]) =>
          evidenceRepo.createArtifact(input),
        listFreshnessPolicies: (t: string) => evidenceRepo.listFreshnessPolicies(t),
        upsertFreshnessPolicy: (p: Parameters<SqliteEvidenceRepository["upsertFreshnessPolicy"]>[0]) =>
          evidenceRepo.upsertFreshnessPolicy(p),
        deleteFreshnessPolicy: (t: string, id: string, actor: string) =>
          evidenceRepo.deleteFreshnessPolicy(t, id, actor),
      };

      const nowIso = "2026-12-09T20:00:00.000Z";
      const fleetRoutes = createFleetDevicesRoutes({
        repo: fleetRepo,
        evidenceStore,
        evidenceBlobs,
        resolveCaller: () => ADMIN,
        now: () => nowIso,
      });

      const catalogs = loadAllFrameworkCatalogs();
      const profile = {
        ...defaultTenantEnvironmentProfile("tenant-e2e"),
        surfaces: [
          "m365",
          "endpoints-windows",
          "servers-windows",
          "servers-linux",
          "documentation",
        ] as const,
        hasOnPremServers: true,
      };

      const frameworkRoutes = createFrameworksRoutes({
        store: {
          listDecisions: async () => [],
          upsertDecision: async (d) => d,
          deleteDecision: async () => false,
        },
        runs: {
          listRuns: async () => [],
          listFindings: async () => [],
        },
        getEnvironmentProfile: async () => profile,
        catalogs: () => catalogs,
        getDeviceFindings: async (tenantId) => {
          const devices: FleetDeviceView[] = fleetRepo.listDevices(tenantId).map((row) => ({
            ...row,
            kind: row.kind as DeviceKind,
            platform: row.platform as DevicePlatform,
            sources: row.sources.map((s) => ({ ...s, source: s.source as DeviceSourceKind })),
            facts: row.facts.map((f) => ({
              ...f,
              factKind: f.factKind as DeviceFactRecord["factKind"],
              status: f.status as DeviceFactRecord["status"],
              source: f.source as DeviceSourceKind,
            })),
          }));
          return buildDeviceFactFindings(devices, nowIso);
        },
        resolveCaller: () => ADMIN,
        now: () => nowIso,
      });

      const getCisV8 = async (): Promise<FrameworkWorksheetView> => {
        const res = await findRoute(frameworkRoutes, "GET", FRAMEWORK_WORKSHEET_PATH).handler(
          makeCtx({ params: { tenantId: "tenant-e2e", frameworkId: "cis-controls-v8" } }),
        );
        expect(res.status).toBe(200);
        return res.body as FrameworkWorksheetView;
      };

      // Step 1: Verify WIN-DISK-001, SVR-PATCH-001, and LNX-SSH-001 start as `manual`
      const before = await getCisV8();
      const findCheck = (view: FrameworkWorksheetView, checkId: string) =>
        view.items.flatMap((i) => i.checks).find((c) => c.checkId === checkId);

      expect(findCheck(before, "WIN-DISK-001")?.collectionMode).toBe("manual");
      expect(findCheck(before, "SVR-PATCH-001")?.collectionMode).toBe("manual");
      expect(findCheck(before, "LNX-SSH-001")?.collectionMode).toBe("manual");

      // Step 2: Generate a tenant enrolment token
      const tokRes = await findRoute(fleetRoutes, "POST", TENANT_AGENT_TOKENS_PATH).handler(
        makeCtx({
          method: "POST",
          params: { tenantId: "tenant-e2e" },
          body: { label: "E2E Multi-OS Pilot", maxUses: 10, expiresInHours: 24 },
        }),
      );
      expect(tokRes.status).toBe(201);
      const enrolmentToken = (tokRes.body as { plaintextToken: string }).plaintextToken;

      // Step 3: Enrol Windows Workstation, Windows Server, and Linux Server using Track C wire payloads
      const enrol = async (payload: Record<string, unknown>) => {
        const res = await findRoute(fleetRoutes, "POST", AGENT_ENROL_PATH).handler(
          makeCtx({ method: "POST", body: { enrolmentToken, ...payload } }),
        );
        expect(res.status).toBe(201);
        return res.body as { agentId: string; deviceId: string; tenantId: string; agentSecret: string };
      };

      const winAgent = await enrol({
        hostname: "WKSTN-01.contoso.example",
        serial: "SN-WIN-01",
        kind: "workstation",
        platform: "windows",
        osName: "Windows 11 Pro",
        osVersion: "10.0.26100",
        agentVersion: "0.1.0",
      });
      const svrAgent = await enrol({
        hostname: "SRV-APP01.contoso.example",
        serial: "SN-SVR-01",
        kind: "server",
        platform: "windows",
        osName: "Windows Server 2022",
        osVersion: "10.0.20348",
        agentVersion: "0.1.0",
      });
      const lnxAgent = await enrol({
        hostname: "LNX-DB01.contoso.example",
        serial: "SN-LNX-01",
        kind: "server",
        platform: "linux",
        osName: "Ubuntu 24.04 LTS",
        osVersion: "24.04",
        agentVersion: "0.1.0",
      });

      // Step 4: Live check-ins for WIN-*, SVR-*, LNX-*
      const checkin = async (secret: string, body: Record<string, unknown>) => {
        const res = await findRoute(fleetRoutes, "POST", AGENT_CHECKIN_PATH).handler(
          makeCtx({
            method: "POST",
            headers: { "x-agent-token": secret },
            body,
          }),
        );
        expect(res.status).toBe(200);
        return res.body as { acceptedFacts: number; acceptedFindings: number };
      };

      await checkin(winAgent.agentSecret, {
        agentId: winAgent.agentId,
        agentVersion: "0.1.0",
        facts: [
          {
            factKind: "disk-encryption",
            checkId: "WIN-DISK-001",
            status: "pass",
            summary: "BitLocker ProtectionStatus=On on C:",
            currentValue: "On (XTS-AES 256)",
            recommendedValue: "BitLocker enabled on all fixed drives",
            observedAt: nowIso,
            raw: { volume: "C:" },
          },
        ],
      });

      await checkin(svrAgent.agentSecret, {
        agentId: svrAgent.agentId,
        agentVersion: "0.1.0",
        facts: [
          {
            factKind: "os-patch",
            checkId: "SVR-PATCH-001",
            status: "pass",
            summary: "Latest hotfix installed 6 days ago",
            currentValue: "KB5048667",
            recommendedValue: "Patched within 30 days",
            observedAt: nowIso,
            raw: { daysSinceLastHotfix: 6 },
          },
        ],
      });

      await checkin(lnxAgent.agentSecret, {
        agentId: lnxAgent.agentId,
        agentVersion: "0.1.0",
        facts: [
          {
            factKind: "ssh-hardening",
            checkId: "LNX-SSH-001",
            status: "pass",
            summary: "PermitRootLogin=no, PasswordAuthentication=no",
            currentValue: "Key-only SSH",
            recommendedValue: "PermitRootLogin no; PasswordAuthentication no",
            observedAt: nowIso,
            raw: { permitRootLogin: "no", passwordAuthentication: "no" },
          },
        ],
      });

      // Step 5: Upload on-device evidence via POST /v1/agent/evidence straight into Evidence Locker
      const evidenceText = JSON.stringify({ check: "LNX-SSH-001", permitRootLogin: "no" });
      const expectedSha = createHash("sha256").update(evidenceText, "utf8").digest("hex");

      // Bad SHA-256 must be rejected with 400
      await expect(
        findRoute(fleetRoutes, "POST", AGENT_EVIDENCE_PATH).handler(
          makeCtx({
            method: "POST",
            headers: { "x-agent-token": lnxAgent.agentSecret },
            body: {
              agentId: lnxAgent.agentId,
              filename: "sshd-posture.json",
              contentText: evidenceText,
              expectedSha256: "0".repeat(64),
              checkIds: ["LNX-SSH-001"],
            },
          }),
        ),
      ).rejects.toMatchObject({ status: 400 });

      const evRes = await findRoute(fleetRoutes, "POST", AGENT_EVIDENCE_PATH).handler(
        makeCtx({
          method: "POST",
          headers: { "x-agent-token": lnxAgent.agentSecret },
          body: {
            agentId: lnxAgent.agentId,
            filename: "sshd-posture.json",
            contentText: evidenceText,
            expectedSha256: expectedSha,
            checkIds: ["LNX-SSH-001"],
          },
        }),
      );
      expect(evRes.status).toBe(201);
      const uploaded = evRes.body as { artifactId: string; sha256: string };
      expect(uploaded.sha256).toBe(expectedSha);

      // Verify artifact actually exists in Evidence Locker and passes integrity check!
      const storedArtifact = await evidenceRepo.getArtifact("tenant-e2e", uploaded.artifactId);
      expect(storedArtifact?.sha256).toBe(expectedSha);
      const verifiedBytes = await evidenceBlobs.readVerifiedBlob(storedArtifact!.storageRef, expectedSha);
      expect(verifiedBytes.toString("utf8")).toBe(evidenceText);

      // Step 6: Publish signed release to pilot and promote pilot -> all
      const pubRes = await findRoute(fleetRoutes, "PUT", AGENT_RELEASES_PATH).handler(
        makeCtx({
          method: "PUT",
          body: {
            channel: "pilot",
            version: "0.2.0",
            releaseNotes: "Adds evidence upload",
            artifacts: {
              windows: {
                url: "https://releases.m365assess.example/agent-0.2.0-windows-amd64.exe",
                sha256: "a".repeat(64),
                signature: "MEUCIQDSignedWindowsBinary==",
              },
              linux: {
                url: "https://releases.m365assess.example/agent-0.2.0-linux-amd64",
                sha256: "b".repeat(64),
                signature: "MEUCIQDSignedLinuxBinary==",
              },
            },
          },
        }),
      );
      expect(pubRes.status).toBe(200);

      const promoRes = await findRoute(fleetRoutes, "PUT", AGENT_RELEASES_PATH).handler(
        makeCtx({
          method: "PUT",
          body: { promoteFrom: "pilot", channel: "all" },
        }),
      );
      expect(promoRes.status).toBe(200);
      expect((promoRes.body as { channel: string; version: string; promotedFrom: string }).version).toBe("0.2.0");
      expect((promoRes.body as { promotedFrom: string }).promotedFrom).toBe("pilot");

      const listRel = await findRoute(fleetRoutes, "GET", AGENT_RELEASES_PATH).handler(makeCtx());
      expect(listRel.status).toBe(200);
      expect((listRel.body as { channels: unknown[]; history: unknown[] }).channels).toHaveLength(2);
      expect((listRel.body as { channels: unknown[]; history: unknown[] }).history).toHaveLength(2);

      // Step 7: Re-query /frameworks/cis-controls-v8 -> WIN-DISK-001, SVR-PATCH-001, LNX-SSH-001 flipped manual -> automated!
      const after = await getCisV8();
      for (const cid of ["WIN-DISK-001", "SVR-PATCH-001", "LNX-SSH-001"]) {
        const ck = findCheck(after, cid);
        expect(ck?.collectionMode).toBe("automated");
        expect(ck?.source).toBe("agent");
        expect(ck?.finding?.status).toBe("Pass");
      }
    } finally {
      db.close();
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
