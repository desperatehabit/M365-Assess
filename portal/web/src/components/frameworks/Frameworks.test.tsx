/** @vitest-environment jsdom */
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { defaultTenantEnvironmentProfile } from "@m365-assess/contracts/environment-profile";
import type {
  FleetComplianceView,
  FleetCoverageGapView,
  FrameworkHubView,
  FrameworkWorksheetView,
} from "@m365-assess/contracts/frameworks";
import { FrameworksHub } from "./FrameworksHub";
import { FrameworkWorksheet } from "./FrameworkWorksheet";
import { FleetComplianceMatrix } from "./FleetComplianceMatrix";
import { FleetCoverageGapDashboard } from "./FleetCoverageGapDashboard";

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const PROFILE = {
  ...defaultTenantEnvironmentProfile("t-1"),
  firewallVendor: "sonicwall-fips" as const,
  networkWirelessVendor: "unifi" as const,
  isDefault: false,
};

const HUB_FIXTURE: FrameworkHubView = {
  tenantId: "t-1",
  tenantName: "Acme Healthcare",
  environmentProfile: PROFILE,
  latestRun: null,
  frameworks: [
    {
      framework: {
        frameworkId: "cis-controls-v8",
        label: "CIS Controls v8.1",
        version: "8.1",
        description: "Multi-surface MSP baseline.",
        scoringMethod: "profile-compliance",
        groupLabel: "control",
        totalCatalogControls: 153,
        profiles: [
          { id: "IG1", label: "Implementation Group 1" },
          { id: "IG2", label: "Implementation Group 2" },
        ],
        dedicatedRoute: null,
      },
      enrolled: true,
      enrolment: {
        tenantId: "t-1",
        frameworkId: "cis-controls-v8",
        targetProfile: "IG1",
        scopeNote: "Standard MSP",
        enrolledBy: "op-1",
        enrolledAt: "2026-12-08T19:00:00.000Z",
        updatedBy: "op-1",
        updatedAt: "2026-12-08T19:00:00.000Z",
      },
      summary: {
        total: 10,
        inPlace: 4,
        inherited: 0,
        failed: 2,
        partial: 0,
        needsDecision: 2,
        acceptedRisk: 0,
        notApplicable: 2,
        autoNotApplicable: 2,
        notLicensed: 0,
        notAssessed: 0,
        automatedControls: 5,
        hybridControls: 2,
        manualControls: 3,
        applicableTotal: 8,
        readinessPercent: 50,
      },
      surfaceBreakdown: [
        { surface: "m365", total: 5, automated: 5, hybrid: 0, manual: 0, inPlace: 3, failed: 2, notApplicable: 0, unanswered: 0 },
        { surface: "network", total: 3, automated: 0, hybrid: 0, manual: 3, inPlace: 1, failed: 0, notApplicable: 0, unanswered: 2 },
      ],
    },
  ],
};

