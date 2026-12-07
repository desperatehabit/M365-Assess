import { describe, expect, it, vi } from "vitest";
import type { JobQueueSnapshot } from "../jobs/queue.js";
import type { Caller } from "../rbac/authorize.js";
import { ALL_TENANTS, tenantScope } from "../rbac/scope.js";
import type { RequestContext, RouteHandler } from "../server.js";
import {
  JOBS_CANCEL_PATH,
  JOBS_LIST_PATH,
  JOBS_OPENAPI,
  JOBS_PERMISSIONS,
  createJobRoutes,
} from "./jobs.js";

const TENANT_A = "11111111-1111-1111-1111-111111111111";
const TENANT_B = "22222222-2222-2222-2222-222222222222";

const SNAPSHOT: JobQueueSnapshot = {
  poolSize: 2,
  active: [
    {
      jobId: "job-apply-1",
      jobType: "remediation",
      tenantId: TENANT_A,
      runId: "run-1",
      state: "running",
      createdAt: "2026-12-07T12:00:00.000Z",
      startedAt: "2026-12-07T12:00:01.000Z",
      finishedAt: null,
      operation: "apply",
      dryRun: false,
      sections: [],
      planId: "plan-1",
      actionIds: ["act-1", "act-2"],
      check: null,
      reason: "CIS hardening",
      error: null,
    },
  ],
  queued: [
    {
      jobId: "job-assess-2",
      jobType: "assessment",
      tenantId: TENANT_B,
      runId: "run-2",
      state: "queued",
      createdAt: "2026-12-07T12:00:05.000Z",
      startedAt: null,
      finishedAt: null,
      operation: null,
      dryRun: false,
      sections: ["Security", "Email"],
      planId: null,
      actionIds: [],
      check: null,
      reason: null,
      error: null,
    },
  ],
  recent: [
    {
      jobId: "job-plan-0",
      jobType: "remediation",
      tenantId: TENANT_A,
      runId: "run-1",
      state: "succeeded",
      createdAt: "2026-12-07T11:58:00.000Z",
      startedAt: "2026-12-07T11:58:01.000Z",
      finishedAt: "2026-12-07T11:58:15.000Z",
      operation: "plan",
      dryRun: false,
      sections: [],
      planId: "plan-1",
      actionIds: [],
      check: null,
      reason: null,
      error: null,
    },
  ],
};

function makeCtx(overrides: Partial<RequestContext> = {}): RequestContext {
  return {
    correlationId: "corr-1",
    method: "GET",
    path: JOBS_LIST_PATH,
    query: new URLSearchParams(),
    headers: {},
    params: {},
    ...overrides,
  } as RequestContext;
}

