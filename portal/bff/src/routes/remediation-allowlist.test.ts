// T-0987 — per-tenant remediation allowlist: routes, and the list plan and apply send to the worker.
import { describe, expect, it } from "vitest";
import type { JobEnvelope } from "@m365-assess/contracts";
import { AppError } from "../errors.js";
import { RbacErrorCodes, type Caller } from "../rbac/authorize.js";
import { permissionForEndpoint } from "../rbac/permissions.js";
import { ALL_TENANTS, tenantScope } from "../rbac/scope.js";
import type { RequestContext, Route } from "../server.js";
import {
  REMEDIATION_APPLY_PATH,
  REMEDIATION_PLANS_PATH,
  createRemediationRoutes,
  type RemediationActionRecord,
  type RemediationPlanRecord,
} from "./remediation.js";
import {
  MAX_ALLOWLIST_LENGTH,
  REMEDIATION_ALLOWLIST_INVALID,
  REMEDIATION_ALLOWLIST_OPENAPI,
  REMEDIATION_ALLOWLIST_PATH,
  REMEDIATION_ALLOWLIST_PERMISSIONS,
  REMEDIATION_ALLOWLIST_TENANT_NOT_FOUND,
  createRemediationAllowlistRoutes,
  parseAllowlistBody,
  type AllowedCheck,
  type RemediationAllowlistStore,
} from "./remediation-allowlist.js";

const TENANT_1 = "11111111-1111-1111-1111-111111111111";
const TENANT_2 = "22222222-2222-2222-2222-222222222222";
const PLAN_ID = "plan-1";

class MemoryAllowlist implements RemediationAllowlistStore {
  readonly lists = new Map<string, AllowedCheck[]>();
  readonly writes: { tenantId: string; actor: string; checks: readonly string[] }[] = [];

  async listAllowed(tenantId: string): Promise<readonly AllowedCheck[]> {
    return this.lists.get(tenantId) ?? [];
  }

  async replaceAllowed(tenantId: string, checks: readonly string[], actor: string): Promise<readonly AllowedCheck[]> {
    this.writes.push({ tenantId, actor, checks });
    const list = checks.map((check) => ({ check, addedBy: actor, addedAt: "2026-11-29T00:00:00.000Z" }));
    this.lists.set(tenantId, list);
    return list;
  }
}

interface Harness {
  readonly routes: Route[];
  readonly allowlist: MemoryAllowlist;
  readonly permissions: string[];
}

function harness(options: { caller?: Caller & { userId?: string }; deny?: string; tenants?: string[] } = {}): Harness {
  const allowlist = new MemoryAllowlist();
  const permissions: string[] = [];
  const tenants = options.tenants ?? [TENANT_1, TENANT_2];
  const routes = createRemediationAllowlistRoutes({
    allowlist,
    tenantExists: async (tenantId) => tenants.includes(tenantId),
    resolveCaller: () =>
      "caller" in options ? options.caller : { roles: ["admin"], tenantScope: ALL_TENANTS, userId: "admin-1" },
    authorize: (_caller, permission) => {
      permissions.push(permission);
      if (options.deny === permission) {
        throw new AppError(RbacErrorCodes.forbidden, "not permitted to perform this action", 403);
      }
    },
  });
  return { routes, allowlist, permissions };
}

function context(params: Record<string, string>, body?: unknown, headers: Record<string, string> = {}): RequestContext {
  return {
    method: "GET",
    path: "/",
    params,
    query: {},
    headers,
    correlationId: "corr-1",
    ...(body === undefined ? {} : { body }),
  } as unknown as RequestContext;
}

function route(routes: Route[], method: string, path: string): Route {
  const found = routes.find((r) => r.method === method && r.path === path);
  if (!found) throw new Error(`no route ${method} ${path}`);
  return found;
}

async function failure(run: () => unknown): Promise<AppError> {
  try {
    await run();
  } catch (error) {
    if (error instanceof AppError) return error;
    throw error;
  }
  throw new Error("expected the route to fail");
}

