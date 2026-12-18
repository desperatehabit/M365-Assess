// Unified multi-surface compliance framework routes (MASTER_PLAN Phase 4A/4B, EPIC-042):
//
//   GET    /v1/tenants/:tenantId/frameworks                                    hub overview across all frameworks
//   GET    /v1/tenants/:tenantId/frameworks/:frameworkId                       full multi-surface worksheet
//   PUT    /v1/tenants/:tenantId/frameworks/:frameworkId/controls              bulk record/clear control decisions
//   PUT    /v1/tenants/:tenantId/frameworks/:frameworkId/controls/:controlId   record one control decision
//   DELETE /v1/tenants/:tenantId/frameworks/:frameworkId/controls/:controlId   clear one control decision
import type { CisCheckContext } from "@m365-assess/contracts/cis";
import type { TenantEnvironmentProfile } from "@m365-assess/contracts/environment-profile";
import {
  frameworkDecisionNeedsJustification,
  isFrameworkControlDecision,
  type FrameworkControlDecisionRecord,
  type FrameworkEnrolmentRecord,
  type FrameworkHubView,
} from "@m365-assess/contracts/frameworks";
import type { ScopeM365TenantsView } from "@m365-assess/contracts/clients";
import { CIS_MAX_RUNS_READ, type CisRunSource } from "./cis.js";
import type { CisRunFindings } from "../domain/cis-benchmark/merge.js";
import type { LoadedFrameworkCatalog } from "../domain/frameworks/catalog.js";
import {
  buildFleetComplianceView,
  buildFleetCoverageGapView,
  buildFrameworkHubCards,
  buildFrameworkWorksheet,
} from "../domain/frameworks/rollup.js";
import type { PublishedPolicyFinding } from "../domain/policies/rollup-bridge.js";
import type { DeviceAutomatedFinding } from "../domain/fleet-devices/rollup-bridge.js";
import { AppError, ErrorCodes } from "../errors.js";
import { requireScopeAccess, type Caller, type ScopeAccessCheck } from "../rbac/authorize.js";
import { isTenantAllowed } from "../rbac/scope.js";
import type { RequestContext, Route, RouteResponse } from "../server.js";

export const FRAMEWORKS_FLEET_PATH = "/v1/frameworks/fleet";
export const FRAMEWORKS_COVERAGE_GAPS_PATH = "/v1/frameworks/coverage-gaps";
export const FRAMEWORKS_HUB_PATH = "/v1/tenants/:tenantId/frameworks";
export const FRAMEWORK_ENROLMENTS_PATH = "/v1/tenants/:tenantId/frameworks/enrolments";
export const FRAMEWORK_ENROLMENT_ITEM_PATH = "/v1/tenants/:tenantId/frameworks/enrolments/:frameworkId";
export const FRAMEWORK_WORKSHEET_PATH = "/v1/tenants/:tenantId/frameworks/:frameworkId";
export const FRAMEWORK_CONTROLS_BULK_PATH = "/v1/tenants/:tenantId/frameworks/:frameworkId/controls";
export const FRAMEWORK_CONTROL_PATH = "/v1/tenants/:tenantId/frameworks/:frameworkId/controls/:controlId";
export const SCOPE_M365_TENANTS_PATH = "/v1/scopes/:scopeId/m365-tenants";

/**
 * Any compliance read permission may resolve a scope to its M365 tenants: the SSP,
 * Evidence and Policies pages need the picker as much as the framework worksheets.
 */
export const SCOPE_M365_TENANTS_PERMISSIONS = [
  "Compliance.Frameworks.Read",
  "Compliance.Ssp.Read",
  "Compliance.Evidence.Read",
  "Compliance.Policies.Read",
] as const;

export const FRAMEWORKS_PERMISSIONS = {
  read: "Compliance.Frameworks.Read",
  write: "Compliance.Frameworks.ReadWrite",
} as const;

export const FRAMEWORKS_UNAUTHENTICATED = "request.unauthenticated";
export const FRAMEWORK_NOT_FOUND = "frameworks.framework_not_found";
export const FRAMEWORK_CONTROL_NOT_FOUND = "frameworks.control_not_found";

const MAX_JUSTIFICATION = 4_000;
const MAX_EVIDENCE_ITEMS = 50;
const MAX_EVIDENCE_LENGTH = 500;
const MAX_OWNER = 200;
const MAX_BULK_CONTROLS = 500;

export interface FrameworkDecisionsStore {
  listDecisions(tenantId: string, frameworkId?: string): Promise<readonly FrameworkControlDecisionRecord[]>;
  upsertDecision(decision: FrameworkControlDecisionRecord): Promise<FrameworkControlDecisionRecord>;
  deleteDecision(tenantId: string, frameworkId: string, controlId: string, actor: string): Promise<boolean>;
}

