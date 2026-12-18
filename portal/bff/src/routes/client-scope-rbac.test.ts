// T-0998 / UI-CMP-05 / PLAN-C-04: compliance routes keyed by a Client ID must admit a
// tenant-scoped operator who holds any of the client's tenants, read only the linked
// tenants that operator may see, and still refuse clients outside their scope.
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defaultTenantEnvironmentProfile } from "@m365-assess/contracts/environment-profile";
import type { ScopeM365TenantsView } from "@m365-assess/contracts/clients";
import type { FleetComplianceView, FleetCoverageGapView } from "@m365-assess/contracts/frameworks";
import { openSqliteClientsRepository, type SqliteClientsRepository } from "@m365-assess/db";
import { afterEach, describe, expect, it } from "vitest";
import { createClientScopeResolver } from "../domain/clients/scope-resolver.js";
import { loadAllFrameworkCatalogs } from "../domain/frameworks/catalog.js";
import { loadPolicyTemplates } from "../domain/policies/templates.js";
import type { Caller } from "../rbac/authorize.js";
import { tenantScope } from "../rbac/scope.js";
import type { RequestContext, Route, RouteResponse } from "../server.js";
import type { CisRunSource } from "./cis.js";
import { ENVIRONMENT_PROFILE_PATH, createEnvironmentProfileRoutes } from "./environment-profile.js";
import { EVIDENCE_LIBRARY_PATH, createEvidenceRoutes, type EvidenceRouteOptions } from "./evidence.js";
import {
  FRAMEWORKS_COVERAGE_GAPS_PATH,
  FRAMEWORKS_FLEET_PATH,
  FRAMEWORKS_HUB_PATH,
  FRAMEWORK_WORKSHEET_PATH,
  SCOPE_M365_TENANTS_PATH,
  createFrameworksRoutes,
} from "./frameworks.js";
import { POLICIES_LIST_PATH, createPoliciesPoamRoutes, type PoliciesPoamRouteOptions } from "./policies-poam.js";
import { SSP_PATH, createSspRoutes } from "./ssp.js";

const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "db", "migrations");

const COMPLIANCE_PERMISSIONS = [
  "Compliance.Frameworks.Read",
  "Compliance.Frameworks.ReadWrite",
  "Compliance.Ssp.Read",
  "Compliance.Evidence.Read",
  "Compliance.Policies.Read",
  "Tenant.Administration.Read",
];

const opened: SqliteClientsRepository[] = [];
afterEach(() => {
  for (const repo of opened.splice(0)) repo.close();
});

function seedClients() {
  const repo = openSqliteClientsRepository({ filename: ":memory:", migrationsDir });
  opened.push(repo);
  repo.createClient({ id: "cli_acme", displayName: "Acme", actor: "op" });
  repo.linkTenant({ clientId: "cli_acme", tenantId: "tenant-comm", role: "commercial", isPrimary: true, actor: "op" });
  repo.linkTenant({ clientId: "cli_acme", tenantId: "tenant-gcch", role: "gcc-high", isCuiBoundary: true, actor: "op" });
  repo.createClient({ id: "cli_other", displayName: "Other", actor: "op" });
  repo.linkTenant({ clientId: "cli_other", tenantId: "tenant-other", actor: "op" });
  return createClientScopeResolver(repo);
}

function operator(tenantIds: string[], permissions = COMPLIANCE_PERMISSIONS): Caller {
  return { roles: ["operator"], userId: "op-scoped", permissions, tenantScope: tenantScope(tenantIds) };
}

function ctx(params: Record<string, string>, query = new URLSearchParams()): RequestContext {
  return { method: "GET", url: "/", headers: {}, params, query, correlationId: "c" } as unknown as RequestContext;
}

function handler(routes: Route[], method: string, path: string) {
  const route = routes.find((r) => r.method === method && r.path === path);
  if (!route) throw new Error(`missing ${method} ${path}`);
  return route.handler;
}

async function status(run: Promise<RouteResponse>): Promise<number> {
  try {
    return (await run).status;
  } catch (err) {
    return (err as { status?: number }).status ?? 500;
  }
}

