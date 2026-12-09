import { describe, expect, it } from "vitest";
import { defaultTenantEnvironmentProfile } from "@m365-assess/contracts/environment-profile";
import { ALL_TENANTS, tenantScope } from "../rbac/scope.js";
import type { Caller } from "../rbac/authorize.js";
import type { RequestContext, Route } from "../server.js";
import { AppError } from "../errors.js";
import {
  ENVIRONMENT_PROFILE_PATH,
  ENVIRONMENT_PROFILE_PERMISSIONS,
  createEnvironmentProfileRoutes,
  type EnvironmentProfileStore,
  type EnvironmentProfileStoreRecord,
} from "./environment-profile.js";

function memoryStore(): EnvironmentProfileStore {
  const rows = new Map<string, EnvironmentProfileStoreRecord>();
  return {
    async getProfile(tenantId) {
      return rows.get(tenantId);
    },
    async upsertProfile(input) {
      const record: EnvironmentProfileStoreRecord = {
        ...input,
        updatedAt: input.updatedAt ?? "2026-12-08T12:00:00.000Z",
      };
      rows.set(input.tenantId, record);
      return record;
    },
  };
}

function makeCaller(overrides: Partial<Caller> = {}): Caller {
  return {
    roles: ["admin"],
    userId: "op-1",
    permissions: [ENVIRONMENT_PROFILE_PERMISSIONS.read, ENVIRONMENT_PROFILE_PERMISSIONS.write],
    tenantScope: ALL_TENANTS,
    ...overrides,
  };
}

function findHandler(routes: Route[], method: string, path: string) {
  const match = routes.find((r) => r.method === method && r.path === path);
  if (!match) throw new Error(`Missing route ${method} ${path}`);
  return match.handler;
}

function ctx(params: Record<string, string>, body?: unknown): RequestContext {
  return {
    method: "GET",
    url: ENVIRONMENT_PROFILE_PATH,
    headers: {},
    params,
    query: new URLSearchParams(),
    body,
    correlationId: "corr-1",
  } as unknown as RequestContext;
}

describe("environment-profile routes", () => {
  it("returns default MSP profile with isDefault=true when unsaved, then saves and reloads", async () => {
    const store = memoryStore();
    const routes = createEnvironmentProfileRoutes({
      store,
      resolveCaller: () => makeCaller(),
      now: () => "2026-12-08T18:00:00.000Z",
    });

    const getHandler = findHandler(routes, "GET", ENVIRONMENT_PROFILE_PATH);
    const putHandler = findHandler(routes, "PUT", ENVIRONMENT_PROFILE_PATH);

    const getDefault = await getHandler(ctx({ tenantId: "t-1" }));
    expect(getDefault.status).toBe(200);
    expect(getDefault.body).toEqual(defaultTenantEnvironmentProfile("t-1"));

    const putRes = await putHandler(
      ctx(
        { tenantId: "t-1" },
        {
          surfaces: ["m365", "endpoint-windows", "network", "wireless", "documentation"],
          endpointManagement: "hybrid",
          hasOnPremServers: true,
          serverOs: "both",
          hypervisor: "vmware",
          firewallVendor: "sonicwall-fips",
          networkWirelessVendor: "aruba",
          officeCount: 2,
          regulatedFlags: ["hipaa", "stig-servers"],
          notes: "  Main office + annex  ",
        },
      ),
    );
    expect(putRes.status).toBe(200);
    const saved = putRes.body as Record<string, unknown>;
    expect(saved["isDefault"]).toBe(false);
    expect(saved["surfaces"]).toEqual(
      expect.arrayContaining(["server-windows", "server-linux", "hypervisor", "m365", "network", "wireless"]),
    );
    expect(saved["firewallVendor"]).toBe("sonicwall-fips");
    expect(saved["notes"]).toBe("Main office + annex");
    expect(saved["updatedBy"]).toBe("op-1");

    const getSaved = await getHandler(ctx({ tenantId: "t-1" }));
    expect(getSaved.status).toBe(200);
    expect(getSaved.body).toEqual(saved);
  });

  it("validates enum values and rejects unauthorized or out-of-scope callers", async () => {
    const store = memoryStore();
    let currentCaller: Caller | undefined = makeCaller();
    const routes = createEnvironmentProfileRoutes({
      store,
      resolveCaller: () => currentCaller,
    });

    const getHandler = findHandler(routes, "GET", ENVIRONMENT_PROFILE_PATH);
    const putHandler = findHandler(routes, "PUT", ENVIRONMENT_PROFILE_PATH);

    await expect(
      putHandler(
        ctx(
          { tenantId: "t-1" },
          {
            surfaces: ["m365"],
            endpointManagement: "intune-only",
            hasOnPremServers: false,
            serverOs: "none",
            hypervisor: "none",
            firewallVendor: "unknown-fw",
            networkWirelessVendor: "unifi",
          },
        ),
      ),
    ).rejects.toMatchObject({ status: 400 } satisfies Partial<AppError>);

    currentCaller = makeCaller({ permissions: [ENVIRONMENT_PROFILE_PERMISSIONS.read] });
    await expect(
      putHandler(
        ctx(
          { tenantId: "t-1" },
          {
            surfaces: ["m365"],
            endpointManagement: "intune-only",
            hasOnPremServers: false,
            serverOs: "none",
            hypervisor: "none",
            firewallVendor: "sonicwall",
            networkWirelessVendor: "unifi",
          },
        ),
      ),
    ).rejects.toMatchObject({ status: 403 } satisfies Partial<AppError>);

    currentCaller = makeCaller({ tenantScope: tenantScope(["t-other"]) });
    await expect(getHandler(ctx({ tenantId: "t-1" }))).rejects.toMatchObject({
      status: 403,
    } satisfies Partial<AppError>);

    currentCaller = undefined;
    await expect(getHandler(ctx({ tenantId: "t-1" }))).rejects.toMatchObject({
      status: 401,
    } satisfies Partial<AppError>);
  });
});
