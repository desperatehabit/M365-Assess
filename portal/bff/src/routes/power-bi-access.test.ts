// T-0978 — Power BI / Fabric access check route.
import { describe, expect, it } from "vitest";
import { createPowerBiAccessRunner, type WorkerRunner } from "../adapters/workers.js";
import { permissionForEndpoint } from "../rbac/permissions.js";
import { ALL_TENANTS, tenantScope } from "../rbac/scope.js";
import type { RequestContext, Route } from "../server.js";
import type { CredentialRecord } from "./credentials.js";
import {
  POWER_BI_ACCESS_CREDENTIAL_NOT_FOUND,
  POWER_BI_ACCESS_OPENAPI,
  POWER_BI_ACCESS_PATH,
  POWER_BI_ACCESS_PERMISSION,
  POWER_BI_ACCESS_TENANT_NOT_FOUND,
  POWER_BI_ACCESS_UNAUTHENTICATED,
  createPowerBiAccessRoutes,
  type PowerBiAccessResult,
  type PowerBiAccessRouteOptions,
} from "./power-bi-access.js";
import type { TenantRecord } from "./tenants.js";

const NOW = "2026-06-01T12:00:00.000Z";
const TENANT_ID = "00000000-0000-0000-0000-000000000001";

function sampleTenant(overrides: Partial<TenantRecord> = {}): TenantRecord {
  return {
    id: TENANT_ID,
    displayName: "Contoso Corp",
    defaultDomain: "contoso.com",
    initialDomain: "contoso.onmicrosoft.com",
    source: "direct",
    status: "active",
    excluded: false,
    excludeReason: null,
    excludeDate: null,
    environment: "commercial",
    lastRunAt: null,
    errorCount: 2,
    lastError: "earlier failure",
    createdAt: NOW,
    updatedAt: NOW,
    deletedAt: null,
    ...overrides,
  };
}

function credential(purpose: "reader" | "operator"): CredentialRecord {
  return {
    id: `cred-${purpose}`,
    tenantId: TENANT_ID,
    authMethod: "certificate-thumbprint",
    clientId: `${purpose}-client`,
    secretRef: `ref://${purpose}`,
    thumbprint: "THUMBPRINT123",
    environment: "commercial",
    expiresOn: "2027-01-01T00:00:00.000Z",
    lastValidated: null,
    createdAt: NOW,
    updatedAt: NOW,
    purpose,
  } as CredentialRecord;
}

const READY: PowerBiAccessResult = {
  tenantId: TENANT_ID,
  testedAt: NOW,
  ready: true,
  summary: "Power BI is set up for assessment: the reader app can read the tenant settings.",
  reader: { clientId: "reader-client", canRead: true, error: null },
  operator: null,
  settings: null,
};

interface Harness {
  readonly routes: Route[];
  readonly calls: { tenantId: string; reader: CredentialRecord; operator?: CredentialRecord }[];
  readonly permissions: string[];
  readonly tenant: TenantRecord | undefined;
}

function createHarness(
  options: {
    tenant?: TenantRecord | undefined;
    credentials?: readonly ("reader" | "operator")[];
    result?: PowerBiAccessResult;
  } = {},
  overrides: Partial<PowerBiAccessRouteOptions> = {},
): Harness {
  const tenant = "tenant" in options ? options.tenant : sampleTenant();
  const purposes = options.credentials ?? ["reader"];
  const calls: Harness["calls"] = [];
  const permissions: string[] = [];

  const routes = createPowerBiAccessRoutes({
    tenantStore: { getTenant: async () => (tenant ? { ...tenant } : undefined) },
    credentialStore: {
      getCredential: async (_tenantId, purpose = "reader") =>
        purposes.includes(purpose) ? credential(purpose) : undefined,
    },
    runner: async (tenantId, reader, operator) => {
      calls.push({ tenantId, reader, operator });
      return options.result ?? READY;
    },
    resolveCaller: () => ({ roles: ["admin"], tenantScope: ALL_TENANTS, userId: "user-1" }),
    authorize: (_caller, permission) => {
      permissions.push(permission);
    },
    ...overrides,
  });
  return { routes, calls, permissions, tenant };
}

function context(id: string = TENANT_ID): RequestContext {
  return {
    method: "POST",
    path: `/v1/tenants/${id}/power-bi-access-check`,
    params: { id },
    query: new URLSearchParams(),
    headers: {},
  };
}