export interface FrameworkEnrolmentsStore {
  listEnrolments(tenantId?: string): Promise<readonly FrameworkEnrolmentRecord[]>;
  upsertEnrolment(input: {
    tenantId: string;
    frameworkId: string;
    targetProfile: string | null;
    scopeNote: string;
    actor: string;
    timestamp?: string;
  }): Promise<FrameworkEnrolmentRecord>;
  deleteEnrolment(tenantId: string, frameworkId: string, actor: string): Promise<boolean>;
}

export interface FleetTenantSummary {
  readonly id: string;
  readonly displayName: string | null;
  readonly defaultDomain: string | null;
  readonly excluded?: boolean;
  readonly deletedAt?: string | null;
}

export interface FrameworksRouteOptions {
  /** Client-aware scope guard (T-0998): accepts a Client ID the caller reaches via any of its tenants. */
  readonly canAccessScope?: ScopeAccessCheck;
  readonly store: FrameworkDecisionsStore;
  readonly enrolments?: FrameworkEnrolmentsStore;
  readonly listTenants?: () => Promise<readonly FleetTenantSummary[]>;
  readonly getPolicyFindings?: (tenantId: string) => Promise<readonly PublishedPolicyFinding[]>;
  readonly getDeviceFindings?: (
    tenantId: string,
    frameworkId?: string,
    caller?: Caller,
  ) => Promise<readonly DeviceAutomatedFinding[]>;
  /**
   * Resolves in-scope M365 tenant IDs for a Client (1 Client -> 0..N M365 Tenants) and optional
   * frameworkId, limited to the tenants `caller` may see (T-0998).
   */
  readonly resolveFrameworkTenantIds?: (
    scopeId: string,
    frameworkId?: string,
    caller?: Caller,
  ) => string[] | Promise<string[]>;
  /** The M365 tenants behind a scope that the caller may act on (remediation / re-assess picker). */
  readonly scopeM365Tenants?: (scopeId: string, caller: Caller, frameworkId?: string) => ScopeM365TenantsView;
  readonly runs: CisRunSource;
  readonly getEnvironmentProfile: (tenantId: string) => Promise<TenantEnvironmentProfile>;
  readonly catalogs: () => readonly LoadedFrameworkCatalog[];
  readonly checkContext?: (checkId: string) => CisCheckContext | undefined;
  readonly tenantName?: (tenantId: string) => Promise<string | null>;
  readonly resolveCaller: (ctx: RequestContext) => Caller | undefined;
  readonly authorize?: (caller: Caller, permission: string) => void | Promise<void>;
  readonly now?: () => string;
}

function requireCaller(options: FrameworksRouteOptions, ctx: RequestContext): Caller {
  const caller = options.resolveCaller(ctx);
  if (!caller) throw new AppError(FRAMEWORKS_UNAUTHENTICATED, "authentication required", 401);
  return caller;
}

async function authorize(options: FrameworksRouteOptions, caller: Caller, permission: string): Promise<void> {
  if (options.authorize) {
    await options.authorize(caller, permission);
    return;
  }
  const permissions = caller.permissions ?? [];
  if (!permissions.includes(permission) && !permissions.includes("*")) {
    throw new AppError(ErrorCodes.forbidden, `forbidden: missing ${permission}`, 403);
  }
}

function invalid(field: string, message: string): AppError {
  return new AppError(ErrorCodes.validationFailed, message, 400, [{ field, reason: "invalid" }]);
}

