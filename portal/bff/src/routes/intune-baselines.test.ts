import { describe, expect, it } from "vitest";
import { SqliteIntuneBaselinesRepository } from "@m365-assess/db";
import type { Caller } from "../rbac/authorize.js";
import type { RequestContext, Route } from "../server.js";
import {
  INTUNE_BASELINE_DEPLOYMENT_ADVANCE_PATH,
  INTUNE_BASELINE_DEPLOYMENT_ROLLBACK_PATH,
  INTUNE_BASELINE_DEPLOYMENTS_PATH,
  INTUNE_BASELINE_DRIFT_PATH,
  INTUNE_BASELINE_EXCEPTIONS_PATH,
  INTUNE_BASELINE_PACKAGES_PATH,
  createIntuneBaselinesRoutes,
} from "./intune-baselines.js";

const ADMIN_CALLER: Caller = {
  userId: "admin@contoso.example",
  roles: ["admin"],
  permissions: ["*"],
  tenantScope: { all: true, tenantIds: [] },
};

function findRoute(routes: readonly Route[], method: string, path: string): Route {
  const match = routes.find((r) => r.method === method && r.path === path);
  if (!match) throw new Error(`Route not found: ${method} ${path}`);
  return match;
}

function makeCtx(overrides: Partial<RequestContext> = {}): RequestContext {
  return {
    correlationId: "corr-ib",
    method: "GET",
    path: "/",
    query: new URLSearchParams(),
    headers: {},
    params: {},
    body: undefined,
    ...overrides,
  };
}

describe("Intune CIS & STIG Baseline routes (Phase 6 / EPIC-044)", () => {
  it("imports package, deploys pilot -> broad -> all + rollback, enforces expiring exceptions, and feeds WIN-* drift", async () => {
    const repo = SqliteIntuneBaselinesRepository.open(":memory:");
    try {
      const routes = createIntuneBaselinesRoutes({
        repo,
        resolveCaller: () => ADMIN_CALLER,
        now: () => "2026-12-09T18:00:00.000Z",
      });

      // 1. Import normalized Track D package
      const importRes = await findRoute(routes, "POST", INTUNE_BASELINE_PACKAGES_PATH).handler(
        makeCtx({
          method: "POST",
          body: {
            schemaVersion: "1.0.0",
            name: "Synthetic Windows 11 CIS L1",
            sourceKind: "cis-intune-build-kit",
            benchmarkVersion: "3.0.1",
            level: "L1",
            policies: [
              {
                policyKey: "win-bitlocker",
                name: "Synthetic BitLocker Baseline",
                settings: [
                  {
                    settingKey: "device_vendor_msft_bitlocker_requiredeviceencryption",
                    valueType: "choice",
                    value: "1",
                    checkId: "WIN-DISK-001",
                  },
                ],
              },
            ],
          },
        }),
      );
      expect(importRes.status).toBe(201);
      const pkg = importRes.body as { id: string; policyCount: number };
      expect(pkg.policyCount).toBe(1);

      // 2. Start staged deployment (mandatory pilot ring)
      const depRes = await findRoute(routes, "POST", INTUNE_BASELINE_DEPLOYMENTS_PATH).handler(
        makeCtx({
          method: "POST",
          params: { tenantId: "tenant-1" },
          body: {
            packageId: pkg.id,
            pilotGroupId: "grp-pilot",
            pilotGroupName: "IT Pilot",
            broadGroupId: "grp-broad",
            broadGroupName: "All Staff",
          },
        }),
      );
      expect(depRes.status).toBe(201);
      const dep = depRes.body as { id: string; stage: string };
      expect(dep.stage).toBe("pilot");

      // Advance pilot -> broad
      const advRes = await findRoute(routes, "POST", INTUNE_BASELINE_DEPLOYMENT_ADVANCE_PATH).handler(
        makeCtx({
          method: "POST",
          params: { tenantId: "tenant-1", deploymentId: dep.id },
          body: { note: "Pilot verified" },
        }),
      );
      expect(advRes.status).toBe(200);
      expect((advRes.body as { stage: string }).stage).toBe("broad");

      // Rollback requires reason
      await expect(
        findRoute(routes, "POST", INTUNE_BASELINE_DEPLOYMENT_ROLLBACK_PATH).handler(
          makeCtx({
            method: "POST",
            params: { tenantId: "tenant-1", deploymentId: dep.id },
            body: {},
          }),
        ),
      ).rejects.toMatchObject({ status: 400 });

      const rbRes = await findRoute(routes, "POST", INTUNE_BASELINE_DEPLOYMENT_ROLLBACK_PATH).handler(
        makeCtx({
          method: "POST",
          params: { tenantId: "tenant-1", deploymentId: dep.id },
          body: { reason: "Pause rollout for change freeze" },
        }),
      );
      expect(rbRes.status).toBe(200);
      expect((rbRes.body as { state: string }).state).toBe("rolled-back");

      // 3. Exception rejects past expiry date
      await expect(
        findRoute(routes, "POST", INTUNE_BASELINE_EXCEPTIONS_PATH).handler(
          makeCtx({
            method: "POST",
            params: { tenantId: "tenant-1" },
            body: {
              packageId: pkg.id,
              checkId: "WIN-DISK-001",
              reason: "Invalid past date",
              expiresAt: "2025-01-01T00:00:00.000Z",
            },
          }),
        ),
      ).rejects.toMatchObject({ status: 400 });

      const excRes = await findRoute(routes, "POST", INTUNE_BASELINE_EXCEPTIONS_PATH).handler(
        makeCtx({
          method: "POST",
          params: { tenantId: "tenant-1" },
          body: {
            packageId: pkg.id,
            checkId: "WIN-DISK-001",
            reason: "Legacy kiosk TPM replacement in progress",
            expiresAt: "2027-03-01T00:00:00.000Z",
          },
        }),
      );
      expect(excRes.status).toBe(201);

      // 4. Record drift evaluation against live policy
      const driftRes = await findRoute(routes, "POST", INTUNE_BASELINE_DRIFT_PATH).handler(
        makeCtx({
          method: "POST",
          params: { tenantId: "tenant-1" },
          body: {
            packageId: pkg.id,
            livePolicies: [
              {
                id: "live-pol-1",
                name: "Synthetic BitLocker Baseline",
                settings: [
                  {
                    settingKey: "device_vendor_msft_bitlocker_requiredeviceencryption",
                    valueType: "choice",
                    value: "0",
                  },
                ],
              },
            ],
          },
        }),
      );
      expect(driftRes.status).toBe(201);
      const drift = driftRes.body as { summary: { waived: number; drifted: number } };
      expect(drift.summary.waived).toBe(1);
      expect(drift.summary.drifted).toBe(0);

      // 5. GET drift returns EPIC-042 WIN-* rollup findings with source: "intune"
      const listDrift = await findRoute(routes, "GET", INTUNE_BASELINE_DRIFT_PATH).handler(
        makeCtx({
          method: "GET",
          params: { tenantId: "tenant-1" },
        }),
      );
      expect(listDrift.status).toBe(200);
      const body = listDrift.body as { rollupFindings: { checkId: string; source: string; status: string }[] };
      expect(body.rollupFindings[0]?.checkId).toBe("WIN-DISK-001");
      expect(body.rollupFindings[0]?.source).toBe("intune");
      expect(body.rollupFindings[0]?.status).toBe("Pass");
    } finally {
      repo.close();
    }
  });
});
