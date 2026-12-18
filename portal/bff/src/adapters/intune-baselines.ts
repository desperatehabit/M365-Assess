// Phase 6B: Live Intune Baseline Worker Provider & Structural Conflict Preview (EPIC-044).
//
// Bridges BFF routes to the PowerShell workers:
//   - deploy-intune-baseline.ps1    (preview [reader], deploy/advance/rollback [operator])
//   - sync-intune-baseline-drift.ps1 (live Track D Compare-IntuneBaselineDrift + device statuses [reader])
//
// Zero raw PowerShell cmdlets live here (enforced by guard.test.ts).
import type {
  IntuneBaselineConflictNote,
  IntuneBaselineConflictPreview,
  IntuneBaselineDeployedPolicyRef,
  IntuneBaselineDeploymentRecord,
  IntuneBaselineDeviceSettingState,
  IntuneBaselineDriftFinding,
  IntuneBaselineDriftPolicySummary,
  IntuneBaselineDriftSummary,
  IntuneBaselinePackageDetail,
  IntuneBaselinePolicyDiffPreview,
  IntuneBaselineRingStage,
} from "@m365-assess/contracts/intune-baselines";
import { comparePolicies, type CompareSubject } from "../domain/policy-compare.js";
import type { CredentialStoreRow } from "../routes/credentials.js";
import { createTenantWorker, type WorkerRunner } from "./workers.js";

export interface LiveMatchedPolicyPayload {
  readonly policyKey: string;
  readonly baselineName: string;
  readonly livePolicyId: string;
  readonly livePolicyName: string;
  readonly compareKind: string;
  readonly platform?: string;
  readonly body: Record<string, unknown>;
  readonly assignments: readonly unknown[];
}

export interface LiveBaselinePreviewWorkerResult {
  readonly success: boolean;
  readonly action: "preview";
  readonly tenantId: string;
  readonly livePolicyCount: number;
  readonly conflicts: readonly IntuneBaselineConflictNote[];
  readonly matchedLivePolicies: readonly LiveMatchedPolicyPayload[];
  readonly canDeploy: boolean;
  readonly warnings: readonly string[];
}

export interface LiveBaselineWriteWorkerResult {
  readonly success: boolean;
  readonly action: "deploy" | "advance" | "rollback";
  readonly stage: IntuneBaselineRingStage;
  readonly tenantId: string;
  readonly actor: string;
  readonly deployedPolicies: readonly IntuneBaselineDeployedPolicyRef[];
  readonly beforeSnapshots: readonly Record<string, unknown>[];
  readonly afterSnapshots: readonly Record<string, unknown>[];
  readonly warnings: readonly string[];
  readonly executedAt: string;
}

export interface LiveBaselineDeviceStatusRow {
  readonly deviceId: string;
  readonly deviceName: string;
  readonly userPrincipalName?: string | null;
  readonly osVersion?: string | null;
  readonly passCount?: number;
  readonly failCount?: number;
  readonly waivedCount?: number;
  readonly notApplicableCount?: number;
  readonly passRate?: number;
  readonly settings?: readonly IntuneBaselineDeviceSettingState[];
  readonly observedAt?: string;
  /** Device group memberships, used to apply group-scoped exceptions (T-1000). */
  readonly groupIds?: readonly string[];
}

export interface LiveBaselineDriftSyncResult {
  readonly tenantId: string;
  readonly livePolicyCount: number;
  readonly driftReport: {
    readonly comparedAt?: string;
    readonly matchBy?: "Name" | "BestOverlap";
    readonly summary?: Partial<IntuneBaselineDriftSummary>;
    readonly policies?: readonly IntuneBaselineDriftPolicySummary[];
    readonly findings?: readonly IntuneBaselineDriftFinding[];
  };
  readonly devices: readonly LiveBaselineDeviceStatusRow[];
  readonly warnings: readonly string[];
}

