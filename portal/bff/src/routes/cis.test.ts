import type { CisDecisionRecord, CisRecommendation, CisRunRef, CisWorksheetView } from "@m365-assess/contracts/cis";
import { describe, expect, it } from "vitest";
import type { CisFindingInput } from "../domain/cis-benchmark/merge.js";
import { ALL_TENANTS, tenantScope } from "../rbac/scope.js";
import type { Caller } from "../rbac/authorize.js";
import type { Route, RouteHandler, RouteResponse } from "../server.js";
import {
  CIS_BASELINE_PATH,
  CIS_MAX_RUNS_READ,
  CIS_OPENAPI,
  CIS_PATH,
  CIS_PERMISSIONS,
  CIS_RECOMMENDATION_NOT_FOUND,
  CIS_RECOMMENDATIONS_BULK_PATH,
  CIS_RECOMMENDATION_PATH,
  CIS_REPORT_PATH,
  CIS_RUN_NOT_FOUND,
  createCisRoutes,
  type CisStore,
} from "./cis.js";

const TENANT_A = "11111111-1111-1111-1111-111111111111";
const TENANT_B = "22222222-2222-2222-2222-222222222222";
const NOW = "2026-11-29T12:00:00.000Z";

class MemoryStore implements CisStore {
  decisions = new Map<string, CisDecisionRecord>();
  baselines = new Map<string, string | null>();
  cleared: string[] = [];
  async listDecisions(tenantId: string) {
    return [...this.decisions.values()].filter((entry) => entry.tenantId === tenantId);
  }
  async upsertDecision(decision: CisDecisionRecord) {
    this.decisions.set(`${decision.tenantId}:${decision.recommendationId}`, decision);
    return decision;
  }
  async deleteDecision(tenantId: string, recommendationId: string, actor: string) {
    this.cleared.push(actor);
    return this.decisions.delete(`${tenantId}:${recommendationId}`);
  }
  async getBaselineRunId(tenantId: string) {
    return this.baselines.get(tenantId) ?? null;
  }
  async setBaselineRunId(tenantId: string, runId: string | null) {
    this.baselines.set(tenantId, runId);
  }
}

const CATALOG: readonly CisRecommendation[] = [
  { id: "1.1.1", title: "Cloud-only admins", section: "1", level: 1, licence: "E3", profiles: ["E3-L1"], checkIds: ["A-001"] },
  { id: "1.3.8", title: "Sways are not shared", section: "1", level: 2, licence: "E3", profiles: ["E3-L2"], checkIds: ["SWAY-001"] },
  { id: "7.2.10", title: "Verification code", section: "7", level: 1, licence: "E3", profiles: ["E3-L1"], checkIds: ["SPO-006"] },
];

const RUNS: readonly CisRunRef[] = [
  { id: "run-3", finishedAt: "2026-11-29T10:00:00.000Z", sections: ["Collaboration"] },
  { id: "run-2", finishedAt: "2026-11-25T10:00:00.000Z", sections: ["Identity", "Collaboration"] },
  { id: "run-1", finishedAt: "2026-11-20T10:00:00.000Z", sections: ["Identity", "Collaboration"] },
];

const FINDINGS: Readonly<Record<string, readonly CisFindingInput[]>> = {
  "run-3": [{ checkId: "SPO-006.1", status: "Pass", controlName: "Verification code", currentValue: "15 days" }],
  "run-2": [
    { checkId: "A-001.1", status: "Pass", controlName: "Admins", currentValue: "0 synced" },
    { checkId: "SPO-006.1", status: "Warning", controlName: "Verification code", currentValue: "30 days" },
  ],
  "run-1": [
    { checkId: "A-001.1", status: "Fail", controlName: "Admins", currentValue: "2 synced" },
    { checkId: "SPO-006.1", status: "Warning", controlName: "Verification code", currentValue: "30 days" },
    { checkId: "SWAY-001.1", status: "Review", controlName: "Sway", currentValue: "No API" },
  ],
};

