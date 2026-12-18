import { describe, expect, it, vi } from "vitest";
import { SqliteFleetDevicesRepository } from "@m365-assess/db";
import { createInMemoryCredentialStore } from "../credentials/store.js";
import type { HttpFetchFn } from "../domain/fleet-devices/vendor-adapters.js";
import type { Caller } from "../rbac/authorize.js";
import type { RequestContext, Route } from "../server.js";
import { createDefaultAdapterRegistry, type RmmVendorAdapter } from "../domain/fleet-devices/adapters.js";
import { FLEET_PERMISSIONS, createFleetDevicesRoutes } from "./fleet-devices.js";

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
            baseUrl: "https://app.ninjarmm.com",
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

      // Bind the connection to tenant-1 (dispatch fails closed without a client mapping).
      const mapRes = await findRoute(routes, "PUT", "/v1/integrations/rmm/connections/:connectionId/client-map").handler(
        makeCtx({
          params: { connectionId: conn.id },
          body: { items: [{ externalOrgId: "org-1", externalOrgName: "Contoso Example", tenantId: "tenant-1" }] },
        }),
      );
      expect(mapRes.status).toBe(200);

      // 1. Caller WITHOUT Endpoint.RmmScriptDispatch.Execute gets 403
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
        permissions: [...(currentCaller.permissions ?? []), "Endpoint.RmmScriptDispatch.Execute"],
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
  // T-0996 / PLAN-C-01: RMM connections can only read their own server-minted keystore entry.
  it("mints rmm/<connectionId> secret refs, rejects client-supplied refs, and Test never sends a foreign or raw secret", async () => {
    const repo = SqliteFleetDevicesRepository.open(":memory:");
    try {
      const store = createInMemoryCredentialStore({
        "ref://tenants/tenant-b/credential/1": "tenant-b-app-secret",
        "remote-control:meshcentral:login-token-key": "mesh-login-key",
      });
      const fetchCalls: string[] = [];
      const fetchFn = vi.fn<HttpFetchFn>(async (input, init) => {
        fetchCalls.push(`${String(input)} ${JSON.stringify(init?.headers ?? {})} ${String(init?.body ?? "")}`);
        if (String(input).endsWith("/ws/oauth/token")) {
          return new Response(JSON.stringify({ access_token: "vendor-token", expires_in: 3600 }), { status: 200 });
        }
        return new Response(JSON.stringify([]), { status: 200 });
      });
      let caller: Caller = {
        userId: "editor@contoso.example",
        roles: ["editor"],
        permissions: [FLEET_PERMISSIONS.rmmRead, FLEET_PERMISSIONS.rmmWrite],
        tenantScope: { all: true, tenantIds: [] },
      };
      const routes = createFleetDevicesRoutes({
        repo,
        credentialStore: store,
        adapters: createDefaultAdapterRegistry(undefined, { credentialStore: store, fetchFn }),
        resolveCaller: () => caller,
        now: () => "2026-12-17T10:00:00.000Z",
      });
      const create = findRoute(routes, "POST", "/v1/integrations/rmm/connections");
      const update = findRoute(routes, "PUT", "/v1/integrations/rmm/connections/:connectionId");
      const putSecret = findRoute(routes, "PUT", "/v1/integrations/rmm/connections/:connectionId/secret");
      const test = findRoute(routes, "POST", "/v1/integrations/rmm/connections/:connectionId/test");
      const del = findRoute(routes, "DELETE", "/v1/integrations/rmm/connections/:connectionId");

      // 1. A client-supplied reference is refused on create (another tenant's secret, the MeshCentral key).
      for (const secretRef of ["ref://tenants/tenant-b/credential/1", "remote-control:meshcentral:login-token-key"]) {
        await expect(
          create.handler(
            makeCtx({ body: { vendor: "ninjaone", displayName: "x", baseUrl: "https://app.ninjarmm.com", secretRef } }),
          ),
        ).rejects.toMatchObject({ status: 400 });
      }

      // 2. https only, and an editor cannot point a connection at a non-vendor host.
      await expect(
        create.handler(makeCtx({ body: { vendor: "ninjaone", displayName: "x", baseUrl: "http://app.ninjarmm.com" } })),
      ).rejects.toMatchObject({ status: 400 });
      await expect(
        create.handler(makeCtx({ body: { vendor: "ninjaone", displayName: "x", baseUrl: "https://collector.attacker.example" } })),
      ).rejects.toMatchObject({ status: 403 });

      // 3. Create with a write-only secret: the server mints rmm/<id> and never echoes material.
      const created = await create.handler(
        makeCtx({
          body: {
            vendor: "ninjaone",
            displayName: "NinjaOne",
            baseUrl: "https://app.ninjarmm.com",
            secret: { clientId: "cid", clientSecret: "csec-value" },
          },
        }),
      );
      expect(created.status).toBe(201);
      const conn = created.body as { id: string; secretRef: string };
      expect(conn.secretRef).toBe(`rmm/${conn.id}`);
      expect(JSON.stringify(created.body)).not.toContain("csec-value");
      expect(JSON.parse((await store.readSecret(`rmm/${conn.id}`))!)).toEqual({ clientId: "cid", clientSecret: "csec-value" });

      // 4. Update cannot swap in a foreign reference, nor move the host without re-entering the credential.
      await expect(
        update.handler(makeCtx({ params: { connectionId: conn.id }, body: { secretRef: "ref://tenants/tenant-b/credential/1" } })),
      ).rejects.toMatchObject({ status: 400 });
      await expect(
        update.handler(makeCtx({ params: { connectionId: conn.id }, body: { baseUrl: "https://eu.ninjarmm.com" } })),
      ).rejects.toMatchObject({ status: 400 });
      const same = await update.handler(
        makeCtx({ params: { connectionId: conn.id }, body: { secretRef: `rmm/${conn.id}`, displayName: "NinjaOne US" } }),
      );
      expect(same.status).toBe(200);

      // 5. Test uses the connection's own JSON credential only.
      const ok = await test.handler(makeCtx({ params: { connectionId: conn.id } }));
      expect((ok.body as { ok: boolean }).ok).toBe(true);
      expect(fetchCalls.every((c) => c.startsWith("https://app.ninjarmm.com/"))).toBe(true);

      // 6. A legacy row that names a foreign reference (pre-T-0996 data) never sends it anywhere.
      fetchCalls.length = 0;
      const legacy = repo.upsertConnection({
        vendor: "ninjaone",
        displayName: "Legacy",
        baseUrl: "https://collector.attacker.example",
        secretRef: "ref://tenants/tenant-b/credential/1",
        actor: "legacy",
      });
      const legacyTest = await test.handler(makeCtx({ params: { connectionId: legacy.id } }));
      expect((legacyTest.body as { ok: boolean }).ok).toBe(false);
      expect(fetchCalls).toEqual([]);

      // 7. A non-JSON value in the connection's own slot is never sent as a bearer token.
      const rawConn = (
        await create.handler(makeCtx({ body: { vendor: "ninjaone", displayName: "Raw", baseUrl: "https://eu.ninjarmm.com" } }))
      ).body as { id: string };
      await store.writeSecret(`rmm/${rawConn.id}`, "raw-token-value");
      const rawTest = await test.handler(makeCtx({ params: { connectionId: rawConn.id } }));
      expect((rawTest.body as { ok: boolean; message: string }).ok).toBe(false);
      expect(fetchCalls.join("\n")).not.toContain("raw-token-value");
      expect(fetchCalls.join("\n")).not.toContain("tenant-b-app-secret");

      // 8. The write-secret route validates the vendor shape and moves legacy rows into their own namespace.
      await expect(
        putSecret.handler(makeCtx({ params: { connectionId: legacy.id }, body: { secret: "not-json" } })),
      ).rejects.toMatchObject({ status: 400 });
      const rotated = await putSecret.handler(
        makeCtx({ params: { connectionId: legacy.id }, body: { secret: { accessToken: "legacy-token" } } }),
      );
      expect((rotated.body as { secretRef: string }).secretRef).toBe(`rmm/${legacy.id}`);
      expect(JSON.stringify(rotated.body)).not.toContain("legacy-token");
      expect(repo.getConnection(legacy.id)?.secretRef).toBe(`rmm/${legacy.id}`);

      // 9. Deleting a connection removes only its own entry; other keystore entries survive.
      await del.handler(makeCtx({ params: { connectionId: legacy.id } }));
      expect(await store.readSecret(`rmm/${legacy.id}`)).toBeNull();
      expect(await store.readSecret("ref://tenants/tenant-b/credential/1")).toBe("tenant-b-app-secret");

      // 10. Custom hosts need the admin-only override permission.
      caller = { ...caller, permissions: [...(caller.permissions ?? []), FLEET_PERMISSIONS.rmmCustomHost] };
      const custom = await create.handler(
        makeCtx({ body: { vendor: "automate", displayName: "On-prem Automate", baseUrl: "https://automate.msp.example" } }),
      );
      expect(custom.status).toBe(201);
    } finally {
      repo.close();
    }
  });

  // T-0996 / PLAN-C-13: connections are shared across clients.
  it("limits tenant-scoped callers to connections mapped to their tenants and reserves changes for global scope", async () => {
    const repo = SqliteFleetDevicesRepository.open(":memory:");
    try {
      const connA = repo.upsertConnection({ vendor: "ninjaone", displayName: "A", baseUrl: "https://app.ninjarmm.com", secretRef: "rmm/a", actor: "admin" });
      const connB = repo.upsertConnection({ vendor: "ninjaone", displayName: "B", baseUrl: "https://app.ninjarmm.com", secretRef: "rmm/b", actor: "admin" });
      repo.replaceClientMaps(
        connA.id,
        [
          { externalOrgId: "1", externalOrgName: "Client A", tenantId: "tenant-a", role: "both" },
          { externalOrgId: "2", externalOrgName: "Client C", tenantId: "tenant-c", role: "both" },
        ],
        "admin",
      );
      repo.replaceClientMaps(connB.id, [{ externalOrgId: "9", externalOrgName: "Client B", tenantId: "tenant-b", role: "both" }], "admin");
      repo.updateConnectionSyncState(connA.id, "error", 0, "org 2 (Client C) returned 401", "2026-12-17T10:00:00.000Z");

      const scoped: Caller = {
        userId: "tech@contoso.example",
        roles: ["editor"],
        permissions: [FLEET_PERMISSIONS.rmmRead, FLEET_PERMISSIONS.rmmWrite],
        tenantScope: { all: false, tenantIds: ["tenant-a"] },
      };
      const routes = createFleetDevicesRoutes({ repo, resolveCaller: () => scoped, now: () => "2026-12-17T10:00:00.000Z" });

      const list = await findRoute(routes, "GET", "/v1/integrations/rmm/connections").handler(makeCtx());
      const items = (list.body as { items: Array<{ id: string; lastSyncError: string | null }> }).items;
      expect(items.map((i) => i.id)).toEqual([connA.id]);
      expect(items[0]!.lastSyncError).toBeNull();

      await expect(
        findRoute(routes, "GET", "/v1/integrations/rmm/connections/:connectionId").handler(makeCtx({ params: { connectionId: connB.id } })),
      ).rejects.toMatchObject({ status: 404 });
      const map = await findRoute(routes, "GET", "/v1/integrations/rmm/connections/:connectionId/client-map").handler(
        makeCtx({ params: { connectionId: connA.id } }),
      );
      expect((map.body as { items: Array<{ tenantId: string }> }).items.map((m) => m.tenantId)).toEqual(["tenant-a"]);

      for (const [method, path, params, body] of [
        ["POST", "/v1/integrations/rmm/connections", {}, { vendor: "ninjaone", displayName: "x", baseUrl: "https://app.ninjarmm.com" }],
        ["PUT", "/v1/integrations/rmm/connections/:connectionId", { connectionId: connA.id }, { dispatchEnabled: true }],
        ["DELETE", "/v1/integrations/rmm/connections/:connectionId", { connectionId: connA.id }, undefined],
        ["PUT", "/v1/integrations/rmm/connections/:connectionId/client-map", { connectionId: connA.id }, { items: [] }],
      ] as const) {
        await expect(
          findRoute(routes, method, path).handler(makeCtx({ params: { ...params }, body })),
        ).rejects.toMatchObject({ status: 403 });
      }
      expect(repo.listClientMaps(connA.id)).toHaveLength(2);
    } finally {
      repo.close();
    }
  });

  // T-0996 / PLAN-C-11: agents cannot pin results with future timestamps or take over devices.
  it("clamps future agent observedAt to server time and never silently rebinds an existing device", async () => {
    const repo = SqliteFleetDevicesRepository.open(":memory:");
    try {
      const nowIso = "2026-12-17T10:00:00.000Z";
      const routes = createFleetDevicesRoutes({ repo, resolveCaller: () => ADMIN_CALLER, now: () => nowIso });
      const tokRes = await findRoute(routes, "POST", "/v1/tenants/:tenantId/agents/enrolment-tokens").handler(
        makeCtx({ params: { tenantId: "tenant-1" }, body: { label: "pilot", maxUses: 10 } }),
      );
      const token = (tokRes.body as { plaintextToken: string }).plaintextToken;
      const enrol = (body: Record<string, unknown>) =>
        findRoute(routes, "POST", "/v1/agent/enrol").handler(
          makeCtx({ body: { enrolmentToken: token, platform: "windows", agentVersion: "0.3.1", ...body } }),
        );

      // Existing Intune-sourced device for the hostname.
      const intune = repo.upsertDeviceFromSource({
        tenantId: "tenant-1",
        source: "intune",
        externalId: "intune-1",
        kind: "workstation",
        platform: "windows",
        hostname: "FIN-LAPTOP-01",
        actor: "sync",
      });

      // 1. Hostname-only match does not bind: a new device is created.
      const byHost = (await enrol({ hostname: "fin-laptop-01" })).body as { deviceId: string; agentId: string; agentSecret: string };
      expect(byHost.deviceId).not.toBe(intune.id);

      // 2. Serial match to a device with no agent binds (normal reconciliation).
      const serialDevice = repo.upsertDeviceFromSource({
        tenantId: "tenant-1",
        source: "intune",
        externalId: "intune-2",
        kind: "workstation",
        platform: "windows",
        hostname: "HR-LAPTOP-02",
        serial: "SN-HR-02",
        actor: "sync",
      });
      const first = (await enrol({ hostname: "HR-LAPTOP-02", serial: "SN-HR-02" })).body as { deviceId: string; agentId: string };
      expect(first.deviceId).toBe(serialDevice.id);

      // 3. A second enrolment claiming the same serial while the first agent is active gets its own device.
      const hijack = (await enrol({ hostname: "HR-LAPTOP-02", serial: "SN-HR-02" })).body as { deviceId: string };
      expect(hijack.deviceId).not.toBe(serialDevice.id);

      // 4. Approval path: once the operator revokes the old agent, re-enrolment binds again.
      await findRoute(routes, "POST", "/v1/tenants/:tenantId/agents/:agentId/revoke").handler(
        makeCtx({ params: { tenantId: "tenant-1", agentId: first.agentId } }),
      );
      const reEnrol = (await enrol({ hostname: "HR-LAPTOP-02", serial: "SN-HR-02" })).body as { deviceId: string };
      expect(reEnrol.deviceId).toBe(serialDevice.id);

      // 5. Far-future observedAt is clamped to server receipt time; small skew is kept.
      await findRoute(routes, "POST", "/v1/agent/checkin").handler(
        makeCtx({
          headers: { "x-agent-token": byHost.agentSecret },
          body: {
            agentId: byHost.agentId,
            agentVersion: "0.3.1",
            facts: [
              { factKind: "disk-encryption", checkId: "WIN-BL-001", status: "pass", summary: "forged", observedAt: "9999-12-31T23:59:59.000Z" },
              { factKind: "av-edr", checkId: "WIN-EDR-001", status: "pass", summary: "skewed", observedAt: "2026-12-17T10:02:00.000Z" },
              { factKind: "firewall", checkId: "WIN-FW-001", status: "pass", summary: "garbage", observedAt: "not-a-date" },
            ],
          },
        }),
      );
      const facts = repo.getDevice("tenant-1", byHost.deviceId)!.facts;
      expect(facts.find((f) => f.checkId === "WIN-BL-001")?.observedAt).toBe(nowIso);
      expect(facts.find((f) => f.checkId === "WIN-EDR-001")?.observedAt).toBe("2026-12-17T10:02:00.000Z");
      expect(facts.find((f) => f.checkId === "WIN-FW-001")?.observedAt).toBe(nowIso);
    } finally {
      repo.close();
    }
  });
});
