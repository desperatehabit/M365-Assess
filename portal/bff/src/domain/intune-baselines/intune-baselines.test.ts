import { describe, expect, it } from "vitest";
import type { IntuneBaselineExceptionRecord, IntuneBaselinePackageDetail } from "@m365-assess/contracts/intune-baselines";
import {
  buildIntuneBaselineRollupFindings,
  evaluateBaselineDrift,
  normalizeBaselinePackageInput,
} from "./evaluate.js";

const SAMPLE_PACKAGE: IntuneBaselinePackageDetail = {
  id: "ibpkg_1",
  name: "Synthetic Windows 11 L1",
  sourceKind: "cis-intune-build-kit",
  benchmarkVersion: "3.0.1",
  platform: "windows10",
  level: "L1",
  schemaVersion: "1.0.0",
  sha256: "abc123",
  sourceName: "synthetic.json",
  policyCount: 1,
  settingCount: 2,
  warnings: [],
  importedBy: "admin@contoso.example",
  importedAt: "2026-12-09T12:00:00.000Z",
  createdAt: "2026-12-09T12:00:00.000Z",
  policies: [
    {
      id: "ibpol_1",
      packageId: "ibpkg_1",
      policyKey: "win-core-hardening",
      name: "Synthetic Core Hardening",
      description: "Synthetic test",
      platform: "windows10",
      policyType: "settingsCatalog",
      format: "settingsCatalog",
      technologies: "mdm",
      policyJson: {},
      settingCount: 2,
      contentHash: "h1",
      provenance: {},
      checkIdMap: {},
      settings: [
        {
          settingKey: "device_vendor_msft_bitlocker_requiredeviceencryption",
          path: "BitLocker/RequireDeviceEncryption",
          valueType: "choice",
          value: "1",
          checkId: "WIN-DISK-001",
        },
        {
          settingKey: "device_vendor_msft_firewall_domainprofile_enablefirewall",
          path: "Firewall/DomainProfile/EnableFirewall",
          valueType: "choice",
          value: "1",
          checkId: "WIN-FIREWALL-001",
        },
      ],
    },
  ],
};

describe("Intune baseline normalizer, drift evaluator, and EPIC-042 rollup bridge", () => {
  it("normalizes a Track D package JSON and strips tenant-specific fields", () => {
    const res = normalizeBaselinePackageInput({
      schemaVersion: "1.0.0",
      name: "Synthetic STIG Package",
      sourceKind: "disa-stig",
      benchmarkVersion: "V2R2",
      policies: [
        {
          policyKey: "win-fw",
          name: "Synthetic Firewall",
          policyJson: { id: "tenant-guid-leak", assignments: [{ target: "all" }], name: "Synthetic Firewall" },
          settings: [
            {
              settingKey: "firewall_enable",
              valueType: "choice",
              value: "1",
            },
          ],
        },
      ],
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.policies[0]?.policyJson).not.toHaveProperty("id");
    expect(res.value.policies[0]?.policyJson).not.toHaveProperty("assignments");
    expect(res.value.policies[0]?.settings[0]?.checkId).toBe("WIN-FIREWALL-001");
  });

  it("evaluates drift, honors active expiring exceptions, and re-fails when exceptions expire", () => {
    const activeException: IntuneBaselineExceptionRecord = {
      id: "exc-1",
      tenantId: "tenant-1",
      packageId: "ibpkg_1",
      policyKey: "win-core-hardening",
      settingKey: "device_vendor_msft_firewall_domainprofile_enablefirewall",
      checkId: "WIN-FIREWALL-001",
      groupId: "grp-lab",
      groupName: "Lab Systems",
      reason: "Temporary test bench firewall exception",
      expiresAt: "2026-12-20T00:00:00.000Z",
      revokedAt: null,
      revokedBy: null,
      createdBy: "admin@contoso.example",
      createdAt: "2026-12-09T12:00:00.000Z",
    };

    const evaluated = evaluateBaselineDrift({
      pkg: SAMPLE_PACKAGE,
      livePolicies: [
        {
          id: "live-1",
          name: "Synthetic Core Hardening",
          settings: [
            { settingKey: "device_vendor_msft_bitlocker_requiredeviceencryption", value: "1", valueType: "choice" },
            { settingKey: "device_vendor_msft_firewall_domainprofile_enablefirewall", value: "0", valueType: "choice" },
          ],
        },
      ],
      exceptions: [activeException],
      nowIso: "2026-12-10T00:00:00.000Z",
    });

    expect(evaluated.summary.aligned).toBe(1);
    expect(evaluated.summary.waived).toBe(1);
    expect(evaluated.summary.drifted).toBe(0);
    expect(evaluated.controlFindings.find((c) => c.checkId === "WIN-FIREWALL-001")?.status).toBe("Pass");

    // Simulate rollup before expiry -> Pass (source: "intune")
    const runRecord = {
      id: "run-1",
      tenantId: "tenant-1",
      packageId: "ibpkg_1",
      deploymentId: null,
      comparedAt: evaluated.comparedAt,
      matchBy: evaluated.matchBy,
      summary: evaluated.summary,
      policies: evaluated.policies,
      findings: evaluated.findings,
      controlFindings: evaluated.controlFindings,
      evidenceArtifactId: null,
      recordedBy: "admin@contoso.example",
      createdAt: evaluated.comparedAt,
    };

    const beforeExpiry = buildIntuneBaselineRollupFindings([runRecord], [activeException], "2026-12-15T00:00:00.000Z");
    const fwBefore = beforeExpiry.find((f) => f.checkId === "WIN-FIREWALL-001");
    expect(fwBefore?.source).toBe("intune");
    expect(fwBefore?.status).toBe("Pass");

    // Simulate rollup AFTER expiry -> automatically flips back to Fail!
    const afterExpiry = buildIntuneBaselineRollupFindings([runRecord], [activeException], "2026-12-25T00:00:00.000Z");
    const fwAfter = afterExpiry.find((f) => f.checkId === "WIN-FIREWALL-001");
    expect(fwAfter?.source).toBe("intune");
    expect(fwAfter?.status).toBe("Fail");
  });
});