function harness(
  caller: Caller = { roles: ["admin"], tenantScope: ALL_TENANTS, userId: "consultant-1" },
  runs: readonly CisRunRef[] = RUNS,
) {
  const store = new MemoryStore();
  const seenPermissions: string[] = [];
  const findingReads: string[] = [];
  const routes = createCisRoutes({
    store,
    runs: {
      listRuns: async (tenantId) => (tenantId === TENANT_A ? runs : []),
      listFindings: async (_tenantId, runId) => {
        findingReads.push(runId);
        return FINDINGS[runId] ?? [];
      },
    },
    catalog: () => CATALOG,
    tenantName: async (tenantId) => (tenantId === TENANT_A ? "Contoso" : null),
    resolveCaller: () => caller,
    authorize: (_caller, permission) => {
      seenPermissions.push(permission);
    },
    now: () => NOW,
  });
  return { routes, store, seenPermissions, findingReads };
}

function invoke(
  routes: readonly Route[],
  method: string,
  path: string,
  overrides: { params?: Record<string, string>; body?: unknown; query?: URLSearchParams } = {},
): Promise<RouteResponse> {
  const route = routes.find((entry) => entry.method === method && entry.path === path);
  if (!route) throw new Error(`no route ${method} ${path}`);
  const handler = route.handler as RouteHandler;
  return Promise.resolve(
    handler({
      correlationId: "corr-test",
      method,
      path,
      query: overrides.query ?? new URLSearchParams(),
      headers: {},
      params: overrides.params ?? {},
      body: overrides.body,
    } as unknown as Parameters<RouteHandler>[0]),
  );
}

const A = { tenantId: TENANT_A };

