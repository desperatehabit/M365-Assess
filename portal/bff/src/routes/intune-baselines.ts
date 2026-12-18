// Phase 6: Intune CIS & STIG Baseline Console Routes (EPIC-044).
//
// Portal-wide Baseline Package Registry:
//   GET    /v1/intune-baselines/packages
//   POST   /v1/intune-baselines/packages
//   GET    /v1/intune-baselines/packages/:packageId
//   DELETE /v1/intune-baselines/packages/:packageId
//
// Tenant Staged Ring Deployments (pilot -> broad -> all + rollback + live conflict preview):
//   POST   /v1/tenants/:tenantId/intune-baselines/preview
//   GET    /v1/tenants/:tenantId/intune-baselines/deployments
//   POST   /v1/tenants/:tenantId/intune-baselines/deployments
//   POST   /v1/tenants/:tenantId/intune-baselines/deployments/:deploymentId/advance
//   POST   /v1/tenants/:tenantId/intune-baselines/deployments/:deploymentId/rollback
//
// Tenant Time-Bound Expiring Exceptions:
//   GET    /v1/tenants/:tenantId/intune-baselines/exceptions
//   POST   /v1/tenants/:tenantId/intune-baselines/exceptions
//   DELETE /v1/tenants/:tenantId/intune-baselines/exceptions/:exceptionId
//
// Tenant Baseline Drift Readbacks & Per-Device Compliance:
//   GET    /v1/tenants/:tenantId/intune-baselines/drift
//   POST   /v1/tenants/:tenantId/intune-baselines/drift
//   POST   /v1/tenants/:tenantId/intune-baselines/drift/sync
//   GET    /v1/tenants/:tenantId/intune-baselines/devices
//   POST   /v1/tenants/:tenantId/intune-baselines/devices
import type { EvidenceLinkInput } from "@m365-assess/contracts/evidence";
import type {
  ImportIntuneBaselinePackageInput,
  IntuneBaselineConflictNote,
  IntuneBaselineDeployedPolicyRef,
  IntuneBaselineDeviceSettingState,
  IntuneBaselineDriftFinding,
  IntuneBaselineDriftPolicySummary,
  IntuneBaselineDriftSummary,
  IntuneBaselineExecutionMode,
} from "@m365-assess/contracts/intune-baselines";
import type { SqliteIntuneBaselinesRepository } from "@m365-assess/db";
import {
  buildOfflineConflictPreview,
  type IntuneBaselinesLiveProvider,
} from "../adapters/intune-baselines.js";
import type { EvidenceBlobStore } from "../domain/evidence/storage.js";
import type { EvidenceStore } from "./evidence.js";
import {
  applyExceptionsToDeviceSettings,
  applyExceptionsToTrackDDriftReport,
  buildIntuneBaselineRollupFindings,
  evaluateBaselineDrift,
  normalizeBaselinePackageInput,
  type LiveIntunePolicyInput,
} from "../domain/intune-baselines/evaluate.js";
import { AppError, ErrorCodes } from "../errors.js";
import { requireTenantInScope, type Caller } from "../rbac/authorize.js";
import type { RequestContext, Route, RouteResponse } from "../server.js";

export const INTUNE_BASELINE_PACKAGES_PATH = "/v1/intune-baselines/packages";
export const INTUNE_BASELINE_PACKAGE_ITEM_PATH = "/v1/intune-baselines/packages/:packageId";
export const INTUNE_BASELINE_PREVIEW_PATH = "/v1/tenants/:tenantId/intune-baselines/preview";
export const INTUNE_BASELINE_DEPLOYMENTS_PATH = "/v1/tenants/:tenantId/intune-baselines/deployments";
export const INTUNE_BASELINE_DEPLOYMENT_ADVANCE_PATH =
  "/v1/tenants/:tenantId/intune-baselines/deployments/:deploymentId/advance";
export const INTUNE_BASELINE_DEPLOYMENT_ROLLBACK_PATH =
  "/v1/tenants/:tenantId/intune-baselines/deployments/:deploymentId/rollback";
export const INTUNE_BASELINE_EXCEPTIONS_PATH = "/v1/tenants/:tenantId/intune-baselines/exceptions";
export const INTUNE_BASELINE_EXCEPTION_ITEM_PATH =
  "/v1/tenants/:tenantId/intune-baselines/exceptions/:exceptionId";
export const INTUNE_BASELINE_DRIFT_PATH = "/v1/tenants/:tenantId/intune-baselines/drift";
export const INTUNE_BASELINE_DRIFT_SYNC_PATH = "/v1/tenants/:tenantId/intune-baselines/drift/sync";
export const INTUNE_BASELINE_DEVICES_PATH = "/v1/tenants/:tenantId/intune-baselines/devices";

export const INTUNE_BASELINES_PERMISSIONS = {
  read: "Intune.Baselines.Read",
  deploy: "Intune.Baselines.ReadWrite",
  manage: "Intune.Baselines.ReadWrite",
} as const;

export interface IntuneBaselinesRouteOptions {
  readonly repo: SqliteIntuneBaselinesRepository;
  readonly liveProvider?: IntuneBaselinesLiveProvider;
  readonly evidenceStore?: EvidenceStore;
  readonly evidenceBlobs?: EvidenceBlobStore;
  readonly resolveCaller: (ctx: RequestContext) => Caller | undefined;
  readonly authorize?: (caller: Caller, permission: string) => void | Promise<void>;
  readonly now?: () => string;
}

function invalid(field: string, message: string): AppError {
  return new AppError(ErrorCodes.validationFailed, message, 400, [{ field, reason: "invalid" }]);
}

function requireCaller(options: IntuneBaselinesRouteOptions, ctx: RequestContext): Caller {
  const caller = options.resolveCaller(ctx);
  if (!caller) throw new AppError("request.unauthenticated", "authentication required", 401);
  return caller;
}

async function authorize(
  options: IntuneBaselinesRouteOptions,
  caller: Caller,
  permission: string,
): Promise<void> {
  if (options.authorize) {
    await options.authorize(caller, permission);
    return;
  }
  const perms = caller.permissions ?? [];
  if (!perms.includes(permission) && !perms.includes("*")) {
    throw new AppError(ErrorCodes.forbidden, `forbidden: missing ${permission}`, 403);
  }
}

function requireParam(ctx: RequestContext, name: string): string {
  const val = ctx.params[name];
  if (!val) throw invalid(name, `missing route parameter '${name}'`);
  return decodeURIComponent(val);
}

function bodyRecord(ctx: RequestContext): Record<string, unknown> {
  let body = ctx.body;
  if (typeof body === "string") {
    try {
      body = JSON.parse(body) as unknown;
    } catch {
      throw invalid("body", "request body is not valid JSON");
    }
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw invalid("body", "request body must be a JSON object");
  }
  return body as Record<string, unknown>;
}

function requireString(body: Record<string, unknown>, field: string, maxLen = 500): string {
  const raw = body[field];
  if (typeof raw !== "string" || !raw.trim() || raw.length > maxLen) {
    throw invalid(field, `${field} is required (string up to ${maxLen} characters)`);
  }
  return raw.trim();
}