/** Run source that records which M365 tenant IDs were read. */
function recordingRuns(read: string[]): CisRunSource {
  return {
    listRuns: async (tenantId) => {
      read.push(tenantId);
      return [];
    },
    listFindings: async () => [],
  };
}

function frameworkRoutes(resolver: ReturnType<typeof createClientScopeResolver>, caller: Caller, read: string[], withScope = true) {
  return createFrameworksRoutes({
    store: { listDecisions: async () => [], upsertDecision: async (d) => d, deleteDecision: async () => false },
    runs: recordingRuns(read),
    getEnvironmentProfile: async (id) => defaultTenantEnvironmentProfile(id),
    catalogs: () => loadAllFrameworkCatalogs(),
    listTenants: async () => [
      { id: "cli_acme", displayName: "Acme", defaultDomain: null },
      { id: "cli_other", displayName: "Other", defaultDomain: null },
      { id: "tenant-unlinked", displayName: "Unlinked", defaultDomain: null },
    ],
    ...(withScope
      ? {
          canAccessScope: resolver.canAccess,
          resolveFrameworkTenantIds: (scopeId: string, frameworkId?: string, c?: Caller) =>
            resolver.m365TenantIds(scopeId, frameworkId, c),
          scopeM365Tenants: (scopeId: string, c: Caller, frameworkId?: string) =>
            resolver.m365TenantOptions(scopeId, c, frameworkId),
        }
      : {}),
    resolveCaller: () => caller,
    now: () => "2026-12-17T00:00:00.000Z",
  });
}

describe("frameworks routes accept a client ID for a tenant-scoped operator", () => {
  it("opens the client hub and worksheet, reading only the operator's own linked tenant", async () => {
    const resolver = seedClients();
    const read: string[] = [];
    const routes = frameworkRoutes(resolver, operator(["tenant-comm"]), read);

    expect(await status(handler(routes, "GET", FRAMEWORKS_HUB_PATH)(ctx({ tenantId: "cli_acme" })))).toBe(200);
    expect(
      await status(
        handler(routes, "GET", FRAMEWORK_WORKSHEET_PATH)(ctx({ tenantId: "cli_acme", frameworkId: "cis-controls-v8" })),
      ),
    ).toBe(200);
    expect(new Set(read)).toEqual(new Set(["tenant-comm"]));

    expect(await status(handler(routes, "GET", FRAMEWORKS_HUB_PATH)(ctx({ tenantId: "cli_other" })))).toBe(403);
  });

  it("returned 403 before the client-aware guard (regression baseline)", async () => {
    const resolver = seedClients();
    const routes = frameworkRoutes(resolver, operator(["tenant-comm"]), [], false);
    expect(await status(handler(routes, "GET", FRAMEWORKS_HUB_PATH)(ctx({ tenantId: "cli_acme" })))).toBe(403);
  });

  it("shows the operator's client in the fleet matrix and the coverage-gap dashboard", async () => {
    const resolver = seedClients();
    const routes = frameworkRoutes(resolver, operator(["tenant-comm"]), []);

    const fleet = await handler(routes, "GET", FRAMEWORKS_FLEET_PATH)(ctx({}));
    expect((fleet.body as FleetComplianceView).tenants.map((t) => t.tenantId)).toEqual(["cli_acme"]);

    const gaps = await handler(routes, "GET", FRAMEWORKS_COVERAGE_GAPS_PATH)(ctx({}));
    expect((gaps.body as FleetCoverageGapView).tenants.map((t) => t.tenantId)).toEqual(["cli_acme"]);
  });

  it("resolves the client to real M365 tenants the operator may act on", async () => {
    const resolver = seedClients();
    const routes = frameworkRoutes(resolver, operator(["tenant-comm"]), []);
    const res = await handler(routes, "GET", SCOPE_M365_TENANTS_PATH)(ctx({ scopeId: "cli_acme" }));
    const view = res.body as ScopeM365TenantsView;
    expect(view.tenants.map((t) => t.tenantId)).toEqual(["tenant-comm"]);
    expect(view.defaultTenantId).toBe("tenant-comm");

    const admin = frameworkRoutes(resolver, { ...operator([]), tenantScope: { all: true, tenantIds: [] } }, []);
    const cmmc = await handler(admin, "GET", SCOPE_M365_TENANTS_PATH)(
      ctx({ scopeId: "cli_acme" }, new URLSearchParams({ frameworkId: "cmmc" })),
    );
    expect((cmmc.body as ScopeM365TenantsView).defaultTenantId).toBe("tenant-gcch");

    // Any compliance read permission is enough (the SSP page uses the same picker).
    const sspOnly = frameworkRoutes(resolver, operator(["tenant-comm"], ["Compliance.Ssp.Read"]), []);
    expect(await status(handler(sspOnly, "GET", SCOPE_M365_TENANTS_PATH)(ctx({ scopeId: "cli_acme" })))).toBe(200);
    expect(await status(handler(routes, "GET", SCOPE_M365_TENANTS_PATH)(ctx({ scopeId: "cli_other" })))).toBe(403);
  });
});

