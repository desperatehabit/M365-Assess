// T-0999 — Purview change status API: the UI follows a queued change to applied,
// failed or dry_run. Reads are gated on Purview.Compliance.Read and tenant scope.
import { describe, expect, it } from "vitest";
import { tenantScope } from "../rbac/scope.js";
import type { RequestContext } from "../server.js";
import type { CompliancePolicyChange } from "../repository/purview-compliance.js";
import {
  PURVIEW_CHANGE_ITEM_PATH,
  PURVIEW_CHANGES_PATH,
  createPurviewChangesRoutes,
  type PurviewChangesCaller,
} from "./purview-changes.js";

const TENANT = "tenant-a";
const OTHER = "tenant-b";

function change(overrides: Partial<CompliancePolicyChange>): CompliancePolicyChange {
  return {
    id: "change-1",
    tenantId: TENANT,
    area: "dlp",
    policyId: "Finance DLP",
    at: "2026-12-17T00:00:00.000Z",
    by: "user-1",
    before: null,
    after: { name: "Finance DLP" },
    status: "pending",
    jobId: "job-1",
    statusDetail: null,
    statusAt: "2026-12-17T00:00:00.000Z",
    ...overrides,
  };
}

const ROWS = [
  change({ id: "change-1", status: "applied" }),
  change({ id: "change-2", status: "failed", statusDetail: "New-DlpCompliancePolicy failed: denied" }),
  change({ id: "change-3", area: "retention", policyId: "Keep 7y", status: "pending" }),
];

const repository = {
  async getPolicyChange(tenantId: string, id: string) {
    return ROWS.find((row) => row.tenantId === tenantId && row.id === id);
  },
  async listPolicyChanges(tenantId: string, filter: { area?: string; policyId?: string } = {}) {
    return ROWS.filter(
      (row) =>
        row.tenantId === tenantId &&
        (filter.area === undefined || row.area === filter.area) &&
        (filter.policyId === undefined || row.policyId === filter.policyId),
    );
  },
};

function caller(permissions: string[] = ["Purview.Compliance.Read"]): PurviewChangesCaller {
  return { tenantScope: tenantScope([TENANT]), permissions, userId: "user-1" };
}

function ctx(params: Record<string, string>, query = ""): RequestContext {
  return {
    correlationId: "corr-1",
    method: "GET",
    path: "/",
    query: new URLSearchParams(query),
    headers: {},
    params,
  };
}

function routes(resolve: () => PurviewChangesCaller | undefined = () => caller()) {
  const all = createPurviewChangesRoutes({ repository, resolveCaller: resolve });
  return {
    list: all.find((route) => route.path === PURVIEW_CHANGES_PATH)!,
    get: all.find((route) => route.path === PURVIEW_CHANGE_ITEM_PATH)!,
  };
}

describe("purview change status routes", () => {
  it("returns one change with its status and the worker's reason", async () => {
    const response = await routes().get.handler(ctx({ tenantId: TENANT, changeId: "change-2" }));
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      tenantId: TENANT,
      change: { id: "change-2", status: "failed", statusDetail: "New-DlpCompliancePolicy failed: denied", jobId: "job-1" },
    });
  });

  it("404s an unknown change", async () => {
    await expect(routes().get.handler(ctx({ tenantId: TENANT, changeId: "nope" }))).rejects.toMatchObject({
      status: 404,
      code: "purview.change_not_found",
    });
  });

  it("lists the history newest first and filters by area", async () => {
    const all = await routes().list.handler(ctx({ tenantId: TENANT }));
    expect((all.body as { items: CompliancePolicyChange[] }).items.map((row) => row.id)).toEqual([
      "change-3",
      "change-2",
      "change-1",
    ]);
    const retention = await routes().list.handler(ctx({ tenantId: TENANT }, "area=retention"));
    expect(retention.body).toMatchObject({ totalCount: 1, items: [{ id: "change-3", status: "pending" }] });
    await expect(routes().list.handler(ctx({ tenantId: TENANT }, "area=bogus"))).rejects.toMatchObject({ status: 400 });
  });

  it("requires a caller, the read permission and tenant scope", async () => {
    await expect(routes(() => undefined).get.handler(ctx({ tenantId: TENANT, changeId: "change-1" }))).rejects.toMatchObject({
      status: 401,
    });
    await expect(
      routes(() => caller(["Tenant.Read"])).get.handler(ctx({ tenantId: TENANT, changeId: "change-1" })),
    ).rejects.toMatchObject({ status: 403 });
    await expect(routes().get.handler(ctx({ tenantId: OTHER, changeId: "change-1" }))).rejects.toMatchObject({
      status: 403,
    });
  });
});
