// Shared contracts for Phase 6: Intune CIS & STIG Baseline Console (EPIC-044).
// Matches Claude Track D's normalized package & drift report schema (`schemaVersion: "1.0.0"`).
// Zero copyrighted CIS/STIG content is committed; operators import their own packages at runtime.

export const INTUNE_BASELINE_SOURCE_KINDS = [
  "cis-intune-build-kit",
  "microsoft-security-baseline",
  "disa-stig",
  "custom",
] as const;
export type IntuneBaselineSourceKind = (typeof INTUNE_BASELINE_SOURCE_KINDS)[number];

export const INTUNE_BASELINE_RING_STAGES = ["pilot", "broad", "all"] as const;
export type IntuneBaselineRingStage = (typeof INTUNE_BASELINE_RING_STAGES)[number];

export const INTUNE_BASELINE_DEPLOYMENT_STATES = [
  "planned",
  "active",
  "rolled-back",
  "failed",
] as const;
export type IntuneBaselineDeploymentState = (typeof INTUNE_BASELINE_DEPLOYMENT_STATES)[number];

export const INTUNE_BASELINE_DRIFT_STATUSES = [
  "Aligned",
  "Drifted",
  "Missing",
  "Extra",
  "Waived",
] as const;
export type IntuneBaselineDriftStatus = (typeof INTUNE_BASELINE_DRIFT_STATUSES)[number];

export interface NormalizedIntuneBaselineSetting {
  readonly settingKey: string;
  readonly settingDefinitionId?: string | null;
  readonly path?: string | null;
  readonly valueType?: string | null;
  readonly value: unknown;
  readonly checkId?: string | null;
}

export interface IntuneBaselinePolicyProvenance {
  readonly sourceKind?: string;
  readonly benchmarkVersion?: string;
  readonly sha256?: string;
  readonly importedAt?: string;
  readonly sourceFile?: string;
}

export interface NormalizedIntuneBaselinePolicy {
  readonly policyKey: string;
  readonly name: string;
  readonly description?: string;
  readonly platform?: string;
  readonly policyType?: string;
  readonly format?: string;
  readonly technologies?: string;
  readonly policyJson?: Record<string, unknown>;
  readonly settings: readonly NormalizedIntuneBaselineSetting[];
  readonly settingCount?: number;
  readonly contentHash?: string;
  readonly provenance?: IntuneBaselinePolicyProvenance;
  readonly checkIdMap?: Readonly<Record<string, string>>;
}

/** Input payload accepted by POST /v1/intune-baselines/packages (Track D output compatible). */
export interface ImportIntuneBaselinePackageInput {
  readonly schemaVersion?: string;
  readonly name: string;
  readonly sourceKind: IntuneBaselineSourceKind;
  readonly benchmarkVersion: string;
  readonly platform?: string;
  readonly level?: string | null;
  readonly sha256?: string;
  readonly importedAt?: string;
  readonly sourceName?: string | null;
  readonly warnings?: readonly string[];
  readonly policies: readonly NormalizedIntuneBaselinePolicy[];
}

export interface IntuneBaselinePackageSummary {
  readonly id: string;
  readonly name: string;
  readonly sourceKind: IntuneBaselineSourceKind;
  readonly benchmarkVersion: string;
  readonly platform: string;
  readonly level: string | null;
  readonly schemaVersion: string;
  readonly sha256: string;
  readonly sourceName: string | null;
  readonly policyCount: number;
  readonly settingCount: number;
  readonly warnings: readonly string[];
  readonly importedBy: string;
  readonly importedAt: string;
  readonly createdAt: string;
}

export interface IntuneBaselinePolicyRecord {
  readonly id: string;
  readonly packageId: string;
  readonly policyKey: string;
  readonly name: string;
  readonly description: string;
  readonly platform: string;
  readonly policyType: string;
  readonly format: string;
  readonly technologies: string;
  readonly policyJson: Readonly<Record<string, unknown>>;
  readonly settings: readonly NormalizedIntuneBaselineSetting[];
  readonly settingCount: number;
  readonly contentHash: string;
  readonly provenance: IntuneBaselinePolicyProvenance;
  readonly checkIdMap: Readonly<Record<string, string>>;
}

export interface IntuneBaselinePackageDetail extends IntuneBaselinePackageSummary {
  readonly policies: readonly IntuneBaselinePolicyRecord[];
}

