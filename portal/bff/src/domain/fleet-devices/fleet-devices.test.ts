import { describe, expect, it } from "vitest";
import { defaultTenantEnvironmentProfile } from "@m365-assess/contracts/environment-profile";
import type { FleetDeviceView, TenantSourceAssignmentRecord } from "@m365-assess/contracts/fleet-devices";
import { loadAllFrameworkCatalogs } from "../frameworks/catalog.js";
import { buildFrameworkWorksheet } from "../frameworks/rollup.js";
import { createDefaultAdapterRegistry } from "./adapters.js";
import {
  generateAgentSecret,
  generateEnrolmentToken,
  verifyHashConstantTime,
} from "./agent-auth.js";
import { reconcileTenantDevices } from "./reconciliation.js";
import { buildDeviceFactFindings } from "./rollup-bridge.js";

function sampleDevice(overrides: Partial<FleetDeviceView>): FleetDeviceView {
  return {
    id: "dev-1",
    tenantId: "tenant-1",
    kind: "workstation",
    platform: "windows",
    hostname: "WKSTN-01.contoso.example",
    serial: "SN-001",
    macAddress: null,
    osName: "Windows 11 Pro",
    osVersion: "10.0.26100",
    vendor: "Dell",
    model: "Latitude 5450",
    ipAddress: "192.0.2.10",
    lastSeenAt: "2026-12-09T12:00:00.000Z",
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-09T12:00:00.000Z",
    sources: [],
    facts: [],
    ...overrides,
  };
}

