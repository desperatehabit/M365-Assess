// T-0983 — per-tenant remediation inputs: routes, and the values apply sends to the worker.
import { describe, expect, it } from "vitest";
import type { JobEnvelope } from "@m365-assess/contracts";
import { AppError } from "../errors.js";
import { RbacErrorCodes, type Caller } from "../rbac/authorize.js";
import { permissionForEndpoint } from "../rbac/permissions.js";
import { ALL_TENANTS, tenantScope } from "../rbac/scope.js";
import type { RequestContext, Route } from "../server.js";
import { REMEDIATION_INPUT_INVALID, type RemediationInputValue, type StoredRemediationInput } from "../domain/remediation/inputs.js";
import type { RemediationContextCatalog } from "../domain/remediation/context.js";
import {
  REMEDIATION_APPLY_PATH,
  REMEDIATION_PLAN_NOT_FOUND,
  createRemediationRoutes,
  type RemediationActionRecord,
  type RemediationPlanRecord,
} from "./remediation.js";
import {
  REMEDIATION_INPUTS_OPENAPI,
  REMEDIATION_INPUTS_PATH,
  REMEDIATION_INPUT_PERMISSIONS,
  REMEDIATION_INPUT_TENANT_NOT_FOUND,
  REMEDIATION_PLAN_INPUTS_PATH,
  createRemediationInputRoutes,
  type RemediationInputStore,
} from "./remediation-inputs.js";

const TENANT_1 = "11111111-1111-1111-1111-111111111111";
const TENANT_2 = "22222222-2222-2222-2222-222222222222";
const PLAN_ID = "plan-1";

class MemoryInputs implements RemediationInputStore {
  readonly rows = new Map<string, StoredRemediationInput[]>();
  readonly writes: { tenantId: string; actor: string; op: string }[] = [];

  async listInputs(tenantId: string): Promise<readonly StoredRemediationInput[]> {
    return this.rows.get(tenantId) ?? [];
  }

  async setInput(
    tenantId: string,
    input: { check: string; name: string; value: RemediationInputValue },
    actor: string,
  ): Promise<StoredRemediationInput> {
    const row: StoredRemediationInput = { ...input, updatedBy: actor, updatedAt: "2026-11-29T00:00:00.000Z" };
    const others = (this.rows.get(tenantId) ?? []).filter((r) => !(r.check === input.check && r.name === input.name));
    this.rows.set(tenantId, [...others, row]);
    this.writes.push({ tenantId, actor, op: "set" });
    return row;
  }

  async clearInput(tenantId: string, check: string, name: string, actor: string): Promise<boolean> {
    const existing = this.rows.get(tenantId) ?? [];
    const kept = existing.filter((r) => !(r.check === check && r.name === name));
    this.rows.set(tenantId, kept);
    this.writes.push({ tenantId, actor, op: "clear" });
    return kept.length !== existing.length;
  }
}

function planAction(id: string, check: string, parameters?: unknown[]): RemediationActionRecord {
  return {
    id,
    planId: PLAN_ID,
    check,
    command: `Remediate/Scripts/${check}.ps1`,
    target: null,
    state: "planned",
    before: null,
    after: null,
    appliedAt: null,
    appliedBy: null,
    result: parameters ? { mode: "automated", parameters } : { mode: "automated" },
    error: null,
    correlationId: null,
  };
}

const BREAK_GLASS = { name: "BreakGlassAccountId", type: "String[]", mandatory: true, sets: [], validValues: [] };
const NOTIFY = { name: "NotifyAddress", type: "String", mandatory: true, sets: [], validValues: [] };
const ALLOW = { name: "AllowedDomain", type: "String[]", mandatory: false, sets: ["AllowList"], validValues: [] };
const NO_FEDERATION = { name: "DisableFederation", type: "SwitchParameter", mandatory: false, sets: ["Disable"], validValues: [] };

const ACTIONS: RemediationActionRecord[] = [
  planAction("a-ca", "CA-MFA-ADMIN-001.1", [BREAK_GLASS]),
  planAction("a-legacy", "CA-LEGACYAUTH-001.1", [BREAK_GLASS]),
  planAction("a-notify", "DEFENDER-OUTBOUND-001.1", [NOTIFY]),
  planAction("a-federation", "TEAMS-EXTACCESS-003.1", [ALLOW, NO_FEDERATION]),
  planAction("a-plain", "EXO-MAILTIPS-001.1"),
];

