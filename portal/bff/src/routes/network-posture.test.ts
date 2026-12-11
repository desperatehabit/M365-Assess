import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import {
  SCHEMA_VERSIONS_TABLE,
  SqliteFleetDevicesRepository,
  SqliteNetworkPostureRepository,
  loadMigrations,
  runMigrations,
} from "@m365-assess/db";
import { createMemoryEvidenceBlobStore } from "../domain/evidence/storage.js";
import { buildDeviceFactFindings } from "../domain/fleet-devices/rollup-bridge.js";
import { loadAllFrameworkCatalogs } from "../domain/frameworks/catalog.js";
import type { Caller } from "../rbac/authorize.js";
import type { RequestContext, Route } from "../server.js";
import type { EvidenceStore } from "./evidence.js";
import { createNetworkPostureRoutes } from "./network-posture.js";

function openRepos() {
  const db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  db.exec(SCHEMA_VERSIONS_TABLE);
  runMigrations(db, loadMigrations());
  return {
    db,
    fleetRepo: new SqliteFleetDevicesRepository(db),
    networkRepo: new SqliteNetworkPostureRepository(db),
  };
}

function findRoute(routes: readonly Route[], method: string, path: string): Route {
  const match = routes.find((r) => r.method === method && r.path === path);
  if (!match) throw new Error(`Route not found: ${method} ${path}`);
  return match;
}

const ADMIN: Caller = {
  userId: "admin@contoso.example",
  roles: ["admin"],
  permissions: ["*"],
  tenantScope: { all: true, tenantIds: [] },
};

function makeCtx(overrides: Partial<RequestContext> = {}): RequestContext {
  return {
    correlationId: "corr-net",
    method: "GET",
    path: "/",
    query: new URLSearchParams(),
    headers: {},
    params: {},
    ...overrides,
  };
}

