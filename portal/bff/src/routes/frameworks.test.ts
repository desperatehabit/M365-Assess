import { describe, expect, it } from "vitest";
import { defaultTenantEnvironmentProfile } from "@m365-assess/contracts/environment-profile";
import type {
  FleetComplianceView,
  FleetCoverageGapView,
  FrameworkControlDecisionRecord,
  FrameworkEnrolmentRecord,
  FrameworkHubView,
  FrameworkWorksheetView,
} from "@m365-assess/contracts/frameworks";
import { loadAllFrameworkCatalogs } from "../domain/frameworks/catalog.js";
import { ALL_TENANTS, tenantScope } from "../rbac/scope.js";
import type { Caller } from "../rbac/authorize.js";
import type { RequestContext, Route } from "../server.js";
import {
  FRAMEWORK_CONTROLS_BULK_PATH,
  FRAMEWORK_CONTROL_PATH,
  FRAMEWORK_ENROLMENTS_PATH,
  FRAMEWORK_ENROLMENT_ITEM_PATH,
  FRAMEWORK_WORKSHEET_PATH,
  FRAMEWORKS_COVERAGE_GAPS_PATH,
  FRAMEWORKS_FLEET_PATH,
  FRAMEWORKS_HUB_PATH,
  FRAMEWORKS_PERMISSIONS,
  createFrameworksRoutes,
  type FrameworkDecisionsStore,
  type FrameworkEnrolmentsStore,
} from "./frameworks.js";

function memoryDecisions(): FrameworkDecisionsStore {
  const map = new Map<string, FrameworkControlDecisionRecord>();
  return {
    async listDecisions(tenantId, frameworkId) {
      return [...map.values()].filter(
        (d) => d.tenantId === tenantId && (!frameworkId || d.frameworkId === frameworkId),
      );
    },
    async upsertDecision(decision) {
      map.set(`${decision.tenantId}:${decision.frameworkId}:${decision.controlId}`, decision);
      return decision;
    },
    async deleteDecision(tenantId, frameworkId, controlId) {
      return map.delete(`${tenantId}:${frameworkId}:${controlId}`);
    },
  };
}

function memoryEnrolments(): FrameworkEnrolmentsStore {
  const map = new Map<string, FrameworkEnrolmentRecord>();
  return {
    async listEnrolments(tenantId) {
      return [...map.values()].filter((e) => !tenantId || e.tenantId === tenantId);
    },
    async upsertEnrolment(input) {
      const key = `${input.tenantId}:${input.frameworkId}`;
      const existing = map.get(key);
      const ts = input.timestamp ?? "2026-12-08T19:00:00.000Z";
      const rec: FrameworkEnrolmentRecord = {
        tenantId: input.tenantId,
        frameworkId: input.frameworkId,
        targetProfile: input.targetProfile,
        scopeNote: input.scopeNote,
        enrolledBy: existing?.enrolledBy ?? input.actor,
        enrolledAt: existing?.enrolledAt ?? ts,
        updatedBy: input.actor,
        updatedAt: ts,
      };
      map.set(key, rec);
      return rec;
    },
    async deleteEnrolment(tenantId, frameworkId) {
      return map.delete(`${tenantId}:${frameworkId}`);
    },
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
    url: "/",
    headers: {},
    params,
    query: new URLSearchParams(),
    body,
    correlationId: "corr-1",
  } as unknown as RequestContext;
}