describe("parseAllowlistBody", () => {
  it("stores the registry check once, sorted", () => {
    expect(parseAllowlistBody({ checks: ["SPO-AUTH-001", "CA-MFA-ALL-001.1", "CA-MFA-ALL-001", " EXO-MAILTIPS-001 "] })).toEqual([
      "CA-MFA-ALL-001",
      "EXO-MAILTIPS-001",
      "SPO-AUTH-001",
    ]);
  });

  it("accepts an empty list: nothing allowed", () => {
    expect(parseAllowlistBody({ checks: [] })).toEqual([]);
  });

  it.each([
    [{}],
    [{ checks: "CA-MFA-ALL-001" }],
    [{ checks: ["not a check"] }],
    [{ checks: ["*"] }],
    [{ checks: [42] }],
    [{ checks: Array.from({ length: MAX_ALLOWLIST_LENGTH + 1 }, (_, i) => `X-Y-${String(i % 1000).padStart(3, "0")}`) }],
  ])("rejects %j", async (body) => {
    const error = await failure(() => parseAllowlistBody(body as Record<string, unknown>));
    expect(error.status).toBe(400);
    expect(error.code).toBe(REMEDIATION_ALLOWLIST_INVALID);
  });
});

describe("GET and PUT /v1/tenants/{id}/remediation-allowlist", () => {
  it("starts empty: nothing may be applied to a tenant until someone chooses it", async () => {
    const h = harness();
    const response = (await route(h.routes, "GET", REMEDIATION_ALLOWLIST_PATH).handler(context({ id: TENANT_1 }))) as {
      status: number;
      body: { tenantId: string; checks: AllowedCheck[] };
    };
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ tenantId: TENANT_1, checks: [] });
  });

  it("replaces the list under the caller's name and returns it", async () => {
    const h = harness();
    const put = route(h.routes, "PUT", REMEDIATION_ALLOWLIST_PATH);
    const response = (await put.handler(context({ id: TENANT_1 }, { checks: ["CA-MFA-ALL-001", "SPO-AUTH-001"] }))) as {
      body: { checks: AllowedCheck[] };
    };
    expect(response.body.checks.map((entry) => [entry.check, entry.addedBy])).toEqual([
      ["CA-MFA-ALL-001", "admin-1"],
      ["SPO-AUTH-001", "admin-1"],
    ]);
    expect(h.allowlist.writes).toEqual([{ tenantId: TENANT_1, actor: "admin-1", checks: ["CA-MFA-ALL-001", "SPO-AUTH-001"] }]);
  });

  it("keeps each tenant's list apart", async () => {
    const h = harness();
    const put = route(h.routes, "PUT", REMEDIATION_ALLOWLIST_PATH);
    await put.handler(context({ id: TENANT_1 }, { checks: ["CA-MFA-ALL-001"] }));
    await put.handler(context({ id: TENANT_2 }, { checks: ["SPO-AUTH-001"] }));
    const list = (await route(h.routes, "GET", REMEDIATION_ALLOWLIST_PATH).handler(context({ id: TENANT_1 }))) as {
      body: { checks: AllowedCheck[] };
    };
    expect(list.body.checks.map((entry) => entry.check)).toEqual(["CA-MFA-ALL-001"]);
  });

  it("needs the apply permission to change the list and the read permission to see it", async () => {
    const h = harness();
    await route(h.routes, "PUT", REMEDIATION_ALLOWLIST_PATH).handler(context({ id: TENANT_1 }, { checks: [] }));
    await route(h.routes, "GET", REMEDIATION_ALLOWLIST_PATH).handler(context({ id: TENANT_1 }));
    expect(h.permissions).toEqual([REMEDIATION_ALLOWLIST_PERMISSIONS.write, REMEDIATION_ALLOWLIST_PERMISSIONS.read]);
    expect(REMEDIATION_ALLOWLIST_PERMISSIONS.write).toBe("Remediation.Apply");
  });

  it("returns 403 without the apply permission, and stores nothing", async () => {
    const h = harness({ deny: REMEDIATION_ALLOWLIST_PERMISSIONS.write });
    const error = await failure(() => route(h.routes, "PUT", REMEDIATION_ALLOWLIST_PATH).handler(context({ id: TENANT_1 }, { checks: ["CA-MFA-ALL-001"] })));
    expect(error.status).toBe(403);
    expect(h.allowlist.writes).toEqual([]);
  });

  it("rejects an invalid list and stores nothing", async () => {
    const h = harness();
    const error = await failure(() => route(h.routes, "PUT", REMEDIATION_ALLOWLIST_PATH).handler(context({ id: TENANT_1 }, { checks: ["nope"] })));
    expect(error.status).toBe(400);
    expect(h.allowlist.writes).toEqual([]);
  });

  it("returns 403 for a tenant outside scope, 404 for one that does not exist, 401 without a caller", async () => {
    const scoped = harness({ caller: { roles: ["operator"], tenantScope: tenantScope([TENANT_2]), userId: "operator-2" } });
    expect((await failure(() => route(scoped.routes, "GET", REMEDIATION_ALLOWLIST_PATH).handler(context({ id: TENANT_1 })))).status).toBe(403);

    const missing = harness({ tenants: [TENANT_2] });
    const notFound = await failure(() => route(missing.routes, "GET", REMEDIATION_ALLOWLIST_PATH).handler(context({ id: TENANT_1 })));
    expect(notFound.code).toBe(REMEDIATION_ALLOWLIST_TENANT_NOT_FOUND);

    const anonymous = harness({ caller: undefined });
    expect((await failure(() => route(anonymous.routes, "GET", REMEDIATION_ALLOWLIST_PATH).handler(context({ id: TENANT_1 })))).status).toBe(401);
  });
});