describe("Network Posture BFF routes (Phase 8 / EPIC-047)", () => {
  it("manages manual network devices, firmware references, scoped exposure scans, and boundary records", async () => {
    const { db, fleetRepo, networkRepo } = openRepos();
    try {
      const routes = createNetworkPostureRoutes({
        fleetRepo,
        networkRepo,
        tcpProbe: async (_addr, port) => port === 443 || port === 8443,
        resolveCaller: () => ADMIN,
        now: () => "2026-12-09T12:00:00.000Z",
      });

      // Add firmware reference
      const refRes = await findRoute(routes, "PUT", "/v1/network/firmware-references").handler(
        makeCtx({
          body: {
            vendor: "SonicWall",
            model: "TZ470",
            latestVersion: "7.1.3-7015",
            endOfSupportAt: "2029-12-31",
            source: "SonicWall Advisory",
          },
        }),
      );
      expect(refRes.status).toBe(200);

      // Add manual firewall
      const devRes = await findRoute(routes, "POST", "/v1/tenants/:tenantId/network/devices").handler(
        makeCtx({
          params: { tenantId: "tenant-1" },
          body: {
            hostname: "FW-HQ-01.contoso.example",
            kind: "network",
            platform: "sonicwall",
            vendor: "SonicWall",
            model: "TZ470",
            osName: "SonicOS",
            osVersion: "7.0.1-5050",
          },
        }),
      );
      expect(devRes.status).toBe(201);

      // List evaluated network devices -> should detect outdated firmware
      const invRes = await findRoute(routes, "GET", "/v1/tenants/:tenantId/network/devices").handler(
        makeCtx({ params: { tenantId: "tenant-1" } }),
      );
      expect(invRes.status).toBe(200);
      expect((invRes.body as { summary: { outdatedFirmware: number } }).summary.outdatedFirmware).toBe(1);

      // Confirm public scope
      const scopeRes = await findRoute(routes, "PUT", "/v1/tenants/:tenantId/network/scope").handler(
        makeCtx({
          params: { tenantId: "tenant-1" },
          body: { items: [{ address: "198.51.100.10", label: "HQ WAN" }] },
        }),
      );
      expect(scopeRes.status).toBe(200);

      // Refuse unconfirmed address
      await expect(
        findRoute(routes, "POST", "/v1/tenants/:tenantId/network/exposure/scan").handler(
          makeCtx({
            params: { tenantId: "tenant-1" },
            body: { addresses: ["203.0.113.99"] },
          }),
        ),
      ).rejects.toMatchObject({ status: 403 });

      // Scan confirmed scope
      const scanRes = await findRoute(routes, "POST", "/v1/tenants/:tenantId/network/exposure/scan").handler(
        makeCtx({ params: { tenantId: "tenant-1" } }),
      );
      expect(scanRes.status).toBe(200);
      const findings = (scanRes.body as { openFindings: Array<{ id: string; port: number }> }).openFindings;
      expect(findings.map((f) => f.port)).toEqual([443, 8443]);

      // Accept port 443 with reason
      const accRes = await findRoute(routes, "PUT", "/v1/tenants/:tenantId/network/exposure/:findingId").handler(
        makeCtx({
          params: { tenantId: "tenant-1", findingId: findings[0]!.id },
          body: { accepted: true, reason: "SSL VPN portal with MFA" },
        }),
      );
      expect(accRes.status).toBe(200);
      expect((accRes.body as { accepted: boolean }).accepted).toBe(true);

      // Save boundary record
      const boundRes = await findRoute(routes, "PUT", "/v1/tenants/:tenantId/network/boundary").handler(
        makeCtx({
          params: { tenantId: "tenant-1" },
          body: {
            description: "HQ office perimeter behind SonicWall TZ470",
            boundaryDeviceIds: [(devRes.body as { id: string }).id],
          },
        }),
      );
      expect(boundRes.status).toBe(200);
      expect((boundRes.body as { description: string }).description).toContain("SonicWall");
    } finally {
      db.close();
    }
  });

  it("imports schemaVersion 1.0.0 collector reports, strips secret keys, feeds automated rollup, and archives evidence", async () => {
    const { db, fleetRepo, networkRepo } = openRepos();
    const blobs = createMemoryEvidenceBlobStore();
    const archived: Array<{ id: string; storageRef: string; sha256: string; linkCount: number }> = [];
    const evidenceStore = {
      async createArtifact(input: { storageRef: string; sha256: string; links: readonly unknown[] }) {
        const rec = { id: `ev-${archived.length + 1}`, ...input };
        archived.push({
          id: rec.id,
          storageRef: input.storageRef,
          sha256: input.sha256,
          linkCount: input.links.length,
        });
        return rec;
      },
    } as unknown as EvidenceStore;

    try {
      const routes = createNetworkPostureRoutes({
        fleetRepo,
        networkRepo,
        evidenceStore,
        evidenceBlobs: blobs,
        catalogs: () => loadAllFrameworkCatalogs(),
        resolveCaller: () => ADMIN,
        now: () => "2026-12-11T18:00:00.000Z",
      });

      const importRes = await findRoute(routes, "POST", "/v1/tenants/:tenantId/network/import-report").handler(
        makeCtx({
          params: { tenantId: "tenant-1" },
          body: {
            report: {
              schemaVersion: "1.0.0",
              collectorKind: "unifi",
              collectedAt: "2026-12-11T17:55:00.000Z",
              devices: [
                {
                  externalId: "unifi:00:00:5e:00:53:10",
                  hostname: "AP-Lobby-01",
                  kind: "wireless",
                  platform: "unifi",
                  vendor: "Ubiquiti",
                  model: "U6-Pro",
                  osVersion: "6.6.77",
                  macAddress: "00:00:5e:00:53:10",
                },
                {
                  externalId: "hyperv:hv-01",
                  hostname: "HV-HOST-01",
                  kind: "hypervisor",
                  platform: "hyper-v",
                  vendor: "Microsoft",
                  model: "Windows Server 2022",
                  osVersion: "10.0.20348",
                },
              ],
              facts: [
                {
                  deviceExternalId: "unifi:00:00:5e:00:53:10",
                  factKind: "wireless-encryption",
                  checkId: "WIFI-CORP-001",
                  status: "pass",
                  summary: "Corporate SSID enforces WPA3-Enterprise (802.1X)",
                  currentValue: "WPA3-Enterprise",
                  recommendedValue: "WPA2-Enterprise or WPA3-Enterprise",
                  raw: { ssidCount: 2, apiKey: "SHOULD-BE-STRIPPED", nested: { password: "LEAK" } },
                },
                {
                  deviceExternalId: "unifi:00:00:5e:00:53:10",
                  factKind: "wireless-encryption",
                  checkId: "WIFI-GUEST-001",
                  status: "fail",
                  summary: "Guest SSID missing client isolation",
                  currentValue: "Guest isolation disabled",
                },
                {
                  deviceExternalId: "hyperv:hv-01",
                  factKind: "hypervisor-patching",
                  checkId: "HYP-PATCH-001",
                  status: "pass",
                  summary: "Host patched 6 days ago",
                  currentValue: "6 days since patch",
                },
                {
                  deviceExternalId: "missing-device",
                  factKind: "firmware",
                  checkId: "NET-FW-PATCH-001",
                  status: "pass",
                  summary: "Orphan fact",
                },
              ],
              warnings: ["One AP was offline during read-only poll"],
            },
          },
        }),
      );

      expect(importRes.status).toBe(201);
      const body = importRes.body as {
        devicesUpserted: number;
        factsRecorded: number;
        checkIdsUpdated: string[];
        warnings: string[];
        failures: Array<{ externalId: string | null }>;
        evidenceArtifactId: string | null;
      };
      expect(body.devicesUpserted).toBe(2);
      expect(body.factsRecorded).toBe(3);
      expect(body.checkIdsUpdated).toEqual(["HYP-PATCH-001", "WIFI-CORP-001", "WIFI-GUEST-001"]);
      expect(body.warnings).toHaveLength(1);
      expect(body.failures).toHaveLength(1);
      expect(body.failures[0]?.externalId).toBe("missing-device");
      expect(body.evidenceArtifactId).toBe("ev-1");

      // Verify stored evidence blob is SHA-256 valid and stripped secret keys
      expect(archived).toHaveLength(1);
      expect(archived[0]!.linkCount).toBeGreaterThan(0);
      const storedBytes = await blobs.readVerifiedBlob(archived[0]!.storageRef, archived[0]!.sha256);
      const storedText = storedBytes.toString("utf8");
      expect(storedText).not.toContain("SHOULD-BE-STRIPPED");
      expect(storedText).not.toContain("LEAK");
      expect(storedText).toContain("WIFI-CORP-001");

      // Verify facts roll up cleanly into automated EPIC-042 findings
      const fleetDevices = fleetRepo.listDevices("tenant-1") as unknown as Parameters<typeof buildDeviceFactFindings>[0];
      const automated = buildDeviceFactFindings(fleetDevices, "2026-12-11T18:00:00.000Z");
      expect(automated.find((f) => f.checkId === "WIFI-CORP-001")?.status).toBe("Pass");
      expect(automated.find((f) => f.checkId === "WIFI-GUEST-001")?.status).toBe("Fail");
      expect(automated.find((f) => f.checkId === "HYP-PATCH-001")?.status).toBe("Pass");
    } finally {
      db.close();
    }
  });

  it("parses an offline firewall backup through parseFirewallConfig and ingests the resulting report", async () => {
    const { db, fleetRepo, networkRepo } = openRepos();
    const receivedFormats: string[] = [];
    try {
      const routes = createNetworkPostureRoutes({
        fleetRepo,
        networkRepo,
        parseFirewallConfig: async (input) => {
          receivedFormats.push(input.format);
          return {
            schemaVersion: "1.0.0",
            collectorKind: "fortigate",
            collectedAt: "2026-12-11T18:00:00.000Z",
            devices: [
              {
                externalId: "fortigate:FGT60F-SYNTH-01",
                hostname: "FW-HQ-FGT",
                kind: "network",
                platform: "fortigate",
                vendor: "Fortinet",
                model: "FortiGate-60F",
                osVersion: "7.4.5",
              },
            ],
            facts: [
              {
                deviceExternalId: "fortigate:FGT60F-SYNTH-01",
                factKind: "management-exposure",
                checkId: "NET-WANMGMT-001",
                status: "pass",
                summary: "No management services exposed on WAN",
              },
              {
                deviceExternalId: "fortigate:FGT60F-SYNTH-01",
                factKind: "firewall",
                checkId: "NET-FIPS-001",
                status: "pass",
                summary: "FIPS-CC mode enabled",
              },
            ],
            warnings: [],
          };
        },
        resolveCaller: () => ADMIN,
        now: () => "2026-12-11T18:00:00.000Z",
      });

      const res = await findRoute(routes, "POST", "/v1/tenants/:tenantId/network/parse-firewall-config").handler(
        makeCtx({
          params: { tenantId: "tenant-1" },
          body: {
            format: "FortiGateConfig",
            filename: "hq-fw.conf",
            configContent: "#config-version=FGT60F-7.4.5\nconfig system global\nend",
          },
        }),
      );

      expect(res.status).toBe(201);
      expect(receivedFormats).toEqual(["FortiGateConfig"]);
      const body = res.body as { devicesUpserted: number; factsRecorded: number; checkIdsUpdated: string[] };
      expect(body.devicesUpserted).toBe(1);
      expect(body.factsRecorded).toBe(2);
      expect(body.checkIdsUpdated).toEqual(["NET-FIPS-001", "NET-WANMGMT-001"]);

      // Rejects invalid format
      await expect(
        findRoute(routes, "POST", "/v1/tenants/:tenantId/network/parse-firewall-config").handler(
          makeCtx({
            params: { tenantId: "tenant-1" },
            body: { format: "Bogus", configContent: "abc" },
          }),
        ),
      ).rejects.toMatchObject({ status: 400 });
    } finally {
      db.close();
    }
  });
});