function requireParam(ctx: RequestContext, name: string): string {
  const value = ctx.params[name];
  if (!value) throw invalid(name, `missing route parameter '${name}'`);
  return decodeURIComponent(value);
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

function parseDecisionFields(body: Record<string, unknown>): {
  decision: FrameworkControlDecisionRecord["decision"];
  justification: string;
  evidence: string[];
  owner: string | null;
  reviewDate: string | null;
  inheritedProvider: string | null;
  crmReference: string | null;
  metadata: Record<string, unknown>;
} {
  const rawDecision = body["decision"];
  if (!isFrameworkControlDecision(rawDecision)) {
    throw invalid("decision", "decision must be implemented, inherited, not-implemented, accepted-risk, or not-applicable");
  }

  const rawJustification = body["justification"] ?? "";
  if (typeof rawJustification !== "string" || rawJustification.length > MAX_JUSTIFICATION) {
    throw invalid("justification", `justification must be a string up to ${MAX_JUSTIFICATION} characters`);
  }
  const justification = rawJustification.trim();
  if (frameworkDecisionNeedsJustification(rawDecision) && justification.length === 0) {
    throw invalid("justification", `justification is required when recording '${rawDecision}'`);
  }

  const rawEvidence = body["evidence"] ?? [];
  if (!Array.isArray(rawEvidence) || rawEvidence.length > MAX_EVIDENCE_ITEMS) {
    throw invalid("evidence", `evidence must be an array of up to ${MAX_EVIDENCE_ITEMS} strings`);
  }
  const evidence: string[] = [];
  for (const item of rawEvidence) {
    if (typeof item !== "string" || item.length > MAX_EVIDENCE_LENGTH) {
      throw invalid("evidence", `each evidence item must be a string up to ${MAX_EVIDENCE_LENGTH} characters`);
    }
    const trimmed = item.trim();
    if (trimmed) evidence.push(trimmed);
  }

  const rawOwner = body["owner"] ?? null;
  if (rawOwner !== null && (typeof rawOwner !== "string" || rawOwner.length > MAX_OWNER)) {
    throw invalid("owner", `owner must be null or a string up to ${MAX_OWNER} characters`);
  }
  const owner = rawOwner === null ? null : rawOwner.trim() || null;

  const rawReview = body["reviewDate"] ?? null;
  if (rawReview !== null && (typeof rawReview !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(rawReview))) {
    throw invalid("reviewDate", "reviewDate must be null or YYYY-MM-DD");
  }

  const rawMeta = body["metadata"] ?? {};
  if (typeof rawMeta !== "object" || rawMeta === null || Array.isArray(rawMeta)) {
    throw invalid("metadata", "metadata must be a JSON object");
  }
  const metadata = rawMeta as Record<string, unknown>;

  const rawProvider = body["inheritedProvider"] ?? metadata["inheritedProvider"] ?? null;
  if (rawProvider !== null && (typeof rawProvider !== "string" || rawProvider.length > MAX_OWNER)) {
    throw invalid("inheritedProvider", `inheritedProvider must be null or a string up to ${MAX_OWNER} characters`);
  }
  const inheritedProvider = rawProvider === null ? null : rawProvider.trim() || null;

  const rawCrm = body["crmReference"] ?? metadata["crmReference"] ?? null;
  if (rawCrm !== null && (typeof rawCrm !== "string" || rawCrm.length > MAX_EVIDENCE_LENGTH)) {
    throw invalid("crmReference", `crmReference must be null or a string up to ${MAX_EVIDENCE_LENGTH} characters`);
  }
  const crmReference = rawCrm === null ? null : rawCrm.trim() || null;

  if (rawDecision === "inherited" && !inheritedProvider) {
    throw invalid("inheritedProvider", "inheritedProvider is required when recording an 'inherited' control decision");
  }

  return {
    decision: rawDecision,
    justification,
    evidence,
    owner,
    reviewDate: rawReview,
    inheritedProvider: rawDecision === "inherited" ? inheritedProvider : null,
    crmReference: rawDecision === "inherited" ? crmReference : null,
    metadata,
  };
}

function findingSeverityRank(status: string): number {
  const s = status.trim().toLowerCase();
  if (s === "fail" || s === "failed" || s === "error") return 5;
  if (s === "review" || s === "warning" || s === "warn" || s === "manual") return 4;
  if (s === "pass" || s === "passed") return 3;
  if (s === "notlicensed" || s === "not-licensed") return 2;
  if (s === "notapplicable" || s === "not-applicable") return 1;
  return 0;
}

async function loadTenantRuns(runs: CisRunSource, tenantId: string, caller?: Caller): Promise<CisRunFindings[]> {
  const listed = (await runs.listRuns(tenantId, caller)).slice(0, CIS_MAX_RUNS_READ);
  return Promise.all(
    listed.map(async (run) => ({
      run,
      findings: await runs.listFindings(tenantId, run.id, caller),
    })),
  );
}

/**
 * Loads M365 assessment runs for a scope (either a single tenantId or a first-class
 * Client with 0..N in-scope linked M365 tenants). When multiple tenants are in scope,
 * merges each tenant's newest finding per checkId using strictest-fails semantics
 * (Fail > Review > Pass > NotLicensed > NotApplicable).
 */
async function loadScopedRuns(
  options: FrameworksRouteOptions,
  scopeId: string,
  frameworkId?: string,
  caller?: Caller,
): Promise<CisRunFindings[]> {
  if (!options.resolveFrameworkTenantIds) {
    return loadTenantRuns(options.runs, scopeId, caller);
  }
  const targetIds = await options.resolveFrameworkTenantIds(scopeId, frameworkId, caller);
  if (targetIds.length === 0) return [];
  if (targetIds.length === 1) {
    return loadTenantRuns(options.runs, targetIds[0]!);
  }

  const perTenantRuns = await Promise.all(targetIds.map((tid) => loadTenantRuns(options.runs, tid)));
  const allRuns = perTenantRuns.flat().filter((entry) => entry.findings.length > 0);
  if (allRuns.length === 0) return [];

  // For each tenant, pick its newest finding per base checkId; then merge across tenants with strictest-fails.
  type FindingItem = CisRunFindings["findings"][number];
  const mergedByBase = new Map<string, FindingItem>();
  let latestRunRef = allRuns[0]!.run;

  for (const tenantRuns of perTenantRuns) {
    if (tenantRuns.length === 0) continue;
    const newestRef = tenantRuns[0]!.run;
    if ((newestRef.finishedAt ?? "") > (latestRunRef.finishedAt ?? "")) {
      latestRunRef = newestRef;
    }
    const seenInTenant = new Set<string>();
    for (const entry of tenantRuns) {
      for (const f of entry.findings) {
        const base = f.checkId.replace(/\.\d+$/, "");
        if (seenInTenant.has(base)) continue;
        seenInTenant.add(base);
        const existing = mergedByBase.get(base);
        if (!existing || findingSeverityRank(f.status) > findingSeverityRank(existing.status)) {
          mergedByBase.set(base, f);
        }
      }
    }
  }

  return [{ run: latestRunRef, findings: [...mergedByBase.values()] }];
}

export function createFrameworksRoutes(options: FrameworksRouteOptions): Route[] {
  const now = options.now ?? (() => new Date().toISOString());

  function findCatalog(frameworkId: string): LoadedFrameworkCatalog {
    const match = options.catalogs().find((c) => c.meta.frameworkId === frameworkId);
    if (!match) {
      throw new AppError(FRAMEWORK_NOT_FOUND, `unknown compliance framework '${frameworkId}'`, 404);
    }
    return match;
  }

  async function handleHub(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, FRAMEWORKS_PERMISSIONS.read);
    const tenantId = requireParam(ctx, "tenantId");
    requireScopeAccess(caller, tenantId, options.canAccessScope);

    const [environmentProfile, defaultRunEntries, allDecisions, enrolments, policyFindings, defaultDeviceFindings, tenantName] =
      await Promise.all([
        options.getEnvironmentProfile(tenantId),
        loadScopedRuns(options, tenantId, undefined, caller),
        options.store.listDecisions(tenantId),
        options.enrolments ? options.enrolments.listEnrolments(tenantId) : Promise.resolve([]),
        options.getPolicyFindings ? options.getPolicyFindings(tenantId) : Promise.resolve([]),
        options.getDeviceFindings ? options.getDeviceFindings(tenantId, undefined, caller) : Promise.resolve([]),
        options.tenantName ? options.tenantName(tenantId) : Promise.resolve(null),
      ]);

    const catalogs = options.catalogs();
    let frameworks;
    if (options.resolveFrameworkTenantIds) {
      const defaultTargets = (await options.resolveFrameworkTenantIds(tenantId, undefined, caller)).join(",");
      const perCatalogCards = await Promise.all(
        catalogs.map(async (catalog) => {
          const fwId = catalog.meta.frameworkId;
          const fwTargets = (await options.resolveFrameworkTenantIds!(tenantId, fwId, caller)).join(",");
          const fwRuns =
            fwTargets === defaultTargets ? defaultRunEntries : await loadScopedRuns(options, tenantId, fwId, caller);
          const fwDevices =
            fwTargets === defaultTargets || !options.getDeviceFindings
              ? defaultDeviceFindings
              : await options.getDeviceFindings(tenantId, fwId, caller);
          return buildFrameworkHubCards({
            catalogs: [catalog],
            tenantId,
            tenantName,
            environmentProfile,
            runs: fwRuns,
            allDecisions,
            enrolments,
            policyFindings,
            deviceFindings: fwDevices,
            now: now(),
          })[0]!;
        }),
      );
      frameworks = perCatalogCards;
    } else {
      frameworks = buildFrameworkHubCards({
        catalogs,
        tenantId,
        tenantName,
        environmentProfile,
        runs: defaultRunEntries,
        allDecisions,
        enrolments,
        policyFindings,
        deviceFindings: defaultDeviceFindings,
        now: now(),
      });
    }

    const body: FrameworkHubView = {
      tenantId,
      tenantName,
      environmentProfile,
      latestRun: defaultRunEntries[0]?.run ?? null,
      frameworks,
    };
    return { status: 200, body };
  }

  async function handleWorksheet(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, FRAMEWORKS_PERMISSIONS.read);
    const tenantId = requireParam(ctx, "tenantId");
    const frameworkId = requireParam(ctx, "frameworkId");
    requireScopeAccess(caller, tenantId, options.canAccessScope);

    const catalog = findCatalog(frameworkId);
    const [environmentProfile, runEntries, decisions, policyFindings, deviceFindings, tenantName] = await Promise.all([
      options.getEnvironmentProfile(tenantId),
      loadScopedRuns(options, tenantId, frameworkId, caller),
      options.store.listDecisions(tenantId, frameworkId),
      options.getPolicyFindings ? options.getPolicyFindings(tenantId) : Promise.resolve([]),
      options.getDeviceFindings ? options.getDeviceFindings(tenantId, frameworkId, caller) : Promise.resolve([]),
      options.tenantName ? options.tenantName(tenantId) : Promise.resolve(null),
    ]);

    const view = buildFrameworkWorksheet({
      catalog,
      tenantId,
      tenantName,
      environmentProfile,
      runs: runEntries,
      decisions,
      policyFindings,
      deviceFindings,
      checkContext: options.checkContext,
      now: now(),
    });
    return { status: 200, body: view };
  }

  async function handlePutControl(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, FRAMEWORKS_PERMISSIONS.write);
    const tenantId = requireParam(ctx, "tenantId");
    const frameworkId = requireParam(ctx, "frameworkId");
    const controlId = requireParam(ctx, "controlId");
    requireScopeAccess(caller, tenantId, options.canAccessScope);

    const catalog = findCatalog(frameworkId);
    if (!catalog.controls.some((c) => c.id === controlId)) {
      throw new AppError(FRAMEWORK_CONTROL_NOT_FOUND, `control '${controlId}' not found in '${frameworkId}'`, 404);
    }

    const fields = parseDecisionFields(bodyRecord(ctx));
    const saved = await options.store.upsertDecision({
      tenantId,
      frameworkId,
      controlId,
      ...fields,
      updatedBy: caller.userId ?? "system",
      updatedAt: now(),
    });
    return { status: 200, body: saved };
  }

  async function handleDeleteControl(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, FRAMEWORKS_PERMISSIONS.write);
    const tenantId = requireParam(ctx, "tenantId");
    const frameworkId = requireParam(ctx, "frameworkId");
    const controlId = requireParam(ctx, "controlId");
    requireScopeAccess(caller, tenantId, options.canAccessScope);

    findCatalog(frameworkId);
    const deleted = await options.store.deleteDecision(tenantId, frameworkId, controlId, caller.userId ?? "system");
    if (!deleted) {
      throw new AppError(FRAMEWORK_CONTROL_NOT_FOUND, `no decision recorded for '${controlId}'`, 404);
    }
    return { status: 204, body: undefined };
  }

  async function handleBulkControls(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, FRAMEWORKS_PERMISSIONS.write);
    const tenantId = requireParam(ctx, "tenantId");
    const frameworkId = requireParam(ctx, "frameworkId");
    requireScopeAccess(caller, tenantId, options.canAccessScope);

    const catalog = findCatalog(frameworkId);
    const known = new Set(catalog.controls.map((c) => c.id));
    const body = bodyRecord(ctx);

    const rawIds = body["controlIds"];
    if (!Array.isArray(rawIds) || rawIds.length === 0 || rawIds.length > MAX_BULK_CONTROLS) {
      throw invalid("controlIds", `controlIds must be a non-empty array of up to ${MAX_BULK_CONTROLS} IDs`);
    }
    const controlIds = Array.from(
      new Set(
        rawIds.map((item) => {
          if (typeof item !== "string" || !item.trim()) {
            throw invalid("controlIds", "every controlId must be a non-empty string");
          }
          return item.trim();
        }),
      ),
    );
    for (const id of controlIds) {
      if (!known.has(id)) {
        throw new AppError(FRAMEWORK_CONTROL_NOT_FOUND, `control '${id}' not found in '${frameworkId}'`, 404);
      }
    }

    const actor = caller.userId ?? "system";
    if (body["decision"] === null) {
      let cleared = 0;
      for (const controlId of controlIds) {
        if (await options.store.deleteDecision(tenantId, frameworkId, controlId, actor)) {
          cleared++;
        }
      }
      return { status: 200, body: { cleared, updated: 0, items: [] } };
    }

    const fields = parseDecisionFields(body);
    const timestamp = now();
    const saved: FrameworkControlDecisionRecord[] = [];
    for (const controlId of controlIds) {
      saved.push(
        await options.store.upsertDecision({
          tenantId,
          frameworkId,
          controlId,
          ...fields,
          updatedBy: actor,
          updatedAt: timestamp,
        }),
      );
    }
    return { status: 200, body: { cleared: 0, updated: saved.length, items: saved } };
  }

  async function handleListEnrolments(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, FRAMEWORKS_PERMISSIONS.read);
    const tenantId = requireParam(ctx, "tenantId");
    requireScopeAccess(caller, tenantId, options.canAccessScope);

    const items = options.enrolments ? await options.enrolments.listEnrolments(tenantId) : [];
    return { status: 200, body: { items } };
  }

  async function handlePutEnrolment(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, FRAMEWORKS_PERMISSIONS.write);
    const tenantId = requireParam(ctx, "tenantId");
    const frameworkId = requireParam(ctx, "frameworkId");
    requireScopeAccess(caller, tenantId, options.canAccessScope);

    const catalog = findCatalog(frameworkId);
    const body = bodyRecord(ctx);
    const rawProfile = body["targetProfile"] ?? null;
    if (rawProfile !== null && typeof rawProfile !== "string") {
      throw invalid("targetProfile", "targetProfile must be null or a string");
    }
    const targetProfile = rawProfile === null ? null : rawProfile.trim() || null;
    if (
      targetProfile !== null &&
      catalog.meta.profiles.length > 0 &&
      !catalog.meta.profiles.some((p) => p.id === targetProfile)
    ) {
      throw invalid("targetProfile", `unknown profile '${targetProfile}' for framework '${frameworkId}'`);
    }

    const rawScope = body["scopeNote"] ?? "";
    if (typeof rawScope !== "string" || rawScope.length > MAX_JUSTIFICATION) {
      throw invalid("scopeNote", `scopeNote must be a string up to ${MAX_JUSTIFICATION} characters`);
    }

    if (!options.enrolments) {
      throw new AppError("server.not_implemented", "framework enrolments store not configured", 501);
    }

    const saved = await options.enrolments.upsertEnrolment({
      tenantId,
      frameworkId,
      targetProfile,
      scopeNote: rawScope.trim(),
      actor: caller.userId ?? "system",
      timestamp: now(),
    });
    return { status: 200, body: saved };
  }

  async function handleDeleteEnrolment(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, FRAMEWORKS_PERMISSIONS.write);
    const tenantId = requireParam(ctx, "tenantId");
    const frameworkId = requireParam(ctx, "frameworkId");
    requireScopeAccess(caller, tenantId, options.canAccessScope);

    findCatalog(frameworkId);
    if (!options.enrolments) {
      throw new AppError("server.not_implemented", "framework enrolments store not configured", 501);
    }
    const deleted = await options.enrolments.deleteEnrolment(tenantId, frameworkId, caller.userId ?? "system");
    if (!deleted) {
      throw new AppError(FRAMEWORK_NOT_FOUND, `tenant is not enrolled in '${frameworkId}'`, 404);
    }
    return { status: 204, body: undefined };
  }

  async function handleFleet(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, FRAMEWORKS_PERMISSIONS.read);

    const allTenants = options.listTenants ? await options.listTenants() : [];
    const allowedTenants = allTenants.filter(
      (t) =>
        !t.deletedAt &&
        !t.excluded &&
        (options.canAccessScope ? options.canAccessScope(caller, t.id) : isTenantAllowed(caller.tenantScope, t.id)),
    );

    const allCatalogs = options.catalogs();
    const rawFwFilter = ctx.query?.get("frameworkIds");
    const selectedIds = rawFwFilter
      ? new Set(
          rawFwFilter
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
        )
      : null;
    const catalogs = selectedIds
      ? allCatalogs.filter((c) => selectedIds.has(c.meta.frameworkId))
      : allCatalogs;

    const allEnrolments = options.enrolments ? await options.enrolments.listEnrolments() : [];
    const enrolmentsByTenant = new Map<string, FrameworkEnrolmentRecord[]>();
    for (const e of allEnrolments) {
      const list = enrolmentsByTenant.get(e.tenantId) ?? [];
      list.push(e);
      enrolmentsByTenant.set(e.tenantId, list);
    }

    const tenantInputs = await Promise.all(
      allowedTenants.map(async (t) => {
        const [environmentProfile, runs, decisions, policyFindings, deviceFindings] = await Promise.all([
          options.getEnvironmentProfile(t.id),
          loadScopedRuns(options, t.id, undefined, caller),
          options.store.listDecisions(t.id),
          options.getPolicyFindings ? options.getPolicyFindings(t.id) : Promise.resolve([]),
          options.getDeviceFindings ? options.getDeviceFindings(t.id, undefined, caller) : Promise.resolve([]),
        ]);
        return {
          tenantId: t.id,
          tenantName: t.displayName ?? t.defaultDomain ?? t.id,
          defaultDomain: t.defaultDomain ?? null,
          environmentProfile,
          runs,
          decisions,
          enrolments: enrolmentsByTenant.get(t.id) ?? [],
          policyFindings,
          deviceFindings,
        };
      }),
    );

    const view = buildFleetComplianceView({
      catalogs,
      tenants: tenantInputs,
      now: now(),
    });
    return { status: 200, body: view };
  }

  async function handleCoverageGaps(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, FRAMEWORKS_PERMISSIONS.read);

    const allTenants = options.listTenants ? await options.listTenants() : [];
    const allowedTenants = allTenants.filter(
      (t) =>
        !t.deletedAt &&
        !t.excluded &&
        (options.canAccessScope ? options.canAccessScope(caller, t.id) : isTenantAllowed(caller.tenantScope, t.id)),
    );

    const allCatalogs = options.catalogs();
    const requestedFrameworkId = ctx.query?.get("frameworkId")?.trim() || "cis-controls-v8";
    const catalog =
      allCatalogs.find((c) => c.meta.frameworkId === requestedFrameworkId) ??
      (ctx.query?.get("frameworkId") ? undefined : allCatalogs[0]);
    if (!catalog) {
      throw new AppError(FRAMEWORK_NOT_FOUND, `framework '${requestedFrameworkId}' not found`, 404);
    }

    const allEnrolments = options.enrolments ? await options.enrolments.listEnrolments() : [];
    const enrolmentsByTenant = new Map<string, FrameworkEnrolmentRecord[]>();
    for (const e of allEnrolments) {
      const list = enrolmentsByTenant.get(e.tenantId) ?? [];
      list.push(e);
      enrolmentsByTenant.set(e.tenantId, list);
    }

    const tenantInputs = await Promise.all(
      allowedTenants.map(async (t) => {
        const [environmentProfile, runs, decisions, policyFindings, deviceFindings] = await Promise.all([
          options.getEnvironmentProfile(t.id),
          loadScopedRuns(options, t.id, catalog.meta.frameworkId, caller),
          options.store.listDecisions(t.id, catalog.meta.frameworkId),
          options.getPolicyFindings ? options.getPolicyFindings(t.id) : Promise.resolve([]),
          options.getDeviceFindings
            ? options.getDeviceFindings(t.id, catalog.meta.frameworkId, caller)
            : Promise.resolve([]),
        ]);
        return {
          tenantId: t.id,
          tenantName: t.displayName ?? t.defaultDomain ?? t.id,
          defaultDomain: t.defaultDomain ?? null,
          environmentProfile,
          runs,
          decisions,
          enrolments: enrolmentsByTenant.get(t.id) ?? [],
          policyFindings,
          deviceFindings,
        };
      }),
    );

    const view = buildFleetCoverageGapView({
      catalog,
      allCatalogs,
      tenants: tenantInputs,
      now: now(),
    });
    return { status: 200, body: view };
  }

  async function handleScopeM365Tenants(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    let lastError: unknown;
    let allowed = false;
    for (const permission of SCOPE_M365_TENANTS_PERMISSIONS) {
      try {
        await authorize(options, caller, permission);
        allowed = true;
        break;
      } catch (err) {
        lastError = err;
      }
    }
    if (!allowed) throw lastError;
    const scopeId = requireParam(ctx, "scopeId");
    requireScopeAccess(caller, scopeId, options.canAccessScope);
    const frameworkId = ctx.query?.get("frameworkId")?.trim() || undefined;

    const body: ScopeM365TenantsView = options.scopeM365Tenants
      ? options.scopeM365Tenants(scopeId, caller, frameworkId)
      : {
          scopeId,
          kind: "tenant",
          clientId: null,
          tenants: [
            {
              tenantId: scopeId,
              label: "",
              displayName: null,
              defaultDomain: null,
              role: null,
              isPrimary: true,
              isCuiBoundary: false,
              inComplianceScope: true,
            },
          ],
          defaultTenantId: scopeId,
        };
    return { status: 200, body };
  }

  return [
    { method: "GET", path: SCOPE_M365_TENANTS_PATH, handler: handleScopeM365Tenants },
    { method: "GET", path: FRAMEWORKS_FLEET_PATH, handler: handleFleet },
    { method: "GET", path: FRAMEWORKS_COVERAGE_GAPS_PATH, handler: handleCoverageGaps },
    { method: "GET", path: FRAMEWORKS_HUB_PATH, handler: handleHub },
    { method: "GET", path: FRAMEWORK_ENROLMENTS_PATH, handler: handleListEnrolments },
    { method: "PUT", path: FRAMEWORK_ENROLMENT_ITEM_PATH, handler: handlePutEnrolment },
    { method: "DELETE", path: FRAMEWORK_ENROLMENT_ITEM_PATH, handler: handleDeleteEnrolment },
    { method: "GET", path: FRAMEWORK_WORKSHEET_PATH, handler: handleWorksheet },
    { method: "PUT", path: FRAMEWORK_CONTROLS_BULK_PATH, handler: handleBulkControls },
    { method: "PUT", path: FRAMEWORK_CONTROL_PATH, handler: handlePutControl },
    { method: "DELETE", path: FRAMEWORK_CONTROL_PATH, handler: handleDeleteControl },
  ];
}