describe("plan and apply send the tenant's list to the worker", () => {
  const PLAN: RemediationPlanRecord = {
    id: PLAN_ID,
    tenantId: TENANT_1,
    runId: "run-1",
    findingIds: [],
    mode: "automated",
    createdAt: "2026-11-29T00:00:00.000Z",
    createdBy: "admin-1",
  };
  const ACTIONS: RemediationActionRecord[] = [];

  function remediation(allowed: string[] | undefined) {
    const enqueued: JobEnvelope[] = [];
    const routes = createRemediationRoutes({
      store: {
        getRemediationPlan: async (planId) => (planId === PLAN_ID ? PLAN : undefined),
        listRemediationActions: async () => ACTIONS,
      },
      queue: {
        enqueue: async (envelope) => {
          enqueued.push(envelope);
          return envelope.jobId;
        },
      },
      resolveCaller: () => ({ roles: ["admin"], tenantScope: ALL_TENANTS }),
      authorize: () => {},
      ...(allowed === undefined
        ? {}
        : { allowlist: { listAllowed: async (tenantId: string) => (tenantId === TENANT_1 ? allowed.map((check) => ({ check })) : []) } }),
    });
    return { routes, enqueued };
  }

  function payloadOf(envelope: JobEnvelope | undefined): Record<string, unknown> {
    return (envelope?.payload ?? {}) as unknown as Record<string, unknown>;
  }

  it("a plan job carries the list", async () => {
    const { routes, enqueued } = remediation(["CA-MFA-ALL-001", "SPO-AUTH-001"]);
    await route(routes, "POST", REMEDIATION_PLANS_PATH).handler(context({}, { tenantId: TENANT_1, runId: "run-1" }));
    expect(payloadOf(enqueued[0])["allowlist"]).toEqual(["CA-MFA-ALL-001", "SPO-AUTH-001"]);
  });

  it("an apply job carries the list as it is when applying, not as it was when planning", async () => {
    const allowed = ["CA-MFA-ALL-001", "SPO-AUTH-001"];
    const { routes, enqueued } = remediation(allowed);
    allowed.pop();
    await route(routes, "POST", REMEDIATION_APPLY_PATH).handler(
      context({ planId: PLAN_ID }, { dryRun: true }, { "idempotency-key": "key-1" }),
    );
    expect(payloadOf(enqueued[0])["allowlist"]).toEqual(["CA-MFA-ALL-001"]);
  });

  it("a tenant with nothing chosen sends an empty list, which allows nothing", async () => {
    const { routes, enqueued } = remediation([]);
    await route(routes, "POST", REMEDIATION_PLANS_PATH).handler(context({}, { tenantId: TENANT_1, runId: "run-1" }));
    expect(payloadOf(enqueued[0])["allowlist"]).toEqual([]);
  });

  it("sends no list when no allowlist store is wired, leaving the worker on the host file", async () => {
    const { routes, enqueued } = remediation(undefined);
    await route(routes, "POST", REMEDIATION_PLANS_PATH).handler(context({}, { tenantId: TENANT_1, runId: "run-1" }));
    expect("allowlist" in payloadOf(enqueued[0])).toBe(false);
  });
});

describe("OpenAPI and permission registry", () => {
  it("registers both routes with their permissions", () => {
    expect(permissionForEndpoint("GET", REMEDIATION_ALLOWLIST_PATH)).toBe(REMEDIATION_ALLOWLIST_PERMISSIONS.read);
    expect(permissionForEndpoint("PUT", REMEDIATION_ALLOWLIST_PATH)).toBe(REMEDIATION_ALLOWLIST_PERMISSIONS.write);
  });

  it("publishes both operations", () => {
    const item = REMEDIATION_ALLOWLIST_OPENAPI.paths["/v1/tenants/{id}/remediation-allowlist"];
    expect(item.get.operationId).toBe("getTenantRemediationAllowlist");
    expect(item.put.operationId).toBe("setTenantRemediationAllowlist");
  });
});
