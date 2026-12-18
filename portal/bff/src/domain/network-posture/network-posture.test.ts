import { describe, expect, it } from "vitest";
import type { FleetDeviceView } from "@m365-assess/contracts/fleet-devices";
import type {
  ExposureFindingRecord,
  FirmwareReferenceRecord,
  NetworkScopeEntry,
} from "@m365-assess/contracts/network-posture";
import {
  buildNetworkPostureFindings,
  compareFirmwareVersions,
  evaluateNetworkPosture,
} from "./evaluate.js";
import { isNonPublicAddress, probeConfirmedNetworkScope } from "./exposure-probe.js";

function networkDevice(overrides: Partial<FleetDeviceView>): FleetDeviceView {
  return {
    id: "fw-1",
    tenantId: "tenant-1",
    kind: "network",
    platform: "sonicwall",
    hostname: "FW-HQ-01.contoso.example",
    serial: "SW-001",
    macAddress: "00:11:22:33:44:55",
    osName: "SonicOS",
    osVersion: "7.0.1-5050",
    vendor: "SonicWall",
    model: "TZ470",
    ipAddress: "192.0.2.1",
    lastSeenAt: "2026-12-09T12:00:00.000Z",
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-09T12:00:00.000Z",
    sources: [],
    facts: [],
    ...overrides,
  };
}

