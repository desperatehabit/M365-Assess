import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defaultTenantEnvironmentProfile } from "@m365-assess/contracts/environment-profile";
import type { FrameworkWorksheetView } from "@m365-assess/contracts/frameworks";
import { openSqliteClientsRepository } from "@m365-assess/db";
import { describe, expect, it } from "vitest";
import { loadAllFrameworkCatalogs } from "../domain/frameworks/catalog.js";
import type { Caller } from "../rbac/authorize.js";
import type { RequestContext, Route, RouteResponse } from "../server.js";
import { createClientsRoutes } from "./clients.js";
import { createFrameworksRoutes, FRAMEWORKS_PERMISSIONS } from "./frameworks.js";

const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "db", "migrations");

const ADMIN_CALLER: Caller = {
  userId: "admin@msp.example",
  permissions: [
    "Tenant.Administration.Read",
    "Tenant.Administration.ReadWrite",
    FRAMEWORKS_PERMISSIONS.read,
    FRAMEWORKS_PERMISSIONS.write,
  ],
  tenantScope: { all: true, tenantIds: [] },
};

async function dispatch(
  routes: readonly Route[],
  method: string,
  path: string,
  body?: unknown,
  query = new URLSearchParams(),
): Promise<RouteResponse> {
  const actualSegs = path.split("/").filter(Boolean);
  for (const route of routes) {
    if (route.method !== method) continue;
    const patSegs = route.path.split("/").filter(Boolean);
    if (patSegs.length !== actualSegs.length) continue;
    const params: Record<string, string> = {};
    let matched = true;
    for (let i = 0; i < patSegs.length; i++) {
      const p = patSegs[i]!;
      const a = actualSegs[i]!;
      if (p.startsWith(":")) {
        params[p.slice(1)] = decodeURIComponent(a);
      } else if (p !== a) {
        matched = false;
        break;
      }
    }
    if (matched) {
      const ctx: RequestContext & { body?: unknown } = {
        method,
        path,
        params,
        query,
        headers: {},
        correlationId: "test-corr",
        body,
      };
      return route.handler(ctx);
    }
  }
  throw new Error(`No route matched ${method} ${path}`);
}

