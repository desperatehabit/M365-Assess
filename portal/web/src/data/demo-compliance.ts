// Small compliance fixtures for demo mode (T-1002, audit UI-CMP-30).
// Covers the two main compliance overviews: the per-tenant frameworks hub
// (`GET /v1/tenants/:id/frameworks`) and the fleet compliance matrix
// (`GET /v1/frameworks/fleet`). Deeper compliance views (worksheets, coverage
// gaps, evidence, POA&M, policies, SSP, CIS) deliberately have no fixtures: the
// demo interceptor answers them with a "not available in demo mode" result and
// the shell shows a notice. All names and IDs are fictional.

import type {
  FleetComplianceCell,
  FleetComplianceView,
  FrameworkCountsSummary,
  FrameworkHubCard,
  FrameworkHubView,
  FrameworkMeta,
} from "@m365-assess/contracts/frameworks";
import type { TenantEnvironmentProfile } from "@m365-assess/contracts/environment-profile";
import { DEMO_FLEET_PAYLOAD } from "./dashboard-demo";

const DEMO_COMPLIANCE_TIMESTAMP = "2026-09-26T12:00:00.000Z";

const DEMO_FRAMEWORKS: readonly FrameworkMeta[] = [
  {
    frameworkId: "cis-m365-v6",
    label: "CIS Microsoft 365 Foundations (Demo)",
    version: "6.0.0",
    description: "Simulated demo framework card. No real assessment data.",
    scoringMethod: "control-percentage",
    groupLabel: "Section",
    totalCatalogControls: 12,
    profiles: [
      { id: "L1", label: "Level 1" },
      { id: "L2", label: "Level 2" },
    ],
    dedicatedRoute: null,
  },
  {
    frameworkId: "cmmc",
    label: "CMMC Level 2 (Demo)",
    version: "2.0",
    description: "Simulated demo framework card. No real assessment data.",
    scoringMethod: "control-percentage",
    groupLabel: "Domain",
    totalCatalogControls: 10,
    profiles: [{ id: "L2", label: "Level 2" }],
    dedicatedRoute: null,
  },
];

function summary(inPlace: number, failed: number, needsDecision: number): FrameworkCountsSummary {
  const total = inPlace + failed + needsDecision;
  return {
    total,
    inPlace,
    inherited: 0,
    failed,
    partial: 0,
    needsDecision,
    acceptedRisk: 0,
    notApplicable: 0,
    autoNotApplicable: 0,
    notLicensed: 0,
    notAssessed: 0,
    automatedControls: inPlace + failed,
    hybridControls: 0,
    manualControls: needsDecision,
    applicableTotal: total,
    readinessPercent: total === 0 ? 0 : Math.round((inPlace / total) * 100),
  };
}

function demoEnvironmentProfile(tenantId: string): TenantEnvironmentProfile {
  return {
    tenantId,
    surfaces: ["m365", "endpoint-windows", "documentation"],
    endpointManagement: "intune-only",
    hasOnPremServers: false,
    serverOs: "none",
    hypervisor: "none",
    firewallVendor: "other",
    networkWirelessVendor: "other",
    officeCount: 1,
    regulatedFlags: [],
    notes: "Demo environment profile (simulated).",
    isDefault: true,
    updatedBy: null,
    updatedAt: null,
  };
}

/** Frameworks hub for any tenant or client ID in demo mode. */
export function buildDemoFrameworksHub(tenantId: string): FrameworkHubView {
  const counts = [summary(8, 3, 1), summary(5, 2, 3)];
  const frameworks: FrameworkHubCard[] = DEMO_FRAMEWORKS.map((framework, idx) => ({
    framework,
    enrolled: true,
    enrolment: {
      tenantId,
      frameworkId: framework.frameworkId,
      targetProfile: framework.profiles[0]?.id ?? null,
      scopeNote: "",
      enrolledBy: "demo-user-01",
      enrolledAt: DEMO_COMPLIANCE_TIMESTAMP,
      updatedBy: "demo-user-01",
      updatedAt: DEMO_COMPLIANCE_TIMESTAMP,
    },
    summary: counts[idx] ?? summary(0, 0, 0),
    surfaceBreakdown: [],
  }));
  const fleetRow = DEMO_FLEET_PAYLOAD.items.find((item) => item.tenantId === tenantId);
  return {
    tenantId,
    tenantName: fleetRow?.displayName ?? "Demo tenant (simulated)",
    environmentProfile: demoEnvironmentProfile(tenantId),
    latestRun: null,
    frameworks,
  };
}

function cell(frameworkId: string, inPlace: number, applicableTotal: number): FleetComplianceCell {
  return {
    frameworkId,
    enrolled: true,
    targetProfile: null,
    readinessPercent: Math.round((inPlace / applicableTotal) * 100),
    inPlace,
    inherited: 0,
    applicableTotal,
    openGaps: applicableTotal - inPlace,
    unanswered: 0,
    automatedControls: applicableTotal,
    manualControls: 0,
  };
}

/** Fleet compliance matrix across the demo tenants. */
export function buildDemoFleetCompliance(): FleetComplianceView {
  const tenants = DEMO_FLEET_PAYLOAD.items.map((item, idx) => {
    const cisInPlace = 9 - idx * 2;
    const cmmcInPlace = 7 - idx * 2;
    const frameworks = {
      "cis-m365-v6": cell("cis-m365-v6", cisInPlace, 12),
      cmmc: cell("cmmc", cmmcInPlace, 10),
    };
    const average = Math.round(
      (frameworks["cis-m365-v6"].readinessPercent + frameworks.cmmc.readinessPercent) / 2,
    );
    return {
      tenantId: item.tenantId,
      tenantName: item.displayName,
      defaultDomain: item.defaultDomain,
      environmentProfile: demoEnvironmentProfile(item.tenantId),
      latestRunAt: item.lastRunAt,
      enrolledCount: 2,
      averageReadinessPercent: average,
      totalOpenGaps: frameworks["cis-m365-v6"].openGaps + frameworks.cmmc.openGaps,
      frameworks,
    };
  });
  const averageReadinessPercent =
    tenants.length === 0
      ? 0
      : Math.round(tenants.reduce((sum, t) => sum + t.averageReadinessPercent, 0) / tenants.length);
  return {
    frameworks: DEMO_FRAMEWORKS,
    tenants,
    summary: {
      totalTenants: tenants.length,
      enrolledTenants: tenants.length,
      averageReadinessPercent,
      totalOpenGaps: tenants.reduce((sum, t) => sum + t.totalOpenGaps, 0),
    },
  };
}

/** Resolves the compliance overview GETs that have demo fixtures; null otherwise. */
export function resolveDemoComplianceResponse(
  pathname: string,
): { readonly status: number; readonly body: unknown } | null {
  if (pathname === "/v1/frameworks/fleet") {
    return { status: 200, body: buildDemoFleetCompliance() };
  }
  const hub = /^\/v1\/tenants\/([^/]+)\/frameworks$/.exec(pathname);
  if (hub) {
    let tenantId = hub[1] ?? "";
    try {
      tenantId = decodeURIComponent(tenantId);
    } catch {
      // keep the raw segment
    }
    return { status: 200, body: buildDemoFrameworksHub(tenantId) };
  }
  return null;
}
