import { describe, expect, it, vi } from "vitest";
import { SqliteIntuneBaselinesRepository } from "@m365-assess/db";
import type { IntuneBaselinesLiveProvider } from "../adapters/intune-baselines.js";
import type { Caller } from "../rbac/authorize.js";
import type { RequestContext, Route } from "../server.js";
import {
  INTUNE_BASELINE_DEPLOYMENT_ADVANCE_PATH,
  INTUNE_BASELINE_DEPLOYMENT_ROLLBACK_PATH,
  INTUNE_BASELINE_DEPLOYMENTS_PATH,
  INTUNE_BASELINE_DEVICES_PATH,
  INTUNE_BASELINE_DRIFT_PATH,
  INTUNE_BASELINE_DRIFT_SYNC_PATH,
  INTUNE_BASELINE_EXCEPTIONS_PATH,
  INTUNE_BASELINE_PACKAGE_ITEM_PATH,
  INTUNE_BASELINE_PACKAGES_PATH,
  INTUNE_BASELINE_PREVIEW_PATH,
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

  it("supports Phase 6B pre-deploy conflict preview, live ring deploy/advance/rollback, and live drift + device sync", async () => {
    const repo = SqliteIntuneBaselinesRepository.open(":memory:");
    try {
      const liveProvider: IntuneBaselinesLiveProvider = {
        previewConflicts: vi.fn(async (tenantId, pkg) => ({
          tenantId,
          packageId: pkg.id,
          packageName: pkg.name,
          previewedAt: "2026-12-10T15:00:00.000Z",
          livePolicyCount: 4,
          canDeploy: false,
          conflicts: [
            {
              policyKey: "win-bitlocker",
              existingPolicyName: "Synthetic BitLocker Baseline",
              severity: "conflict",
              message: "Live policy already exists",
            },
          ],
          policyDiffs: [
            {
              policyKey: "win-bitlocker",
              baselineName: "Synthetic BitLocker Baseline",
              livePolicyId: "live-pol-99",
              livePolicyName: "Synthetic BitLocker Baseline",
              compareKind: "configuration",
              compareLeftRef: "policy:configuration:live-pol-99",
              compareRightRef: `baseline:${pkg.id}:win-bitlocker`,
              identical: false,
              summary: { added: 0, removed: 0, changed: 1, assignmentsAdded: 0, assignmentsRemoved: 0 },
              settings: [{ path: "settings[0]", kind: "changed", left: "0", right: "1" }],
            },
          ],
          warnings: [],
        })),
        deployPilot: vi.fn(async (tenantId, _pkg, opts) => ({
          success: true,
          action: "deploy",
          stage: "pilot",
          tenantId,
          actor: opts.actor,
          deployedPolicies: [
            {
              policyKey: "win-bitlocker",
              name: "Synthetic BitLocker Baseline",
              policyType: "settingsCatalog",
              graphPolicyId: "graph-pol-42",
              status: "deployed",
              actionTaken: "created",
              assignments: [`group:${opts.pilotGroupId}`],
              error: null,
            },
          ],
          beforeSnapshots: [{ policyKey: "win-bitlocker", before: null }],
          afterSnapshots: [{ policyKey: "win-bitlocker", graphPolicyId: "graph-pol-42", stage: "pilot" }],
          warnings: [],
          executedAt: "2026-12-10T15:05:00.000Z",
        })),
        advanceRing: vi.fn(async (tenantId, dep, nextStage, opts) => ({
          success: true,
          action: "advance",
          stage: nextStage,
          tenantId,
          actor: opts.actor,
          deployedPolicies: (dep.deployedPolicies ?? []).map((p) => ({
            ...p,
            actionTaken: `assigned-${nextStage}`,
            assignments: nextStage === "all" ? ["allDevices"] : [`group:${dep.pilotGroupId}`, `group:${opts.broadGroupId}`],
          })),
          beforeSnapshots: [],
          afterSnapshots: [],
          warnings: [],
          executedAt: "2026-12-10T15:10:00.000Z",
        })),
        rollbackDeployment: vi.fn(async (tenantId, dep, opts) => ({
          success: true,
          action: "rollback",
          stage: dep.stage,
          tenantId,
          actor: opts.actor,
          deployedPolicies: (dep.deployedPolicies ?? []).map((p) => ({
            ...p,
            status: "rolled-back" as const,
            actionTaken: "unassigned",
            assignments: [],
          })),
          beforeSnapshots: [],
          afterSnapshots: [],
          warnings: [],
          executedAt: "2026-12-10T15:15:00.000Z",
        })),
        syncDrift: vi.fn(async (tenantId) => ({
          tenantId,
          livePolicyCount: 3,
          driftReport: {
            comparedAt: "2026-12-10T15:20:00.000Z",
            matchBy: "Name",
            summary: { aligned: 1, drifted: 0, missing: 0, extra: 0, policiesCompared: 1, policiesMissing: 0, livePoliciesUnmatched: 2, identical: true },
            policies: [
              {
                policyKey: "win-bitlocker",
                baselinePolicyName: "Synthetic BitLocker Baseline",
                policyType: "configuration",
                livePolicyId: "graph-pol-42",
                livePolicyName: "Synthetic BitLocker Baseline",
                matchedBy: "name",
                status: "Aligned",
                aligned: 1,
                drifted: 0,
                missing: 0,
                extra: 0,
              },
            ],
            findings: [
              {
                scope: "setting",
                driftStatus: "Aligned",
                policyKey: "win-bitlocker",
                settingKey: "device_vendor_msft_bitlocker_requiredeviceencryption",
                checkId: "WIN-DISK-001",
              },
            ],
          },
          devices: [
            {
              deviceId: "dev-win-1",
              deviceName: "LAPTOP-PILOT-01",
              userPrincipalName: "pilot@contoso.example",
              osVersion: "Windows 11 24H2",
              passCount: 1,
              failCount: 0,
              waivedCount: 0,
              notApplicableCount: 0,
              passRate: 100,
              settings: [],
              observedAt: "2026-12-10T15:20:00.000Z",
            },
          ],
          warnings: [],
        })),
      };

      const routes = createIntuneBaselinesRoutes({
        repo,
        liveProvider,
        resolveCaller: () => ADMIN_CALLER,
        now: () => "2026-12-10T15:00:00.000Z",
      });

      const importRes = await findRoute(routes, "POST", INTUNE_BASELINE_PACKAGES_PATH).handler(
        makeCtx({
          method: "POST",
          body: {
            schemaVersion: "1.0.0",
            name: "Synthetic Windows 11 CIS L1",
            sourceKind: "cis-intune-build-kit",
            benchmarkVersion: "3.0.1",
            policies: [
              {
                policyKey: "win-bitlocker",
                name: "Synthetic BitLocker Baseline",
                policyType: "settingsCatalog",
                policyJson: { name: "Synthetic BitLocker Baseline", settings: [{ id: "0", value: "1" }] },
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
      const pkg = importRes.body as { id: string };

      // 1. Live conflict preview
      const previewRes = await findRoute(routes, "POST", INTUNE_BASELINE_PREVIEW_PATH).handler(
        makeCtx({
          method: "POST",
          params: { tenantId: "tenant-1" },
          body: { packageId: pkg.id },
        }),
      );
      expect(previewRes.status).toBe(200);
      expect((previewRes.body as { canDeploy: boolean; policyDiffs: unknown[] }).canDeploy).toBe(false);
      expect((previewRes.body as { policyDiffs: unknown[] }).policyDiffs.length).toBe(1);

      // 2. Live pilot deploy
      const depRes = await findRoute(routes, "POST", INTUNE_BASELINE_DEPLOYMENTS_PATH).handler(
        makeCtx({
          method: "POST",
          params: { tenantId: "tenant-1" },
          body: {
            packageId: pkg.id,
            pilotGroupId: "grp-pilot",
            broadGroupId: "grp-broad",
            executeLive: true,
            overwritePolicyKeys: ["win-bitlocker"],
          },
        }),
      );
      expect(depRes.status).toBe(201);
      const dep = depRes.body as { id: string; executionMode: string; deployedPolicies: { graphPolicyId: string }[] };
      expect(dep.executionMode).toBe("live");
      expect(dep.deployedPolicies[0]?.graphPolicyId).toBe("graph-pol-42");
      expect(liveProvider.deployPilot).toHaveBeenCalledWith(
        "tenant-1",
        expect.anything(),
        expect.objectContaining({ overwritePolicyKeys: ["win-bitlocker"] }),
      );

      // 3. Live advance pilot -> broad automatically invokes liveProvider.advanceRing
      const advRes = await findRoute(routes, "POST", INTUNE_BASELINE_DEPLOYMENT_ADVANCE_PATH).handler(
        makeCtx({
          method: "POST",
          params: { tenantId: "tenant-1", deploymentId: dep.id },
          body: { note: "Pilot clean" },
        }),
      );
      expect(advRes.status).toBe(200);
      expect(liveProvider.advanceRing).toHaveBeenCalledTimes(1);

      // 4. Live rollback automatically unassigns deployed Graph policies
      const rbRes = await findRoute(routes, "POST", INTUNE_BASELINE_DEPLOYMENT_ROLLBACK_PATH).handler(
        makeCtx({
          method: "POST",
          params: { tenantId: "tenant-1", deploymentId: dep.id },
          body: { reason: "Change freeze" },
        }),
      );
      expect(rbRes.status).toBe(200);
      expect(liveProvider.rollbackDeployment).toHaveBeenCalledTimes(1);

      // 5. Live drift sync runs Track D comparer, persists drift + per-device rows, and returns WIN-* rollup
      const syncRes = await findRoute(routes, "POST", INTUNE_BASELINE_DRIFT_SYNC_PATH).handler(
        makeCtx({
          method: "POST",
          params: { tenantId: "tenant-1" },
          body: { packageId: pkg.id, matchBy: "Name" },
        }),
      );
      expect(syncRes.status).toBe(201);
      const syncBody = syncRes.body as {
        devicesCount: number;
        livePolicyCount: number;
        rollupFindings: { checkId: string; status: string }[];
      };
      expect(syncBody.devicesCount).toBe(1);
      expect(syncBody.livePolicyCount).toBe(3);
      expect(syncBody.rollupFindings[0]).toMatchObject({ checkId: "WIN-DISK-001", status: "Pass" });

      const devsRes = await findRoute(routes, "GET", INTUNE_BASELINE_DEVICES_PATH).handler(
        makeCtx({ method: "GET", params: { tenantId: "tenant-1" } }),
      );
      expect((devsRes.body as { items: { deviceName: string }[] }).items[0]?.deviceName).toBe("LAPTOP-PILOT-01");
    } finally {
      repo.close();
    }
  });

  describe("T-1000 rollback safety", () => {
    const SNAPSHOT = {
      graphPolicyId: "client-pol-1",
      capturedAt: "2026-12-17T10:00:00.000Z",
      body: { name: "Synthetic BitLocker Baseline", description: "Client original", settings: [] },
      assignments: [{ target: { "@odata.type": "#microsoft.graph.groupAssignmentTarget", groupId: "grp-client" } }],
    };

    async function importPackage(routes: readonly Route[], name = "Synthetic Shared Baseline"): Promise<string> {
      const res = await findRoute(routes, "POST", INTUNE_BASELINE_PACKAGES_PATH).handler(
        makeCtx({
          method: "POST",
          body: {
            schemaVersion: "1.0.0",
            name,
            sourceKind: "custom",
            benchmarkVersion: "1.0.0",
            policies: [
              { policyKey: "win-bitlocker", name: "Synthetic BitLocker Baseline", settings: [] },
              { policyKey: "win-firewall", name: "Synthetic Firewall Baseline", settings: [] },
            ],
          },
        }),
      );
      return (res.body as { id: string }).id;
    }

    function makeProvider(): IntuneBaselinesLiveProvider {
      return {
        previewConflicts: vi.fn(),
        deployPilot: vi.fn(async (tenantId, _pkg, opts) => ({
          success: true,
          action: "deploy" as const,
          stage: "pilot" as const,
          tenantId,
          actor: opts.actor,
          deployedPolicies: [
            {
              policyKey: "win-bitlocker",
              name: "Synthetic BitLocker Baseline",
              policyType: "settingsCatalog",
              graphPolicyId: "client-pol-1",
              status: "deployed" as const,
              actionTaken: "updated",
              origin: "overwritten" as const,
              existingPolicyId: "client-pol-1",
              originalSnapshot: SNAPSHOT,
              assignments: ["group:grp-pilot", "original:1"],
            },
            {
              policyKey: "win-firewall",
              name: "Synthetic Firewall Baseline",
              policyType: "settingsCatalog",
              graphPolicyId: "created-1",
              status: "deployed" as const,
              actionTaken: "created",
              origin: "created" as const,
              assignments: ["group:grp-pilot"],
            },
          ],
          beforeSnapshots: [],
          afterSnapshots: [],
          warnings: [],
          executedAt: "2026-12-17T10:00:00.000Z",
        })),
        // A worker result that drops the provenance fields must not lose the snapshot.
        advanceRing: vi.fn(async (tenantId, dep, nextStage, opts) => ({
          success: true,
          action: "advance" as const,
          stage: nextStage,
          tenantId,
          actor: opts.actor,
          deployedPolicies: (dep.deployedPolicies ?? []).map((p) => ({
            policyKey: p.policyKey,
            name: p.name,
            policyType: p.policyType,
            graphPolicyId: p.graphPolicyId,
            status: "deployed" as const,
            actionTaken: `assigned-${nextStage}`,
          })),
          beforeSnapshots: [],
          afterSnapshots: [],
          warnings: [],
          executedAt: "2026-12-17T11:00:00.000Z",
        })),
        rollbackDeployment: vi.fn(async (tenantId, dep, opts) => ({
          success: true,
          action: "rollback" as const,
          stage: dep.stage,
          tenantId,
          actor: opts.actor,
          deployedPolicies: (dep.deployedPolicies ?? []).map((p) => {
            const outcome = p.origin === "overwritten" && p.originalSnapshot ? "restored" : opts.deletePolicies ? "deleted" : "unassigned";
            return { ...p, status: "rolled-back" as const, actionTaken: outcome, rollbackOutcome: outcome };
          }),
          beforeSnapshots: [],
          afterSnapshots: [],
          warnings: [],
          executedAt: "2026-12-17T12:00:00.000Z",
        })),
        syncDrift: vi.fn(),
      } as unknown as IntuneBaselinesLiveProvider;
    }

    it("creates alongside by default and refuses a blanket overwrite without a per-policy choice", async () => {
      const repo = SqliteIntuneBaselinesRepository.open(":memory:");
      try {
        const liveProvider = makeProvider();
        const routes = createIntuneBaselinesRoutes({ repo, liveProvider, resolveCaller: () => ADMIN_CALLER });
        const packageId = await importPackage(routes);
        const deploy = findRoute(routes, "POST", INTUNE_BASELINE_DEPLOYMENTS_PATH);

        await expect(
          deploy.handler(
            makeCtx({
              method: "POST",
              params: { tenantId: "tenant-1" },
              body: { packageId, pilotGroupId: "grp-pilot", executeLive: true, overwrite: true },
            }),
          ),
        ).rejects.toMatchObject({ status: 400 });
        await expect(
          deploy.handler(
            makeCtx({
              method: "POST",
              params: { tenantId: "tenant-1" },
              body: { packageId, pilotGroupId: "grp-pilot", executeLive: true, overwritePolicyKeys: ["not-in-package"] },
            }),
          ),
        ).rejects.toMatchObject({ status: 400 });
        expect(liveProvider.deployPilot).not.toHaveBeenCalled();

        await deploy.handler(
          makeCtx({
            method: "POST",
            params: { tenantId: "tenant-1" },
            body: { packageId, pilotGroupId: "grp-pilot", executeLive: true },
          }),
        );
        expect(liveProvider.deployPilot).toHaveBeenCalledWith(
          "tenant-1",
          expect.anything(),
          expect.objectContaining({ overwritePolicyKeys: [] }),
        );

        // Offline preview reports a name match as create-alongside (info) unless overwrite is chosen for it.
        const preview = findRoute(routes, "POST", INTUNE_BASELINE_PREVIEW_PATH);
        const livePolicies = [{ id: "client-pol-1", name: "Synthetic BitLocker Baseline", assignments: [{}] }];
        const byDefault = await preview.handler(
          makeCtx({ method: "POST", params: { tenantId: "tenant-1" }, body: { packageId, livePolicies } }),
        );
        const defaultBody = byDefault.body as { canDeploy: boolean; conflicts: { severity: string; message: string }[] };
        expect(defaultBody.canDeploy).toBe(true);
        expect(defaultBody.conflicts[0]?.severity).toBe("info");
        expect(defaultBody.conflicts[0]?.message).toMatch(/created alongside/);
        const chosen = await preview.handler(
          makeCtx({
            method: "POST",
            params: { tenantId: "tenant-1" },
            body: { packageId, livePolicies, overwritePolicyKeys: ["win-bitlocker"] },
          }),
        );
        const chosenBody = chosen.body as { conflicts: { severity: string; message: string }[] };
        expect(chosenBody.conflicts[0]?.severity).toBe("warning");
        expect(chosenBody.conflicts[0]?.message).toMatch(/OVERWRITTEN.*1 assignment/);
      } finally {
        repo.close();
      }
    });

    it("keeps the pre-overwrite snapshot through advance and reports the per-policy rollback outcome", async () => {
      const repo = SqliteIntuneBaselinesRepository.open(":memory:");
      try {
        const liveProvider = makeProvider();
        const routes = createIntuneBaselinesRoutes({ repo, liveProvider, resolveCaller: () => ADMIN_CALLER });
        const packageId = await importPackage(routes);

        const depRes = await findRoute(routes, "POST", INTUNE_BASELINE_DEPLOYMENTS_PATH).handler(
          makeCtx({
            method: "POST",
            params: { tenantId: "tenant-1" },
            body: {
              packageId,
              pilotGroupId: "grp-pilot",
              broadGroupId: "grp-broad",
              executeLive: true,
              overwritePolicyKeys: ["win-bitlocker"],
            },
          }),
        );
        const depId = (depRes.body as { id: string }).id;

        await findRoute(routes, "POST", INTUNE_BASELINE_DEPLOYMENT_ADVANCE_PATH).handler(
          makeCtx({ method: "POST", params: { tenantId: "tenant-1", deploymentId: depId }, body: {} }),
        );
        const afterAdvance = repo.getDeployment("tenant-1", depId);
        const overwritten = afterAdvance?.deployedPolicies?.find((p) => p.policyKey === "win-bitlocker");
        expect(overwritten?.origin).toBe("overwritten");
        expect(overwritten?.originalSnapshot).toEqual(SNAPSHOT);

        const rbRes = await findRoute(routes, "POST", INTUNE_BASELINE_DEPLOYMENT_ROLLBACK_PATH).handler(
          makeCtx({
            method: "POST",
            params: { tenantId: "tenant-1", deploymentId: depId },
            body: { reason: "Pilot regression", deletePolicies: true },
          }),
        );
        const rolledBackDep = vi.mocked(liveProvider.rollbackDeployment).mock.calls[0]?.[1];
        expect(rolledBackDep?.deployedPolicies?.find((p) => p.policyKey === "win-bitlocker")?.originalSnapshot).toEqual(
          SNAPSHOT,
        );
        const body = rbRes.body as { state: string; deployedPolicies: { policyKey: string; rollbackOutcome: string }[] };
        expect(body.state).toBe("rolled-back");
        expect(body.deployedPolicies.find((p) => p.policyKey === "win-bitlocker")?.rollbackOutcome).toBe("restored");
        expect(body.deployedPolicies.find((p) => p.policyKey === "win-firewall")?.rollbackOutcome).toBe("deleted");
      } finally {
        repo.close();
      }
    });

    it("refuses to delete a package other tenants have deployed and keeps their deployment and drift history", async () => {
      const repo = SqliteIntuneBaselinesRepository.open(":memory:");
      try {
        const routes = createIntuneBaselinesRoutes({ repo, resolveCaller: () => ADMIN_CALLER });
        const usedId = await importPackage(routes, "Synthetic Used Baseline");
        const unusedId = await importPackage(routes, "Synthetic Unused Baseline");

        for (const tenantId of ["tenant-a", "tenant-b"]) {
          await findRoute(routes, "POST", INTUNE_BASELINE_DEPLOYMENTS_PATH).handler(
            makeCtx({ method: "POST", params: { tenantId }, body: { packageId: usedId, pilotGroupId: "grp-pilot" } }),
          );
        }
        await findRoute(routes, "POST", INTUNE_BASELINE_DRIFT_PATH).handler(
          makeCtx({
            method: "POST",
            params: { tenantId: "tenant-b" },
            body: { packageId: usedId, livePolicies: [] },
          }),
        );

        const del = findRoute(routes, "DELETE", INTUNE_BASELINE_PACKAGE_ITEM_PATH);
        await expect(
          del.handler(makeCtx({ method: "DELETE", params: { packageId: usedId } })),
        ).rejects.toMatchObject({ status: 409, code: "intune_baselines.package_in_use" });

        expect(repo.getPackage(usedId)).not.toBeNull();
        expect(repo.listDeployments("tenant-a")).toHaveLength(1);
        expect(repo.listDeployments("tenant-b")).toHaveLength(1);
        expect(repo.listDriftRuns("tenant-b", usedId)).toHaveLength(1);

        const ok = await del.handler(makeCtx({ method: "DELETE", params: { packageId: unusedId } }));
        expect(ok.status).toBe(204);
        await expect(
          del.handler(makeCtx({ method: "DELETE", params: { packageId: unusedId } })),
        ).rejects.toMatchObject({ status: 404 });
      } finally {
        repo.close();
      }
    });

    it("applies a group-scoped exception only to devices in that group, not to tenant-wide drift", async () => {
      const repo = SqliteIntuneBaselinesRepository.open(":memory:");
      try {
        const routes = createIntuneBaselinesRoutes({
          repo,
          resolveCaller: () => ADMIN_CALLER,
          now: () => "2026-12-17T10:00:00.000Z",
        });
        const importRes = await findRoute(routes, "POST", INTUNE_BASELINE_PACKAGES_PATH).handler(
          makeCtx({
            method: "POST",
            body: {
              schemaVersion: "1.0.0",
              name: "Synthetic Disk Baseline",
              sourceKind: "custom",
              benchmarkVersion: "1.0.0",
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
        const packageId = (importRes.body as { id: string }).id;
        const createExc = findRoute(routes, "POST", INTUNE_BASELINE_EXCEPTIONS_PATH);

        // A group named only by display name cannot be matched to devices, so it is refused.
        await expect(
          createExc.handler(
            makeCtx({
              method: "POST",
              params: { tenantId: "tenant-1" },
              body: { packageId, checkId: "WIN-DISK-001", groupName: "Factory Kiosks", reason: "Kiosk TPM", expiresAt: "2027-03-01T00:00:00.000Z" },
            }),
          ),
        ).rejects.toMatchObject({ status: 400 });

        await createExc.handler(
          makeCtx({
            method: "POST",
            params: { tenantId: "tenant-1" },
            body: {
              packageId,
              checkId: "WIN-DISK-001",
              groupId: "grp-kiosk",
              groupName: "Factory Kiosks",
              reason: "Kiosk TPM refresh",
              expiresAt: "2027-03-01T00:00:00.000Z",
            },
          }),
        );

        const driftRes = await findRoute(routes, "POST", INTUNE_BASELINE_DRIFT_PATH).handler(
          makeCtx({
            method: "POST",
            params: { tenantId: "tenant-1" },
            body: {
              packageId,
              livePolicies: [
                {
                  id: "live-1",
                  name: "Synthetic BitLocker Baseline",
                  settings: [{ settingKey: "device_vendor_msft_bitlocker_requiredeviceencryption", valueType: "choice", value: "0" }],
                },
              ],
            },
          }),
        );
        const drift = driftRes.body as { summary: { waived: number; drifted: number } };
        expect(drift.summary.waived).toBe(0);
        expect(drift.summary.drifted).toBe(1);

        const failing = [
          {
            policyKey: "win-bitlocker",
            settingKey: "device_vendor_msft_bitlocker_requiredeviceencryption",
            checkId: "WIN-DISK-001",
            status: "fail",
            currentValue: "0",
            expectedValue: "1",
            sourcePolicyName: "Synthetic BitLocker Baseline",
          },
        ];
        const devRes = await findRoute(routes, "POST", INTUNE_BASELINE_DEVICES_PATH).handler(
          makeCtx({
            method: "POST",
            params: { tenantId: "tenant-1" },
            body: {
              packageId,
              devices: [
                { deviceId: "dev-kiosk", deviceName: "KIOSK-01", groupIds: ["grp-kiosk"], settings: failing, failCount: 1, passRate: 0 },
                { deviceId: "dev-office", deviceName: "OFFICE-01", groupIds: ["grp-office"], settings: failing, failCount: 1, passRate: 0 },
              ],
            },
          }),
        );
        const items = (devRes.body as {
          items: { deviceId: string; waivedCount: number; failCount: number; passRate: number }[];
        }).items;
        const kiosk = items.find((d) => d.deviceId === "dev-kiosk");
        const office = items.find((d) => d.deviceId === "dev-office");
        expect(kiosk).toMatchObject({ waivedCount: 1, failCount: 0, passRate: 100 });
        expect(office).toMatchObject({ waivedCount: 0, failCount: 1, passRate: 0 });
      } finally {
        repo.close();
      }
    });
  });
});