export interface IntuneBaselinesLiveProvider {
  previewConflicts(
    tenantId: string,
    pkg: IntuneBaselinePackageDetail,
    options?: { readonly overwritePolicyKeys?: readonly string[]; readonly policyKeys?: readonly string[] },
  ): Promise<IntuneBaselineConflictPreview>;

  deployPilot(
    tenantId: string,
    pkg: IntuneBaselinePackageDetail,
    options: {
      readonly pilotGroupId: string;
      readonly policyKeys?: readonly string[];
      /** Per-policy overwrite choice; every other name match is created alongside (T-1000). */
      readonly overwritePolicyKeys?: readonly string[];
      readonly actor: string;
    },
  ): Promise<LiveBaselineWriteWorkerResult>;

  advanceRing(
    tenantId: string,
    deployment: IntuneBaselineDeploymentRecord,
    nextStage: "broad" | "all",
    options: {
      readonly broadGroupId?: string | null;
      readonly actor: string;
    },
  ): Promise<LiveBaselineWriteWorkerResult>;

  rollbackDeployment(
    tenantId: string,
    deployment: IntuneBaselineDeploymentRecord,
    options: {
      readonly deletePolicies?: boolean;
      readonly actor: string;
    },
  ): Promise<LiveBaselineWriteWorkerResult>;

  syncDrift(
    tenantId: string,
    pkg: IntuneBaselinePackageDetail,
    options?: {
      readonly matchBy?: "Name" | "BestOverlap";
      readonly policyMap?: Readonly<Record<string, string>>;
      readonly checkIdMap?: Readonly<Record<string, string>>;
      readonly includeDevices?: boolean;
    },
  ): Promise<LiveBaselineDriftSyncResult>;
}

/**
 * Computes structural policy diffs using the /v1/intune/compare engine (comparePolicies)
 * for every baseline policy that collides with an existing live Intune policy.
 */
export function buildBaselineConflictPreview(args: {
  readonly tenantId: string;
  readonly pkg: IntuneBaselinePackageDetail;
  readonly livePolicyCount: number;
  readonly conflicts: readonly IntuneBaselineConflictNote[];
  readonly matchedLivePolicies: readonly LiveMatchedPolicyPayload[];
  readonly warnings?: readonly string[];
  readonly previewedAt?: string;
}): IntuneBaselineConflictPreview {
  const byKey = new Map(args.pkg.policies.map((p) => [p.policyKey, p]));
  const policyDiffs: IntuneBaselinePolicyDiffPreview[] = [];

  for (const matched of args.matchedLivePolicies) {
    const baselinePolicy = byKey.get(matched.policyKey);
    if (!baselinePolicy) continue;

    const kind = matched.compareKind || (baselinePolicy.policyType === "compliance" ? "compliance" : "configuration");
    const leftRef = `policy:${kind}:${matched.livePolicyId}`;
    const rightRef = `baseline:${args.pkg.id}:${baselinePolicy.policyKey}`;

    const leftSubject: CompareSubject = {
      ref: leftRef,
      label: matched.livePolicyName,
      source: "policy",
      kind,
      platform: matched.platform ?? baselinePolicy.platform,
      body: matched.body ?? {},
      assignments: matched.assignments ?? [],
    };
    const rightSubject: CompareSubject = {
      ref: rightRef,
      label: baselinePolicy.name,
      source: "baseline",
      kind,
      platform: baselinePolicy.platform,
      body: { ...baselinePolicy.policyJson },
      assignments: [],
    };
    const diff = comparePolicies(leftSubject, rightSubject);
    policyDiffs.push({
      policyKey: baselinePolicy.policyKey,
      baselineName: baselinePolicy.name,
      livePolicyId: matched.livePolicyId,
      livePolicyName: matched.livePolicyName,
      compareKind: kind,
      compareLeftRef: leftRef,
      compareRightRef: rightRef,
      identical: diff.identical,
      summary: diff.summary,
      settings: diff.settings.slice(0, 200),
    });
  }

  const hasBlockingConflict = args.conflicts.some((c) => c.severity === "conflict");
  return {
    tenantId: args.tenantId,
    packageId: args.pkg.id,
    packageName: args.pkg.name,
    previewedAt: args.previewedAt ?? new Date().toISOString(),
    livePolicyCount: args.livePolicyCount,
    canDeploy: !hasBlockingConflict,
    conflicts: [...args.conflicts],
    policyDiffs,
    warnings: [...(args.warnings ?? [])],
  };
}