describe("frameworks routes", () => {
  const caller: Caller = {
    roles: ["admin"],
    userId: "op-1",
    permissions: [FRAMEWORKS_PERMISSIONS.read, FRAMEWORKS_PERMISSIONS.write],
    tenantScope: ALL_TENANTS,
  };

  it("serves hub summary, CIS v8 worksheet, and single + bulk control decisions", async () => {
    const store = memoryDecisions();
    const routes = createFrameworksRoutes({
      store,
      runs: {
        listRuns: async () => [],
        listFindings: async () => [],
      },
      getEnvironmentProfile: async (tenantId) => defaultTenantEnvironmentProfile(tenantId),
      catalogs: () => loadAllFrameworkCatalogs(),
      tenantName: async () => "Acme Corp",
      resolveCaller: () => caller,
      now: () => "2026-12-08T19:00:00.000Z",
    });

    const hubRes = await findHandler(routes, "GET", FRAMEWORKS_HUB_PATH)(ctx({ tenantId: "t-1" }));
    expect(hubRes.status).toBe(200);
    const hub = hubRes.body as FrameworkHubView;
    expect(hub.frameworks.length).toBeGreaterThanOrEqual(15);
    expect(hub.frameworks[0].framework.frameworkId).toBe("cis-controls-v8");

    const wsRes = await findHandler(routes, "GET", FRAMEWORK_WORKSHEET_PATH)(
      ctx({ tenantId: "t-1", frameworkId: "cis-controls-v8" }),
    );
    expect(wsRes.status).toBe(200);
    const ws = wsRes.body as FrameworkWorksheetView;
    expect(ws.framework.frameworkId).toBe("cis-controls-v8");
    expect(ws.items.length).toBeGreaterThan(20);

    // Record a single decision.
    const putOne = await findHandler(routes, "PUT", FRAMEWORK_CONTROL_PATH)(
      ctx(
        { tenantId: "t-1", frameworkId: "cis-controls-v8", controlId: "12.2" },
        {
          decision: "implemented",
          justification: "Verified VLAN isolation on SonicWall",
          evidence: ["vlan-diagram.png"],
          owner: "NetOps",
          reviewDate: "2027-06-01",
          metadata: { vendor: "sonicwall" },
        },
      ),
    );
    expect(putOne.status).toBe(200);

    // Accepted risk without justification should fail 400.
    await expect(
      findHandler(routes, "PUT", FRAMEWORK_CONTROL_PATH)(
        ctx(
          { tenantId: "t-1", frameworkId: "cis-controls-v8", controlId: "12.2" },
          { decision: "accepted-risk", justification: "" },
        ),
      ),
    ).rejects.toMatchObject({ status: 400 });

    // Bulk record & clear.
    const bulkSave = await findHandler(routes, "PUT", FRAMEWORK_CONTROLS_BULK_PATH)(
      ctx(
        { tenantId: "t-1", frameworkId: "cis-controls-v8" },
        {
          controlIds: ["1.1", "2.1"],
          decision: "implemented",
          justification: "CMDB inventory reconciled",
        },
      ),
    );
    expect(bulkSave.status).toBe(200);
    expect((bulkSave.body as { updated: number }).updated).toBe(2);

    const bulkClear = await findHandler(routes, "PUT", FRAMEWORK_CONTROLS_BULK_PATH)(
      ctx(
        { tenantId: "t-1", frameworkId: "cis-controls-v8" },
        { controlIds: ["1.1", "2.1"], decision: null },
      ),
    );
    expect(bulkClear.status).toBe(200);
    expect((bulkClear.body as { cleared: number }).cleared).toBe(2);

    // Delete single decision.
    const delOne = await findHandler(routes, "DELETE", FRAMEWORK_CONTROL_PATH)(
      ctx({ tenantId: "t-1", frameworkId: "cis-controls-v8", controlId: "12.2" }),
    );
    expect(delOne.status).toBe(204);
  });

  it("manages per-client enrolments and builds caller-scoped fleet compliance matrix", async () => {
    const store = memoryDecisions();
    const enrolments = memoryEnrolments();
    let currentCaller: Caller = caller;

    const routes = createFrameworksRoutes({
      store,
      enrolments,
      listTenants: async () => [
        { id: "t-1", displayName: "Acme Corp", defaultDomain: "acme.example" },
        { id: "t-2", displayName: "Beta Clinic", defaultDomain: "beta.example" },
        { id: "t-excluded", displayName: "Excluded", defaultDomain: null, excluded: true },
      ],
      runs: { listRuns: async () => [], listFindings: async () => [] },
      getEnvironmentProfile: async (tenantId) => defaultTenantEnvironmentProfile(tenantId),
      catalogs: () => loadAllFrameworkCatalogs(),
      resolveCaller: () => currentCaller,
      now: () => "2026-12-08T19:00:00.000Z",
    });

    const putEnrol = await findHandler(routes, "PUT", FRAMEWORK_ENROLMENT_ITEM_PATH)(
      ctx({ tenantId: "t-1", frameworkId: "cis-controls-v8" }, { targetProfile: "IG1", scopeNote: "Standard MSP" }),
    );
    expect(putEnrol.status).toBe(200);

    // Rejects unknown targetProfile on a framework with profiles.
    await expect(
      findHandler(routes, "PUT", FRAMEWORK_ENROLMENT_ITEM_PATH)(
        ctx({ tenantId: "t-1", frameworkId: "cis-controls-v8" }, { targetProfile: "INVALID" }),
      ),
    ).rejects.toMatchObject({ status: 400 });

    const listEnrol = await findHandler(routes, "GET", FRAMEWORK_ENROLMENTS_PATH)(ctx({ tenantId: "t-1" }));
    expect(listEnrol.status).toBe(200);
    expect((listEnrol.body as { items: FrameworkEnrolmentRecord[] }).items).toHaveLength(1);

    // Fleet matrix with full scope returns both active non-excluded tenants.
    const fleetAll = await findHandler(routes, "GET", FRAMEWORKS_FLEET_PATH)({
      ...ctx({}),
      query: new URLSearchParams("frameworkIds=cis-controls-v8,hipaa"),
    } as RequestContext);
    expect(fleetAll.status).toBe(200);
    const view = fleetAll.body as FleetComplianceView;
    expect(view.frameworks.map((f) => f.frameworkId)).toEqual(["cis-controls-v8", "hipaa"]);
    expect(view.tenants.map((t) => t.tenantId)).toEqual(["t-1", "t-2"]);
    expect(view.tenants[0].enrolledCount).toBe(1);
    expect(view.tenants[0].frameworks["cis-controls-v8"].enrolled).toBe(true);
    expect(view.tenants[0].frameworks["cis-controls-v8"].targetProfile).toBe("IG1");
    expect(view.summary.enrolledTenants).toBe(1);

    // Scoped caller only sees t-2.
    currentCaller = { ...caller, tenantScope: tenantScope(["t-2"]) };
    const fleetScoped = await findHandler(routes, "GET", FRAMEWORKS_FLEET_PATH)({
      ...ctx({}),
      query: new URLSearchParams("frameworkIds=cis-controls-v8"),
    } as RequestContext);
    expect((fleetScoped.body as FleetComplianceView).tenants.map((t) => t.tenantId)).toEqual(["t-2"]);

    // Unenrol.
    currentCaller = caller;
    const delEnrol = await findHandler(routes, "DELETE", FRAMEWORK_ENROLMENT_ITEM_PATH)(
      ctx({ tenantId: "t-1", frameworkId: "cis-controls-v8" }),
    );
    expect(delEnrol.status).toBe(204);
  });

  it("computes Phase 10 cross-client coverage gaps across surfaces, Linux servers, and automated vs manual telemetry", async () => {
    const store = memoryDecisions();
    const enrolments = memoryEnrolments();
    const routes = createFrameworksRoutes({
      store,
      enrolments,
      listTenants: async () => [
        { id: "t-linux-agent", displayName: "Alpha Linux Corp", defaultDomain: "alpha.example" },
        { id: "t-linux-manual", displayName: "Bravo Clinic", defaultDomain: "bravo.example" },
      ],
      runs: { listRuns: async () => [], listFindings: async () => [] },
      getEnvironmentProfile: async (tenantId) => {
        const base = defaultTenantEnvironmentProfile(tenantId);
        return {
          ...base,
          surfaces: [...base.surfaces, "server-linux"],
          hasOnPremServers: true,
          serverOs: "linux",
        };
      },
      getDeviceFindings: async (tenantId) =>
        tenantId === "t-linux-agent"
          ? [
              {
                checkId: "LNX-SSH-001",
                status: "Pass",
                setting: "SSH hardened",
                currentValue: "PermitRootLogin no",
                recommendedValue: "Key-only SSH",
                source: "agent",
                collector: "PortalAgent",
                collectedAt: "2026-12-10T15:00:00.000Z",
              },
            ]
          : [],
      catalogs: () => loadAllFrameworkCatalogs(),
      resolveCaller: () => caller,
      now: () => "2026-12-10T16:00:00.000Z",
    });

    const res = await findHandler(routes, "GET", FRAMEWORKS_COVERAGE_GAPS_PATH)({
      ...ctx({}),
      query: new URLSearchParams("frameworkId=cis-controls-v8"),
    } as RequestContext);
    expect(res.status).toBe(200);
    const view = res.body as FleetCoverageGapView;

    expect(view.frameworkId).toBe("cis-controls-v8");
    expect(view.summary.totalTenants).toBe(2);
    expect(view.summary.clientsWithLinuxServers).toBe(2);
    expect(view.summary.sourceCounts.agent).toBeGreaterThanOrEqual(1);

    const alpha = view.tenants.find((t) => t.tenantId === "t-linux-agent")!;
    const bravo = view.tenants.find((t) => t.tenantId === "t-linux-manual")!;
    expect(alpha.activeTelemetrySources).toContain("agent");
    expect(bravo.activeTelemetrySources).not.toContain("agent");
    expect((alpha.surfaces["server-linux"]?.automated ?? 0)).toBeGreaterThan(
      bravo.surfaces["server-linux"]?.automated ?? 0,
    );

    const sshGap = view.topManualChecks.find((c) => c.checkId === "LNX-SSH-001");
    expect(sshGap).toBeDefined();
    expect(sshGap!.automatedTenants).toBe(1);
    expect(sshGap!.manualTenants).toBe(1);
    expect(sshGap!.activeSources).toContain("agent");
    expect(sshGap!.manualTenantNames).toContain("Bravo Clinic");
  });

  describe("run-scoped hub (RUN-11, T-1001)", () => {
    const cisV8 = loadAllFrameworkCatalogs().find((c) => c.meta.frameworkId === "cis-controls-v8")!;
    const checkIds = [...new Set(cisV8.controls.flatMap((c) => c.checks.map((ck) => ck.checkId)))];
    const runOld = { id: "run-old", finishedAt: "2026-12-01T10:00:00.000Z", sections: ["Identity"] };
    const runNew = { id: "run-new", finishedAt: "2026-12-08T10:00:00.000Z", sections: ["Identity"] };
    const findingsFor = (status: string) =>
      checkIds.map((checkId) => ({ checkId: `${checkId}.1`, status, controlName: checkId, currentValue: null }));
    const findingsByRun: Record<string, ReturnType<typeof findingsFor>> = {
      "run-old": findingsFor("Fail"),
      "run-new": findingsFor("Pass"),
    };

    function hubRoutes(listed: (typeof runOld)[]) {
      return createFrameworksRoutes({
        store: memoryDecisions(),
        runs: {
          listRuns: async () => listed,
          listFindings: async (_tenantId, runId) => findingsByRun[runId] ?? [],
        },
        getEnvironmentProfile: async (tenantId) => defaultTenantEnvironmentProfile(tenantId),
        catalogs: () => loadAllFrameworkCatalogs(),
        tenantName: async () => "Acme Corp",
        resolveCaller: () => caller,
        now: () => "2026-12-08T19:00:00.000Z",
      });
    }

    function hubCtx(runId?: string): RequestContext {
      const query = new URLSearchParams();
      if (runId !== undefined) query.set("runId", runId);
      return { ...ctx({ tenantId: "t-1" }), query } as RequestContext;
    }

    it("scores ?runId= through the same hub path as a tenant whose only run is that run", async () => {
      const scoped = await findHandler(hubRoutes([runNew, runOld]), "GET", FRAMEWORKS_HUB_PATH)(hubCtx("run-old"));
      const onlyOld = await findHandler(hubRoutes([runOld]), "GET", FRAMEWORKS_HUB_PATH)(hubCtx());
      expect(scoped.status).toBe(200);
      const scopedHub = scoped.body as FrameworkHubView;
      expect(scopedHub.latestRun?.id).toBe("run-old");
      expect(scopedHub.frameworks).toEqual((onlyOld.body as FrameworkHubView).frameworks);

      // The default hub (no runId) reads the newest run, so its CIS v8 score differs here.
      const merged = await findHandler(hubRoutes([runNew, runOld]), "GET", FRAMEWORKS_HUB_PATH)(hubCtx());
      const cis = (view: FrameworkHubView) => view.frameworks.find((f) => f.framework.frameworkId === "cis-controls-v8")!;
      expect(cis(merged.body as FrameworkHubView).summary.failed).toBe(0);
      expect(cis(scopedHub).summary.failed).toBeGreaterThan(0);
    });

    it("answers 404 when runId is not a finished run of the tenant", async () => {
      await expect(
        findHandler(hubRoutes([runNew]), "GET", FRAMEWORKS_HUB_PATH)(hubCtx("run-missing")),
      ).rejects.toMatchObject({ status: 404, code: "cis.run_not_found" });
    });
  });
});