function optionalString(body: Record<string, unknown>, field: string, maxLen = 500): string | null {
  const raw = body[field];
  if (raw === undefined || raw === null || raw === "") return null;
  if (typeof raw !== "string" || raw.length > maxLen) {
    throw invalid(field, `${field} must be a string up to ${maxLen} characters`);
  }
  return raw.trim() || null;
}

function isIsoDateLike(value: string): boolean {
  return !Number.isNaN(Date.parse(value));
}

/**
 * Reads the per-policy overwrite choice (T-1000 / PLAN-B-06). Only the listed policyKeys may
 * overwrite a live policy of the same name; every other match is created alongside it. A blanket
 * `overwrite: true` is refused so no request can overwrite client policies without naming them.
 */
export function parseOverwritePolicyKeys(
  body: Record<string, unknown>,
  allowedKeys: readonly string[],
): string[] {
  const raw = body["overwritePolicyKeys"];
  if (body["overwrite"] === true && raw === undefined) {
    throw invalid(
      "overwritePolicyKeys",
      "overwrite needs an explicit per-policy choice: list the policyKeys to overwrite in overwritePolicyKeys (every other existing policy is left unchanged and the baseline policy is created alongside it)",
    );
  }
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.some((k) => typeof k !== "string" || !k.trim())) {
    throw invalid("overwritePolicyKeys", "overwritePolicyKeys must be an array of baseline policyKeys");
  }
  const keys = [...new Set((raw as string[]).map((k) => k.trim()))];
  const allowed = new Set(allowedKeys);
  const unknown = keys.filter((k) => !allowed.has(k));
  if (unknown.length > 0) {
    throw invalid(
      "overwritePolicyKeys",
      `overwritePolicyKeys contains policyKeys that are not selected in this package: ${unknown.join(", ")}`,
    );
  }
  return keys;
}

/**
 * Keeps each policy's overwrite provenance (origin, the same-name policy it met, and the
 * pre-overwrite snapshot) when a ring advance or rollback rewrites the policy list. Rollback
 * relies on the snapshot, so it must never be lost by a worker result that omits it.
 */
export function carryOverwriteProvenance(
  previous: readonly IntuneBaselineDeployedPolicyRef[] | undefined,
  next: readonly IntuneBaselineDeployedPolicyRef[],
): IntuneBaselineDeployedPolicyRef[] {
  const keyOf = (p: IntuneBaselineDeployedPolicyRef): string => `${p.policyKey}|${p.graphPolicyId ?? ""}`;
  const byKey = new Map((previous ?? []).map((p) => [keyOf(p), p]));
  return next.map((n) => {
    const prev = byKey.get(keyOf(n));
    if (!prev) return n;
    return {
      ...n,
      origin: n.origin ?? prev.origin ?? null,
      existingPolicyId: n.existingPolicyId ?? prev.existingPolicyId ?? null,
      originalSnapshot: n.originalSnapshot ?? prev.originalSnapshot ?? null,
    };
  });
}

/** Per-device counts recomputed from settings (used after exceptions waive failing settings). */
function deviceCounts(settings: readonly IntuneBaselineDeviceSettingState[]): {
  passCount: number;
  failCount: number;
  waivedCount: number;
  notApplicableCount: number;
  passRate: number;
} {
  const passCount = settings.filter((s) => s.status === "pass").length;
  const failCount = settings.filter((s) => s.status === "fail" || s.status === "error").length;
  const waivedCount = settings.filter((s) => s.status === "waived").length;
  const notApplicableCount = settings.filter((s) => s.status === "not-applicable").length;
  const denom = passCount + failCount + waivedCount;
  const passRate = denom > 0 ? Math.round(((passCount + waivedCount) / denom) * 100) : 100;
  return { passCount, failCount, waivedCount, notApplicableCount, passRate };
}

function readGroupIds(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.filter((g): g is string => typeof g === "string" && g.trim().length > 0) : [];
}

