// Unified multi-surface compliance framework contracts (MASTER_PLAN Phase 4A/4B, EPIC-042).
//
// Combines automated M365/Intune findings, manual-first multi-surface controls
// (Windows/macOS workstations, Windows/Linux servers, VMware/Hyper-V hypervisors,
// network firewalls/switches, wireless, documentation), the tenant's Environment
// Profile (auto-scoping & vendor playbook resolution), and recorded operator
// decisions into one consistent model shared by the BFF and Web UI.
import type { CisAutomatedOutcome, CisCheckContext, CisFinding, CisRunRef } from "./cis.js";
import type { EnvironmentSurface, TenantEnvironmentProfile } from "./environment-profile.js";

/** Recorded operator decisions across unified multi-surface compliance frameworks (EPIC-042 + 2026-12-11 decisions). */
export const FRAMEWORK_CONTROL_DECISIONS = [
  "implemented",
  "inherited",
  "not-implemented",
  "accepted-risk",
  "not-applicable",
] as const;
export type FrameworkControlDecision = (typeof FRAMEWORK_CONTROL_DECISIONS)[number];

export const FRAMEWORK_DECISION_LABELS: Readonly<Record<FrameworkControlDecision, string>> = Object.freeze({
  implemented: "Implemented (checked by hand)",
  inherited: "Inherited (provider / CRM)",
  "not-implemented": "Not implemented",
  "accepted-risk": "Accepted risk",
  "not-applicable": "Not applicable",
});

export const FRAMEWORK_DECISIONS_NEEDING_JUSTIFICATION: readonly FrameworkControlDecision[] = [
  "accepted-risk",
  "not-applicable",
];

export function isFrameworkControlDecision(value: unknown): value is FrameworkControlDecision {
  return typeof value === "string" && (FRAMEWORK_CONTROL_DECISIONS as readonly string[]).includes(value);
}

export function frameworkDecisionNeedsJustification(decision: FrameworkControlDecision): boolean {
  return FRAMEWORK_DECISIONS_NEEDING_JUSTIFICATION.includes(decision);
}

export const CONTROL_FINDING_SOURCES = [
  "m365",
  "intune",
  "rmm",
  "network",
  "agent",
  "policy",
  "manual",
] as const;
export type ControlFindingSource = (typeof CONTROL_FINDING_SOURCES)[number];

export const CONTROL_COLLECTION_MODES = ["automated", "hybrid", "manual"] as const;
export type ControlCollectionMode = (typeof CONTROL_COLLECTION_MODES)[number];

export type FrameworkEffectiveStatus =
  | "in-place"
  | "inherited"
  | "failed"
  | "partial"
  | "needs-decision"
  | "accepted-risk"
  | "not-applicable"
  | "not-licensed"
  | "not-assessed";

export interface FrameworkProfileMeta {
  readonly id: string;
  readonly label: string;
}

export interface FrameworkMeta {
  readonly frameworkId: string;
  readonly label: string;
  readonly version: string;
  readonly description: string;
  readonly scoringMethod: string;
  readonly groupLabel: string;
  readonly totalCatalogControls: number;
  readonly profiles: readonly FrameworkProfileMeta[];
  /** Dedicated first-class worksheet route if one exists (e.g. /cis-benchmark, /ssp). */
  readonly dedicatedRoute: string | null;
}

export interface FrameworkControlDecisionRecord {
  readonly tenantId: string;
  readonly frameworkId: string;
  readonly controlId: string;
  readonly decision: FrameworkControlDecision;
  readonly justification: string;
  readonly evidence: readonly string[];
  readonly owner: string | null;
  readonly reviewDate: string | null;
  /** Provider name when decision is 'inherited' (e.g. "Microsoft 365 FedRAMP High"). */
  readonly inheritedProvider?: string | null;
  /** Customer Responsibility Matrix (CRM) reference when decision is 'inherited'. */
  readonly crmReference?: string | null;
  readonly metadata: Readonly<Record<string, unknown>>;
  readonly updatedBy: string;
  readonly updatedAt: string;
}

/** Dual-source endpoint evidence corroboration state (Intune policy readback vs. on-device agent/RMM). */
export interface EndpointCorroborationInfo {
  readonly required: boolean;
  readonly mode: "intune-sufficient" | "dual-source-strictest-fails";
  readonly status: "corroborated" | "conflict" | "missing-on-device" | "intune-only-ok";
  readonly intuneStatus: string | null;
  readonly onDeviceStatus: string | null;
  readonly onDeviceSource: ControlFindingSource | null;
  readonly note: string;
}

