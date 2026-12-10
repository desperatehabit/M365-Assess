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

  it("enforces RMM script allow-list, dispatchEnabled toggle, separate RBAC permission, and archives output into Evidence Locker", async () => {
    const repo = SqliteFleetDevicesRepository.open(":memory:");
    try {
      let currentCaller: Caller = {
        userId: "operator@contoso.example",
        roles: ["editor"],
        permissions: [
          "Integrations.Rmm.Read",
          "Integrations.Rmm.ReadWrite",
          "Endpoint.Fleet.Read",
          "Endpoint.Fleet.ReadWrite",
        ],
        tenantScope: { all: true, tenantIds: [] },
      };

      const archivedBlobs: string[] = [];
      const createdArtifacts: Array<{ id: string; title: string; source: string }> = [];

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
            test: async () => ({ ok: true, message: "ok", capabilities: ["endpoints", "script-dispatch"] }),
            listOrganisations: async () => [],
            listDevices: async () => [],
            getDeviceFacts: async () => [],
            listScripts: async () => [
              { externalScriptId: "700", name: "Enable BitLocker", description: "Enables BitLocker" },
            ],
            runScript: async () => ({ runRef: "run-900" }),
            getScriptResult: async () => ({ state: "succeeded", output: "BitLocker enabled successfully" }),
          }),
        },
        evidenceBlobs: {
          putBlob: async (_tenantId, bytes) => {
            archivedBlobs.push(bytes.toString("utf8"));
            return { sha256: "deadbeef", sizeBytes: bytes.length, storageRef: "blob://deadbeef" };
          },
          getBlob: async () => Buffer.from(""),
          verifyBlob: async () => ({ ok: true, actualSha256: "deadbeef" }),
          deleteBlob: async () => {},
        },
        evidenceStore: {
          createArtifact: async (input) => {
            const art = { id: "ev-rmm-1", title: input.title, source: input.source };
            createdArtifacts.push(art);
            return art as never;
          },
          listArtifacts: async () => [],
          getArtifact: async () => null,
          getArtifactsByControl: async () => [],
          listFreshnessPolicies: async () => [],
          upsertFreshnessPolicy: async () => ({}) as never,
          deleteFreshnessPolicy: async () => false,
        },
        resolveCaller: () => currentCaller,
        now: () => "2026-12-09T19:00:00.000Z",
      });

      // Create connection (dispatchEnabled defaults to false!)
      const connRes = await findRoute(routes, "POST", "/v1/integrations/rmm/connections").handler(
        makeCtx({
          body: {
            vendor: "ninjaone",
            displayName: "NinjaOne Prod",
            baseUrl: "https://app.ninjarmm.example",
            secretRef: "ref://rmm/ninja",
          },
        }),
      );
      expect(connRes.status).toBe(201);
      const conn = connRes.body as { id: string; dispatchEnabled: boolean };
      expect(conn.dispatchEnabled).toBe(false);

      // Sync scripts (all start unapproved)
      const syncScripts = await findRoute(routes, "POST", "/v1/integrations/rmm/connections/:connectionId/scripts/sync").handler(
        makeCtx({ params: { connectionId: conn.id } }),
      );
      expect(syncScripts.status).toBe(200);
      const scripts = (syncScripts.body as { items: Array<{ id: string; approved: boolean }> }).items;
      expect(scripts).toHaveLength(1);
      expect(scripts[0]!.approved).toBe(false);

      // Link a device to the connection
      const dev = repo.upsertDeviceFromSource({
        tenantId: "tenant-1",
        source: "ninjaone",
        externalId: "ext-101",
        connectionId: conn.id,
        kind: "workstation",
        platform: "windows",
        hostname: "WKSTN-01",
        actor: "system",
      });

      // 1. Caller WITHOUT Endpoint.RmmScriptDispatch.ReadWrite gets 403
      await expect(
        findRoute(routes, "POST", "/v1/tenants/:tenantId/fleet-devices/:deviceId/rmm-dispatch").handler(
          makeCtx({
            params: { tenantId: "tenant-1", deviceId: dev.id },
            body: { connectionId: conn.id, scriptId: scripts[0]!.id },
          }),
        ),
      ).rejects.toMatchObject({ status: 403 });

      // Grant dedicated dispatch permission
      currentCaller = {
        ...currentCaller,
        permissions: [...(currentCaller.permissions ?? []), "Endpoint.RmmScriptDispatch.ReadWrite"],
      };

      // 2. Connection with dispatchEnabled=false gets 403
      await expect(
        findRoute(routes, "POST", "/v1/tenants/:tenantId/fleet-devices/:deviceId/rmm-dispatch").handler(
          makeCtx({
            params: { tenantId: "tenant-1", deviceId: dev.id },
            body: { connectionId: conn.id, scriptId: scripts[0]!.id },
          }),
        ),
      ).rejects.toMatchObject({ status: 403 });

      // Enable dispatch on connection
      await findRoute(routes, "PUT", "/v1/integrations/rmm/connections/:connectionId").handler(
        makeCtx({ params: { connectionId: conn.id }, body: { dispatchEnabled: true } }),
      );

      // 3. Unapproved script gets 403
      await expect(
        findRoute(routes, "POST", "/v1/tenants/:tenantId/fleet-devices/:deviceId/rmm-dispatch").handler(
          makeCtx({
            params: { tenantId: "tenant-1", deviceId: dev.id },
            body: { connectionId: conn.id, scriptId: scripts[0]!.id },
          }),
        ),
      ).rejects.toMatchObject({ status: 403 });

      // Approve script on allow-list
      const approveRes = await findRoute(routes, "PUT", "/v1/integrations/rmm/connections/:connectionId/scripts/:scriptId").handler(
        makeCtx({
          params: { connectionId: conn.id, scriptId: scripts[0]!.id },
          body: { approved: true },
        }),
      );
      expect(approveRes.status).toBe(200);
      expect((approveRes.body as { approved: boolean }).approved).toBe(true);

      // 4. Arbitrary scriptText gets 403
      await expect(
        findRoute(routes, "POST", "/v1/tenants/:tenantId/fleet-devices/:deviceId/rmm-dispatch").handler(
          makeCtx({
            params: { tenantId: "tenant-1", deviceId: dev.id },
            body: { connectionId: conn.id, scriptId: scripts[0]!.id, scriptText: "whoami" },
          }),
        ),
      ).rejects.toMatchObject({ status: 403 });

      // 5. All gates satisfied -> 201 + output archived into Evidence Locker!
      const dispatchRes = await findRoute(routes, "POST", "/v1/tenants/:tenantId/fleet-devices/:deviceId/rmm-dispatch").handler(
        makeCtx({
          params: { tenantId: "tenant-1", deviceId: dev.id },
          body: { connectionId: conn.id, scriptId: scripts[0]!.id, checkId: "WIN-DISK-001" },
        }),
      );
      expect(dispatchRes.status).toBe(201);
      const disp = dispatchRes.body as { state: string; output: string; evidenceArtifactId: string | null };
      expect(disp.state).toBe("succeeded");
      expect(disp.output).toContain("BitLocker enabled");
      expect(disp.evidenceArtifactId).toBe("ev-rmm-1");
      expect(archivedBlobs).toHaveLength(1);
      expect(createdArtifacts[0]?.title).toContain("Enable BitLocker");
    } finally {
      repo.close();
    }
  });
});