describe("Clients BFF routes", () => {
  it("supports full Client CRUD, multi-tenant linking, conflict 409, and per-framework CMMC scoping", async () => {
    const repo = openSqliteClientsRepository({ filename: ":memory:", migrationsDir });
    try {
      const routes = createClientsRoutes({
        store: repo,
        resolveCaller: () => ADMIN_CALLER,
      });

      // 1. Create a 0-tenant client
      const createdRes = await dispatch(routes, "POST", "/v1/clients", {
        displayName: "Acme Defense Corp",
        legalName: "Acme Defense Corp LLC",
        status: "onboarding",
        serviceTier: "CMMC L2",
        primaryContactName: "Jane Doe",
        primaryContactEmail: "jane@acme.example",
        sites: [{ id: "hq", name: "HQ Plant", cityState: "Huntsville, AL", isPrimary: true }],
        tags: ["cmmc-l2"],
      });
      expect(createdRes.status).toBe(201);
      const created = createdRes.body as { id: string; displayName: string; tenants: unknown[] };
      expect(created.id.startsWith("cli_")).toBe(true);
      expect(created.tenants).toHaveLength(0);

      // 2. Link Commercial + GCC High tenants
      const link1 = await dispatch(routes, "POST", `/v1/clients/${created.id}/tenants`, {
        tenantId: "tenant-comm",
        label: "Commercial Corporate",
        role: "commercial",
        isPrimary: true,
        inComplianceScope: true,
        isCuiBoundary: false,
      });
      expect(link1.status).toBe(201);

      const link2 = await dispatch(routes, "POST", `/v1/clients/${created.id}/tenants`, {
        tenantId: "tenant-gcch",
        label: "GCC High CUI Enclave",
        role: "gcc-high",
        inComplianceScope: true,
        isCuiBoundary: true,
      });
      expect(link2.status).toBe(201);

      // 3. Configure per-framework scope
      const scopeRes = await dispatch(routes, "PUT", `/v1/clients/${created.id}/framework-scopes/cmmc-2.0-l2`, {
        tenantIds: ["tenant-gcch"],
        enclaveOnly: true,
      });
      expect(scopeRes.status).toBe(200);

      // 4. Read client detail
      const getRes = await dispatch(routes, "GET", `/v1/clients/${created.id}`);
      expect(getRes.status).toBe(200);
      const detail = getRes.body as { tenants: unknown[]; frameworkScopes: unknown[]; counts: { tenantCount: number } };
      expect(detail.tenants).toHaveLength(2);
      expect(detail.frameworkScopes).toHaveLength(1);
      expect(detail.counts.tenantCount).toBe(2);

      // 5. Conflict 409 when linking already-owned tenant to a second client
      const otherRes = await dispatch(routes, "POST", "/v1/clients", { displayName: "Other Client" });
      const other = otherRes.body as { id: string };
      await expect(
        dispatch(routes, "POST", `/v1/clients/${other.id}/tenants`, { tenantId: "tenant-gcch" }),
      ).rejects.toThrow(/already linked/i);

      // 6. Patch client profile
      const patchRes = await dispatch(routes, "PATCH", `/v1/clients/${created.id}`, {
        status: "active",
        defaultPolicyApproverName: "Jane Doe",
        defaultPolicyApproverTitle: "VP Operations",
      });
      expect(patchRes.status).toBe(200);
      expect((patchRes.body as { status: string }).status).toBe("active");

      // 7. Unlink and delete
      const unlinkRes = await dispatch(routes, "DELETE", `/v1/clients/${created.id}/tenants/tenant-comm`);
      expect(unlinkRes.status).toBe(204);

      const delRes = await dispatch(routes, "DELETE", `/v1/clients/${created.id}`);
      expect(delRes.status).toBe(204);
    } finally {
      repo.close();
    }
  });

  it("rolls up multi-tenant M365 findings strictest-fails for CIS v8 while scoping CMMC L2 to the GCC High CUI enclave", async () => {
    const repo = openSqliteClientsRepository({ filename: ":memory:", migrationsDir });
    try {
      const acme = repo.createClient({ displayName: "Acme Defense Corp", actor: "admin@msp.example" });
      repo.linkTenant({
        clientId: acme.id,
        tenantId: "tenant-comm",
        label: "Commercial",
        role: "commercial",
        isPrimary: true,
        inComplianceScope: true,
        isCuiBoundary: false,
        actor: "admin@msp.example",
      });
      repo.linkTenant({
        clientId: acme.id,
        tenantId: "tenant-gcch",
        label: "GCC High",
        role: "gcc-high",
        inComplianceScope: true,
        isCuiBoundary: true,
        actor: "admin@msp.example",
      });

      const catalogs = loadAllFrameworkCatalogs();
      const cmmcCatalog = catalogs.find((c) => c.meta.frameworkId === "cmmc") ?? catalogs.find((c) => c.meta.frameworkId.startsWith("cmmc"));
      const cisCatalog = catalogs.find((c) => c.meta.frameworkId === "cis-controls-v8")!;
      // Find a checkId that maps into BOTH CIS v8 and CMMC
      const cmmcChecks = new Set(cmmcCatalog?.controls.flatMap((c) => c.checks.map((ch) => ch.checkId)) ?? []);
      const sharedCheck = cisCatalog.controls
        .flatMap((c) => c.checks)
        .find((ch) => ch.surface === "m365" && cmmcChecks.has(ch.checkId));
      expect(sharedCheck).toBeDefined();
      const testCheckId = sharedCheck!.checkId;

      const fwRoutes = createFrameworksRoutes({
        store: {
          async listDecisions() {
            return [];
          },
          async upsertDecision(d) {
            return d;
          },
          async deleteDecision() {
            return false;
          },
        },
        resolveFrameworkTenantIds: (scopeId, frameworkId) => repo.resolveInScopeTenantIds(scopeId, frameworkId),
        runs: {
          async listRuns(tid) {
            return [{ id: `run-${tid}`, finishedAt: "2026-12-14T12:00:00.000Z" }];
          },
          async listFindings(tid) {
            // Commercial FAILS the check; GCC High PASSES it!
            return [
              {
                checkId: testCheckId,
                status: tid === "tenant-comm" ? "Fail" : "Pass",
                controlName: "Shared M365 Check",
                currentValue: tid === "tenant-comm" ? "Disabled" : "Enabled",
                recommendedValue: "Enabled",
                collector: "Identity",
                severity: "High",
                category: "Identity",
                remediationMode: "automated",
              },
            ];
          },
        },
        getEnvironmentProfile: async (tid) => defaultTenantEnvironmentProfile(tid),
        catalogs: () => catalogs,
        tenantName: async () => acme.displayName,
        resolveCaller: () => ADMIN_CALLER,
      });

      // CIS v8 evaluates BOTH Commercial (Fail) + GCC High (Pass) -> strictest-fails => Fail
      const cisRes = await dispatch(fwRoutes, "GET", `/v1/tenants/${acme.id}/frameworks/cis-controls-v8`);
      expect(cisRes.status).toBe(200);
      const cisView = cisRes.body as FrameworkWorksheetView;
      const cisCheck = cisView.items.flatMap((c) => c.checks).find((ch) => ch.checkId === testCheckId);
      expect(cisCheck?.finding?.status).toBe("Fail");

      // CMMC automatically scopes to GCC High CUI boundary (Pass) -> Pass!
      if (cmmcCatalog) {
        const cmmcRes = await dispatch(
          fwRoutes,
          "GET",
          `/v1/tenants/${acme.id}/frameworks/${cmmcCatalog.meta.frameworkId}`,
        );
        expect(cmmcRes.status).toBe(200);
        const cmmcView = cmmcRes.body as FrameworkWorksheetView;
        const cmmcCheck = cmmcView.items.flatMap((c) => c.checks).find((ch) => ch.checkId === testCheckId);
        expect(cmmcCheck?.finding?.status).toBe("Pass");
      }
    } finally {
      repo.close();
    }
  });
});