export interface FrameworkControlCheck {
  readonly checkId: string;
  readonly name: string;
  readonly surface: EnvironmentSurface;
  readonly source: ControlFindingSource;
  readonly collectionMode: "automated" | "manual";
  readonly remediationMode: "auto" | "manual";
  readonly collector: string;
  readonly severity: string;
  /** Latest automated finding if any collector emitted one for this checkId. */
  readonly finding: CisFinding | null;
  /** Non-null when the tenant's Environment Profile scopes this check out. */
  readonly autoScopeReason: string | null;
  readonly verificationSteps: readonly string[];
  readonly evidencePrompt: string | null;
  /** Matched vendor key from the tenant's Environment Profile (e.g. sonicwall-fips, unifi, vmware). */
  readonly playbookVendor: string | null;
  readonly playbookSteps: readonly string[];
  /** Dual-source corroboration metadata on endpoint checks (Intune + agent/RMM). */
  readonly corroboration?: EndpointCorroborationInfo | null;
}

export interface FrameworkControlItem {
  readonly id: string;
  readonly title: string;
  readonly groupId: string;
  readonly groupTitle: string;
  readonly profiles: readonly string[];
  readonly surfaces: readonly EnvironmentSurface[];
  readonly sources: readonly ControlFindingSource[];
  readonly collectionMode: ControlCollectionMode;
  readonly outcome: CisAutomatedOutcome;
  readonly autoNotApplicable: boolean;
  readonly autoScopeReason: string | null;
  readonly effectiveStatus: FrameworkEffectiveStatus;
  readonly checkIds: readonly string[];
  readonly checks: readonly FrameworkControlCheck[];
  readonly decision: FrameworkControlDecisionRecord | null;
  /** True when decision.reviewDate is in the past. */
  readonly decisionExpired: boolean;
  /** Framework-specific badges/hints (e.g. HIPAA Required/Addressable, STIG CAT I–III). */
  readonly frameworkMeta: Readonly<Record<string, string>>;
}

export interface FrameworkCountsSummary {
  readonly total: number;
  readonly inPlace: number;
  /** Controls satisfied via formal inheritance from a provider / Customer Responsibility Matrix. */
  readonly inherited: number;
  readonly failed: number;
  readonly partial: number;
  readonly needsDecision: number;
  readonly acceptedRisk: number;
  readonly notApplicable: number;
  readonly autoNotApplicable: number;
  readonly notLicensed: number;
  readonly notAssessed: number;
  readonly automatedControls: number;
  readonly hybridControls: number;
  readonly manualControls: number;
  /** Applicable controls (excluding not-applicable and not-licensed). */
  readonly applicableTotal: number;
  /** Rounded percentage of applicable controls currently satisfied (in-place + inherited). */
  readonly readinessPercent: number;
}

export interface SurfaceCoverageSummary {
  readonly surface: EnvironmentSurface;
  readonly total: number;
  readonly automated: number;
  readonly hybrid: number;
  readonly manual: number;
  readonly inPlace: number;
  readonly inherited?: number;
  readonly failed: number;
  readonly notApplicable: number;
  readonly unanswered: number;
}

export interface FrameworkEnrolmentRecord {
  readonly tenantId: string;
  readonly frameworkId: string;
  readonly targetProfile: string | null;
  readonly scopeNote: string;
  readonly enrolledBy: string;
  readonly enrolledAt: string;
  readonly updatedBy: string;
  readonly updatedAt: string;
}

export interface FrameworkHubCard {
  readonly framework: FrameworkMeta;
  readonly enrolled: boolean;
  readonly enrolment: FrameworkEnrolmentRecord | null;
  readonly summary: FrameworkCountsSummary;
  readonly surfaceBreakdown: readonly SurfaceCoverageSummary[];
}

export interface FrameworkHubView {
  readonly tenantId: string;
  readonly tenantName: string | null;
  readonly environmentProfile: TenantEnvironmentProfile;
  readonly latestRun: CisRunRef | null;
  readonly frameworks: readonly FrameworkHubCard[];
}

export interface FleetComplianceCell {
  readonly frameworkId: string;
  readonly enrolled: boolean;
  readonly targetProfile: string | null;
  readonly readinessPercent: number;
  readonly inPlace: number;
  readonly inherited?: number;
  readonly applicableTotal: number;
  readonly openGaps: number;
  readonly unanswered: number;
  readonly automatedControls: number;
  readonly manualControls: number;
}