export interface IntuneBaselineStageEvent {
  readonly stage: IntuneBaselineRingStage;
  readonly action: "planned" | "deployed" | "advanced" | "rolled-back";
  readonly actor: string;
  readonly at: string;
  readonly note?: string | null;
  readonly groupId?: string | null;
  readonly groupName?: string | null;
}

export interface IntuneBaselineConflictNote {
  readonly policyKey: string;
  readonly settingKey?: string | null;
  readonly existingPolicyName: string;
  readonly severity: "info" | "warning" | "conflict";
  readonly message: string;
}

export type IntuneBaselineExecutionMode = "tracked" | "live";

/**
 * How a deployment came to own a live policy (T-1000). `created`: the deploy created it
 * (possibly alongside a same-name client policy). `overwritten`: the operator chose to
 * overwrite a pre-existing client policy, whose full state is in `originalSnapshot`.
 * `unknown`: recorded before origin tracking existed.
 */
export type IntuneBaselinePolicyOrigin = "created" | "overwritten" | "unknown";

/** What rollback did to one policy. Overwritten policies are restored, never unassigned or deleted. */
export type IntuneBaselineRollbackOutcome = "restored" | "unassigned" | "deleted" | "left-in-place" | "failed";

/** The full pre-existing policy captured immediately before an overwrite. */
export interface IntuneBaselineOriginalPolicySnapshot {
  readonly graphPolicyId?: string;
  readonly capturedAt: string;
  /** Graph policy body as read back, including `settings` for Settings Catalog policies. */
  readonly body: Record<string, unknown>;
  /** Graph assignment objects as read back. */
  readonly assignments: readonly unknown[];
}

/** The operator's per-policy choice when a baseline policy name matches a live policy. */
export type IntuneBaselineExistingPolicyAction = "create-alongside" | "overwrite";

export interface IntuneBaselineDeployedPolicyRef {
  readonly policyKey: string;
  readonly name: string;
  readonly policyType: string;
  readonly graphPolicyId: string | null;
  readonly status: "deployed" | "skipped" | "conflict" | "rolled-back" | "failed";
  readonly actionTaken?: string | null;
  readonly origin?: IntuneBaselinePolicyOrigin | null;
  /** The same-name live policy that existed at deploy time, if any. */
  readonly existingPolicyId?: string | null;
  readonly originalSnapshot?: IntuneBaselineOriginalPolicySnapshot | null;
  readonly rollbackOutcome?: IntuneBaselineRollbackOutcome | null;
  readonly assignments?: readonly string[];
  readonly error?: string | null;
}

/** History that keeps a baseline package from being deleted (T-1000). */
export interface IntuneBaselinePackageUsage {
  readonly deployments: number;
  readonly driftRuns: number;
  readonly deviceResults: number;
  readonly exceptions: number;
}

export interface IntuneBaselinePolicyDiffSetting {
  readonly path: string;
  readonly kind: "added" | "removed" | "changed";
  readonly left?: unknown;
  readonly right?: unknown;
}

export interface IntuneBaselinePolicyDiffPreview {
  readonly policyKey: string;
  readonly baselineName: string;
  readonly livePolicyId: string;
  readonly livePolicyName: string;
  readonly compareKind: string;
  readonly compareLeftRef: string;
  readonly compareRightRef: string;
  readonly identical: boolean;
  readonly summary: {
    readonly added: number;
    readonly removed: number;
    readonly changed: number;
    readonly assignmentsAdded: number;
    readonly assignmentsRemoved: number;
  };
  readonly settings: readonly IntuneBaselinePolicyDiffSetting[];
}

export interface IntuneBaselineConflictPreview {
  readonly tenantId: string;
  readonly packageId: string;
  readonly packageName: string;
  readonly previewedAt: string;
  readonly livePolicyCount: number;
  readonly canDeploy: boolean;
  readonly conflicts: readonly IntuneBaselineConflictNote[];
  readonly policyDiffs: readonly IntuneBaselinePolicyDiffPreview[];
  readonly warnings: readonly string[];
}

export interface IntuneBaselineDeploymentRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly packageId: string;
  readonly packageName?: string;
  readonly stage: IntuneBaselineRingStage;
  readonly state: IntuneBaselineDeploymentState;
  readonly executionMode?: IntuneBaselineExecutionMode;
  readonly pilotGroupId: string;
  readonly pilotGroupName: string | null;
  readonly broadGroupId: string | null;
  readonly broadGroupName: string | null;
  readonly policyIds: readonly string[];
  readonly deployedPolicies?: readonly IntuneBaselineDeployedPolicyRef[];
  readonly conflictSummary: readonly IntuneBaselineConflictNote[];
  readonly stageHistory: readonly IntuneBaselineStageEvent[];
  readonly rollbackReason: string | null;
  readonly rolledBackBy: string | null;
  readonly rolledBackAt: string | null;
  readonly lastExecutionAt?: string | null;
  readonly createdBy: string;
  readonly createdAt: string;
  readonly updatedBy: string;
  readonly updatedAt: string;
}

export interface IntuneBaselineExceptionRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly packageId: string | null;
  readonly policyKey: string | null;
  readonly settingKey: string | null;
  readonly checkId: string | null;
  readonly groupId: string | null;
  readonly groupName: string | null;
  readonly reason: string;
  readonly expiresAt: string;
  readonly revokedAt: string | null;
  readonly revokedBy: string | null;
  readonly createdBy: string;
  readonly createdAt: string;
  /** Computed status relative to current time. */
  readonly active?: boolean;
  readonly expired?: boolean;
}

export interface IntuneBaselineDriftPolicySummary {
  readonly policyKey: string;
  readonly baselinePolicyName: string;
  readonly policyType?: string;
  readonly platform?: string;
  readonly livePolicyId: string | null;
  readonly livePolicyName: string | null;
  readonly matchedBy: string | null;
  readonly status: "Aligned" | "Drifted" | "Missing" | "Waived";
  readonly aligned: number;
  readonly drifted: number;
  readonly missing: number;
  readonly extra: number;
  readonly waived?: number;
}

export interface IntuneBaselineDriftFinding {
  readonly scope: "setting" | "policy";
  readonly driftStatus: IntuneBaselineDriftStatus;
  readonly policyKey: string;
  readonly baselinePolicyName?: string | null;
  readonly livePolicyId?: string | null;
  readonly livePolicyName?: string | null;
  readonly settingKey?: string | null;
  readonly settingDefinitionId?: string | null;
  readonly path?: string | null;
  readonly kind?: string | null;
  readonly left?: unknown;
  readonly right?: unknown;
  readonly checkId?: string | null;
  readonly status?: string | null;
  readonly currentValue?: string | null;
  readonly recommendedValue?: string | null;
  readonly waivedByExceptionId?: string | null;
  readonly waivedReason?: string | null;
}

export interface IntuneBaselineControlFinding {
  readonly checkId: string;
  readonly status: "Pass" | "Fail" | "Warning" | "Review" | "Info";
  readonly setting: string;
  readonly currentValue: string;
  readonly recommendedValue: string;
  readonly source: "intune";
  readonly collector: string;
  readonly collectedAt: string;
  readonly alignedCount: number;
  readonly driftedCount: number;
  readonly missingCount: number;
  readonly waivedCount: number;
}

export interface IntuneBaselineDriftSummary {
  readonly aligned: number;
  readonly drifted: number;
  readonly missing: number;
  readonly extra: number;
  readonly waived: number;
  readonly policiesCompared: number;
  readonly policiesMissing: number;
  readonly livePoliciesUnmatched: number;
  readonly identical: boolean;
}

export interface IntuneBaselineDriftRunRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly packageId: string;
  readonly deploymentId: string | null;
  readonly comparedAt: string;
  readonly matchBy: "Name" | "BestOverlap";
  readonly summary: IntuneBaselineDriftSummary;
  readonly policies: readonly IntuneBaselineDriftPolicySummary[];
  readonly findings: readonly IntuneBaselineDriftFinding[];
  readonly controlFindings: readonly IntuneBaselineControlFinding[];
  readonly evidenceArtifactId: string | null;
  readonly recordedBy: string;
  readonly createdAt: string;
}

export interface IntuneBaselineDeviceSettingState {
  readonly policyKey: string;
  readonly settingKey: string;
  readonly checkId: string | null;
  readonly status: "pass" | "fail" | "waived" | "not-applicable" | "error";
  readonly currentValue: string | null;
  readonly expectedValue: string | null;
  readonly sourcePolicyName: string | null;
}

export interface IntuneBaselineDeviceResultRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly packageId: string;
  readonly deploymentId: string | null;
  readonly deviceId: string;
  readonly deviceName: string;
  readonly userPrincipalName: string | null;
  readonly osVersion: string | null;
  readonly passCount: number;
  readonly failCount: number;
  readonly waivedCount: number;
  readonly notApplicableCount: number;
  readonly passRate: number;
  readonly settings: readonly IntuneBaselineDeviceSettingState[];
  readonly observedAt: string;
  readonly updatedAt: string;
}