describe("network-posture domain (Phase 8 / EPIC-047)", () => {
  it("evaluates end-of-support, outdated firmware, stale references, backup freshness, and source disagreements", () => {
    expect(compareFirmwareVersions("7.0.1-5050", "7.1.3-7015")).toBe(-1);
    expect(compareFirmwareVersions("7.1.3-7015", "7.1.3-7015")).toBe(0);

    const refs: FirmwareReferenceRecord[] = [
      {
        id: "r1",
        vendor: "SonicWall",
        model: "TZ470",
        latestVersion: "7.1.3-7015",
        endOfSupportAt: "2029-12-31",
        source: "Vendor Advisory",
        verifiedAt: "2026-12-01T00:00:00.000Z",
        updatedBy: "admin",
        updatedAt: "2026-12-01T00:00:00.000Z",
      },
      {
        id: "r2",
        vendor: "Cisco",
        model: "ASA5506",
        latestVersion: "9.12.4",
        endOfSupportAt: "2026-08-31", // Past EoS!
        source: "Cisco EoL",
        verifiedAt: "2026-12-01T00:00:00.000Z",
        updatedBy: "admin",
        updatedAt: "2026-12-01T00:00:00.000Z",
      },
      {
        id: "r3",
        vendor: "VMware",
        model: "ESXi-8",
        latestVersion: "8.0.3",
        endOfSupportAt: "2028-10-11",
        source: "Broadcom",
        verifiedAt: "2026-01-01T00:00:00.000Z", // > 90d stale -> unverified/Review!
        updatedBy: "admin",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    ];

    const devices: FleetDeviceView[] = [
      // Outdated firmware + two sources disagreeing + stale backup
      networkDevice({
        id: "fw-1",
        osVersion: "7.0.1-5050",
        facts: [
          {
            id: "f1",
            deviceId: "fw-1",
            tenantId: "tenant-1",
            factKind: "firmware",
            checkId: "NET-FW-PATCH-001",
            status: "pass",
            summary: "NinjaOne reports OK",
            currentValue: "7.0.1-5050",
            recommendedValue: null,
            source: "ninjaone",
            observedAt: "2026-12-09T10:00:00.000Z",
            expiresAt: null,
            raw: {},
          },
          {
            id: "f2",
            deviceId: "fw-1",
            tenantId: "tenant-1",
            factKind: "firmware",
            checkId: "NET-FW-PATCH-001",
            status: "fail",
            summary: "Auvik reports outdated firmware",
            currentValue: "7.0.1-5050",
            recommendedValue: "7.1.3-7015",
            source: "auvik",
            observedAt: "2026-12-09T11:00:00.000Z",
            expiresAt: null,
            raw: {},
          },
          {
            id: "f3",
            deviceId: "fw-1",
            tenantId: "tenant-1",
            factKind: "config-backup",
            checkId: null,
            status: "pass",
            summary: "Backup captured",
            currentValue: null,
            recommendedValue: null,
            source: "auvik",
            observedAt: "2026-10-01T00:00:00.000Z", // > 30d stale!
            expiresAt: null,
            raw: {},
          },
        ],
      }),
      // End-of-Support firewall
      networkDevice({
        id: "fw-2",
        hostname: "FW-BRANCH-02.contoso.example",
        vendor: "Cisco",
        model: "ASA5506",
        osVersion: "9.12.4",
      }),
      // Hypervisor with stale firmware reference (>90d)
      networkDevice({
        id: "hyp-1",
        kind: "hypervisor",
        platform: "vmware-esxi",
        hostname: "ESXI-01.contoso.example",
        vendor: "VMware",
        model: "ESXi-8",
        osVersion: "8.0.3",
      }),
    ];

    const exposures: ExposureFindingRecord[] = [
      {
        id: "ex-1",
        tenantId: "tenant-1",
        address: "198.51.100.10",
        port: 8443,
        protocol: "tcp",
        service: "Management HTTPS (8443)",
        state: "open",
        firstSeenAt: "2026-12-09T10:00:00.000Z",
        lastSeenAt: "2026-12-09T12:00:00.000Z",
        accepted: false,
        reason: null,
        acceptedBy: null,
        acceptedAt: null,
      },
    ];

    const inv = evaluateNetworkPosture({
      tenantId: "tenant-1",
      devices,
      firmwareReferences: refs,
      exposures,
      now: "2026-12-09T12:00:00.000Z",
    });

    expect(inv.summary.totalDevices).toBe(3);
    expect(inv.summary.outdatedFirmware).toBe(1);
    expect(inv.summary.endOfSupport).toBe(1);
    expect(inv.summary.unverifiedFirmware).toBe(1);
    expect(inv.summary.staleConfigBackups).toBe(1);
    expect(inv.summary.disagreementDevices).toBe(1);
    expect(inv.summary.unacceptedExposures).toBe(1);

    const fw1View = inv.items.find((i) => i.device.id === "fw-1")!;
    expect(fw1View.sourceDisagreements).toHaveLength(1);
    expect(fw1View.sourceDisagreements[0]?.values.map((v) => v.source)).toEqual(["auvik", "ninjaone"]);

    const findings = buildNetworkPostureFindings(inv, exposures);
    expect(findings.find((f) => f.checkId === "NET-FW-PATCH-001")?.status).toBe("Fail");
    expect(findings.find((f) => f.checkId === "HYP-PATCH-001")?.status).toBe("Review");
    expect(findings.find((f) => f.checkId === "NET-WANMGMT-001")?.status).toBe("Fail");
  });

  it("refuses to probe any address not in the operator-confirmed scope (EPIC-047 §9)", async () => {
    const confirmedScope: NetworkScopeEntry[] = [
      {
        id: "s1",
        tenantId: "tenant-1",
        address: "198.51.100.10",
        label: "HQ WAN",
        confirmedBy: "admin@contoso.example",
        confirmedAt: "2026-12-09T10:00:00.000Z",
        createdAt: "2026-12-09T10:00:00.000Z",
      },
    ];

    await expect(
      probeConfirmedNetworkScope({
        confirmedScope,
        requestedAddresses: ["203.0.113.55"],
        tcpProbe: async () => true,
      }),
    ).rejects.toMatchObject({ status: 403, code: "network.address_not_in_confirmed_scope" });

    const ok = await probeConfirmedNetworkScope({
      confirmedScope,
      tcpProbe: async (_addr, port) => port === 443 || port === 8443,
    });
    expect(ok.scannedAddresses).toEqual(["198.51.100.10"]);
    expect(ok.openObservations.map((o) => o.port)).toEqual([443, 8443]);
  });
  // T-0996 / PLAN-C-15: confirmed scope is not enough for internal targets.
  it("refuses private, loopback, link-local and reserved targets, including hostnames that resolve to them", async () => {
    const entry = (address: string): NetworkScopeEntry => ({
      id: `s-${address}`,
      tenantId: "tenant-1",
      address,
      label: null,
      confirmedBy: "admin@contoso.example",
      confirmedAt: "2026-12-09T10:00:00.000Z",
      createdAt: "2026-12-09T10:00:00.000Z",
    });
    const probed: string[] = [];
    const tcpProbe = async (addr: string) => {
      probed.push(addr);
      return false;
    };

    for (const address of ["10.1.2.3", "192.168.0.10", "172.31.255.1", "127.0.0.1", "169.254.169.254", "0.0.0.0", "::1", "fe80::1", "fc00::5", "localhost"]) {
      await expect(
        probeConfirmedNetworkScope({ confirmedScope: [entry(address)], tcpProbe, resolveHost: async () => ["127.0.0.1"] }),
      ).rejects.toMatchObject({ status: 403, code: "network.address_not_public" });
    }

    // A hostname is checked against every address it resolves to, then the checked address is probed.
    await expect(
      probeConfirmedNetworkScope({
        confirmedScope: [entry("vpn.contoso.example")],
        tcpProbe,
        resolveHost: async () => ["198.51.100.20", "10.0.0.5"],
      }),
    ).rejects.toMatchObject({ code: "network.address_not_public" });
    expect(probed).toEqual([]);

    const ok = await probeConfirmedNetworkScope({
      confirmedScope: [entry("vpn.contoso.example")],
      ports: [{ port: 443, service: "HTTPS" }],
      tcpProbe,
      resolveHost: async () => ["198.51.100.20"],
    });
    expect(ok.scannedAddresses).toEqual(["vpn.contoso.example"]);
    expect(probed).toEqual(["198.51.100.20"]);

    expect(isNonPublicAddress("::ffff:7f00:1")).toBe(true);
    expect(isNonPublicAddress("2001:db8::1")).toBe(false);
    expect(isNonPublicAddress("203.0.113.55")).toBe(false);
  });
});