describe("CIS worksheet routes (T-0990)", () => {
  it("returns the worksheet under the read permission: newest result per check, oldest run as the baseline", async () => {
    const value = harness();
    const response = await invoke(value.routes, "GET", CIS_PATH, { params: A });
    const body = response.body as CisWorksheetView;
    expect(response.status).toBe(200);
    expect(value.seenPermissions).toEqual([CIS_PERMISSIONS.read]);
    expect(body).toMatchObject({ tenantName: "Contoso", baselineRunId: "run-1", baselineIsDefault: true, latestRunId: "run-3", generatedAt: NOW });
    expect(body.runs.map((run) => run.id)).toEqual(["run-3", "run-2", "run-1"]);
    expect(body.recommendations.map((item) => [item.recommendation.id, item.before, item.status])).toEqual([
      ["1.1.1", "fail", "pass"],
      ["1.3.8", "review", "needs-answer"],
      ["7.2.10", "fail", "pass"],
    ]);
    // The Sway check is only in the oldest run, so all three were read.
    expect(value.findingReads).toEqual(["run-3", "run-2", "run-1"]);
  });

  it("includes baseline findings, recommendedValue, checkContexts, and assessmentSections when available", async () => {
    const store = new MemoryStore();
    const routes = createCisRoutes({
      store,
      runs: {
        listRuns: async () => RUNS,
        listFindings: async (_tenantId, runId) =>
          runId === "run-3"
            ? [{ checkId: "SPO-006.1", status: "Pass", controlName: "Verification code", currentValue: "15 days", recommendedValue: "<= 15 days", collector: "SharePoint", severity: "Medium" }]
            : runId === "run-1"
              ? [{ checkId: "SPO-006.1", status: "Warning", controlName: "Verification code", currentValue: "30 days", recommendedValue: "<= 15 days", collector: "SharePoint", severity: "Medium" }]
              : [],
      },
      catalog: () => CATALOG,
      checkContext: (checkId) =>
        checkId === "SPO-006"
          ? {
              checkId: "SPO-006",
              name: "Verification code expiration",
              collector: "SharePoint",
              severity: "Medium",
              rationale: "Shorten guest code lifetime.",
              impact: "Guests re-verify more often.",
              disruptionRisk: false,
              disruptionNote: null,
              remediationSummary: "Sets EmailAttestationReAuthenticationDays to 15.",
            }
          : undefined,
      resolveCaller: () => ({ roles: ["admin"], tenantScope: ALL_TENANTS, userId: "consultant-1" }),
      authorize: () => {},
      now: () => NOW,
    });
    const body = (await invoke(routes, "GET", CIS_PATH, { params: A })).body as CisWorksheetView;
    const rec = body.recommendations.find((item) => item.recommendation.id === "7.2.10")!;
    expect(rec.current.findings[0]?.recommendedValue).toBe("<= 15 days");
    expect(rec.beforeFindings?.[0]?.currentValue).toBe("30 days");
    expect(rec.checkContexts?.[0]?.remediationSummary).toBe("Sets EmailAttestationReAuthenticationDays to 15.");
    expect(rec.assessmentSections).toEqual(["Collaboration"]);
  });

  it("stops reading runs once every check has a result", async () => {
    const value = harness(undefined, [
      { id: "run-full", finishedAt: "2026-11-30T10:00:00.000Z", sections: [] },
      ...RUNS,
    ]);
    FINDINGS_FULL.set();
    try {
      await invoke(value.routes, "GET", CIS_PATH, { params: A });
      // run-full answers every check; only the baseline (run-1) is read besides.
      expect(value.findingReads).toEqual(["run-full", "run-1"]);
    } finally {
      FINDINGS_FULL.clear();
    }
  });

  it("compares against the chosen run, and ignores results older than it", async () => {
    const value = harness();
    value.store.baselines.set(TENANT_A, "run-2");
    const body = (await invoke(value.routes, "GET", CIS_PATH, { params: A })).body as CisWorksheetView;
    expect(body).toMatchObject({ baselineRunId: "run-2", baselineIsDefault: false });
    expect(body.recommendations.map((item) => [item.recommendation.id, item.before, item.status])).toEqual([
      ["1.1.1", "pass", "pass"],
      // Sway was only assessed before the baseline, so it has no result in this window.
      ["1.3.8", "not-assessed", "needs-answer"],
      ["7.2.10", "fail", "pass"],
    ]);
    expect(value.findingReads).not.toContain("run-1");
  });

  it("falls back to the oldest run when the chosen baseline no longer exists", async () => {
    const value = harness();
    value.store.baselines.set(TENANT_A, "run-gone");
    const body = (await invoke(value.routes, "GET", CIS_PATH, { params: A })).body as CisWorksheetView;
    expect(body).toMatchObject({ baselineRunId: "run-1", baselineIsDefault: true });
  });

  it("reads at most a fixed number of runs back", async () => {
    const many: CisRunRef[] = Array.from({ length: CIS_MAX_RUNS_READ + 5 }, (_, index) => ({
      id: `empty-${index}`,
      finishedAt: `2026-10-${String(31 - index).padStart(2, "0")}T00:00:00.000Z`,
      sections: [],
    }));
    const value = harness(undefined, many);
    await invoke(value.routes, "GET", CIS_PATH, { params: A });
    // The cap, plus the baseline (the oldest run), which is always read.
    expect(value.findingReads).toHaveLength(CIS_MAX_RUNS_READ + 1);
  });

  it("returns an empty worksheet for a tenant with no runs", async () => {
    const value = harness();
    const body = (await invoke(value.routes, "GET", CIS_PATH, { params: { tenantId: TENANT_B } })).body as CisWorksheetView;
    expect(body).toMatchObject({ baselineRunId: null, latestRunId: null, runs: [] });
    expect(body.recommendations.every((item) => item.status === "needs-answer" && item.before === null)).toBe(true);
  });

  it("records a decision under the write permission, with who and when", async () => {
    const value = harness();
    const response = await invoke(value.routes, "PUT", CIS_RECOMMENDATION_PATH, {
      params: { ...A, recommendationId: "1.3.8" },
      body: { decision: "implemented", justification: "  Checked in the admin center.  ", evidence: [" Screenshot 12 "], owner: "", reviewDate: null },
    });
    expect(response.status).toBe(200);
    expect(value.seenPermissions).toEqual([CIS_PERMISSIONS.write]);
    expect((response.body as { decision: CisDecisionRecord }).decision).toEqual({
      tenantId: TENANT_A,
      recommendationId: "1.3.8",
      decision: "implemented",
      justification: "Checked in the admin center.",
      evidence: ["Screenshot 12"],
      owner: null,
      reviewDate: null,
      updatedBy: "consultant-1",
      updatedAt: NOW,
    });

    const body = (await invoke(value.routes, "GET", CIS_PATH, { params: A })).body as CisWorksheetView;
    expect(body.recommendations.find((item) => item.recommendation.id === "1.3.8")).toMatchObject({ status: "attested", statusSource: "decision" });
  });

  it("accepts a JSON string body", async () => {
    const value = harness();
    const response = await invoke(value.routes, "PUT", CIS_RECOMMENDATION_PATH, {
      params: { ...A, recommendationId: "1.1.1" },
      body: JSON.stringify({ decision: "not-implemented" }),
    });
    expect(response.status).toBe(200);
  });

  it.each(["accepted-risk", "not-applicable"])("refuses a %s decision without the reason", async (decision) => {
    const value = harness();
    await expect(
      invoke(value.routes, "PUT", CIS_RECOMMENDATION_PATH, { params: { ...A, recommendationId: "1.1.1" }, body: { decision, justification: "   " } }),
    ).rejects.toMatchObject({ status: 400, details: [{ field: "justification", reason: "invalid" }] });
    expect(value.store.decisions.size).toBe(0);
  });

  it.each([
    ["decision", { decision: "maybe" }],
    ["decision", {}],
    ["justification", { decision: "implemented", justification: 7 }],
    ["justification", { decision: "implemented", justification: "x".repeat(4_001) }],
    ["evidence", { decision: "implemented", evidence: "one" }],
    ["evidence", { decision: "implemented", evidence: Array.from({ length: 51 }, () => "e") }],
    ["evidence[0]", { decision: "implemented", evidence: [""] }],
    ["evidence[0]", { decision: "implemented", evidence: ["x".repeat(501)] }],
    ["owner", { decision: "implemented", owner: "x".repeat(201) }],
    ["reviewDate", { decision: "implemented", reviewDate: "next June" }],
    ["reviewDate", { decision: "implemented", reviewDate: "2027-13-45" }],
  ])("refuses an invalid %s", async (field, body) => {
    const value = harness();
    await expect(
      invoke(value.routes, "PUT", CIS_RECOMMENDATION_PATH, { params: { ...A, recommendationId: "1.1.1" }, body }),
    ).rejects.toMatchObject({ status: 400, details: [{ field, reason: "invalid" }] });
  });

  it("refuses a body that is not a JSON object", async () => {
    const value = harness();
    for (const body of ["not json", [], null]) {
      await expect(
        invoke(value.routes, "PUT", CIS_RECOMMENDATION_PATH, { params: { ...A, recommendationId: "1.1.1" }, body }),
      ).rejects.toMatchObject({ status: 400 });
    }
  });

  it("answers 404 for a recommendation the benchmark does not have", async () => {
    const value = harness();
    await expect(
      invoke(value.routes, "PUT", CIS_RECOMMENDATION_PATH, { params: { ...A, recommendationId: "99.9" }, body: { decision: "implemented" } }),
    ).rejects.toMatchObject({ status: 404, code: CIS_RECOMMENDATION_NOT_FOUND });
    await expect(
      invoke(value.routes, "DELETE", CIS_RECOMMENDATION_PATH, { params: { ...A, recommendationId: "99.9" } }),
    ).rejects.toMatchObject({ status: 404, code: CIS_RECOMMENDATION_NOT_FOUND });
  });

  it("clears a decision, and answers 404 when there was none", async () => {
    const value = harness();
    await invoke(value.routes, "PUT", CIS_RECOMMENDATION_PATH, { params: { ...A, recommendationId: "1.3.8" }, body: { decision: "implemented" } });
    const cleared = await invoke(value.routes, "DELETE", CIS_RECOMMENDATION_PATH, { params: { ...A, recommendationId: "1.3.8" } });
    expect(cleared.status).toBe(204);
    expect(value.store.cleared).toEqual(["consultant-1"]);
    const again = await invoke(value.routes, "DELETE", CIS_RECOMMENDATION_PATH, { params: { ...A, recommendationId: "1.3.8" } });
    expect(again.status).toBe(404);
  });

  it("sets the baseline to one of the tenant's runs, or back to the default", async () => {
    const value = harness();
    const set = await invoke(value.routes, "PUT", CIS_BASELINE_PATH, { params: A, body: { runId: "run-2" } });
    expect(set).toMatchObject({ status: 200, body: { baselineRunId: "run-2" } });
    expect(value.store.baselines.get(TENANT_A)).toBe("run-2");
    expect(value.seenPermissions).toEqual([CIS_PERMISSIONS.write]);

    await invoke(value.routes, "PUT", CIS_BASELINE_PATH, { params: A, body: { runId: null } });
    expect(value.store.baselines.get(TENANT_A)).toBeNull();
  });

  it("refuses a baseline that is not a finished run of the tenant", async () => {
    const value = harness();
    await expect(invoke(value.routes, "PUT", CIS_BASELINE_PATH, { params: A, body: { runId: "run-other" } })).rejects.toMatchObject({
      status: 404,
      code: CIS_RUN_NOT_FOUND,
    });
    for (const runId of [7, "", undefined]) {
      await expect(invoke(value.routes, "PUT", CIS_BASELINE_PATH, { params: A, body: { runId } })).rejects.toMatchObject({ status: 400 });
    }
    expect(value.store.baselines.size).toBe(0);
  });

  it("generates the report as Word by default, and as HTML or CSV on request", async () => {
    const value = harness();
    const docx = await invoke(value.routes, "GET", CIS_REPORT_PATH, { params: A });
    expect(docx.status).toBe(200);
    expect(docx.contentType).toBe("application/vnd.openxmlformats-officedocument.wordprocessingml.document");
    expect(docx.headers?.["Content-Disposition"]).toBe(`attachment; filename="CIS-Report-${TENANT_A}-2026-11-29.docx"`);
    // A .docx is a zip: it starts with the local file header signature.
    expect(Buffer.from(docx.raw as Buffer).subarray(0, 2).toString("latin1")).toBe("PK");

    const html = await invoke(value.routes, "GET", CIS_REPORT_PATH, { params: A, query: new URLSearchParams({ format: "html" }) });
    expect(html.contentType).toBe("text/html; charset=utf-8");
    expect(String(html.raw)).toContain("<title>CIS Microsoft 365 Benchmark Report — Contoso</title>");
    expect(String(html.raw)).toContain("Cloud-only admins");

    const csv = await invoke(value.routes, "GET", CIS_REPORT_PATH, { params: A, query: new URLSearchParams({ format: "csv" }) });
    expect(csv.contentType).toBe("text/csv; charset=utf-8");
    expect(csv.headers?.["Content-Disposition"]).toContain(".csv");
    expect(String(csv.raw).split("\r\n")).toHaveLength(CATALOG.length + 2);

    const evidenceJson = await invoke(value.routes, "GET", CIS_REPORT_PATH, { params: A, query: new URLSearchParams({ format: "json" }) });
    expect(evidenceJson.status).toBe(200);
    expect(evidenceJson.contentType).toBe("application/json; charset=utf-8");
    expect(evidenceJson.headers?.["Content-Disposition"]).toBe(`attachment; filename="CIS-Evidence-${TENANT_A}-2026-11-29.json"`);
    const parsedBundle = JSON.parse(String(evidenceJson.raw)) as { schemaVersion: string; controls: Array<{ id: string }> };
    expect(parsedBundle.schemaVersion).toBe("1.0");
    expect(parsedBundle.controls).toHaveLength(CATALOG.length);

    expect(value.seenPermissions).toEqual([CIS_PERMISSIONS.read, CIS_PERMISSIONS.read, CIS_PERMISSIONS.read, CIS_PERMISSIONS.read]);
  });

  it("refuses an unknown report format", async () => {
    const value = harness();
    await expect(
      invoke(value.routes, "GET", CIS_REPORT_PATH, { params: A, query: new URLSearchParams({ format: "pdf" }) }),
    ).rejects.toMatchObject({ status: 400, details: [{ field: "format", reason: "invalid" }] });
  });

  it("refuses a tenant outside the caller's scope on every route", async () => {
    const value = harness({ roles: ["operator"], tenantScope: tenantScope([TENANT_A]), userId: "consultant-2" });
    const outside = { tenantId: TENANT_B };
    await expect(invoke(value.routes, "GET", CIS_PATH, { params: outside })).rejects.toMatchObject({ status: 403 });
    await expect(
      invoke(value.routes, "PUT", CIS_RECOMMENDATION_PATH, { params: { ...outside, recommendationId: "1.1.1" }, body: { decision: "implemented" } }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(invoke(value.routes, "DELETE", CIS_RECOMMENDATION_PATH, { params: { ...outside, recommendationId: "1.1.1" } })).rejects.toMatchObject({ status: 403 });
    await expect(invoke(value.routes, "PUT", CIS_BASELINE_PATH, { params: outside, body: { runId: null } })).rejects.toMatchObject({ status: 403 });
    await expect(invoke(value.routes, "GET", CIS_REPORT_PATH, { params: outside })).rejects.toMatchObject({ status: 403 });
    expect(value.store.decisions.size).toBe(0);
  });

  it("requires a caller, and the permission when no authorizer is injected", async () => {
    const anonymous = createCisRoutes({
      store: new MemoryStore(),
      runs: { listRuns: async () => [], listFindings: async () => [] },
      catalog: () => CATALOG,
      resolveCaller: () => undefined,
    });
    await expect(invoke(anonymous, "GET", CIS_PATH, { params: A })).rejects.toMatchObject({ status: 401 });

    const reader: Caller = { roles: ["reader"], tenantScope: ALL_TENANTS, userId: "reader-1", permissions: [CIS_PERMISSIONS.read] };
    const routes = createCisRoutes({
      store: new MemoryStore(),
      runs: { listRuns: async () => [], listFindings: async () => [] },
      catalog: () => CATALOG,
      resolveCaller: () => reader,
    });
    expect((await invoke(routes, "GET", CIS_PATH, { params: A })).status).toBe(200);
    await expect(
      invoke(routes, "PUT", CIS_RECOMMENDATION_PATH, { params: { ...A, recommendationId: "1.1.1" }, body: { decision: "implemented" } }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(invoke(routes, "PUT", CIS_BASELINE_PATH, { params: A, body: { runId: null } })).rejects.toMatchObject({ status: 403 });
  });

  it("declares a permission for every route in its OpenAPI fragment", () => {
    expect(CIS_OPENAPI["/v1/tenants/{tenantId}/cis"].get.permission).toBe(CIS_PERMISSIONS.read);
    expect(CIS_OPENAPI["/v1/tenants/{tenantId}/cis/report"].get.permission).toBe(CIS_PERMISSIONS.read);
    expect(CIS_OPENAPI["/v1/tenants/{tenantId}/cis/recommendations"].put.permission).toBe(CIS_PERMISSIONS.write);
    expect(CIS_OPENAPI["/v1/tenants/{tenantId}/cis/recommendations/{recommendationId}"].put.permission).toBe(CIS_PERMISSIONS.write);
    expect(CIS_OPENAPI["/v1/tenants/{tenantId}/cis/recommendations/{recommendationId}"].delete.permission).toBe(CIS_PERMISSIONS.write);
    expect(CIS_OPENAPI["/v1/tenants/{tenantId}/cis/baseline"].put.permission).toBe(CIS_PERMISSIONS.write);
  });

  it("saves and clears decisions in bulk across multiple recommendations", async () => {
    const { routes, store } = harness();
    const saved = await invoke(routes, "PUT", CIS_RECOMMENDATIONS_BULK_PATH, {
      params: A,
      body: {
        recommendationIds: ["1.1.1", "1.3.8", "1.1.1"],
        decision: "not-applicable",
        justification: "Excluded for Level 2 scope.",
      },
    });
    expect(saved.status).toBe(200);
    expect((saved.body as { count: number; decisions: CisDecisionRecord[] }).count).toBe(2);
    expect(store.decisions.get(`${TENANT_A}:1.1.1`)?.decision).toBe("not-applicable");
    expect(store.decisions.get(`${TENANT_A}:1.3.8`)?.justification).toBe("Excluded for Level 2 scope.");

    await expect(
      invoke(routes, "PUT", CIS_RECOMMENDATIONS_BULK_PATH, {
        params: A,
        body: { recommendationIds: ["1.3.8"], decision: "not-applicable", justification: "" },
      }),
    ).rejects.toMatchObject({ status: 400 });

    await expect(
      invoke(routes, "PUT", CIS_RECOMMENDATIONS_BULK_PATH, {
        params: A,
        body: { recommendationIds: ["9.9.9"], decision: "not-applicable", justification: "Nope" },
      }),
    ).rejects.toMatchObject({ status: 404 });

    const cleared = await invoke(routes, "PUT", CIS_RECOMMENDATIONS_BULK_PATH, {
      params: A,
      body: { recommendationIds: ["1.1.1", "1.3.8"], decision: null },
    });
    expect(cleared.status).toBe(200);
    expect((cleared.body as { cleared: number }).cleared).toBe(2);
    expect(store.decisions.size).toBe(0);
  });
});

/** Adds a run whose findings answer every check, for the early-stop test. */
const FINDINGS_FULL = {
  set(): void {
    (FINDINGS as Record<string, readonly CisFindingInput[]>)["run-full"] = [
      { checkId: "A-001.1", status: "Pass", controlName: "Admins", currentValue: "0 synced" },
      { checkId: "SWAY-001.1", status: "Review", controlName: "Sway", currentValue: "No API" },
      { checkId: "SPO-006.1", status: "Pass", controlName: "Verification code", currentValue: "15 days" },
    ];
  },
  clear(): void {
    delete (FINDINGS as Record<string, readonly CisFindingInput[]>)["run-full"];
  },
};