/**
 * The note shown for a baseline policy whose name matches a live policy (T-1000). The default
 * is create-alongside (info, never blocking); an explicit per-policy overwrite is a warning
 * that says what will happen to the client's policy and how rollback restores it.
 */
export function existingPolicyNote(
  policyKey: string,
  liveName: string,
  liveId: string,
  overwrite: boolean,
  assignmentCount: number,
): IntuneBaselineConflictNote {
  return overwrite
    ? {
        policyKey,
        settingKey: null,
        existingPolicyName: liveName,
        severity: "warning",
        message: `Live policy '${liveName}' (${liveId}) will be OVERWRITTEN. Its settings and ${assignmentCount} assignment(s) are snapshotted first; it keeps its assignments during the rollout and rollback restores the snapshot.`,
      }
    : {
        policyKey,
        settingKey: null,
        existingPolicyName: liveName,
        severity: "info",
        message: `Live policy '${liveName}' (${liveId}) already exists and is left unchanged. A new baseline policy with the same name will be created alongside it (choose overwrite for this policy to update it in place).`,
      };
}

/**
 * Offline conflict preview fallback when the caller passes inline live policies
 * (useful in unit harnesses and air-gapped dry runs).
 */
export function buildOfflineConflictPreview(args: {
  readonly tenantId: string;
  readonly pkg: IntuneBaselinePackageDetail;
  readonly livePolicies: readonly {
    readonly id: string;
    readonly name?: string;
    readonly displayName?: string;
    readonly policyType?: string;
    readonly platform?: string;
    readonly body?: Record<string, unknown>;
    readonly assignments?: readonly unknown[];
  }[];
  readonly overwritePolicyKeys?: readonly string[];
  readonly policyKeys?: readonly string[];
  readonly previewedAt?: string;
}): IntuneBaselineConflictPreview {
  const selected =
    args.policyKeys && args.policyKeys.length > 0
      ? args.pkg.policies.filter((p) => args.policyKeys!.includes(p.policyKey))
      : args.pkg.policies;

  const conflicts: IntuneBaselineConflictNote[] = [];
  const matchedLivePolicies: LiveMatchedPolicyPayload[] = [];
  const overwrite = new Set(args.overwritePolicyKeys ?? []);

  for (const pol of selected) {
    const existing = args.livePolicies.find((lp) => {
      const lpName = (lp.name ?? lp.displayName ?? "").trim().toLowerCase();
      return lpName.length > 0 && lpName === pol.name.trim().toLowerCase();
    });
    if (!existing) continue;

    const liveName = (existing.name ?? existing.displayName ?? existing.id).trim();
    conflicts.push(existingPolicyNote(pol.policyKey, liveName, existing.id, overwrite.has(pol.policyKey), existing.assignments?.length ?? 0));
    matchedLivePolicies.push({
      policyKey: pol.policyKey,
      baselineName: pol.name,
      livePolicyId: existing.id,
      livePolicyName: liveName,
      compareKind: existing.policyType === "compliance" || pol.policyType === "compliance" ? "compliance" : "configuration",
      platform: existing.platform ?? pol.platform,
      body: existing.body ?? {},
      assignments: existing.assignments ?? [],
    });
  }

  return buildBaselineConflictPreview({
    tenantId: args.tenantId,
    pkg: args.pkg,
    livePolicyCount: args.livePolicies.length,
    conflicts,
    matchedLivePolicies,
    previewedAt: args.previewedAt,
  });
}