const errorResponse = { content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } };
const tenantParam = { name: "tenantId", in: "path", required: true, schema: { type: "string" } };
const frameworkParam = { name: "frameworkId", in: "path", required: true, schema: { type: "string" } };
const controlParam = { name: "controlId", in: "path", required: true, schema: { type: "string" } };

/** OpenAPI fragment; permission registry derives route permissions from it. */
export const FRAMEWORKS_OPENAPI = {
  "/scopes/{scopeId}/m365-tenants": {
    get: {
      tags: ["Compliance Frameworks"],
      operationId: "getScopeM365Tenants",
      summary:
        "M365 tenants behind a compliance scope (Client or tenant ID) that the caller may remediate or re-assess, with the default tenant (CUI enclave, then primary).",
      permission: FRAMEWORKS_PERMISSIONS.read,
      security: [{ bearerAuth: [] }],
      parameters: [
        { name: "scopeId", in: "path", required: true, schema: { type: "string" } },
        {
          name: "frameworkId",
          in: "query",
          required: false,
          schema: { type: "string" },
          description: "Optional framework whose per-client tenant scope picks the default tenant.",
        },
      ],
      responses: {
        "200": { description: "Scope M365 tenants." },
        "403": { description: "Missing permission or scope out of caller scope.", ...errorResponse },
      },
    },
  },
  "/frameworks/fleet": {
    get: {
      tags: ["Compliance Frameworks"],
      operationId: "getFleetComplianceMatrix",
      summary: "Cross-client compliance readiness matrix across caller-scoped tenants and compliance frameworks.",
      permission: FRAMEWORKS_PERMISSIONS.read,
      security: [{ bearerAuth: [] }],
      parameters: [
        {
          name: "frameworkIds",
          in: "query",
          required: false,
          schema: { type: "string" },
          description: "Optional comma-separated framework IDs to include.",
        },
      ],
      responses: {
        "200": { description: "Fleet compliance matrix." },
        "403": { description: "Missing permission.", ...errorResponse },
      },
    },
  },
  "/frameworks/coverage-gaps": {
    get: {
      tags: ["Compliance Frameworks"],
      operationId: "getFleetCoverageGaps",
      summary: "Phase 10 cross-client Manual vs. Automated surface/OS coverage gap dashboard across caller-scoped tenants.",
      permission: FRAMEWORKS_PERMISSIONS.read,
      security: [{ bearerAuth: [] }],
      parameters: [
        {
          name: "frameworkId",
          in: "query",
          required: false,
          schema: { type: "string" },
          description: "Compliance framework ID to evaluate (defaults to cis-controls-v8).",
        },
      ],
      responses: {
        "200": { description: "Cross-client surface, OS, telemetry source, and manual check coverage gap breakdown." },
        "404": { description: "Framework not found.", ...errorResponse },
      },
    },
  },
  "/tenants/{tenantId}/frameworks": {
    get: {
      tags: ["Compliance Frameworks"],
      operationId: "listTenantFrameworks",
      summary: "Multi-surface compliance hub across all 15 shipped frameworks with readiness and surface coverage.",
      permission: FRAMEWORKS_PERMISSIONS.read,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam],
      responses: {
        "200": { description: "Framework hub summary." },
        "403": { description: "Missing permission or tenant out of scope.", ...errorResponse },
      },
    },
  },
  "/tenants/{tenantId}/frameworks/enrolments": {
    get: {
      tags: ["Compliance Frameworks"],
      operationId: "listTenantFrameworkEnrolments",
      summary: "List compliance frameworks the tenant is actively enrolled in.",
      permission: FRAMEWORKS_PERMISSIONS.read,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam],
      responses: {
        "200": { description: "Enrolled frameworks." },
        "403": { description: "Missing permission or tenant out of scope.", ...errorResponse },
      },
    },
  },
  "/tenants/{tenantId}/frameworks/enrolments/{frameworkId}": {
    put: {
      tags: ["Compliance Frameworks"],
      operationId: "putTenantFrameworkEnrolment",
      summary: "Enrol a tenant in a compliance framework or update its target profile and scope note.",
      permission: FRAMEWORKS_PERMISSIONS.write,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam, frameworkParam],
      responses: {
        "200": { description: "Saved enrolment." },
        "400": { description: "Invalid field.", ...errorResponse },
        "404": { description: "Unknown framework.", ...errorResponse },
      },
    },
    delete: {
      tags: ["Compliance Frameworks"],
      operationId: "deleteTenantFrameworkEnrolment",
      summary: "Remove a tenant's active enrolment from a compliance framework.",
      permission: FRAMEWORKS_PERMISSIONS.write,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam, frameworkParam],
      responses: {
        "204": { description: "Unenrolled." },
        "404": { description: "Enrolment not found.", ...errorResponse },
      },
    },
  },
  "/tenants/{tenantId}/frameworks/{frameworkId}": {
    get: {
      tags: ["Compliance Frameworks"],
      operationId: "getTenantFrameworkWorksheet",
      summary: "Full multi-surface compliance worksheet merging automated findings, Environment Profile scoping, vendor playbooks, and recorded decisions.",
      permission: FRAMEWORKS_PERMISSIONS.read,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam, frameworkParam],
      responses: {
        "200": { description: "Framework worksheet view." },
        "404": { description: "Unknown framework.", ...errorResponse },
      },
    },
  },
  "/tenants/{tenantId}/frameworks/{frameworkId}/controls": {
    put: {
      tags: ["Compliance Frameworks"],
      operationId: "putTenantFrameworkDecisionsBulk",
      summary: "Record or clear the same decision across multiple controls in one request.",
      permission: FRAMEWORKS_PERMISSIONS.write,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam, frameworkParam],
      responses: {
        "200": { description: "Updated or cleared decisions." },
        "400": { description: "Invalid field.", ...errorResponse },
        "404": { description: "Unknown framework or control.", ...errorResponse },
      },
    },
  },
  "/tenants/{tenantId}/frameworks/{frameworkId}/controls/{controlId}": {
    put: {
      tags: ["Compliance Frameworks"],
      operationId: "putTenantFrameworkControlDecision",
      summary: "Record an operator decision/attestation for one framework control.",
      permission: FRAMEWORKS_PERMISSIONS.write,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam, frameworkParam, controlParam],
      responses: {
        "200": { description: "Saved control decision." },
        "400": { description: "Invalid field.", ...errorResponse },
        "404": { description: "Unknown framework or control.", ...errorResponse },
      },
    },
    delete: {
      tags: ["Compliance Frameworks"],
      operationId: "deleteTenantFrameworkControlDecision",
      summary: "Clear a recorded control decision so automated/default status applies again.",
      permission: FRAMEWORKS_PERMISSIONS.write,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam, frameworkParam, controlParam],
      responses: {
        "204": { description: "Cleared." },
        "404": { description: "No decision recorded.", ...errorResponse },
      },
    },
  },
} as const;
