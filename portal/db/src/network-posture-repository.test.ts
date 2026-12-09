import { describe, expect, it } from "vitest";
import { SqliteNetworkPostureRepository } from "./network-posture-repository.js";

describe("SqliteNetworkPostureRepository (migration 0145)", () => {
  it("manages confirmed scope, exposure findings, firmware references, and boundary records", () => {
    const repo = SqliteNetworkPostureRepository.open(":memory:");
    try {
      const scope = repo.replaceScope(
        "tenant-1",
        [
          { address: "198.51.100.10", label: "Primary HQ WAN" },
          { address: "198.51.100.10", label: "Duplicate ignored" },
        ],
        "admin@contoso.example",
        "2026-12-09T12:00:00.000Z",
      );
      expect(scope).toHaveLength(1);
      expect(scope[0]?.confirmedBy).toBe("admin@contoso.example");

      const scan1 = repo.recordExposureScan(
        "tenant-1",
        ["198.51.100.10"],
        [
          { address: "198.51.100.10", port: 443, service: "HTTPS" },
          { address: "198.51.100.10", port: 8443, service: "Management HTTPS" },
        ],
        "admin@contoso.example",
        "2026-12-09T12:05:00.000Z",
      );
      expect(scan1.openFindings).toHaveLength(2);
      expect(scan1.newUnacceptedCount).toBe(2);

      const accepted = repo.updateExposureAcceptance(
        "tenant-1",
        scan1.openFindings[0]!.id,
        true,
        "Client VPN portal (MFA enforced)",
        "admin@contoso.example",
      );
      expect(accepted?.accepted).toBe(true);
      expect(accepted?.reason).toContain("VPN");

      // Second scan closes port 8443
      const scan2 = repo.recordExposureScan(
        "tenant-1",
        ["198.51.100.10"],
        [{ address: "198.51.100.10", port: 443, service: "HTTPS" }],
        "admin@contoso.example",
        "2026-12-09T12:10:00.000Z",
      );
      expect(scan2.openFindings).toHaveLength(1);

      const ref = repo.upsertFirmwareReference({
        vendor: "SonicWall",
        model: "TZ470",
        latestVersion: "7.1.3-7015",
        endOfSupportAt: "2029-12-31",
        source: "SonicWall MySonicWall Advisory",
        verifiedAt: "2026-12-01T00:00:00.000Z",
        actor: "admin@contoso.example",
      });
      expect(ref.latestVersion).toBe("7.1.3-7015");
      expect(repo.listFirmwareReferences()).toHaveLength(1);

      const boundary = repo.upsertBoundary({
        tenantId: "tenant-1",
        description: "Single HQ office behind SonicWall TZ470 with VLAN segmentation.",
        diagramArtifactId: "ev-diagram-1",
        boundaryDeviceIds: ["fw-1", "sw-1"],
        actor: "admin@contoso.example",
      });
      expect(boundary.diagramArtifactId).toBe("ev-diagram-1");
      expect(boundary.boundaryDeviceIds).toEqual(["fw-1", "sw-1"]);
    } finally {
      repo.close();
    }
  });
});