describe("Power BI access check route (T-0978)", () => {
  it("runs the check with the reader credential and returns the worker's result", async () => {
    const h = createHarness();
    const response = await h.routes[0]!.handler(context());

    expect(response.status).toBe(200);
    expect(response.body).toEqual(READY);
    expect(h.calls).toHaveLength(1);
    expect(h.calls[0]!.tenantId).toBe(TENANT_ID);
    expect(h.calls[0]!.reader.clientId).toBe("reader-client");
    expect(h.calls[0]!.operator).toBeUndefined();
    expect(h.permissions).toEqual([POWER_BI_ACCESS_PERMISSION]);
  });

  it("passes the operator credential too when the tenant has one", async () => {
    const h = createHarness({ credentials: ["reader", "operator"] });
    await h.routes[0]!.handler(context());

    expect(h.calls[0]!.reader.clientId).toBe("reader-client");
    expect(h.calls[0]!.operator?.clientId).toBe("operator-client");
  });

  it("returns a not-ready result as 200 and leaves the tenant's connection state alone", async () => {
    // A tenant that has not set up Power BI is not a tenant with a broken connection.
    const notReady: PowerBiAccessResult = {
      ...READY,
      ready: false,
      summary: "Power BI is not set up: the reader app cannot read the tenant settings.",
      reader: { clientId: "reader-client", canRead: false, error: "Fabric refused the request." },
    };
    const h = createHarness({ result: notReady });
    const response = await h.routes[0]!.handler(context());

    expect(response.status).toBe(200);
    expect((response.body as PowerBiAccessResult).ready).toBe(false);
    // The route is given only getTenant and getCredential: it has no way to write either.
    expect(h.tenant?.errorCount).toBe(2);
    expect(h.tenant?.status).toBe("active");
  });

  it("rejects an unauthenticated caller with 401", async () => {
    const h = createHarness({}, { resolveCaller: () => undefined });
    await expect(h.routes[0]!.handler(context())).rejects.toMatchObject({
      code: POWER_BI_ACCESS_UNAUTHENTICATED,
      status: 401,
    });
    expect(h.calls).toHaveLength(0);
  });

  it("rejects a tenant outside the caller's scope with 403", async () => {
    const h = createHarness(
      {},
      { resolveCaller: () => ({ roles: ["admin"], tenantScope: tenantScope(["other-tenant"]) }) },
    );
    await expect(h.routes[0]!.handler(context())).rejects.toMatchObject({ status: 403 });
    expect(h.calls).toHaveLength(0);
  });

  it("returns 404 for an unknown or deleted tenant", async () => {
    const missing = createHarness({ tenant: undefined });
    await expect(missing.routes[0]!.handler(context())).rejects.toMatchObject({
      code: POWER_BI_ACCESS_TENANT_NOT_FOUND,
      status: 404,
    });
    const deleted = createHarness({ tenant: sampleTenant({ deletedAt: NOW }) });
    await expect(deleted.routes[0]!.handler(context())).rejects.toMatchObject({ status: 404 });
  });

  it("returns 404 when the tenant has no reader credential", async () => {
    const h = createHarness({ credentials: [] });
    await expect(h.routes[0]!.handler(context())).rejects.toMatchObject({
      code: POWER_BI_ACCESS_CREDENTIAL_NOT_FOUND,
      status: 404,
    });
    expect(h.calls).toHaveLength(0);
  });

  it("is a POST on the documented path, registered with its permission", () => {
    const h = createHarness();
    expect(h.routes[0]!.method).toBe("POST");
    expect(h.routes[0]!.path).toBe(POWER_BI_ACCESS_PATH);

    const operation = POWER_BI_ACCESS_OPENAPI.paths["/v1/tenants/{id}/power-bi-access-check"].post;
    expect(operation.permission).toBe(POWER_BI_ACCESS_PERMISSION);

    expect(permissionForEndpoint("POST", POWER_BI_ACCESS_PATH)).toBe(POWER_BI_ACCESS_PERMISSION);
  });
});

describe("createPowerBiAccessRunner (T-0978)", () => {
  it("sends the reader block as credential and the operator block as operatorCredential", async () => {
    const jobs: { script: string; job: Record<string, unknown> }[] = [];
    const run = (async (script: string, job: Record<string, unknown>) => {
      jobs.push({ script, job });
      return READY;
    }) as unknown as WorkerRunner;

    await createPowerBiAccessRunner(run)(TENANT_ID, credential("reader"), credential("operator"));

    expect(jobs[0]!.script).toBe("test-powerbi-access.ps1");
    const job = jobs[0]!.job as {
      tenantId: string;
      credential: { credentialRef: string; purpose: string; record: { clientId: string } };
      operatorCredential: { credentialRef: string; purpose: string; record: { clientId: string } };
    };
    expect(job.tenantId).toBe(TENANT_ID);
    expect(job.credential.purpose).toBe("reader");
    expect(job.credential.credentialRef).toBe(`tenants/${TENANT_ID}/credential`);
    expect(job.operatorCredential.purpose).toBe("operator");
    expect(job.operatorCredential.credentialRef).toBe(`tenants/${TENANT_ID}/operator-credential`);
    expect(job.operatorCredential.record.clientId).toBe("operator-client");
  });

  it("omits operatorCredential for a reader-only tenant", async () => {
    const jobs: Record<string, unknown>[] = [];
    const run = (async (_script: string, job: Record<string, unknown>) => {
      jobs.push(job);
      return READY;
    }) as unknown as WorkerRunner;

    await createPowerBiAccessRunner(run)(TENANT_ID, credential("reader"));
    expect("operatorCredential" in jobs[0]!).toBe(false);
  });
});
