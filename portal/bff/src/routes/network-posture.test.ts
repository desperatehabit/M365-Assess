import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import {
  SCHEMA_VERSIONS_TABLE,
  SqliteFleetDevicesRepository,
  SqliteNetworkPostureRepository,
  loadMigrations,
  runMigrations,
} from "@m365-assess/db";
import type { Caller } from "../rbac/authorize.js";
import type { RequestContext, Route } from "../server.js";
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
});