const PLAN: RemediationPlanRecord = {
  id: PLAN_ID,
  tenantId: TENANT_1,
  runId: "run-1",
  findingIds: [],
  mode: "automated",
  createdAt: "2026-11-29T00:00:00.000Z",
  createdBy: "operator-1",
};

const planStore = {
  getRemediationPlan: async (planId: string) => (planId === PLAN_ID ? PLAN : undefined),
  listRemediationActions: async (planId: string) => (planId === PLAN_ID ? ACTIONS : []),
};

interface Harness {
  readonly routes: Route[];
  readonly inputs: MemoryInputs;
  readonly permissions: string[];
}

function harness(
  options: {
    caller?: Caller & { userId?: string };
    deny?: string;
    tenants?: string[];
    catalog?: RemediationContextCatalog;
  } = {},
): Harness {
  const inputs = new MemoryInputs();
  const permissions: string[] = [];
  const tenants = options.tenants ?? [TENANT_1, TENANT_2];
  const routes = createRemediationInputRoutes({
    inputs,
    plans: planStore,
    tenantExists: async (tenantId) => tenants.includes(tenantId),
    ...(options.catalog ? { catalog: options.catalog } : {}),
    resolveCaller: () =>
      "caller" in options ? options.caller : { roles: ["admin"], tenantScope: ALL_TENANTS, userId: "operator-1" },
    authorize: (_caller, permission) => {
      permissions.push(permission);
      if (options.deny === permission) {
        throw new AppError(RbacErrorCodes.forbidden, "not permitted to perform this action", 403);
      }
    },
  });
  return { routes, inputs, permissions };
}

function context(params: Record<string, string>, body?: unknown): RequestContext & { body?: unknown } {
  return {
    method: "GET",
    path: "/",
    params,
    query: {},
    headers: {},
    correlationId: "corr-1",
    ...(body === undefined ? {} : { body }),
  } as unknown as RequestContext & { body?: unknown };
}

function route(routes: Route[], method: string, path: string): Route {
  const found = routes.find((r) => r.method === method && r.path === path);
  if (!found) throw new Error(`no route ${method} ${path}`);
  return found;
}

async function failure(run: () => Promise<unknown>): Promise<AppError> {
  try {
    await run();
  } catch (error) {
    if (error instanceof AppError) return error;
    throw error;
  }
  throw new Error("expected the route to fail");
}