describe("SSP, Evidence, Policies and environment profile routes accept a client ID", () => {
  it("admits the operator to their client and refuses another client", async () => {
    const resolver = seedClients();
    const caller = operator(["tenant-comm"]);
    const base = { resolveCaller: () => caller, canAccessScope: resolver.canAccess, now: () => "2026-12-17T00:00:00.000Z" };
    const sspRead: string[] = [];

    const ssp = createSspRoutes({
      ...base,
      store: {
        getProfile: async () => undefined,
        upsertProfile: async (p) => p,
        listPracticeResponses: async () => [],
        upsertPracticeResponse: async (r) => r,
        deletePracticeResponse: async () => false,
      },
      findings: { latestRunId: async () => null, listFindings: async () => [] },
      runs: {
        listRuns: async (scopeId, c) => {
          sspRead.push(...resolver.m365TenantIds(scopeId, "cmmc", c));
          return [];
        },
        listFindings: async () => [],
      },
      practiceChecks: () => new Map(),
    });
    const evidence = createEvidenceRoutes({
      ...base,
      store: {
        listArtifacts: async () => [],
        listPolicies: async () => [],
        listExports: async () => [],
      } as unknown as EvidenceRouteOptions["store"],
      blobs: {} as EvidenceRouteOptions["blobs"],
      runs: recordingRuns([]),
      catalogs: () => loadAllFrameworkCatalogs(),
    });
    const policies = createPoliciesPoamRoutes({
      ...base,
      store: {
        listPolicies: async () => [],
        countVersionsByDoc: async () => new Map(),
      } as unknown as PoliciesPoamRouteOptions["store"],
      templates: () => loadPolicyTemplates(),
      catalogs: () => loadAllFrameworkCatalogs(),
      getEnvironmentProfile: async (id) => defaultTenantEnvironmentProfile(id),
      runs: recordingRuns([]),
      decisions: { listDecisions: async () => [], upsertDecision: async (d) => d, deleteDecision: async () => false },
    });
    const profile = createEnvironmentProfileRoutes({
      ...base,
      store: { getProfile: async () => undefined, upsertProfile: async () => { throw new Error("unused"); } },
    });

    const probes: Array<[Route[], string]> = [
      [ssp, SSP_PATH],
      [evidence, EVIDENCE_LIBRARY_PATH],
      [policies, POLICIES_LIST_PATH],
      [profile, ENVIRONMENT_PROFILE_PATH],
    ];
    for (const [routes, path] of probes) {
      expect(await status(handler(routes, "GET", path)(ctx({ tenantId: "cli_acme" }))), path).toBe(200);
      expect(await status(handler(routes, "GET", path)(ctx({ tenantId: "cli_other" }))), path).toBe(403);
    }
    // The SSP rolls up only the linked tenant the operator may see (no CUI enclave leak).
    expect(sspRead).toEqual([]);
  });
});