describe("GET /v1/jobs and POST /v1/jobs/:jobId/cancel", () => {
  it("lists enriched jobs scoped to caller tenants", async () => {
    const cancel = vi.fn(async () => true);
    const caller: Caller = { roles: ["viewer"], tenantScope: tenantScope([TENANT_A]), userId: "u1" };
    const routes = createJobRoutes({
      queue: { snapshot: () => SNAPSHOT, cancel },
      tenantName: async (id) => (id === TENANT_A ? "Contoso" : "Fabrikam"),
      listPlanActionChecks: async () => new Map([["act-1", "DEFENDER-SAFEATTACH-001.1"], ["act-2", "EXO-MAILTIPS-001.1"]]),
      resolveCaller: () => caller,
      authorize: () => undefined,
    });

    const getHandler = routes.find((r) => r.method === "GET" && r.path === JOBS_LIST_PATH)!.handler as RouteHandler;
    const res = await getHandler(makeCtx());
    expect(res.status).toBe(200);
    const body = res.body as { activeCount: number; queuedCount: number; active: Array<{ label: string; tenantName: string }>; queued: unknown[]; recent: Array<{ label: string }> };
    expect(body.activeCount).toBe(1);
    expect(body.queuedCount).toBe(0); // TENANT_B filtered out by scope!
    expect(body.active[0]!.label).toBe("Apply fix · DEFENDER-SAFEATTACH-001, EXO-MAILTIPS-001");
    expect(body.active[0]!.tenantName).toBe("Contoso");
    expect(body.recent[0]!.label).toBe("Sync remediation plan");
  });

  it("cancels an in-scope queued or active job and rejects out-of-scope cancel", async () => {
    const cancel = vi.fn(async () => true);
    const caller: Caller = { roles: ["admin"], tenantScope: tenantScope([TENANT_A]), userId: "u1" };
    const routes = createJobRoutes({
      queue: { snapshot: () => SNAPSHOT, cancel },
      resolveCaller: () => caller,
      authorize: () => undefined,
    });
    const cancelHandler = routes.find((r) => r.method === "POST" && r.path === JOBS_CANCEL_PATH)!.handler as RouteHandler;

    const ok = await cancelHandler(makeCtx({ method: "POST", path: JOBS_CANCEL_PATH, params: { jobId: "job-apply-1" } }));
    expect(ok.status).toBe(200);
    expect(cancel).toHaveBeenCalledWith("job-apply-1");

    await expect(
      cancelHandler(makeCtx({ method: "POST", path: JOBS_CANCEL_PATH, params: { jobId: "job-assess-2" } })),
    ).rejects.toMatchObject({ status: 403 });
  });

  it("declares permissions in OpenAPI fragment", () => {
    expect(JOBS_OPENAPI["/v1/jobs"].get.permission).toBe(JOBS_PERMISSIONS.read);
    expect(JOBS_OPENAPI["/v1/jobs/{jobId}/cancel"].post.permission).toBe(JOBS_PERMISSIONS.write);
  });

  it("returns all tenants when caller has ALL_TENANTS", async () => {
    const caller: Caller = { roles: ["admin"], tenantScope: ALL_TENANTS, userId: "admin" };
    const routes = createJobRoutes({
      queue: { snapshot: () => SNAPSHOT, cancel: async () => true },
      resolveCaller: () => caller,
      authorize: () => undefined,
    });
    const getHandler = routes.find((r) => r.method === "GET" && r.path === JOBS_LIST_PATH)!.handler as RouteHandler;
    const res = await getHandler(makeCtx());
    const body = res.body as { activeCount: number; queuedCount: number };
    expect(body.activeCount).toBe(1);
    expect(body.queuedCount).toBe(1);
  });

  it("replaces generic remediation apply failure message with per-check errors", async () => {
    const failedSnap: JobQueueSnapshot = {
      poolSize: 2,
      activeCount: 0,
      queuedCount: 0,
      active: [],
      queued: [],
      recent: [
        {
          jobId: "job-apply-fail",
          jobType: "remediation",
          tenantId: TENANT_A,
          runId: "run-1",
          state: "failed",
          createdAt: "2026-12-07T10:00:00.000Z",
          startedAt: "2026-12-07T10:00:01.000Z",
          finishedAt: "2026-12-07T10:00:20.000Z",
          operation: "apply",
          planId: "plan-1",
          actionIds: ["act-1", "act-2"],
          dryRun: false,
          sections: [],
          check: null,
          reason: "Batch fix",
          error: "one or more remediation actions failed",
        },
      ],
    };
    const caller: Caller = { roles: ["viewer"], tenantScope: tenantScope([TENANT_A]), userId: "u1" };
    const routes = createJobRoutes({
      queue: { snapshot: () => failedSnap, cancel: async () => false },
      listPlanActionChecks: async () =>
        new Map([
          ["act-1", "ENTRA-CONSENT-002.1"],
          ["act-2", "SPO-SHARING-001.1"],
        ]),
      listPlanActionErrors: async () =>
        new Map([
          ["act-1", "Pass -ReviewerId."],
          ["act-2", null],
        ]),
      resolveCaller: () => caller,
      authorize: () => undefined,
    });
    const getHandler = routes.find((r) => r.method === "GET" && r.path === JOBS_LIST_PATH)!.handler as RouteHandler;
    const res = await getHandler(makeCtx());
    const body = res.body as { recent: Array<{ error: string | null }> };
    expect(body.recent[0]!.error).toBe("ENTRA-CONSENT-002: Pass -ReviewerId.");
  });
});