describe("PUT and GET /v1/tenants/{id}/remediation-inputs", () => {
  it("stores a tenant-wide value under the caller's name and lists it back", async () => {
    const h = harness();
    const put = route(h.routes, "PUT", REMEDIATION_INPUTS_PATH);
    const saved = (await put.handler(context({ id: TENANT_1 }, { check: "*", name: "BreakGlassAccountId", value: ["id-1", "id-2"] }))) as {
      status: number;
      body: Record<string, unknown>;
    };

    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ tenantId: TENANT_1, check: "*", name: "BreakGlassAccountId", value: ["id-1", "id-2"], updatedBy: "operator-1" });

    const list = (await route(h.routes, "GET", REMEDIATION_INPUTS_PATH).handler(context({ id: TENANT_1 }))) as {
      body: { items: StoredRemediationInput[] };
    };
    expect(list.body.items.map((item) => item.name)).toEqual(["BreakGlassAccountId"]);
  });

  it("clears a value when it is sent as null", async () => {
    const h = harness();
    const put = route(h.routes, "PUT", REMEDIATION_INPUTS_PATH);
    await put.handler(context({ id: TENANT_1 }, { check: "*", name: "NotifyAddress", value: "soc@example.com" }));
    const cleared = (await put.handler(context({ id: TENANT_1 }, { check: "*", name: "NotifyAddress", value: null }))) as {
      body: Record<string, unknown>;
    };

    expect(cleared.body).toMatchObject({ value: null, cleared: true });
    expect(await h.inputs.listInputs(TENANT_1)).toEqual([]);
  });

  it("keeps each tenant's values apart", async () => {
    const h = harness();
    const put = route(h.routes, "PUT", REMEDIATION_INPUTS_PATH);
    await put.handler(context({ id: TENANT_1 }, { check: "*", name: "NotifyAddress", value: "one@example.com" }));
    await put.handler(context({ id: TENANT_2 }, { check: "*", name: "NotifyAddress", value: "two@example.com" }));

    const list = (await route(h.routes, "GET", REMEDIATION_INPUTS_PATH).handler(context({ id: TENANT_2 }))) as {
      body: { items: StoredRemediationInput[] };
    };
    expect(list.body.items.map((item) => item.value)).toEqual(["two@example.com"]);
  });

  it("rejects an invalid write with the field that is wrong, and stores nothing", async () => {
    const h = harness();
    const error = await failure(() =>
      Promise.resolve(route(h.routes, "PUT", REMEDIATION_INPUTS_PATH).handler(context({ id: TENANT_1 }, { check: "*", name: "Bad-Name", value: "v" }))),
    );
    expect(error.status).toBe(400);
    expect(error.code).toBe(REMEDIATION_INPUT_INVALID);
    expect(h.inputs.writes).toEqual([]);
  });

  it("asks for the plan permission to write and the read permission to list", async () => {
    const h = harness();
    await route(h.routes, "PUT", REMEDIATION_INPUTS_PATH).handler(context({ id: TENANT_1 }, { check: "*", name: "NotifyAddress", value: "a@example.com" }));
    await route(h.routes, "GET", REMEDIATION_INPUTS_PATH).handler(context({ id: TENANT_1 }));
    expect(h.permissions).toEqual([REMEDIATION_INPUT_PERMISSIONS.write, REMEDIATION_INPUT_PERMISSIONS.read]);
  });

  it("returns 403 for a caller without the write permission, and stores nothing", async () => {
    const h = harness({ deny: REMEDIATION_INPUT_PERMISSIONS.write });
    const error = await failure(() =>
      Promise.resolve(route(h.routes, "PUT", REMEDIATION_INPUTS_PATH).handler(context({ id: TENANT_1 }, { check: "*", name: "NotifyAddress", value: "a@example.com" }))),
    );
    expect(error.status).toBe(403);
    expect(h.inputs.writes).toEqual([]);
  });

  it("returns 403 for a tenant outside the caller's scope", async () => {
    const h = harness({ caller: { roles: ["operator"], tenantScope: tenantScope([TENANT_2]), userId: "operator-2" } });
    const error = await failure(() => Promise.resolve(route(h.routes, "GET", REMEDIATION_INPUTS_PATH).handler(context({ id: TENANT_1 }))));
    expect(error.status).toBe(403);
  });

  it("returns 404 for a tenant that does not exist, and 401 without a caller", async () => {
    const missing = harness({ tenants: [TENANT_2] });
    const notFound = await failure(() => Promise.resolve(route(missing.routes, "GET", REMEDIATION_INPUTS_PATH).handler(context({ id: TENANT_1 }))));
    expect(notFound.status).toBe(404);
    expect(notFound.code).toBe(REMEDIATION_INPUT_TENANT_NOT_FOUND);

    const anonymous = harness({ caller: undefined });
    const unauthenticated = await failure(() => Promise.resolve(route(anonymous.routes, "GET", REMEDIATION_INPUTS_PATH).handler(context({ id: TENANT_1 }))));
    expect(unauthenticated.status).toBe(401);
  });
});