export interface FleetComplianceTenantRow {
  readonly tenantId: string;
  readonly tenantName: string;
  readonly defaultDomain: string | null;
  readonly environmentProfile: TenantEnvironmentProfile;
  readonly latestRunAt: string | null;
  readonly enrolledCount: number;
  readonly averageReadinessPercent: number;
  readonly totalOpenGaps: number;
  readonly frameworks: Readonly<Record<string, FleetComplianceCell>>;
}

export interface FleetComplianceView {
  readonly frameworks: readonly FrameworkMeta[];
  readonly tenants: readonly FleetComplianceTenantRow[];
  readonly summary: {
    readonly totalTenants: number;
    readonly enrolledTenants: number;
    readonly averageReadinessPercent: number;
    readonly totalOpenGaps: number;
  };
}

// Phase 10: Cross-Client Coverage Gap Dashboard (EPIC-048 / MASTER_PLAN Phase 10).
export interface FleetCoverageSurfaceStat {
  readonly surface: EnvironmentSurface;
  readonly activeTenants: number;
  readonly totalChecks: number;
  readonly automatedChecks: number;
  readonly manualChecks: number;
  readonly unansweredManualChecks: number;
  readonly automationPercent: number;
  readonly sources: Readonly<Partial<Record<ControlFindingSource, number>>>;
  readonly recommendedUpgradePath: string;
  readonly recommendedRoute: string;
}

export interface FleetCoverageCheckGap {
  readonly checkId: string;
  readonly name: string;
  readonly surface: EnvironmentSurface;
  readonly severity: string;
  readonly collector: string;
  readonly applicableTenants: number;
  readonly automatedTenants: number;
  readonly manualTenants: number;
  readonly unansweredTenants: number;
  readonly manualTenantNames: readonly string[];
  readonly activeSources: readonly ControlFindingSource[];
}

export interface FleetCoverageTenantSurfaceCell {
  readonly applicable: number;
  readonly automated: number;
  readonly manual: number;
  readonly unansweredManual: number;
  readonly automationPercent: number;
  readonly activeSources: readonly ControlFindingSource[];
}

export interface FleetCoverageTenantRow {
  readonly tenantId: string;
  readonly tenantName: string;
  readonly defaultDomain: string | null;
  readonly environmentProfile: TenantEnvironmentProfile;
  readonly latestRunAt: string | null;
  readonly totalApplicableChecks: number;
  readonly automatedChecks: number;
  readonly manualChecks: number;
  readonly unansweredManualChecks: number;
  readonly automationPercent: number;
  readonly activeTelemetrySources: readonly ControlFindingSource[];
  readonly surfaces: Readonly<Partial<Record<EnvironmentSurface, FleetCoverageTenantSurfaceCell>>>;
  readonly manualGapSurfaces: readonly EnvironmentSurface[];
  readonly topRecommendedAction: string;
}

export interface FleetCoverageGapView {
  readonly frameworkId: string;
  readonly frameworkLabel: string;
  readonly availableFrameworks: readonly Pick<FrameworkMeta, "frameworkId" | "label" | "version">[];
  readonly generatedAt: string;
  readonly summary: {
    readonly totalTenants: number;
    readonly totalApplicableChecks: number;
    readonly automatedChecks: number;
    readonly manualChecks: number;
    readonly unansweredManualChecks: number;
    readonly overallAutomationPercent: number;
    readonly clientsWithLinuxServers: number;
    readonly linuxServerAutomationPercent: number;
    readonly sourceCounts: Readonly<Partial<Record<ControlFindingSource, number>>>;
  };
  readonly surfaces: readonly FleetCoverageSurfaceStat[];
  readonly tenants: readonly FleetCoverageTenantRow[];
  readonly topManualChecks: readonly FleetCoverageCheckGap[];
}

export interface FrameworkWorksheetView {
  readonly framework: FrameworkMeta;
  readonly tenantId: string;
  readonly tenantName: string | null;
  readonly environmentProfile: TenantEnvironmentProfile;
  readonly latestRun: CisRunRef | null;
  readonly groups: readonly { readonly id: string; readonly title: string }[];
  readonly summary: FrameworkCountsSummary;
  readonly surfaceBreakdown: readonly SurfaceCoverageSummary[];
  readonly items: readonly FrameworkControlItem[];
  readonly checkContexts: Readonly<Record<string, CisCheckContext>>;
  readonly assessmentSections: readonly string[];
  /** Endpoint corroboration policy active for this tenant + framework pair. */
  readonly corroborationMode?: "standard" | "regulated-strictest-fails";
}
