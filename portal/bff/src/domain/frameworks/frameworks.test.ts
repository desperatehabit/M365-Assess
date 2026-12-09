import { describe, expect, it } from "vitest";
import { defaultTenantEnvironmentProfile, type TenantEnvironmentProfile } from "@m365-assess/contracts/environment-profile";
import { loadAllFrameworkCatalogs } from "./catalog.js";
import { buildFrameworkHubCards, buildFrameworkWorksheet } from "./rollup.js";

describe("Unified multi-surface frameworks catalog & rollup engine", () => {
  it("loads all 15 shipped frameworks with CIS Controls v8 first and merges M365 + manual multi-surface checks", () => {
    const catalogs = loadAllFrameworkCatalogs();
    expect(catalogs.length).toBeGreaterThanOrEqual(15);
    expect(catalogs[0].meta.frameworkId).toBe("cis-controls-v8");

    const cisV8 = catalogs[0];
    // Includes both automated M365 checks and manual endpoint/server/hypervisor/network/wireless/doc checks.
    const allCheckIds = new Set(cisV8.controls.flatMap((c) => c.checks.map((ck) => ck.checkId)));
    expect(allCheckIds.has("WIN-DISK-001")).toBe(true);
    expect(allCheckIds.has("LNX-SSH-001")).toBe(true);
    expect(allCheckIds.has("HYP-MGMT-001")).toBe(true);
    expect(allCheckIds.has("NET-MFA-001")).toBe(true);
    expect(allCheckIds.has("WIFI-GUEST-001")).toBe(true);
    expect(allCheckIds.has("DOC-IR-001")).toBe(true);

    // Every IG1 safeguard has IG1/IG2/IG3 profiles attached.
    const sg36 = cisV8.controls.find((c) => c.id === "3.6");
    expect(sg36).toBeDefined();
    expect(sg36!.profiles).toContain("IG1");
    expect(sg36!.title).toContain("Encrypt");
  });

  it("auto-scopes out-of-scope surfaces to not-applicable and switches vendor playbooks per Environment Profile", () => {
    const catalogs = loadAllFrameworkCatalogs();
    const cisV8 = catalogs.find((c) => c.meta.frameworkId === "cis-controls-v8")!;

    // Default MSP client: no on-prem servers, no hypervisor, SonicWall (standard) + UniFi.
    const standardProfile = defaultTenantEnvironmentProfile("t-1");
    const standardView = buildFrameworkWorksheet({
      catalog: cisV8,
      tenantId: "t-1",
      tenantName: "Standard Client",
      environmentProfile: standardProfile,
      runs: [],
      decisions: [],
      now: "2026-12-08T12:00:00.000Z",
    });

    // NET-FIPS-001 requires sonicwall-fips -> auto-scoped out for standard SonicWall.
    const sg126 = standardView.items.find((i) => i.id === "12.6")!;
    const fipsCheck = sg126.checks.find((c) => c.checkId === "NET-FIPS-001")!;
    expect(fipsCheck.autoScopeReason).toContain("SonicWall (FIPS mode)");

    // Wireless check uses UniFi playbook.
    const wifiCheck = sg126.checks.find((c) => c.checkId === "WIFI-CORP-001")!;
    expect(wifiCheck.playbookVendor).toBe("unifi");
    expect(wifiCheck.playbookSteps[0]).toContain("UniFi");

    // Linux & hypervisor checks are auto-scoped out when not enabled.
    const sg46 = standardView.items.find((i) => i.id === "4.6")!;
    const lnxSsh = sg46.checks.find((c) => c.checkId === "LNX-SSH-001")!;
    expect(lnxSsh.autoScopeReason).toContain("Linux Servers");

    // Regulated hybrid client: Linux + VMware + SonicWall FIPS + HP Aruba + STIG-on-servers.
    const regulatedProfile: TenantEnvironmentProfile = {
      ...standardProfile,
      surfaces: [
        "m365",
        "endpoint-windows",
        "server-linux",
        "hypervisor",
        "network",
        "wireless",
        "documentation",
      ],
      hasOnPremServers: true,
      serverOs: "linux",
      hypervisor: "vmware",
      firewallVendor: "sonicwall-fips",
      networkWirelessVendor: "aruba",
      regulatedFlags: ["hipaa", "cmmc-l2", "stig-servers"],
      isDefault: false,
    };

    const regView = buildFrameworkWorksheet({
      catalog: cisV8,
      tenantId: "t-1",
      tenantName: "Regulated Client",
      environmentProfile: regulatedProfile,
      runs: [],
      decisions: [],
      now: "2026-12-08T12:00:00.000Z",
    });

    const reg126 = regView.items.find((i) => i.id === "12.6")!;
    const regFips = reg126.checks.find((c) => c.checkId === "NET-FIPS-001")!;
    expect(regFips.autoScopeReason).toBeNull();
    expect(regFips.playbookVendor).toBe("sonicwall-fips");

    const regWifi = reg126.checks.find((c) => c.checkId === "WIFI-CORP-001")!;
    expect(regWifi.playbookVendor).toBe("aruba");

    const reg46 = regView.items.find((i) => i.id === "4.6")!;
    const regLnx = reg46.checks.find((c) => c.checkId === "LNX-SSH-001")!;
    expect(regLnx.autoScopeReason).toBeNull();
    expect(regLnx.playbookVendor).toBe("linux-stig");
  });

  it("upgrades manual controls seamlessly to automated when live findings arrive and expires stale attestations", () => {
    const catalogs = loadAllFrameworkCatalogs();
    const cisV8 = catalogs.find((c) => c.meta.frameworkId === "cis-controls-v8")!;
    const profile: TenantEnvironmentProfile = {
      ...defaultTenantEnvironmentProfile("t-1"),
      surfaces: ["m365", "endpoint-windows", "server-linux", "network", "wireless", "documentation"],
      hasOnPremServers: true,
      serverOs: "linux",
      isDefault: false,
    };

    const view = buildFrameworkWorksheet({
      catalog: cisV8,
      tenantId: "t-1",
      tenantName: "Pilot Client",
      environmentProfile: profile,
      runs: [
        {
          run: { id: "run-1", finishedAt: "2026-12-08T10:00:00.000Z", sections: ["Agent", "Identity"] },
          findings: [
            // Future first-party Linux agent emits a finding for LNX-SSH-001!
            {
              checkId: "LNX-SSH-001.1",
              status: "Pass",
              controlName: "Linux SSH hardened",
              currentValue: "PermitRootLogin=no, PasswordAuthentication=no",
            },
          ],
        },
      ],
      decisions: [
        // Expired reviewDate should revert the decision and mark decisionExpired=true.
        {
          tenantId: "t-1",
          frameworkId: "cis-controls-v8",
          controlId: "17.1",
          decision: "implemented",
          justification: "IRP signed last year",
          evidence: ["irp-2025.pdf"],
          owner: "CISO",
          reviewDate: "2026-01-01",
          metadata: {},
          updatedBy: "op-1",
          updatedAt: "2025-01-01T00:00:00.000Z",
        },
      ],
      now: "2026-12-08T12:00:00.000Z",
    });

    const sg46 = view.items.find((i) => i.id === "4.6")!;
    const lnxCheck = sg46.checks.find((c) => c.checkId === "LNX-SSH-001")!;
    expect(lnxCheck.collectionMode).toBe("automated");
    expect(lnxCheck.source).toBe("agent");
    expect(lnxCheck.finding?.status).toBe("Pass");

    const sg171 = view.items.find((i) => i.id === "17.1")!;
    expect(sg171.decisionExpired).toBe(true);
    expect(sg171.effectiveStatus).not.toBe("in-place");
    expect(["needs-decision", "not-assessed"]).toContain(sg171.effectiveStatus);

    const hub = buildFrameworkHubCards({
      catalogs: catalogs.slice(0, 3),
      tenantId: "t-1",
      tenantName: "Pilot Client",
      environmentProfile: profile,
      runs: [],
      allDecisions: [],
      now: "2026-12-08T12:00:00.000Z",
    });
    expect(hub).toHaveLength(3);
    expect(hub[0].framework.frameworkId).toBe("cis-controls-v8");
    expect(hub[0].surfaceBreakdown.length).toBeGreaterThanOrEqual(4);
  });
});