const WORKSHEET_FIXTURE: FrameworkWorksheetView = {
  framework: HUB_FIXTURE.frameworks[0].framework,
  tenantId: "t-1",
  tenantName: "Acme Healthcare",
  environmentProfile: PROFILE,
  latestRun: null,
  groups: [
    { id: "4", title: "Secure Configuration" },
    { id: "12", title: "Network Infrastructure Management" },
  ],
  summary: HUB_FIXTURE.frameworks[0].summary,
  surfaceBreakdown: [
    { surface: "server-linux", total: 1, automated: 0, hybrid: 0, manual: 1, inPlace: 0, failed: 0, notApplicable: 1, unanswered: 0 },
    { surface: "network", total: 1, automated: 0, hybrid: 0, manual: 1, inPlace: 0, failed: 0, notApplicable: 0, unanswered: 1 },
  ],
  items: [
    {
      id: "12.6",
      title: "Use secure network management and wireless protocols",
      groupId: "12",
      groupTitle: "Network Infrastructure Management",
      profiles: ["IG2", "IG3"],
      surfaces: ["network"],
      sources: ["manual"],
      collectionMode: "manual",
      outcome: "review",
      autoNotApplicable: false,
      autoScopeReason: null,
      effectiveStatus: "needs-decision",
      checkIds: ["NET-FIPS-001"],
      checks: [
        {
          checkId: "NET-FIPS-001",
          name: "FIPS 140-2/140-3 validated cryptography mode active on perimeter firewall",
          surface: "network",
          source: "manual",
          collectionMode: "manual",
          remediationMode: "manual",
          collector: "Cryptographic Compliance",
          severity: "High",
          finding: null,
          autoScopeReason: null,
          verificationSteps: ["Verify FIPS mode enabled in SonicOS."],
          evidencePrompt: "Attach SonicOS FIPS screenshot.",
          playbookVendor: "sonicwall-fips",
          playbookSteps: ["Enable FIPS Mode under Device -> Settings -> Administration."],
        },
      ],
      decision: null,
      decisionExpired: false,
      frameworkMeta: {},
    },
    {
      id: "4.6",
      title: "Securely manage enterprise assets and software",
      groupId: "4",
      groupTitle: "Secure Configuration",
      profiles: ["IG1", "IG2", "IG3"],
      surfaces: ["server-linux"],
      sources: ["manual"],
      collectionMode: "manual",
      outcome: "not-applicable",
      autoNotApplicable: true,
      autoScopeReason: "Environment Profile does not include Linux Servers",
      effectiveStatus: "not-applicable",
      checkIds: ["LNX-SSH-001"],
      checks: [
        {
          checkId: "LNX-SSH-001",
          name: "Linux SSH hardened",
          surface: "server-linux",
          source: "manual",
          collectionMode: "manual",
          remediationMode: "manual",
          collector: "Linux Hardening",
          severity: "High",
          finding: null,
          autoScopeReason: "Environment Profile does not include Linux Servers",
          verificationSteps: [],
          evidencePrompt: null,
          playbookVendor: "linux",
          playbookSteps: [],
        },
      ],
      decision: null,
      decisionExpired: false,
      frameworkMeta: {},
    },
  ],
  checkContexts: {},
  assessmentSections: [],
};