describe("GET /v1/remediation/plans/{planId}/inputs", () => {
  it("lists only the actions that take an input, with what is missing", async () => {
    const h = harness();
    const response = (await route(h.routes, "GET", REMEDIATION_PLAN_INPUTS_PATH).handler(context({ planId: PLAN_ID }))) as {
      body: { actions: { actionId: string; missing: string[] }[]; missingCount: number; tenantId: string };
    };

    expect(response.body.tenantId).toBe(TENANT_1);
    expect(response.body.actions.map((a) => a.actionId)).toEqual(["a-ca", "a-legacy", "a-notify", "a-federation"]);
    expect(response.body.missingCount).toBe(4);
  });

  it("counts an action with no alternative chosen as waiting, and clears it when one is set", async () => {
    const h = harness();
    const get = route(h.routes, "GET", REMEDIATION_PLAN_INPUTS_PATH);
    const before = (await get.handler(context({ planId: PLAN_ID }))) as {
      body: { actions: { actionId: string; missing: string[]; missingOneOf: string[] }[] };
    };
    const federation = before.body.actions.find((a) => a.actionId === "a-federation");
    expect(federation?.missing).toEqual([]);
    expect(federation?.missingOneOf).toEqual(["AllowedDomain", "DisableFederation"]);

    await route(h.routes, "PUT", REMEDIATION_INPUTS_PATH).handler(
      context({ id: TENANT_1 }, { check: "TEAMS-EXTACCESS-003", name: "AllowedDomain", value: ["partner.example"] }),
    );
    const after = (await get.handler(context({ planId: PLAN_ID }))) as {
      body: { actions: { actionId: string; missingOneOf: string[] }[]; missingCount: number };
    };
    expect(after.body.actions.find((a) => a.actionId === "a-federation")?.missingOneOf).toEqual([]);
    expect(after.body.missingCount).toBe(3);
  });

  it("shows one tenant-wide value satisfying every action that takes it", async () => {
    const h = harness();
    await route(h.routes, "PUT", REMEDIATION_INPUTS_PATH).handler(context({ id: TENANT_1 }, { check: "*", name: "BreakGlassAccountId", value: ["id-1"] }));
    const response = (await route(h.routes, "GET", REMEDIATION_PLAN_INPUTS_PATH).handler(context({ planId: PLAN_ID }))) as {
      body: { actions: { actionId: string; missing: string[]; inputs: { source: string | null }[] }[]; missingCount: number };
    };

    expect(response.body.missingCount).toBe(2);
    expect(response.body.actions.find((a) => a.actionId === "a-ca")?.inputs[0]?.source).toBe("tenant");
    expect(response.body.actions.find((a) => a.actionId === "a-notify")?.missing).toEqual(["NotifyAddress"]);
  });

  it("returns 404 for an unknown plan and 403 for a plan in a tenant outside scope", async () => {
    const h = harness();
    const notFound = await failure(() => Promise.resolve(route(h.routes, "GET", REMEDIATION_PLAN_INPUTS_PATH).handler(context({ planId: "nope" }))));
    expect(notFound.code).toBe(REMEDIATION_PLAN_NOT_FOUND);

    const scoped = harness({ caller: { roles: ["operator"], tenantScope: tenantScope([TENANT_2]), userId: "operator-2" } });
    const forbidden = await failure(() => Promise.resolve(route(scoped.routes, "GET", REMEDIATION_PLAN_INPUTS_PATH).handler(context({ planId: PLAN_ID }))));
    expect(forbidden.status).toBe(403);
  });

  it("enriches actions with control context, parameter descriptions, and directory picker hints (T-0992)", async () => {
    const catalog: RemediationContextCatalog = {
      get: (check) =>
        check.startsWith("CA-MFA-ADMIN-001")
          ? {
              checkInfo: {
                checkId: "CA-MFA-ADMIN-001",
                name: "Require MFA for administrative roles",
                collector: "CA",
                severity: "Critical",
                cisControlId: "5.2.2.1",
                cisProfiles: ["E3 Level 1"],
                rationale: "Admin accounts are high-value targets.",
                impact: "Admins must complete MFA on sign-in.",
                disruptionRisk: true,
                disruptionNote: "Exclude emergency break-glass accounts first.",
                remediationSummary: "Creates a Conditional Access policy requiring MFA for admin roles.",
              },
              parameterDescriptions: {
                BreakGlassAccountId: "Entra user object IDs of emergency access accounts to exclude.",
              },
            }
          : undefined,
    };
    const h = harness({ catalog });
    const response = (await route(h.routes, "GET", REMEDIATION_PLAN_INPUTS_PATH).handler(context({ planId: PLAN_ID }))) as {
      body: {
        actions: {
          actionId: string;
          checkInfo?: { cisControlId?: string | null; rationale?: string | null; remediationSummary?: string | null } | null;
          inputs: { name: string; description?: string | null; picker?: string | null }[];
        }[];
      };
    };

    const ca = response.body.actions.find((a) => a.actionId === "a-ca");
    expect(ca?.checkInfo).toMatchObject({
      cisControlId: "5.2.2.1",
      rationale: "Admin accounts are high-value targets.",
      remediationSummary: "Creates a Conditional Access policy requiring MFA for admin roles.",
    });
    expect(ca?.inputs[0]).toMatchObject({
      name: "BreakGlassAccountId",
      description: "Entra user object IDs of emergency access accounts to exclude.",
      picker: "user",
    });

    const notify = response.body.actions.find((a) => a.actionId === "a-notify");
    expect(notify?.inputs[0]?.picker).toBe("mailbox-upn");
  });
});