export function createIntuneBaselinesRoutes(options: IntuneBaselinesRouteOptions): Route[] {
  const now = options.now ?? (() => new Date().toISOString());

  // ---- Packages ----

  async function handleListPackages(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, INTUNE_BASELINES_PERMISSIONS.read);
    return { status: 200, body: { items: options.repo.listPackages() } };
  }

  async function handleImportPackage(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, INTUNE_BASELINES_PERMISSIONS.manage);
    const body = bodyRecord(ctx) as unknown as ImportIntuneBaselinePackageInput;
    const timestamp = now();
    const normalized = normalizeBaselinePackageInput(body, timestamp);
    if (!normalized.ok) {
      throw invalid(normalized.field, normalized.message);
    }
    const saved = options.repo.importPackage({
      ...normalized.value,
      importedBy: caller.userId ?? "system",
      now: timestamp,
    });
    return { status: 201, body: saved };
  }

  async function handleGetPackage(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, INTUNE_BASELINES_PERMISSIONS.read);
    const packageId = requireParam(ctx, "packageId");
    const pkg = options.repo.getPackage(packageId);
    if (!pkg) {
      throw new AppError("intune_baselines.package_not_found", `baseline package '${packageId}' not found`, 404);
    }
    return { status: 200, body: pkg };
  }

  async function handleDeletePackage(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, INTUNE_BASELINES_PERMISSIONS.manage);
    const packageId = requireParam(ctx, "packageId");
    const result = options.repo.deletePackage(packageId);
    if (!result.deleted && result.reason === "in-use") {
      // Packages are portal-wide; their history belongs to tenants. Never cascade it away (T-1000).
      const u = result.usage;
      throw new AppError(
        "intune_baselines.package_in_use",
        `baseline package '${packageId}' cannot be deleted: it has ${u.deployments} deployment(s), ${u.driftRuns} drift run(s), ${u.deviceResults} device result(s) and ${u.exceptions} exception(s) across tenants. That history is kept for rollback and audit.`,
        409,
        [{ field: "packageId", reason: "in-use" }],
      );
    }
    if (!result.deleted) {
      throw new AppError("intune_baselines.package_not_found", `baseline package '${packageId}' not found`, 404);
    }
    return { status: 204 };
  }

  // ---- Pre-Deploy Conflict Preview ----

  async function archiveExecutionSnapshots(args: {
    tenantId: string;
    packageId: string;
    action: "deploy" | "advance" | "rollback";
    stage: string;
    actor: string;
    executedAt: string;
    beforeSnapshots: readonly Record<string, unknown>[];
    afterSnapshots: readonly Record<string, unknown>[];
  }): Promise<void> {
    if (!options.evidenceStore || !options.evidenceBlobs) return;
    const pairs: Array<{
      kind: "remediation-before" | "remediation-after";
      label: string;
      snapshots: readonly Record<string, unknown>[];
    }> = [
      { kind: "remediation-before", label: "Before", snapshots: args.beforeSnapshots },
      { kind: "remediation-after", label: "After", snapshots: args.afterSnapshots },
    ];
    for (const entry of pairs) {
      if (entry.snapshots.length === 0) continue;
      const bytes = Buffer.from(
        JSON.stringify(
          {
            packageId: args.packageId,
            action: args.action,
            stage: args.stage,
            executedAt: args.executedAt,
            snapshots: entry.snapshots,
          },
          null,
          2,
        ),
        "utf8",
      );
      const stored = await options.evidenceBlobs.putBlob(args.tenantId, bytes);
      await options.evidenceStore.createArtifact({
        tenantId: args.tenantId,
        filename: `intune-baseline-${args.action}-${args.stage}-${entry.label.toLowerCase()}.json`,
        title: `Intune Baseline ${args.action} (${args.stage}) — ${entry.label} Snapshot`,
        description: `Live Intune Graph ${entry.label.toLowerCase()} snapshot captured during baseline ${args.action} (${args.stage} ring).`,
        sha256: stored.sha256,
        mediaType: "application/json",
        sizeBytes: stored.sizeBytes,
        source: entry.kind,
        sourceRef: `intune-baseline:${args.packageId}:${args.action}:${args.stage}`,
        collectedAt: args.executedAt,
        collectedBy: args.actor,
        storageRef: stored.storageRef,
        links: [],
      });
    }
  }

  async function handlePreviewConflicts(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, INTUNE_BASELINES_PERMISSIONS.read);
    const tenantId = requireParam(ctx, "tenantId");
    requireTenantInScope(caller, tenantId);

    const body = bodyRecord(ctx);
    const packageId = requireString(body, "packageId", 200);
    const pkg = options.repo.getPackage(packageId);
    if (!pkg) {
      throw new AppError("intune_baselines.package_not_found", `baseline package '${packageId}' not found`, 404);
    }
    const policyKeys = Array.isArray(body["policyKeys"])
      ? (body["policyKeys"] as unknown[]).filter((x): x is string => typeof x === "string" && x.trim().length > 0)
      : undefined;
    const overwritePolicyKeys = parseOverwritePolicyKeys(
      body,
      policyKeys && policyKeys.length > 0 ? policyKeys : pkg.policies.map((p) => p.policyKey),
    );

    if (Array.isArray(body["livePolicies"])) {
      const preview = buildOfflineConflictPreview({
        tenantId,
        pkg,
        livePolicies: body["livePolicies"] as Array<{
          id: string;
          name?: string;
          displayName?: string;
          policyType?: string;
          platform?: string;
          body?: Record<string, unknown>;
          assignments?: readonly unknown[];
        }>,
        overwritePolicyKeys,
        policyKeys,
        previewedAt: now(),
      });
      return { status: 200, body: preview };
    }

    if (!options.liveProvider) {
      throw new AppError(
        "intune_baselines.live_worker_unavailable",
        "Live Intune baseline worker is not configured on this BFF instance",
        501,
      );
    }
    const preview = await options.liveProvider.previewConflicts(tenantId, pkg, { overwritePolicyKeys, policyKeys });
    return { status: 200, body: preview };
  }

  // ---- Staged Ring Deployments ----

  async function handleListDeployments(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, INTUNE_BASELINES_PERMISSIONS.read);
    const tenantId = requireParam(ctx, "tenantId");
    requireTenantInScope(caller, tenantId);
    return { status: 200, body: { items: options.repo.listDeployments(tenantId) } };
  }

  async function handleCreateDeployment(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, INTUNE_BASELINES_PERMISSIONS.deploy);
    const tenantId = requireParam(ctx, "tenantId");
    requireTenantInScope(caller, tenantId);

    const body = bodyRecord(ctx);
    const packageId = requireString(body, "packageId", 200);
    const pkg = options.repo.getPackage(packageId);
    if (!pkg) {
      throw new AppError("intune_baselines.package_not_found", `baseline package '${packageId}' not found`, 404);
    }

    // Pilot ring is mandatory first stage (EPIC-044 §4 & §9) — never straight to all devices.
    const pilotGroupId = requireString(body, "pilotGroupId", 200);
    const pilotGroupName = optionalString(body, "pilotGroupName", 200);
    const broadGroupId = optionalString(body, "broadGroupId", 200);
    const broadGroupName = optionalString(body, "broadGroupName", 200);
    const note = optionalString(body, "note", 1000);
    const executeLive = body["executeLive"] === true;
    const policyIds = Array.isArray(body["policyIds"])
      ? (body["policyIds"] as unknown[]).filter((x): x is string => typeof x === "string" && x.trim().length > 0)
      : pkg.policies.map((p) => p.policyKey);
    const overwritePolicyKeys = parseOverwritePolicyKeys(body, policyIds);
    const conflictSummary: IntuneBaselineConflictNote[] = Array.isArray(body["conflictSummary"])
      ? [...(body["conflictSummary"] as IntuneBaselineConflictNote[])]
      : [];

    let executionMode: IntuneBaselineExecutionMode = "tracked";
    let deployedPolicies: readonly IntuneBaselineDeployedPolicyRef[] = [];
    let lastExecutionAt: string | null = null;
    let initialState: "active" | "failed" = "active";

    if (executeLive) {
      if (!options.liveProvider) {
        throw new AppError(
          "intune_baselines.live_worker_unavailable",
          "Live Intune baseline worker is not configured on this BFF instance",
          501,
        );
      }
      const actor = caller.userId ?? "system";
      const exec = await options.liveProvider.deployPilot(tenantId, pkg, {
        pilotGroupId,
        policyKeys: policyIds,
        overwritePolicyKeys,
        actor,
      });
      await archiveExecutionSnapshots({
        tenantId,
        packageId,
        action: "deploy",
        stage: "pilot",
        actor,
        executedAt: exec.executedAt ?? now(),
        beforeSnapshots: exec.beforeSnapshots ?? [],
        afterSnapshots: exec.afterSnapshots ?? [],
      });

      const deployedCount = exec.deployedPolicies.filter((p) => p.status === "deployed").length;
      const conflictPolicies = exec.deployedPolicies.filter((p) => p.status === "conflict");
      const failedPolicies = exec.deployedPolicies.filter((p) => p.status === "failed");

      if (deployedCount === 0 && conflictPolicies.length > 0) {
        throw new AppError(
          "intune_baselines.conflict_detected",
          `Live pilot deploy blocked by ${conflictPolicies.length} existing policy conflict(s): ${conflictPolicies.map((p) => p.name).join(", ")}. Run Preview Conflicts and choose create-alongside or overwrite for each of them.`,
          409,
        );
      }
      if (deployedCount === 0 && failedPolicies.length > 0) {
        throw new AppError(
          "intune_baselines.live_deploy_failed",
          `Live pilot deploy failed: ${failedPolicies.map((p) => `${p.name}: ${p.error ?? "unknown error"}`).join("; ")}`,
          502,
        );
      }

      for (const cp of conflictPolicies) {
        conflictSummary.push({
          policyKey: cp.policyKey,
          existingPolicyName: cp.name,
          severity: "conflict",
          message: cp.error ?? "Existing policy conflict",
        });
      }
      for (const fp of failedPolicies) {
        conflictSummary.push({
          policyKey: fp.policyKey,
          existingPolicyName: fp.name,
          severity: "warning",
          message: fp.error ?? "Graph write failed",
        });
      }
      executionMode = "live";
      deployedPolicies = exec.deployedPolicies;
      lastExecutionAt = exec.executedAt ?? now();
      initialState = exec.success ? "active" : "failed";
    }

    const dep = options.repo.createDeployment({
      tenantId,
      packageId,
      executionMode,
      state: initialState,
      pilotGroupId,
      pilotGroupName,
      broadGroupId,
      broadGroupName,
      policyIds,
      deployedPolicies,
      conflictSummary,
      note,
      lastExecutionAt,
      actor: caller.userId ?? "system",
      now: now(),
    });
    return { status: 201, body: dep };
  }

  async function handleAdvanceDeployment(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, INTUNE_BASELINES_PERMISSIONS.deploy);
    const tenantId = requireParam(ctx, "tenantId");
    const deploymentId = requireParam(ctx, "deploymentId");
    requireTenantInScope(caller, tenantId);

    const body = ctx.body ? bodyRecord(ctx) : {};
    const existing = options.repo.getDeployment(tenantId, deploymentId);
    if (!existing) {
      throw new AppError("intune_baselines.deployment_not_found", `deployment '${deploymentId}' not found`, 404);
    }
    if (existing.state !== "active" && existing.state !== "planned") {
      throw invalid("stage", `cannot advance deployment in state '${existing.state}'`);
    }
    const nextStage: "broad" | "all" | null = existing.stage === "pilot" ? "broad" : existing.stage === "broad" ? "all" : null;
    if (!nextStage) {
      throw invalid("stage", "deployment is already at final stage 'all'");
    }
    const broadGroupId = optionalString(body, "broadGroupId", 200) ?? existing.broadGroupId;
    const broadGroupName = optionalString(body, "broadGroupName", 200) ?? existing.broadGroupName;
    if (nextStage === "broad" && !broadGroupId) {
      throw invalid("stage", "broadGroupId is required to advance to 'broad' ring");
    }

    const hasGraphPolicies = (existing.deployedPolicies ?? []).some((p) => Boolean(p.graphPolicyId));
    const shouldExecuteLive =
      body["executeLive"] === true ||
      (body["executeLive"] !== false && existing.executionMode === "live" && Boolean(options.liveProvider) && hasGraphPolicies);

    let updatedPolicies: readonly IntuneBaselineDeployedPolicyRef[] | undefined;
    let lastExecutionAt: string | null | undefined;
    let executionMode: IntuneBaselineExecutionMode | undefined;
    const actor = caller.userId ?? "system";

    if (shouldExecuteLive) {
      if (!options.liveProvider) {
        throw new AppError(
          "intune_baselines.live_worker_unavailable",
          "Live Intune baseline worker is not configured on this BFF instance",
          501,
        );
      }
      const exec = await options.liveProvider.advanceRing(tenantId, existing, nextStage, {
        broadGroupId,
        actor,
      });
      await archiveExecutionSnapshots({
        tenantId,
        packageId: existing.packageId,
        action: "advance",
        stage: nextStage,
        actor,
        executedAt: exec.executedAt ?? now(),
        beforeSnapshots: exec.beforeSnapshots ?? [],
        afterSnapshots: exec.afterSnapshots ?? [],
      });
      if (!exec.success) {
        const failed = exec.deployedPolicies.filter((p) => p.status === "failed");
        throw new AppError(
          "intune_baselines.live_advance_failed",
          `Live ring advance to '${nextStage}' failed: ${failed.map((p) => `${p.name}: ${p.error ?? "unknown error"}`).join("; ")}`,
          502,
        );
      }
      updatedPolicies = carryOverwriteProvenance(existing.deployedPolicies, exec.deployedPolicies);
      lastExecutionAt = exec.executedAt ?? now();
      executionMode = "live";
    }

    const res = options.repo.advanceDeployment(tenantId, deploymentId, {
      actor,
      note: optionalString(body, "note", 1000),
      broadGroupId,
      broadGroupName,
      deployedPolicies: updatedPolicies,
      executionMode,
      lastExecutionAt,
      now: now(),
    });
    if (!res.deployment) {
      if (res.error === "not-found") {
        throw new AppError("intune_baselines.deployment_not_found", `deployment '${deploymentId}' not found`, 404);
      }
      throw invalid("stage", res.error ?? "cannot advance deployment");
    }
    return { status: 200, body: res.deployment };
  }

  async function handleRollbackDeployment(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, INTUNE_BASELINES_PERMISSIONS.deploy);
    const tenantId = requireParam(ctx, "tenantId");
    const deploymentId = requireParam(ctx, "deploymentId");
    requireTenantInScope(caller, tenantId);

    const body = bodyRecord(ctx);
    const reason = requireString(body, "reason", 1000);
    const existing = options.repo.getDeployment(tenantId, deploymentId);
    if (!existing) {
      throw new AppError("intune_baselines.deployment_not_found", `deployment '${deploymentId}' not found`, 404);
    }
    if (existing.state === "rolled-back") {
      throw invalid("state", "deployment is already rolled back");
    }

    const hasGraphPolicies = (existing.deployedPolicies ?? []).some((p) => Boolean(p.graphPolicyId));
    const shouldExecuteLive =
      body["executeLive"] === true ||
      (body["executeLive"] !== false && existing.executionMode === "live" && Boolean(options.liveProvider) && hasGraphPolicies);

    let updatedPolicies: readonly IntuneBaselineDeployedPolicyRef[] | undefined;
    let lastExecutionAt: string | null | undefined;
    const actor = caller.userId ?? "system";

    if (shouldExecuteLive) {
      if (!options.liveProvider) {
        throw new AppError(
          "intune_baselines.live_worker_unavailable",
          "Live Intune baseline worker is not configured on this BFF instance",
          501,
        );
      }
      const exec = await options.liveProvider.rollbackDeployment(tenantId, existing, {
        deletePolicies: body["deletePolicies"] === true,
        actor,
      });
      await archiveExecutionSnapshots({
        tenantId,
        packageId: existing.packageId,
        action: "rollback",
        stage: existing.stage,
        actor,
        executedAt: exec.executedAt ?? now(),
        beforeSnapshots: exec.beforeSnapshots ?? [],
        afterSnapshots: exec.afterSnapshots ?? [],
      });
      if (!exec.success) {
        const failed = exec.deployedPolicies.filter((p) => p.status === "failed");
        throw new AppError(
          "intune_baselines.live_rollback_failed",
          `Live rollback failed: ${failed.map((p) => `${p.name}: ${p.error ?? "unknown error"}`).join("; ")}`,
          502,
        );
      }
      updatedPolicies = carryOverwriteProvenance(existing.deployedPolicies, exec.deployedPolicies);
      lastExecutionAt = exec.executedAt ?? now();
    }

    const res = options.repo.rollbackDeployment(tenantId, deploymentId, {
      reason,
      actor,
      deployedPolicies: updatedPolicies,
      lastExecutionAt,
      now: now(),
    });
    if (!res.deployment) {
      if (res.error === "not-found") {
        throw new AppError("intune_baselines.deployment_not_found", `deployment '${deploymentId}' not found`, 404);
      }
      throw invalid("state", res.error ?? "cannot rollback deployment");
    }
    return { status: 200, body: res.deployment };
  }

  // ---- Time-Bound Expiring Exceptions ----

  async function handleListExceptions(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, INTUNE_BASELINES_PERMISSIONS.read);
    const tenantId = requireParam(ctx, "tenantId");
    requireTenantInScope(caller, tenantId);

    const includeExpired = ctx.query?.get("includeExpired") !== "false";
    const includeRevoked = ctx.query?.get("includeRevoked") === "true";
    const items = options.repo.listExceptions(tenantId, {
      includeExpired,
      includeRevoked,
      now: now(),
    });
    return { status: 200, body: { items } };
  }

  async function handleCreateException(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, INTUNE_BASELINES_PERMISSIONS.manage);
    const tenantId = requireParam(ctx, "tenantId");
    requireTenantInScope(caller, tenantId);

    const body = bodyRecord(ctx);
    const reason = requireString(body, "reason", 1000);
    const expiresAt = requireString(body, "expiresAt", 64);
    if (!isIsoDateLike(expiresAt)) {
      throw invalid("expiresAt", "expiresAt must be a valid ISO-8601 date or timestamp");
    }
    const timestamp = now();
    if (Date.parse(expiresAt) <= Date.parse(timestamp)) {
      throw invalid("expiresAt", "expiresAt must be in the future");
    }

    const packageId = optionalString(body, "packageId", 200);
    const policyKey = optionalString(body, "policyKey", 200);
    const settingKey = optionalString(body, "settingKey", 300);
    const checkId = optionalString(body, "checkId", 64);
    if (!policyKey && !settingKey && !checkId) {
      throw invalid("checkId", "at least one of policyKey, settingKey, or checkId is required");
    }
    const groupId = optionalString(body, "groupId", 200);
    const groupName = optionalString(body, "groupName", 200);
    if (groupName && !groupId) {
      // A group-scoped waiver applies only to devices in that group (T-1000), which needs the id.
      throw invalid("groupId", "groupId (the Entra group object id) is required for a group-scoped exception");
    }

    const saved = options.repo.createException({
      tenantId,
      packageId,
      policyKey,
      settingKey,
      checkId,
      groupId,
      groupName,
      reason,
      expiresAt,
      actor: caller.userId ?? "system",
      now: timestamp,
    });
    return { status: 201, body: saved };
  }

  async function handleDeleteException(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, INTUNE_BASELINES_PERMISSIONS.manage);
    const tenantId = requireParam(ctx, "tenantId");
    const exceptionId = requireParam(ctx, "exceptionId");
    requireTenantInScope(caller, tenantId);

    const revoked = options.repo.revokeException(tenantId, exceptionId, caller.userId ?? "system", now());
    if (!revoked) {
      throw new AppError("intune_baselines.exception_not_found", `exception '${exceptionId}' not found`, 404);
    }
    return { status: 204 };
  }

  // ---- Drift Readbacks & EPIC-042 Rollup Preview ----

  async function handleListDrift(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, INTUNE_BASELINES_PERMISSIONS.read);
    const tenantId = requireParam(ctx, "tenantId");
    requireTenantInScope(caller, tenantId);

    const packageId = ctx.query?.get("packageId") || undefined;
    const timestamp = now();
    const runs = options.repo.listDriftRuns(tenantId, packageId);
    const exceptions = options.repo.listExceptions(tenantId, {
      includeExpired: true,
      includeRevoked: false,
      now: timestamp,
    });
    const rollupFindings = buildIntuneBaselineRollupFindings(runs, exceptions, timestamp);
    return { status: 200, body: { items: runs, rollupFindings } };
  }

  async function handleRecordDrift(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, INTUNE_BASELINES_PERMISSIONS.deploy);
    const tenantId = requireParam(ctx, "tenantId");
    requireTenantInScope(caller, tenantId);

    const body = bodyRecord(ctx);
    const packageId = requireString(body, "packageId", 200);
    const pkg = options.repo.getPackage(packageId);
    if (!pkg) {
      throw new AppError("intune_baselines.package_not_found", `baseline package '${packageId}' not found`, 404);
    }

    const deploymentId = optionalString(body, "deploymentId", 200);
    const timestamp = now();
    const exceptions = options.repo.listExceptions(tenantId, {
      includeExpired: false,
      includeRevoked: false,
      now: timestamp,
    });

    const matchBy = body["matchBy"] === "BestOverlap" ? "BestOverlap" : "Name";
    const evaluated = Array.isArray(body["livePolicies"])
      ? evaluateBaselineDrift({
          pkg,
          livePolicies: body["livePolicies"] as LiveIntunePolicyInput[],
          exceptions,
          matchBy,
          nowIso: timestamp,
        })
      : applyExceptionsToTrackDDriftReport({
          packageId,
          report: {
            comparedAt: optionalString(body, "comparedAt", 64) ?? timestamp,
            matchBy,
            summary: (body["summary"] as Partial<IntuneBaselineDriftSummary> | undefined) ?? undefined,
            policies: (body["policies"] as IntuneBaselineDriftPolicySummary[] | undefined) ?? [],
            findings: (body["findings"] as IntuneBaselineDriftFinding[] | undefined) ?? [],
          },
          exceptions,
          nowIso: timestamp,
        });

    let evidenceArtifactId: string | null = null;
    if (options.evidenceStore && options.evidenceBlobs) {
      const payloadBytes = Buffer.from(
        JSON.stringify(
          {
            packageId,
            packageName: pkg.name,
            benchmarkVersion: pkg.benchmarkVersion,
            sourceKind: pkg.sourceKind,
            comparedAt: evaluated.comparedAt,
            summary: evaluated.summary,
            controlFindings: evaluated.controlFindings,
          },
          null,
          2,
        ),
        "utf8",
      );
      const stored = await options.evidenceBlobs.putBlob(tenantId, payloadBytes);
      const links: EvidenceLinkInput[] = evaluated.controlFindings.map((cf) => ({
        frameworkId: "cis-controls-v8",
        controlId: cf.checkId,
        checkId: cf.checkId,
        findingId: null,
      }));
      const artifact = await options.evidenceStore.createArtifact({
        tenantId,
        filename: `intune-baseline-drift-${pkg.id.slice(0, 12)}.json`,
        title: `Intune Baseline Drift Readback — ${pkg.name} (${pkg.benchmarkVersion})`,
        description: `Aligned: ${evaluated.summary.aligned}, Drifted: ${evaluated.summary.drifted}, Missing: ${evaluated.summary.missing}, Waived: ${evaluated.summary.waived}.`,
        sha256: stored.sha256,
        mediaType: "application/json",
        sizeBytes: stored.sizeBytes,
        source: "scheduled-collect",
        sourceRef: `intune-baseline:${pkg.id}`,
        collectedAt: evaluated.comparedAt,
        collectedBy: caller.userId ?? "system",
        storageRef: stored.storageRef,
        links,
      });
      evidenceArtifactId = artifact.id;
    }

    const saved = options.repo.recordDriftRun({
      tenantId,
      packageId,
      deploymentId,
      comparedAt: evaluated.comparedAt,
      matchBy: evaluated.matchBy,
      summary: evaluated.summary,
      policies: evaluated.policies,
      findings: evaluated.findings,
      controlFindings: evaluated.controlFindings,
      evidenceArtifactId,
      recordedBy: caller.userId ?? "system",
      now: timestamp,
    });
    return { status: 201, body: saved };
  }

  async function handleSyncLiveDrift(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, INTUNE_BASELINES_PERMISSIONS.deploy);
    const tenantId = requireParam(ctx, "tenantId");
    requireTenantInScope(caller, tenantId);

    if (!options.liveProvider) {
      throw new AppError(
        "intune_baselines.live_worker_unavailable",
        "Live Intune baseline drift worker is not configured on this BFF instance",
        501,
      );
    }

    const body = bodyRecord(ctx);
    const packageId = requireString(body, "packageId", 200);
    const pkg = options.repo.getPackage(packageId);
    if (!pkg) {
      throw new AppError("intune_baselines.package_not_found", `baseline package '${packageId}' not found`, 404);
    }

    const deploymentId = optionalString(body, "deploymentId", 200);
    const matchBy = body["matchBy"] === "BestOverlap" ? "BestOverlap" : "Name";
    const includeDevices = body["includeDevices"] !== false;
    const policyMap =
      body["policyMap"] && typeof body["policyMap"] === "object" && !Array.isArray(body["policyMap"])
        ? (body["policyMap"] as Record<string, string>)
        : undefined;
    const checkIdMap =
      body["checkIdMap"] && typeof body["checkIdMap"] === "object" && !Array.isArray(body["checkIdMap"])
        ? (body["checkIdMap"] as Record<string, string>)
        : undefined;

    const synced = await options.liveProvider.syncDrift(tenantId, pkg, {
      matchBy,
      policyMap,
      checkIdMap,
      includeDevices,
    });

    const timestamp = now();
    const exceptions = options.repo.listExceptions(tenantId, {
      includeExpired: false,
      includeRevoked: false,
      now: timestamp,
    });

    const evaluated = applyExceptionsToTrackDDriftReport({
      packageId,
      report: {
        comparedAt: synced.driftReport?.comparedAt ?? timestamp,
        matchBy: synced.driftReport?.matchBy ?? matchBy,
        summary: synced.driftReport?.summary,
        policies: synced.driftReport?.policies ?? [],
        findings: synced.driftReport?.findings ?? [],
      },
      exceptions,
      nowIso: timestamp,
    });

    let evidenceArtifactId: string | null = null;
    if (options.evidenceStore && options.evidenceBlobs) {
      const payloadBytes = Buffer.from(
        JSON.stringify(
          {
            packageId,
            packageName: pkg.name,
            benchmarkVersion: pkg.benchmarkVersion,
            sourceKind: pkg.sourceKind,
            comparedAt: evaluated.comparedAt,
            livePolicyCount: synced.livePolicyCount,
            summary: evaluated.summary,
            controlFindings: evaluated.controlFindings,
            warnings: synced.warnings,
          },
          null,
          2,
        ),
        "utf8",
      );
      const stored = await options.evidenceBlobs.putBlob(tenantId, payloadBytes);
      const links: EvidenceLinkInput[] = evaluated.controlFindings.map((cf) => ({
        frameworkId: "cis-controls-v8",
        controlId: cf.checkId,
        checkId: cf.checkId,
        findingId: null,
      }));
      const artifact = await options.evidenceStore.createArtifact({
        tenantId,
        filename: `intune-baseline-live-drift-${pkg.id.slice(0, 12)}.json`,
        title: `Intune Live Baseline Drift Readback — ${pkg.name} (${pkg.benchmarkVersion})`,
        description: `Live Graph sync (${synced.livePolicyCount} policies). Aligned: ${evaluated.summary.aligned}, Drifted: ${evaluated.summary.drifted}, Missing: ${evaluated.summary.missing}, Waived: ${evaluated.summary.waived}.`,
        sha256: stored.sha256,
        mediaType: "application/json",
        sizeBytes: stored.sizeBytes,
        source: "scheduled-collect",
        sourceRef: `intune-baseline-live:${pkg.id}`,
        collectedAt: evaluated.comparedAt,
        collectedBy: caller.userId ?? "system",
        storageRef: stored.storageRef,
        links,
      });
      evidenceArtifactId = artifact.id;
    }

    const driftRun = options.repo.recordDriftRun({
      tenantId,
      packageId,
      deploymentId,
      comparedAt: evaluated.comparedAt,
      matchBy: evaluated.matchBy,
      summary: evaluated.summary,
      policies: evaluated.policies,
      findings: evaluated.findings,
      controlFindings: evaluated.controlFindings,
      evidenceArtifactId,
      recordedBy: caller.userId ?? "system",
      now: timestamp,
    });

    let devicesCount = 0;
    if (Array.isArray(synced.devices) && synced.devices.length > 0) {
      const deviceRows = synced.devices.map((d) => {
        const waiver = applyExceptionsToDeviceSettings({
          packageId,
          groupIds: readGroupIds(d.groupIds),
          settings: Array.isArray(d.settings) ? (d.settings as readonly IntuneBaselineDeviceSettingState[]) : [],
          exceptions,
          nowIso: timestamp,
        });
        const settings = waiver.settings;
        if (waiver.waived > 0) {
          return {
            tenantId,
            packageId,
            deploymentId,
            deviceId: d.deviceId,
            deviceName: d.deviceName,
            userPrincipalName: d.userPrincipalName ?? null,
            osVersion: d.osVersion ?? null,
            ...deviceCounts(settings),
            settings,
            observedAt: d.observedAt ?? timestamp,
            now: timestamp,
          };
        }
        const passCount = typeof d.passCount === "number" ? d.passCount : settings.filter((s) => s.status === "pass").length;
        const failCount =
          typeof d.failCount === "number"
            ? d.failCount
            : settings.filter((s) => s.status === "fail" || s.status === "error").length;
        const waivedCount = typeof d.waivedCount === "number" ? d.waivedCount : settings.filter((s) => s.status === "waived").length;
        const notApplicableCount =
          typeof d.notApplicableCount === "number"
            ? d.notApplicableCount
            : settings.filter((s) => s.status === "not-applicable").length;
        const denom = passCount + failCount + waivedCount;
        const passRate =
          typeof d.passRate === "number"
            ? Math.max(0, Math.min(100, Math.round(d.passRate)))
            : denom > 0
              ? Math.round(((passCount + waivedCount) / denom) * 100)
              : 100;
        return {
          tenantId,
          packageId,
          deploymentId,
          deviceId: d.deviceId,
          deviceName: d.deviceName,
          userPrincipalName: d.userPrincipalName ?? null,
          osVersion: d.osVersion ?? null,
          passCount,
          failCount,
          waivedCount,
          notApplicableCount,
          passRate,
          settings,
          observedAt: d.observedAt ?? timestamp,
          now: timestamp,
        };
      });
      const savedDevices = options.repo.upsertDeviceResults(deviceRows);
      devicesCount = savedDevices.length;
    }

    const allRuns = options.repo.listDriftRuns(tenantId, packageId);
    const allExceptions = options.repo.listExceptions(tenantId, {
      includeExpired: true,
      includeRevoked: false,
      now: timestamp,
    });
    const rollupFindings = buildIntuneBaselineRollupFindings(allRuns, allExceptions, timestamp);

    return {
      status: 201,
      body: {
        driftRun,
        devicesCount,
        livePolicyCount: synced.livePolicyCount,
        rollupFindings,
        warnings: synced.warnings ?? [],
      },
    };
  }

  // ---- Per-Device Compliance Readbacks ----

  async function handleListDeviceResults(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, INTUNE_BASELINES_PERMISSIONS.read);
    const tenantId = requireParam(ctx, "tenantId");
    requireTenantInScope(caller, tenantId);
    const packageId = ctx.query?.get("packageId") || undefined;
    return { status: 200, body: { items: options.repo.listDeviceResults(tenantId, packageId) } };
  }

  async function handleUpsertDeviceResults(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, INTUNE_BASELINES_PERMISSIONS.deploy);
    const tenantId = requireParam(ctx, "tenantId");
    requireTenantInScope(caller, tenantId);

    const body = bodyRecord(ctx);
    const packageId = requireString(body, "packageId", 200);
    if (!options.repo.getPackage(packageId)) {
      throw new AppError("intune_baselines.package_not_found", `baseline package '${packageId}' not found`, 404);
    }
    const deploymentId = optionalString(body, "deploymentId", 200);
    const rawDevices = body["devices"];
    if (!Array.isArray(rawDevices) || rawDevices.length === 0 || rawDevices.length > 5000) {
      throw invalid("devices", "devices must be a non-empty array (up to 5000 entries)");
    }
    const timestamp = now();
    const activeExceptions = options.repo.listExceptions(tenantId, {
      includeExpired: false,
      includeRevoked: false,
      now: timestamp,
    });
    const mapped = rawDevices.map((raw, idx) => {
      if (!raw || typeof raw !== "object") {
        throw invalid(`devices[${idx}]`, "device entry must be an object");
      }
      const d = raw as Record<string, unknown>;
      const deviceId = requireString(d, "deviceId", 200);
      const deviceName = requireString(d, "deviceName", 200);
      const waiver = applyExceptionsToDeviceSettings({
        packageId,
        groupIds: readGroupIds(d["groupIds"]),
        settings: Array.isArray(d["settings"]) ? (d["settings"] as IntuneBaselineDeviceSettingState[]) : [],
        exceptions: activeExceptions,
        nowIso: timestamp,
      });
      const settings = waiver.settings;
      if (waiver.waived > 0) {
        return {
          tenantId,
          packageId,
          deploymentId,
          deviceId,
          deviceName,
          userPrincipalName: optionalString(d, "userPrincipalName", 300),
          osVersion: optionalString(d, "osVersion", 120),
          ...deviceCounts(settings),
          settings,
          observedAt: optionalString(d, "observedAt", 64) ?? timestamp,
          now: timestamp,
        };
      }
      const passCount = typeof d["passCount"] === "number"
        ? d["passCount"]
        : settings.filter((s) => s.status === "pass").length;
      const failCount = typeof d["failCount"] === "number"
        ? d["failCount"]
        : settings.filter((s) => s.status === "fail" || s.status === "error").length;
      const waivedCount = typeof d["waivedCount"] === "number"
        ? d["waivedCount"]
        : settings.filter((s) => s.status === "waived").length;
      const notApplicableCount = typeof d["notApplicableCount"] === "number"
        ? d["notApplicableCount"]
        : settings.filter((s) => s.status === "not-applicable").length;
      const denom = passCount + failCount + waivedCount;
      const passRate =
        typeof d["passRate"] === "number"
          ? Math.max(0, Math.min(100, Math.round(d["passRate"])))
          : denom > 0
            ? Math.round(((passCount + waivedCount) / denom) * 100)
            : 100;
      return {
        tenantId,
        packageId,
        deploymentId,
        deviceId,
        deviceName,
        userPrincipalName: optionalString(d, "userPrincipalName", 300),
        osVersion: optionalString(d, "osVersion", 120),
        passCount,
        failCount,
        waivedCount,
        notApplicableCount,
        passRate,
        settings,
        observedAt: optionalString(d, "observedAt", 64) ?? timestamp,
        now: timestamp,
      };
    });

    const saved = options.repo.upsertDeviceResults(mapped);
    return { status: 200, body: { items: saved, count: saved.length } };
  }

  return [
    { method: "GET", path: INTUNE_BASELINE_PACKAGES_PATH, handler: handleListPackages },
    { method: "POST", path: INTUNE_BASELINE_PACKAGES_PATH, handler: handleImportPackage },
    { method: "GET", path: INTUNE_BASELINE_PACKAGE_ITEM_PATH, handler: handleGetPackage },
    { method: "DELETE", path: INTUNE_BASELINE_PACKAGE_ITEM_PATH, handler: handleDeletePackage },
    { method: "POST", path: INTUNE_BASELINE_PREVIEW_PATH, handler: handlePreviewConflicts },
    { method: "GET", path: INTUNE_BASELINE_DEPLOYMENTS_PATH, handler: handleListDeployments },
    { method: "POST", path: INTUNE_BASELINE_DEPLOYMENTS_PATH, handler: handleCreateDeployment },
    { method: "POST", path: INTUNE_BASELINE_DEPLOYMENT_ADVANCE_PATH, handler: handleAdvanceDeployment },
    { method: "POST", path: INTUNE_BASELINE_DEPLOYMENT_ROLLBACK_PATH, handler: handleRollbackDeployment },
    { method: "GET", path: INTUNE_BASELINE_EXCEPTIONS_PATH, handler: handleListExceptions },
    { method: "POST", path: INTUNE_BASELINE_EXCEPTIONS_PATH, handler: handleCreateException },
    { method: "DELETE", path: INTUNE_BASELINE_EXCEPTION_ITEM_PATH, handler: handleDeleteException },
    { method: "GET", path: INTUNE_BASELINE_DRIFT_PATH, handler: handleListDrift },
    { method: "POST", path: INTUNE_BASELINE_DRIFT_PATH, handler: handleRecordDrift },
    { method: "POST", path: INTUNE_BASELINE_DRIFT_SYNC_PATH, handler: handleSyncLiveDrift },
    { method: "GET", path: INTUNE_BASELINE_DEVICES_PATH, handler: handleListDeviceResults },
    { method: "POST", path: INTUNE_BASELINE_DEVICES_PATH, handler: handleUpsertDeviceResults },
  ];
}