describe("FrameworksHub & FrameworkWorksheet", () => {
  it("renders the /frameworks hub with readiness, surface chips, and environment profile chip", async () => {
    const fetcher = vi.fn(async () => json(200, HUB_FIXTURE));
    render(<FrameworksHub tenantId="t-1" fetcher={fetcher} />);

    const card = await screen.findByTestId("framework-card-cis-controls-v8");
    expect(card.textContent).toContain("CIS Controls v8.1");
    expect(card.textContent).toContain("50%");
    expect(card.textContent).toContain("MSP Baseline");
    expect(screen.getByTestId("env-profile-chip").textContent).toContain("SonicWall (FIPS mode)");
  });

  it("filters CIS Controls v8 by IG1, shows vendor playbooks & auto-N/A badges, and saves a control decision", async () => {
    const savedCalls: unknown[] = [];
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/frameworks/cis-controls-v8") && (!init?.method || init.method === "GET")) {
        return json(200, WORKSHEET_FIXTURE);
      }
      if (url.endsWith("/controls/12.6") && init?.method === "PUT") {
        savedCalls.push(JSON.parse(String(init.body)));
        return json(200, {
          tenantId: "t-1",
          frameworkId: "cis-controls-v8",
          controlId: "12.6",
          decision: "implemented",
          justification: "Verified FIPS screenshot",
          evidence: [],
          owner: null,
          reviewDate: null,
          metadata: {},
          updatedBy: "op-1",
          updatedAt: "2026-12-08T19:00:00.000Z",
        });
      }
      return json(200, {});
    });

    render(<FrameworkWorksheet tenantId="t-1" frameworkId="cis-controls-v8" enableRemediation={false} fetcher={fetcher} />);

    await screen.findByTestId("control-row-12.6");
    expect(screen.getByTestId("auto-na-badge-4.6").textContent).toContain("Linux Servers");

    // Expand 12.6 to inspect SonicWall FIPS vendor playbook and save decision.
    fireEvent.click(screen.getByTestId("control-toggle-12.6"));
    const playbook = await screen.findByTestId("vendor-playbook-NET-FIPS-001");
    expect(playbook.textContent).toContain("SonicWall (FIPS mode)");

    fireEvent.change(screen.getByLabelText("Justification for 12.6"), {
      target: { value: "Verified FIPS screenshot" },
    });
    fireEvent.click(screen.getByTestId("save-decision-12.6"));
    await waitFor(() => expect(savedCalls).toHaveLength(1));

    // Filter to IG1 -> 4.6 stays visible, 12.6 (IG2/IG3) hides.
    fireEvent.click(screen.getByTestId("profile-filter-IG1"));
    expect(screen.queryByTestId("control-row-12.6")).toBeNull();
    expect(screen.getByTestId("control-row-4.6")).toBeTruthy();
  });

  it("renders the cross-client Fleet Compliance Matrix with readiness cells and client vendor stacks", async () => {
    const fleetFixture: FleetComplianceView = {
      frameworks: [HUB_FIXTURE.frameworks[0].framework],
      tenants: [
        {
          tenantId: "t-1",
          tenantName: "Acme Healthcare",
          defaultDomain: "acme.example",
          environmentProfile: PROFILE,
          latestRunAt: "2026-12-08T18:00:00.000Z",
          enrolledCount: 1,
          averageReadinessPercent: 84,
          totalOpenGaps: 2,
          frameworks: {
            "cis-controls-v8": {
              frameworkId: "cis-controls-v8",
              enrolled: true,
              targetProfile: "IG1",
              readinessPercent: 84,
              inPlace: 42,
              applicableTotal: 50,
              openGaps: 2,
              unanswered: 6,
              automatedControls: 30,
              manualControls: 20,
            },
          },
        },
      ],
      summary: {
        totalTenants: 1,
        enrolledTenants: 1,
        averageReadinessPercent: 84,
        totalOpenGaps: 2,
      },
    };
    const fetcher = vi.fn(async () => json(200, fleetFixture));
    render(<FleetComplianceMatrix fetcher={fetcher} />);

    const row = await screen.findByTestId("fleet-row-t-1");
    expect(row.textContent).toContain("Acme Healthcare");
    expect(row.textContent).toContain("SonicWall (FIPS mode)");
    const cell = screen.getByTestId("fleet-cell-t-1-cis-controls-v8");
    expect(cell.textContent).toContain("84%");
    expect(cell.textContent).toContain("IG1");
    expect(cell.getAttribute("href")).toBe("/frameworks/cis-controls-v8?tenantId=t-1");
  });

  it("renders Phase 10 Cross-Client Coverage Gap Dashboard and filters by surface", async () => {
    const coverageFixture: FleetCoverageGapView = {
      frameworkId: "cis-controls-v8",
      frameworkLabel: "CIS Controls v8.1",
      availableFrameworks: [
        { frameworkId: "cis-controls-v8", label: "CIS Controls v8.1", version: "8.1" },
        { frameworkId: "cmmc", label: "CMMC 2.0", version: "2.0" },
      ],
      generatedAt: "2026-12-10T16:00:00.000Z",
      summary: {
        totalTenants: 2,
        totalApplicableChecks: 40,
        automatedChecks: 25,
        manualChecks: 15,
        unansweredManualChecks: 9,
        overallAutomationPercent: 63,
        clientsWithLinuxServers: 2,
        linuxServerAutomationPercent: 50,
        sourceCounts: { m365: 20, agent: 5, manual: 15 },
      },
      surfaces: [
        {
          surface: "m365",
          activeTenants: 2,
          totalChecks: 20,
          automatedChecks: 20,
          manualChecks: 0,
          unansweredManualChecks: 0,
          automationPercent: 100,
          sources: { m365: 20 },
          recommendedUpgradePath: "Run scheduled M365 scans.",
          recommendedRoute: "/runs",
        },
        {
          surface: "server-linux",
          activeTenants: 2,
          totalChecks: 10,
          automatedChecks: 5,
          manualChecks: 5,
          unansweredManualChecks: 4,
          automationPercent: 50,
          sources: { agent: 5, manual: 5 },
          recommendedUpgradePath: "Deploy Linux posture agent.",
          recommendedRoute: "/devices/agents",
        },
      ],
      tenants: [
        {
          tenantId: "t-1",
          tenantName: "Alpha Linux Corp",
          defaultDomain: "alpha.example",
          environmentProfile: PROFILE,
          latestRunAt: "2026-12-10T12:00:00.000Z",
          totalApplicableChecks: 20,
          automatedChecks: 15,
          manualChecks: 5,
          unansweredManualChecks: 2,
          automationPercent: 75,
          activeTelemetrySources: ["m365", "agent"],
          surfaces: {
            m365: { applicable: 10, automated: 10, manual: 0, unansweredManual: 0, automationPercent: 100, activeSources: ["m365"] },
            "server-linux": { applicable: 5, automated: 5, manual: 0, unansweredManual: 0, automationPercent: 100, activeSources: ["agent"] },
          },
          manualGapSurfaces: [],
          topRecommendedAction: "All active surfaces have automated telemetry coverage.",
        },
        {
          tenantId: "t-2",
          tenantName: "Bravo Clinic",
          defaultDomain: "bravo.example",
          environmentProfile: PROFILE,
          latestRunAt: null,
          totalApplicableChecks: 20,
          automatedChecks: 10,
          manualChecks: 10,
          unansweredManualChecks: 7,
          automationPercent: 50,
          activeTelemetrySources: ["m365"],
          surfaces: {
            m365: { applicable: 10, automated: 10, manual: 0, unansweredManual: 0, automationPercent: 100, activeSources: ["m365"] },
            "server-linux": { applicable: 5, automated: 0, manual: 5, unansweredManual: 4, automationPercent: 0, activeSources: [] },
          },
          manualGapSurfaces: ["server-linux"],
          topRecommendedAction: "Enrol Linux servers with the first-party posture agent (/devices/agents).",
        },
      ],
      topManualChecks: [
        {
          checkId: "LNX-SSH-001",
          name: "Linux SSH hardened",
          surface: "server-linux",
          severity: "High",
          collector: "Linux Hardening",
          applicableTenants: 2,
          automatedTenants: 1,
          manualTenants: 1,
          unansweredTenants: 1,
          manualTenantNames: ["Bravo Clinic"],
          activeSources: ["agent"],
        },
      ],
    };

    const fetcher = vi.fn(async () => json(200, coverageFixture));
    render(<FleetCoverageGapDashboard fetcher={fetcher} />);

    const root = await screen.findByTestId("fleet-coverage-gap-dashboard");
    expect(root.textContent).toContain("63%");
    expect(root.textContent).toContain("Bravo Clinic");
    expect(root.textContent).toContain("LNX-SSH-001");
    expect(root.textContent).toContain("Enrol Linux servers with the first-party posture agent");
  });

  it("renders dual-source corroboration banner and records an inherited control with provider and CRM reference", async () => {
    const capturedBodies: Array<Record<string, unknown>> = [];
    const regulatedWorksheet: FrameworkWorksheetView = {
      ...WORKSHEET_FIXTURE,
      corroborationMode: "regulated-strictest-fails",
      items: [
        {
          ...WORKSHEET_FIXTURE.items[0]!,
          checks: [
            {
              ...WORKSHEET_FIXTURE.items[0]!.checks[0]!,
              corroboration: {
                required: true,
                mode: "dual-source-strictest-fails",
                status: "missing-on-device",
                intuneStatus: "Pass",
                onDeviceStatus: null,
                onDeviceSource: null,
                note: "Regulated/CMMC dual-source rule: Intune passes, but on-device agent or RMM corroboration is required.",
              },
            },
          ],
        },
      ],
    };

    const fetcher = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "PUT" && typeof init.body === "string") {
        capturedBodies.push(JSON.parse(init.body) as Record<string, unknown>);
        return json(200, { ok: true });
      }
      return json(200, regulatedWorksheet);
    });

    render(<FrameworkWorksheet tenantId="t-1" frameworkId="cis-controls-v8" enableRemediation={false} fetcher={fetcher} />);

    const banner = await screen.findByTestId("dual-source-corroboration-banner");
    expect(banner.textContent).toContain("Dual-source endpoint corroboration active");

    fireEvent.click(screen.getByText("Inspect"));
    expect(screen.getByTestId("corroboration-NET-FIPS-001").textContent).toContain("on-device agent or RMM corroboration");

    fireEvent.change(screen.getByLabelText("Decision for 12.6"), { target: { value: "inherited" } });
    fireEvent.change(screen.getByLabelText("Inherited provider for 12.6"), { target: { value: "Microsoft 365 FedRAMP High" } });
    fireEvent.change(screen.getByLabelText("CRM reference for 12.6"), { target: { value: "Microsoft 365 CRM §3.10.1" } });
    fireEvent.click(screen.getByTestId("save-decision-12.6"));

    await waitFor(() => expect(capturedBodies.length).toBe(1));
    expect(capturedBodies[0]).toMatchObject({
      decision: "inherited",
      inheritedProvider: "Microsoft 365 FedRAMP High",
      crmReference: "Microsoft 365 CRM §3.10.1",
    });
  });
});
