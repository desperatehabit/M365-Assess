import { describe, expect, it } from "vitest";
import { SqliteIntuneBaselinesRepository } from "./intune-baselines-repository.js";

describe("SqliteIntuneBaselinesRepository (migration 0146)", () => {
  it("stores packages, staged ring deployments with rollback, expiring exceptions, drift runs, and device results", () => {
    const repo = SqliteIntuneBaselinesRepository.open(":memory:");
    try {
      const pkg = repo.importPackage({
        name: "Synthetic Windows 11 L1 Baseline",
        sourceKind: "cis-intune-build-kit",
        benchmarkVersion: "3.0.1",
        platform: "windows10",
        level: "L1",
        schemaVersion: "1.0.0",
        sha256: "abc123def456",
        sourceName: "synthetic-buildkit.json",
        warnings: [],
        importedBy: "admin@contoso.example",
        importedAt: "2026-12-09T12:00:00.000Z",
        policies: [
          {
            policyKey: "win-bitlocker-baseline",
            name: "Synthetic BitLocker Policy",
            description: "Synthetic test policy",
            platform: "windows10",
            policyType: "settingsCatalog",
            format: "settingsCatalog",
            technologies: "mdm",
            policyJson: { name: "Synthetic BitLocker Policy" },
            settings: [
              {
                settingKey: "device_vendor_msft_bitlocker_requiredeviceencryption",
                path: "BitLocker/RequireDeviceEncryption",
                valueType: "choice",
                value: "1",
                checkId: "WIN-DISK-001",
              },
            ],
            settingCount: 1,
            contentHash: "hash-1",
            provenance: { sourceKind: "cis-intune-build-kit", benchmarkVersion: "3.0.1" },
          },
        ],
      });

      expect(pkg.policyCount).toBe(1);
      expect(pkg.settingCount).toBe(1);
      expect(pkg.policies).toHaveLength(1);
      expect(repo.listPackages()).toHaveLength(1);

      // Staged deployment starts at pilot
      const dep = repo.createDeployment({
        tenantId: "tenant-1",
        packageId: pkg.id,
        pilotGroupId: "grp-pilot",
        pilotGroupName: "IT Pilot Devices",
        broadGroupId: "grp-broad",
        broadGroupName: "Staff Workstations",
        policyIds: ["intune-pol-1"],
        actor: "admin@contoso.example",
        now: "2026-12-09T12:05:00.000Z",
      });
      expect(dep.stage).toBe("pilot");
      expect(dep.state).toBe("active");
      expect(dep.stageHistory).toHaveLength(1);

      // Advance pilot -> broad -> all
      const adv1 = repo.advanceDeployment("tenant-1", dep.id, {
        actor: "admin@contoso.example",
        note: "Pilot clean for 7 days",
        now: "2026-12-09T12:10:00.000Z",
      });
      expect(adv1.deployment?.stage).toBe("broad");
      expect(adv1.deployment?.stageHistory).toHaveLength(2);

      const adv2 = repo.advanceDeployment("tenant-1", dep.id, {
        actor: "admin@contoso.example",
        now: "2026-12-09T12:15:00.000Z",
      });
      expect(adv2.deployment?.stage).toBe("all");

      // Rollback
      const rb = repo.rollbackDeployment("tenant-1", dep.id, {
        reason: "Legacy ERP incompatibility reported",
        actor: "admin@contoso.example",
        now: "2026-12-09T12:20:00.000Z",
      });
      expect(rb.deployment?.state).toBe("rolled-back");
      expect(rb.deployment?.rollbackReason).toContain("ERP");

      // Time-bound exceptions
      const activeExc = repo.createException({
        tenantId: "tenant-1",
        packageId: pkg.id,
        policyKey: "win-bitlocker-baseline",
        checkId: "WIN-DISK-001",
        groupId: "grp-kiosk",
        groupName: "Factory Kiosks",
        reason: "TPM 2.0 hardware refresh scheduled Q1",
        expiresAt: "2027-03-01T00:00:00.000Z",
        actor: "admin@contoso.example",
        now: "2026-12-09T12:25:00.000Z",
      });
      expect(activeExc.active).toBe(true);

      const expiredExc = repo.createException({
        tenantId: "tenant-1",
        packageId: pkg.id,
        checkId: "WIN-LOCK-001",
        reason: "Temporary conference demo",
        expiresAt: "2026-01-01T00:00:00.000Z",
        actor: "admin@contoso.example",
        now: "2026-12-09T12:25:00.000Z",
      });
      expect(expiredExc.expired).toBe(true);

      expect(repo.listExceptions("tenant-1", { now: "2026-12-09T12:30:00.000Z" })).toHaveLength(1);
      expect(
        repo.listExceptions("tenant-1", { includeExpired: true, now: "2026-12-09T12:30:00.000Z" }),
      ).toHaveLength(2);
      expect(repo.revokeException("tenant-1", activeExc.id, "admin@contoso.example")).toBe(true);

      // Drift run & device results
      const drift = repo.recordDriftRun({
        tenantId: "tenant-1",
        packageId: pkg.id,
        deploymentId: dep.id,
        comparedAt: "2026-12-09T12:30:00.000Z",
        matchBy: "Name",
        summary: {
          aligned: 1,
          drifted: 0,
          missing: 0,
          extra: 0,
          waived: 0,
          policiesCompared: 1,
          policiesMissing: 0,
          livePoliciesUnmatched: 0,
          identical: true,
        },
        policies: [],
        findings: [],
        controlFindings: [
          {
            checkId: "WIN-DISK-001",
            status: "Pass",
            setting: "Intune baseline drift",
            currentValue: "1 aligned, 0 drifted, 0 missing, 0 waived",
            recommendedValue: "All baseline settings aligned",
            source: "intune",
            collector: "IntuneBaseline",
            collectedAt: "2026-12-09T12:30:00.000Z",
            alignedCount: 1,
            driftedCount: 0,
            missingCount: 0,
            waivedCount: 0,
          },
        ],
        recordedBy: "admin@contoso.example",
      });
      expect(drift.summary.aligned).toBe(1);
      expect(repo.listDriftRuns("tenant-1")).toHaveLength(1);

      const devResults = repo.upsertDeviceResults([
        {
          tenantId: "tenant-1",
          packageId: pkg.id,
          deploymentId: dep.id,
          deviceId: "dev-1",
          deviceName: "WKSTN-01",
          userPrincipalName: "user@contoso.example",
          osVersion: "10.0.26100",
          passCount: 1,
          failCount: 0,
          waivedCount: 0,
          notApplicableCount: 0,
          passRate: 100,
          settings: [],
          observedAt: "2026-12-09T12:30:00.000Z",
        },
      ]);
      expect(devResults).toHaveLength(1);
      expect(repo.listDeviceResults("tenant-1", pkg.id)).toHaveLength(1);
    } finally {
      repo.close();
    }
  });
});