const errorResponse = { content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } };
const tenantParam = { name: "tenantId", in: "path", required: true, schema: { type: "string" } };
const packageParam = { name: "packageId", in: "path", required: true, schema: { type: "string" } };
const deploymentParam = { name: "deploymentId", in: "path", required: true, schema: { type: "string" } };
const exceptionParam = { name: "exceptionId", in: "path", required: true, schema: { type: "string" } };

export const INTUNE_BASELINES_OPENAPI = {
  "/intune-baselines/packages": {
    get: {
      tags: ["Intune CIS Baselines"],
      operationId: "listIntuneBaselinePackages",
      summary: "List customer-imported CIS Build Kit, Microsoft Security Baseline, and DISA STIG packages.",
      permission: INTUNE_BASELINES_PERMISSIONS.read,
      security: [{ bearerAuth: [] }],
      responses: { "200": { description: "Imported baseline packages." } },
    },
    post: {
      tags: ["Intune CIS Baselines"],
      operationId: "importIntuneBaselinePackage",
      summary: "Import a customer-supplied normalized Intune baseline package JSON (Track D schema).",
      permission: INTUNE_BASELINES_PERMISSIONS.manage,
      security: [{ bearerAuth: [] }],
      responses: {
        "201": { description: "Imported baseline package." },
        "400": { description: "Validation failed.", ...errorResponse },
      },
    },
  },
  "/intune-baselines/packages/{packageId}": {
    get: {
      tags: ["Intune CIS Baselines"],
      operationId: "getIntuneBaselinePackage",
      summary: "Get normalized policies and settings for an imported Intune baseline package.",
      permission: INTUNE_BASELINES_PERMISSIONS.read,
      security: [{ bearerAuth: [] }],
      parameters: [packageParam],
      responses: {
        "200": { description: "Baseline package detail." },
        "404": { description: "Package not found.", ...errorResponse },
      },
    },
    delete: {
      tags: ["Intune CIS Baselines"],
      operationId: "deleteIntuneBaselinePackage",
      summary: "Delete an imported Intune baseline package that no tenant has deployment, drift, device or exception history for.",
      permission: INTUNE_BASELINES_PERMISSIONS.manage,
      security: [{ bearerAuth: [] }],
      parameters: [packageParam],
      responses: {
        "204": { description: "Deleted." },
        "404": { description: "Package not found.", ...errorResponse },
        "409": { description: "Package has tenant history and is kept.", ...errorResponse },
      },
    },
  },
  "/tenants/{tenantId}/intune-baselines/preview": {
    post: {
      tags: ["Intune CIS Baselines"],
      operationId: "previewTenantIntuneBaselineConflicts",
      summary: "Preview live Intune policy naming conflicts and structural setting diffs before deploying a baseline package.",
      permission: INTUNE_BASELINES_PERMISSIONS.read,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam],
      responses: {
        "200": { description: "Pre-deploy conflict preview and structural policy diffs." },
        "400": { description: "Validation failed.", ...errorResponse },
        "404": { description: "Baseline package not found.", ...errorResponse },
        "501": { description: "Live Intune worker not configured.", ...errorResponse },
      },
    },
  },
  "/tenants/{tenantId}/intune-baselines/deployments": {
    get: {
      tags: ["Intune CIS Baselines"],
      operationId: "listTenantIntuneBaselineDeployments",
      summary: "List staged ring baseline deployments (pilot -> broad -> all) for a tenant.",
      permission: INTUNE_BASELINES_PERMISSIONS.read,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam],
      responses: { "200": { description: "Baseline deployments." } },
    },
    post: {
      tags: ["Intune CIS Baselines"],
      operationId: "createTenantIntuneBaselineDeployment",
      summary: "Start a staged ring deployment of an imported baseline package beginning at the mandatory pilot ring.",
      permission: INTUNE_BASELINES_PERMISSIONS.deploy,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam],
      responses: {
        "201": { description: "Deployment created in pilot ring." },
        "400": { description: "Validation failed.", ...errorResponse },
      },
    },
  },
  "/tenants/{tenantId}/intune-baselines/deployments/{deploymentId}/advance": {
    post: {
      tags: ["Intune CIS Baselines"],
      operationId: "advanceTenantIntuneBaselineDeployment",
      summary: "Advance an active Intune baseline deployment to the next ring (pilot -> broad -> all).",
      permission: INTUNE_BASELINES_PERMISSIONS.deploy,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam, deploymentParam],
      responses: {
        "200": { description: "Deployment advanced." },
        "400": { description: "Cannot advance.", ...errorResponse },
        "404": { description: "Deployment not found.", ...errorResponse },
      },
    },
  },
  "/tenants/{tenantId}/intune-baselines/deployments/{deploymentId}/rollback": {
    post: {
      tags: ["Intune CIS Baselines"],
      operationId: "rollbackTenantIntuneBaselineDeployment",
      summary: "Roll back an Intune baseline deployment and record the rollback reason and history.",
      permission: INTUNE_BASELINES_PERMISSIONS.deploy,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam, deploymentParam],
      responses: {
        "200": { description: "Deployment rolled back." },
        "400": { description: "Validation failed.", ...errorResponse },
        "404": { description: "Deployment not found.", ...errorResponse },
      },
    },
  },
  "/tenants/{tenantId}/intune-baselines/exceptions": {
    get: {
      tags: ["Intune CIS Baselines"],
      operationId: "listTenantIntuneBaselineExceptions",
      summary: "List time-bound expiring exceptions for Intune baseline settings/controls.",
      permission: INTUNE_BASELINES_PERMISSIONS.read,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam],
      responses: { "200": { description: "Baseline exceptions." } },
    },
    post: {
      tags: ["Intune CIS Baselines"],
      operationId: "createTenantIntuneBaselineException",
      summary: "Create a time-bound expiring exception with a required reason and future expiry date.",
      permission: INTUNE_BASELINES_PERMISSIONS.manage,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam],
      responses: {
        "201": { description: "Exception created." },
        "400": { description: "Validation failed.", ...errorResponse },
      },
    },
  },
  "/tenants/{tenantId}/intune-baselines/exceptions/{exceptionId}": {
    delete: {
      tags: ["Intune CIS Baselines"],
      operationId: "revokeTenantIntuneBaselineException",
      summary: "Revoke a time-bound Intune baseline exception.",
      permission: INTUNE_BASELINES_PERMISSIONS.manage,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam, exceptionParam],
      responses: {
        "204": { description: "Revoked." },
        "404": { description: "Exception not found.", ...errorResponse },
      },
    },
  },
  "/tenants/{tenantId}/intune-baselines/drift": {
    get: {
      tags: ["Intune CIS Baselines"],
      operationId: "listTenantIntuneBaselineDrift",
      summary: "List recorded Intune baseline drift readbacks and their EPIC-042 WIN-* control rollup findings.",
      permission: INTUNE_BASELINES_PERMISSIONS.read,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam],
      responses: { "200": { description: "Drift runs and WIN-* rollup findings." } },
    },
    post: {
      tags: ["Intune CIS Baselines"],
      operationId: "recordTenantIntuneBaselineDrift",
      summary: "Evaluate live Intune policies or ingest a Track D drift report, apply active exceptions, archive to Evidence Locker, and feed EPIC-042 WIN-* controls.",
      permission: INTUNE_BASELINES_PERMISSIONS.deploy,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam],
      responses: {
        "201": { description: "Drift readback recorded." },
        "400": { description: "Validation failed.", ...errorResponse },
      },
    },
  },
  "/tenants/{tenantId}/intune-baselines/drift/sync": {
    post: {
      tags: ["Intune CIS Baselines"],
      operationId: "syncTenantIntuneBaselineDrift",
      summary: "Run live Graph Intune baseline drift readback via Track D Compare-IntuneBaselineDrift.ps1, capture Evidence Locker artifact, sync per-device statuses, and update EPIC-042 WIN-* controls.",
      permission: INTUNE_BASELINES_PERMISSIONS.deploy,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam],
      responses: {
        "201": { description: "Live drift readback and per-device status synced." },
        "400": { description: "Validation failed.", ...errorResponse },
        "404": { description: "Baseline package not found.", ...errorResponse },
        "501": { description: "Live Intune worker not configured.", ...errorResponse },
      },
    },
  },
  "/tenants/{tenantId}/intune-baselines/devices": {
    get: {
      tags: ["Intune CIS Baselines"],
      operationId: "listTenantIntuneBaselineDevices",
      summary: "List per-device Intune baseline compliance readback results.",
      permission: INTUNE_BASELINES_PERMISSIONS.read,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam],
      responses: { "200": { description: "Per-device compliance results." } },
    },
    post: {
      tags: ["Intune CIS Baselines"],
      operationId: "upsertTenantIntuneBaselineDevices",
      summary: "Ingest per-device Intune baseline compliance readback results.",
      permission: INTUNE_BASELINES_PERMISSIONS.deploy,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam],
      responses: {
        "200": { description: "Saved per-device compliance results." },
        "400": { description: "Validation failed.", ...errorResponse },
      },
    },
  },
} as const;