describe("apply sends the stored inputs to the worker", () => {
  function applyHarness(stored: StoredRemediationInput[] | undefined) {
    const enqueued: JobEnvelope[] = [];
    const routes = createRemediationRoutes({
      store: planStore,
      queue: {
        enqueue: async (envelope) => {
          enqueued.push(envelope);
          return envelope.jobId;
        },
      },
      resolveCaller: () => ({ roles: ["admin"], tenantScope: ALL_TENANTS }),
      authorize: () => {},
      ...(stored === undefined ? {} : { inputs: { listInputs: async () => stored } }),
    });
    const apply = route(routes, "POST", REMEDIATION_APPLY_PATH);
    return { apply, enqueued };
  }

  function applyContext(body: Record<string, unknown>, key: string): RequestContext {
    return {
      method: "POST",
      path: "/",
      params: { planId: PLAN_ID },
      query: {},
      headers: { "idempotency-key": key },
      correlationId: "corr-1",
      body,
    } as unknown as RequestContext;
  }

  const STORED: StoredRemediationInput[] = [
    { check: "*", name: "BreakGlassAccountId", value: ["id-1", "id-2"], updatedBy: "operator-1", updatedAt: "2026-11-29T00:00:00.000Z" },
    { check: "CA-LEGACYAUTH-001", name: "BreakGlassAccountId", value: ["id-9"], updatedBy: "operator-1", updatedAt: "2026-11-29T00:00:00.000Z" },
  ];

  it("gives each action the values for the inputs it takes, keyed by action", async () => {
    const { apply, enqueued } = applyHarness(STORED);
    await apply.handler(applyContext({ dryRun: true }, "key-1"));

    const payload = enqueued[0]?.payload as unknown as { parameters?: Record<string, unknown> };
    expect(payload.parameters).toEqual({
      "a-ca": { BreakGlassAccountId: ["id-1", "id-2"] },
      "a-legacy": { BreakGlassAccountId: ["id-9"] },
    });
  });

  it("sends values only for the selected actions", async () => {
    const { apply, enqueued } = applyHarness(STORED);
    await apply.handler(applyContext({ dryRun: true, actionIds: ["a-legacy"] }, "key-2"));

    const payload = enqueued[0]?.payload as unknown as { parameters?: Record<string, unknown> };
    expect(payload.parameters).toEqual({ "a-legacy": { BreakGlassAccountId: ["id-9"] } });
  });

  it("omits the block when nothing is stored or no input store is wired", async () => {
    const empty = applyHarness([]);
    await empty.apply.handler(applyContext({ dryRun: true }, "key-3"));
    expect("parameters" in (empty.enqueued[0]?.payload as object)).toBe(false);

    const unwired = applyHarness(undefined);
    await unwired.apply.handler(applyContext({ dryRun: true }, "key-4"));
    expect("parameters" in (unwired.enqueued[0]?.payload as object)).toBe(false);
  });
});

describe("OpenAPI and permission registry", () => {
  it("registers each route with its permission", () => {
    expect(permissionForEndpoint("GET", REMEDIATION_INPUTS_PATH)).toBe(REMEDIATION_INPUT_PERMISSIONS.read);
    expect(permissionForEndpoint("PUT", REMEDIATION_INPUTS_PATH)).toBe(REMEDIATION_INPUT_PERMISSIONS.write);
    expect(permissionForEndpoint("GET", REMEDIATION_PLAN_INPUTS_PATH)).toBe(REMEDIATION_INPUT_PERMISSIONS.read);
  });

  it("publishes the three operations", () => {
    const paths = REMEDIATION_INPUTS_OPENAPI.paths;
    expect(paths["/v1/tenants/{id}/remediation-inputs"].get.operationId).toBe("listTenantRemediationInputs");
    expect(paths["/v1/tenants/{id}/remediation-inputs"].put.operationId).toBe("setTenantRemediationInput");
    expect(paths["/v1/remediation/plans/{planId}/inputs"].get.operationId).toBe("getRemediationPlanInputs");
  });
});
