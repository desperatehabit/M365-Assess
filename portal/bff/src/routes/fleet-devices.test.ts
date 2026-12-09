import { describe, expect, it } from "vitest";
import { SqliteFleetDevicesRepository } from "@m365-assess/db";
import type { Caller } from "../rbac/authorize.js";
import type { RequestContext, Route } from "../server.js";
import { createDefaultAdapterRegistry, type RmmVendorAdapter } from "../domain/fleet-devices/adapters.js";
import { createFleetDevicesRoutes } from "./fleet-devices.js";

function findRoute(routes: readonly Route[], method: string, path: string): Route {
  const match = routes.find((r) => r.method === method && r.path === path);
  if (!match) throw new Error(`Route not found: ${method} ${path}`);
  return match;
}

const ADMIN_CALLER: Caller = {
  userId: "admin@contoso.example",
  roles: ["admin"],
  permissions: ["*"],
  tenantScope: { all: true, tenantIds: [] },
};

function makeCtx(overrides: Partial<RequestContext> = {}): RequestContext {
  return {
    correlationId: "test-corr",
    method: "GET",
    path: "/",
    query: new URLSearchParams(),
    headers: {},
    params: {},
    ...overrides,
  };
}

describe("Fleet Devices, RMM & First-Party Agent BFF routes", () => {
  it("supports RMM connection CRUD, test, client mapping, and fixture-backed sync", async () => {
    const repo = SqliteFleetDevicesRepository.open(":memory:");
    try {
      const mockNinja: RmmVendorAdapter = {
        vendor: "ninjaone",
        source: "ninjaone",
        supportsEndpoints: true,
        supportsNetwork: true,
        supportsScriptDispatch: true,
        async test() {
          return { ok: true, message: "Connected to NinjaOne fixture", capabilities: ["endpoints", "network"] };
        },
        async listOrganisations() {
          return [{ externalOrgId: "org-1", externalOrgName: "Contoso Example" }];
        },
        async listDevices() {
          return [
            {
              externalId: "ninja-dev-1",
              kind: "workstation",
              platform: "windows",
              hostname: "WKSTN-01.contoso.example",
              serial: "SN-999",
              osName: "Windows 11 Pro",
              osVersion: "10.0.26100",
            },
          ];
        },
        async getDeviceFacts() {
          return [
            {
              factKind: "av-edr",
              checkId: "WIN-EDR-001",
              status: "pass",
              summary: "Defender for Endpoint active",
              currentValue: "Active",
              recommendedValue: "Active",
              observedAt: "2026-12-09T12:00:00.000Z",
            },
          ];
        },
      };

      const routes = createFleetDevicesRoutes({
        repo,
        adapters: createDefaultAdapterRegistry({ ninjaone: mockNinja }),
        resolveCaller: () => ADMIN_CALLER,
        now: () => "2026-12-09T12:00:00.000Z",
      });

      const created = await findRoute(routes, "POST", "/v1/integrations/rmm/connections").handler(
        makeCtx({
          body: {
            vendor: "ninjaone",
            displayName: "NinjaOne Production",
            baseUrl: "https://app.ninjarmm.example",
            secretRef: "keystore://rmm/ninja",
          },
        }),
      );
      expect(created.status).toBe(201);
      const connId = (created.body as { id: string }).id;

      const tested = await findRoute(routes, "POST", "/v1/integrations/rmm/connections/:connectionId/test").handler(
        makeCtx({ params: { connectionId: connId } }),
      );
      expect(tested.status).toBe(200);
      expect((tested.body as { ok: boolean }).ok).toBe(true);

      const mapped = await findRoute(routes, "PUT", "/v1/integrations/rmm/connections/:connectionId/client-map").handler(
        makeCtx({
          params: { connectionId: connId },
          body: {
            items: [
              {
                externalOrgId: "org-1",
                externalOrgName: "Contoso Example",
                tenantId: "tenant-1",
                role: "both",
              },
            ],
          },
        }),
      );
      expect(mapped.status).toBe(200);

      const synced = await findRoute(routes, "POST", "/v1/integrations/rmm/connections/:connectionId/sync").handler(
        makeCtx({ params: { connectionId: connId } }),
      );
      expect(synced.status).toBe(200);
      expect((synced.body as { syncedDevices: number; syncedFacts: number }).syncedDevices).toBe(1);
      expect((synced.body as { syncedDevices: number; syncedFacts: number }).syncedFacts).toBe(1);

      const listed = await findRoute(routes, "GET", "/v1/tenants/:tenantId/fleet-devices").handler(
        makeCtx({ params: { tenantId: "tenant-1" } }),
      );
      expect(listed.status).toBe(200);
      const devices = (listed.body as { items: Array<{ hostname: string; facts: unknown[] }> }).items;
      expect(devices).toHaveLength(1);
      expect(devices[0]?.hostname).toBe("WKSTN-01.contoso.example");
      expect(devices[0]?.facts).toHaveLength(1);
    } finally {
      repo.close();
    }
  });

  it("enrols a first-party portal agent, accepts authenticated posture check-ins, and blocks revoked agents", async () => {
    const repo = SqliteFleetDevicesRepository.open(":memory:");
    try {
      const routes = createFleetDevicesRoutes({
        repo,
        resolveCaller: () => ADMIN_CALLER,
        now: () => "2026-12-09T12:00:00.000Z",
      });

      const tokRes = await findRoute(routes, "POST", "/v1/tenants/:tenantId/agents/enrolment-tokens").handler(
        makeCtx({
          params: { tenantId: "tenant-1" },
          body: { label: "Linux Servers Pilot", maxUses: 5, expiresInHours: 48 },
        }),
      );
      expect(tokRes.status).toBe(201);
      const plaintextToken = (tokRes.body as { plaintextToken: string }).plaintextToken;
      expect(plaintextToken.startsWith("agtok_")).toBe(true);

      // Enrol using the token (no operator session needed)
      const enrolRes = await findRoute(routes, "POST", "/v1/agent/enrol").handler(
        makeCtx({
          body: {
            enrolmentToken: plaintextToken,
            hostname: "web-01.contoso.example",
            serial: "LNX-001",
            kind: "server",
            platform: "linux",
            osName: "Ubuntu 24.04 LTS",
            osVersion: "24.04.1",
            agentVersion: "0.1.0",
          },
        }),
      );
      expect(enrolRes.status).toBe(201);
      const enrolled = enrolRes.body as { agentId: string; deviceId: string; agentSecret: string };
      expect(enrolled.agentSecret.startsWith("agsec_")).toBe(true);

      // Check in with valid X-Agent-Token
      const checkinRes = await findRoute(routes, "POST", "/v1/agent/checkin").handler(
        makeCtx({
          headers: { "x-agent-token": enrolled.agentSecret },
          body: {
            agentId: enrolled.agentId,
            agentVersion: "0.1.0",
            facts: [
              {
                factKind: "ssh-hardening",
                checkId: "LNX-SSH-001",
                status: "pass",
                summary: "PermitRootLogin=no, PasswordAuthentication=no",
              },
            ],
            findings: [
              {
                checkId: "LNX-FW-001",
                status: "Pass",
                setting: "Host firewall (ufw) active",
                currentValue: "active",
                recommendedValue: "active",
              },
            ],
          },
        }),
      );
      expect(checkinRes.status).toBe(200);
      expect((checkinRes.body as { acceptedFacts: number; acceptedFindings: number }).acceptedFacts).toBe(1);
      expect((checkinRes.body as { acceptedFacts: number; acceptedFindings: number }).acceptedFindings).toBe(1);

      // Revoke agent
      const revokeRes = await findRoute(routes, "POST", "/v1/tenants/:tenantId/agents/:agentId/revoke").handler(
        makeCtx({ params: { tenantId: "tenant-1", agentId: enrolled.agentId } }),
      );
      expect(revokeRes.status).toBe(200);
      expect((revokeRes.body as { state: string }).state).toBe("revoked");

      // Revoked agent check-in must fail immediately with 401
      await expect(
        findRoute(routes, "POST", "/v1/agent/checkin").handler(
          makeCtx({
            headers: { "x-agent-token": enrolled.agentSecret },
            body: { agentId: enrolled.agentId, agentVersion: "0.1.0" },
          }),
        ),
      ).rejects.toMatchObject({ status: 401 });
    } finally {
      repo.close();
    }
  });
});