function serializePackageForWorker(pkg: IntuneBaselinePackageDetail): string {
  return JSON.stringify({
    schemaVersion: pkg.schemaVersion,
    id: pkg.id,
    name: pkg.name,
    sourceKind: pkg.sourceKind,
    benchmarkVersion: pkg.benchmarkVersion,
    platform: pkg.platform,
    level: pkg.level,
    sha256: pkg.sha256,
    importedAt: pkg.importedAt,
    policies: pkg.policies,
  });
}

export function createIntuneBaselinesProvider(
  run: WorkerRunner,
  credentials: CredentialStoreRow,
): IntuneBaselinesLiveProvider {
  const call = createTenantWorker(run, credentials);

  return {
    async previewConflicts(tenantId, pkg, options = {}) {
      const raw = await call<LiveBaselinePreviewWorkerResult>("deploy-intune-baseline.ps1", tenantId, {
        action: "preview",
        baselinePackageJson: serializePackageForWorker(pkg),
        ...(options.policyKeys && options.policyKeys.length > 0 ? { policyKeys: options.policyKeys } : {}),
        overwritePolicyKeys: [...(options.overwritePolicyKeys ?? [])],
      });
      return buildBaselineConflictPreview({
        tenantId,
        pkg,
        livePolicyCount: raw.livePolicyCount ?? 0,
        conflicts: raw.conflicts ?? [],
        matchedLivePolicies: raw.matchedLivePolicies ?? [],
        warnings: raw.warnings ?? [],
      });
    },

    deployPilot(tenantId, pkg, options) {
      return call<LiveBaselineWriteWorkerResult>(
        "deploy-intune-baseline.ps1",
        tenantId,
        {
          action: "deploy",
          stage: "pilot",
          baselinePackageJson: serializePackageForWorker(pkg),
          pilotGroupId: options.pilotGroupId,
          ...(options.policyKeys && options.policyKeys.length > 0 ? { policyKeys: options.policyKeys } : {}),
          overwritePolicyKeys: [...(options.overwritePolicyKeys ?? [])],
          actor: options.actor,
        },
        { purpose: "operator" },
      );
    },

    advanceRing(tenantId, deployment, nextStage, options) {
      return call<LiveBaselineWriteWorkerResult>(
        "deploy-intune-baseline.ps1",
        tenantId,
        {
          action: "advance",
          stage: nextStage,
          pilotGroupId: deployment.pilotGroupId,
          ...(options.broadGroupId ?? deployment.broadGroupId
            ? { broadGroupId: options.broadGroupId ?? deployment.broadGroupId }
            : {}),
          deployedPolicies: deployment.deployedPolicies ?? [],
          actor: options.actor,
        },
        { purpose: "operator" },
      );
    },

    rollbackDeployment(tenantId, deployment, options) {
      return call<LiveBaselineWriteWorkerResult>(
        "deploy-intune-baseline.ps1",
        tenantId,
        {
          action: "rollback",
          stage: deployment.stage,
          deployedPolicies: deployment.deployedPolicies ?? [],
          deletePolicies: Boolean(options.deletePolicies),
          actor: options.actor,
        },
        { purpose: "operator" },
      );
    },

    syncDrift(tenantId, pkg, options = {}) {
      return call<LiveBaselineDriftSyncResult>("sync-intune-baseline-drift.ps1", tenantId, {
        baselinePackageJson: serializePackageForWorker(pkg),
        matchBy: options.matchBy === "BestOverlap" ? "BestOverlap" : "Name",
        ...(options.policyMap ? { policyMap: options.policyMap } : {}),
        ...(options.checkIdMap ? { checkIdMap: options.checkIdMap } : {}),
        includeDevices: options.includeDevices ?? true,
      });
    },
  };
}