describe("fleet-devices domain (Phases 6/7/8)", () => {
  it("reconciles devices strictly against assigned tenant sources and flags stale devices", () => {
    const assignments: TenantSourceAssignmentRecord[] = [
      {
        id: "a1",
        tenantId: "tenant-1",
        role: "endpoint",
        source: "intune",
        connectionId: null,
        enabled: true,
        updatedBy: "admin",
        updatedAt: "2026-12-09T00:00:00.000Z",
      },
      {
        id: "a2",
        tenantId: "tenant-1",
        role: "endpoint",
        source: "ninjaone",
        connectionId: "conn-1",
        enabled: true,
        updatedBy: "admin",
        updatedAt: "2026-12-09T00:00:00.000Z",
      },
      {
        id: "a3",
        tenantId: "tenant-1",
        role: "network",
        source: "auvik",
        connectionId: "conn-2",
        enabled: true,
        updatedBy: "admin",
        updatedAt: "2026-12-09T00:00:00.000Z",
      },
    ];

    const devices: FleetDeviceView[] = [
      // Fully covered workstation (both Intune & NinjaOne)
      sampleDevice({
        id: "d1",
        hostname: "WKSTN-OK.contoso.example",
        sources: [
          { id: "l1", deviceId: "d1", tenantId: "tenant-1", source: "intune", externalId: "i1", connectionId: null, externalName: null, lastSyncedAt: "2026-12-09T12:00:00.000Z", createdAt: "2026-12-01T00:00:00.000Z" },
          { id: "l2", deviceId: "d1", tenantId: "tenant-1", source: "ninjaone", externalId: "n1", connectionId: "conn-1", externalName: null, lastSyncedAt: "2026-12-09T12:00:00.000Z", createdAt: "2026-12-01T00:00:00.000Z" },
        ],
      }),
      // In NinjaOne but missing from Intune
      sampleDevice({
        id: "d2",
        hostname: "WKSTN-GAP.contoso.example",
        sources: [
          { id: "l3", deviceId: "d2", tenantId: "tenant-1", source: "ninjaone", externalId: "n2", connectionId: "conn-1", externalName: null, lastSyncedAt: "2026-12-09T12:00:00.000Z", createdAt: "2026-12-01T00:00:00.000Z" },
        ],
      }),
      // Linux server in NinjaOne (NOT expected in Intune -> zero gap!)
      sampleDevice({
        id: "d3",
        kind: "server",
        platform: "linux",
        hostname: "APP-01.contoso.example",
        sources: [
          { id: "l4", deviceId: "d3", tenantId: "tenant-1", source: "ninjaone", externalId: "n3", connectionId: "conn-1", externalName: null, lastSyncedAt: "2026-12-09T12:00:00.000Z", createdAt: "2026-12-01T00:00:00.000Z" },
        ],
      }),
      // Stale firewall seen 45 days ago
      sampleDevice({
        id: "d4",
        kind: "network",
        platform: "sonicwall",
        hostname: "FW-01.contoso.example",
        lastSeenAt: "2026-10-20T00:00:00.000Z",
        sources: [
          { id: "l5", deviceId: "d4", tenantId: "tenant-1", source: "auvik", externalId: "a1", connectionId: "conn-2", externalName: null, lastSyncedAt: "2026-10-20T00:00:00.000Z", createdAt: "2026-10-01T00:00:00.000Z" },
        ],
      }),
    ];

    const recon = reconcileTenantDevices({
      tenantId: "tenant-1",
      devices,
      assignments,
      now: "2026-12-09T12:00:00.000Z",
    });

    expect(recon.summary.totalDevices).toBe(4);
    expect(recon.summary.multiSourceDevices).toBe(1);
    expect(recon.summary.gapCount).toBe(2);
    expect(recon.summary.staleDeviceCount).toBe(1);
    expect(recon.gaps.map((g) => g.hostname)).toEqual([
      "WKSTN-GAP.contoso.example",
      "FW-01.contoso.example",
    ]);
    expect(recon.gaps[0]?.missingSources).toEqual(["intune"]);
    expect(recon.gaps[1]?.stale).toBe(true);
  });

  it("bridges device posture facts into EPIC-042 rollup, upgrading manual controls to automated and degrading stale facts to review", () => {
    const devices: FleetDeviceView[] = [
      sampleDevice({
        id: "d-win",
        kind: "workstation",
        platform: "windows",
        hostname: "WKSTN-01.contoso.example",
        facts: [
          {
            id: "f1",
            deviceId: "d-win",
            tenantId: "tenant-1",
            factKind: "disk-encryption",
            checkId: "WIN-DISK-001",
            status: "pass",
            summary: "BitLocker On (XTS-AES 256)",
            currentValue: "On",
            recommendedValue: "BitLocker enabled",
            source: "agent",
            observedAt: "2026-12-09T10:00:00.000Z",
            expiresAt: null,
            raw: {},
          },
        ],
      }),
      sampleDevice({
        id: "d-lnx",
        kind: "server",
        platform: "linux",
        hostname: "DB-01.contoso.example",
        facts: [
          {
            id: "f2",
            deviceId: "d-lnx",
            tenantId: "tenant-1",
            factKind: "ssh-hardening",
            checkId: null, // Should auto-resolve to LNX-SSH-001
            status: "pass",
            summary: "PermitRootLogin=no",
            currentValue: "key-only",
            recommendedValue: "PermitRootLogin no",
            source: "ninjaone",
            observedAt: "2026-11-01T10:00:00.000Z", // > 14 days old -> Review!
            expiresAt: null,
            raw: {},
          },
        ],
      }),
    ];

    const deviceFindings = buildDeviceFactFindings(devices, "2026-12-09T12:00:00.000Z", 14);
    expect(deviceFindings).toHaveLength(2);

    const winDisk = deviceFindings.find((f) => f.checkId === "WIN-DISK-001");
    expect(winDisk?.status).toBe("Pass");
    expect(winDisk?.source).toBe("agent");

    const lnxSsh = deviceFindings.find((f) => f.checkId === "LNX-SSH-001");
    expect(lnxSsh?.status).toBe("Review");
    expect(lnxSsh?.staleDevices).toBe(1);
    expect(lnxSsh?.source).toBe("rmm");

    const catalogs = loadAllFrameworkCatalogs();
    const cisV8 = catalogs.find((c) => c.meta.frameworkId === "cis-controls-v8");
    expect(cisV8).toBeDefined();

    const profile = defaultTenantEnvironmentProfile("tenant-1", "test");
    const worksheet = buildFrameworkWorksheet({
      catalog: cisV8!,
      tenantId: "tenant-1",
      tenantName: "Contoso Example",
      environmentProfile: {
        ...profile,
        surfaces: ["m365", "endpoint-windows", "server-linux"],
        hasOnPremServers: true,
      },
      runs: [],
      decisions: [],
      deviceFindings,
      now: "2026-12-09T12:00:00.000Z",
    });

    // CIS v8 safeguard 3.6 maps WIN-DISK-001 — should now be upgraded to automated from agent!
    const sg36 = worksheet.items.find((i) => i.id === "3.6");
    expect(sg36).toBeDefined();
    const diskCheck = sg36?.checks.find((c) => c.checkId === "WIN-DISK-001");
    expect(diskCheck?.collectionMode).toBe("automated");
    expect(diskCheck?.source).toBe("agent");
    expect(diskCheck?.finding?.status).toBe("Pass");
  });

  it("generates and verifies cryptographic agent tokens and validates RMM adapters", async () => {
    const tok = generateEnrolmentToken();
    const sec = generateAgentSecret();
    expect(tok.plaintext.startsWith("agtok_")).toBe(true);
    expect(sec.plaintext.startsWith("agsec_")).toBe(true);
    expect(verifyHashConstantTime(tok.hash, tok.plaintext)).toBe(true);
    expect(verifyHashConstantTime(tok.hash, "agtok_wrong")).toBe(false);

    const registry = createDefaultAdapterRegistry();
    expect(registry.list()).toHaveLength(3);
    const ninja = registry.get("ninjaone")!;
    expect(ninja.supportsEndpoints).toBe(true);
    expect(ninja.supportsNetwork).toBe(true);
    const automate = registry.get("automate")!;
    expect(automate.supportsNetwork).toBe(false);

    const ok = await ninja.test({
      id: "c1",
      vendor: "ninjaone",
      displayName: "NinjaOne US",
      baseUrl: "https://app.ninjarmm.example",
      secretRef: "rmm/c1",
      enabled: true,
      dispatchEnabled: false,
      lastSyncAt: null,
      lastSyncStatus: "never",
      lastSyncError: null,
      deviceCount: 0,
      createdBy: "admin",
      createdAt: "2026-12-09T00:00:00.000Z",
      updatedAt: "2026-12-09T00:00:00.000Z",
    });
    expect(ok.ok).toBe(true);

    // T-0996: a connection whose reference points outside rmm/<connectionId> is refused,
    // and plain http:// base URLs are rejected.
    const foreign = await ninja.test({
      id: "c1",
      vendor: "ninjaone",
      displayName: "NinjaOne US",
      baseUrl: "https://app.ninjarmm.example",
      secretRef: "ref://tenants/other-tenant/credential/abc",
      enabled: true,
      dispatchEnabled: false,
      lastSyncAt: null,
      lastSyncStatus: "never",
      lastSyncError: null,
      deviceCount: 0,
      createdBy: "admin",
      createdAt: "2026-12-09T00:00:00.000Z",
      updatedAt: "2026-12-09T00:00:00.000Z",
    });
    expect(foreign.ok).toBe(false);
    const plainHttp = await ninja.test({
      id: "c1",
      vendor: "ninjaone",
      displayName: "NinjaOne US",
      baseUrl: "http://app.ninjarmm.example",
      secretRef: "rmm/c1",
      enabled: true,
      dispatchEnabled: false,
      lastSyncAt: null,
      lastSyncStatus: "never",
      lastSyncError: null,
      deviceCount: 0,
      createdBy: "admin",
      createdAt: "2026-12-09T00:00:00.000Z",
      updatedAt: "2026-12-09T00:00:00.000Z",
    });
    expect(plainHttp.ok).toBe(false);
  });
});
