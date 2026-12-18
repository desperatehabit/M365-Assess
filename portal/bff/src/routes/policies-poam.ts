// Policy Documentation & POA&M routes (MASTER_PLAN Phase 9, EPIC-046):
//
//   GET  /v1/policy-templates                              20-document template library
//   GET  /v1/tenants/:tenantId/policies                    tenant policy register + summary
//   POST /v1/tenants/:tenantId/policies                    create draft (custom or from template)
//   POST /v1/tenants/:tenantId/policies/generate-set       generate full starter set in one pass
//   GET  /v1/tenants/:tenantId/policies/:docId             policy detail + version history
//   PUT  /v1/tenants/:tenantId/policies/:docId             edit draft / owner / review date / mappings
//   POST /v1/tenants/:tenantId/policies/:docId/publish     approve & publish immutable SHA-256 version
//   GET  /v1/tenants/:tenantId/policies/:docId/export      export as docx, html, or md
//   GET  /v1/tenants/:tenantId/poam                        POA&M register + closure proposals
//   POST /v1/tenants/:tenantId/poam                        create POA&M item
//   POST /v1/tenants/:tenantId/poam/propose                propose POA&M items from failing controls
//   GET  /v1/tenants/:tenantId/poam/export                 export POA&M as docx, html, or csv
//   PUT  /v1/tenants/:tenantId/poam/:itemId                update item, milestones, state, or close
import type { TenantEnvironmentProfile } from "@m365-assess/contracts/environment-profile";
import type { EvidenceLinkInput } from "@m365-assess/contracts/evidence";
import {
  isPoamSeverity,
  isPoamState,
  isPolicyState,
  type PoamItemRecord,
  type PoamLibraryView,
  type PoamSeverity,
  type PoamState,
  type PoliciesLibraryView,
  type PolicyControlLink,
  type PolicyDocumentDetailView,
  type PolicyDocumentRecord,
  type PolicyState,
  type PolicyTemplateDetail,
  type PolicyVersionRecord,
} from "@m365-assess/contracts/policies";
import type { CisRunSource } from "./cis.js";
import type { EvidenceStore } from "./evidence.js";
import type { FrameworkDecisionsStore } from "./frameworks.js";
import { sha256Hex, type EvidenceBlobStore } from "../domain/evidence/storage.js";
import type { LoadedFrameworkCatalog } from "../domain/frameworks/catalog.js";
import { buildFrameworkWorksheet } from "../domain/frameworks/rollup.js";
import {
  buildDefaultPolicyVariables,
  buildPoamDocBlocks,
  buildPolicyDocBlocks,
  renderPoamCsv,
  substitutePolicyVariables,
} from "../domain/policies/render.js";
import {
  enrichPoamViews,
  enrichPolicyViews,
  proposePoamFromWorksheet,
  publishedPolicyFindings,
} from "../domain/policies/rollup-bridge.js";
import { stripTemplateBody } from "../domain/policies/templates.js";
import { renderBlocksDocx } from "../domain/ssp/document-docx.js";
import { renderBlocksHtml } from "../domain/ssp/document-html.js";
import { AppError, ErrorCodes } from "../errors.js";
import { requireScopeAccess, type Caller, type ScopeAccessCheck } from "../rbac/authorize.js";
import type { RequestContext, Route, RouteResponse } from "../server.js";

export const POLICY_TEMPLATES_PATH = "/v1/policy-templates";
export const POLICIES_LIST_PATH = "/v1/tenants/:tenantId/policies";
export const POLICIES_GENERATE_SET_PATH = "/v1/tenants/:tenantId/policies/generate-set";
export const POLICY_ITEM_PATH = "/v1/tenants/:tenantId/policies/:docId";
export const POLICY_PUBLISH_PATH = "/v1/tenants/:tenantId/policies/:docId/publish";
export const POLICY_EXPORT_PATH = "/v1/tenants/:tenantId/policies/:docId/export";

export const POAM_LIST_PATH = "/v1/tenants/:tenantId/poam";
export const POAM_PROPOSE_PATH = "/v1/tenants/:tenantId/poam/propose";
export const POAM_EXPORT_PATH = "/v1/tenants/:tenantId/poam/export";
export const POAM_ITEM_PATH = "/v1/tenants/:tenantId/poam/:itemId";

export const POLICIES_PERMISSIONS = {
  read: "Compliance.Policies.Read",
  write: "Compliance.Policies.ReadWrite",
} as const;

export const POLICIES_UNAUTHENTICATED = "request.unauthenticated";
export const POLICY_NOT_FOUND = "policies.not_found";
export const POAM_NOT_FOUND = "poam.not_found";

export interface PoliciesPoamStore {
  listPolicies(tenantId: string): Promise<readonly PolicyDocumentRecord[]>;
  getPolicy(tenantId: string, docId: string): Promise<PolicyDocumentRecord | undefined>;
  listVersions(documentId: string): Promise<readonly PolicyVersionRecord[]>;
  countVersionsByDoc(tenantId: string): Promise<ReadonlyMap<string, number>>;
  createPolicy(input: {
    tenantId: string;
    templateId: string | null;
    title: string;
    category: string;
    owner: string | null;
    body: string;
    nextReviewDate: string | null;
    checkIds: readonly string[];
    controls: readonly PolicyControlLink[];
    actor: string;
    timestamp?: string;
  }): Promise<PolicyDocumentRecord>;
  updatePolicy(input: {
    tenantId: string;
    docId: string;
    title?: string;
    category?: string;
    state?: PolicyState;
    owner?: string | null;
    body?: string;
    nextReviewDate?: string | null;
    checkIds?: readonly string[];
    controls?: readonly PolicyControlLink[];
    actor: string;
    timestamp?: string;
  }): Promise<PolicyDocumentRecord | undefined>;
  publishPolicy(input: {
    tenantId: string;
    docId: string;
    approvedBy: string;
    approvedAt: string;
    nextReviewDate: string;
    sha256: string;
    evidenceArtifactId: string | null;
    approvalEvidenceArtifactId?: string | null;
    approvalNotes?: string | null;
    approvedRecordedBy?: string | null;
    actor: string;
    timestamp?: string;
  }): Promise<{ document: PolicyDocumentRecord; version: PolicyVersionRecord } | undefined>;
  listPoamItems(tenantId: string): Promise<readonly PoamItemRecord[]>;
  getPoamItem(tenantId: string, itemId: string): Promise<PoamItemRecord | undefined>;
  createPoamItem(input: {
    tenantId: string;
    frameworkId: string;
    controlId: string;
    controlTitle: string;
    weakness: string;
    remediationPlan: string;
    severity: PoamSeverity;
    owner: string | null;
    dueDate: string | null;
    remediationPlanId?: string | null;
    milestones?: ReadonlyArray<{ description: string; dueDate?: string | null }>;
    actor: string;
    timestamp?: string;
  }): Promise<PoamItemRecord>;
  updatePoamItem(input: {
    tenantId: string;
    itemId: string;
    weakness?: string;
    remediationPlan?: string;
    severity?: PoamSeverity;
    state?: PoamState;
    owner?: string | null;
    dueDate?: string | null;
    remediationPlanId?: string | null;
    evidenceArtifactId?: string | null;
    milestones?: ReadonlyArray<{ id?: string; description: string; dueDate?: string | null; doneAt?: string | null }>;
    actor: string;
    timestamp?: string;
  }): Promise<PoamItemRecord | undefined>;
}

export interface PoliciesPoamRouteOptions {
  /** Client-aware scope guard (T-0998): accepts a Client ID the caller reaches via any of its tenants. */
  readonly canAccessScope?: ScopeAccessCheck;
  readonly store: PoliciesPoamStore;
  readonly templates: () => readonly PolicyTemplateDetail[];
  readonly catalogs: () => readonly LoadedFrameworkCatalog[];
  readonly getEnvironmentProfile: (tenantId: string) => Promise<TenantEnvironmentProfile>;
  readonly getTenantInfo?: (tenantId: string) => Promise<{ displayName: string | null; defaultDomain: string | null }>;
  readonly runs: CisRunSource;
  readonly decisions: FrameworkDecisionsStore;
  readonly evidenceStore?: EvidenceStore;
  readonly evidenceBlobs?: EvidenceBlobStore;
  readonly resolveCaller: (ctx: RequestContext) => Caller | undefined;
  readonly authorize?: (caller: Caller, permission: string) => void | Promise<void>;
  readonly now?: () => string;
}

function requireCaller(options: PoliciesPoamRouteOptions, ctx: RequestContext): Caller {
  const caller = options.resolveCaller(ctx);
  if (!caller) throw new AppError(POLICIES_UNAUTHENTICATED, "authentication required", 401);
  return caller;
}

async function authorize(options: PoliciesPoamRouteOptions, caller: Caller, permission: string): Promise<void> {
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

function addDaysIsoDate(baseIsoDate: string, days: number): string {
  const ms = Date.parse(baseIsoDate);
  const safe = Number.isFinite(ms) ? ms : Date.now();
  return new Date(safe + days * 86_400_000).toISOString().slice(0, 10);
}

function safeSlug(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80) || "document";
}

function controlsFromTemplate(template: PolicyTemplateDetail): PolicyControlLink[] {
  const links: PolicyControlLink[] = [];
  for (const [frameworkId, controlIds] of Object.entries(template.frameworks)) {
    for (const controlId of controlIds) {
      links.push({ frameworkId, controlId });
    }
  }
  return links;
}

export function createPoliciesPoamRoutes(options: PoliciesPoamRouteOptions): Route[] {
  const now = options.now ?? (() => new Date().toISOString());

  async function resolveTenantInfo(tenantId: string): Promise<{ displayName: string | null; defaultDomain: string | null }> {
    if (options.getTenantInfo) return options.getTenantInfo(tenantId);
    return { displayName: null, defaultDomain: null };
  }

  async function computePassingControlKeys(
    tenantId: string,
    frameworkIds: readonly string[],
    caller?: Caller,
  ): Promise<Set<string>> {
    const passing = new Set<string>();
    if (frameworkIds.length === 0) return passing;

    const [profile, listedRuns, allDecisions, allPolicies, tenantInfo] = await Promise.all([
      options.getEnvironmentProfile(tenantId),
      options.runs.listRuns(tenantId, caller),
      options.decisions.listDecisions(tenantId),
      options.store.listPolicies(tenantId),
      resolveTenantInfo(tenantId),
    ]);
    const recentRuns = await Promise.all(
      listedRuns.slice(0, 10).map(async (run) => ({
        run,
        findings: await options.runs.listFindings(tenantId, run.id, caller),
      })),
    );
    const policyFindings = publishedPolicyFindings(allPolicies, now());
    const catalogs = options.catalogs();

    for (const fwId of new Set(frameworkIds)) {
      const cat = catalogs.find((c) => c.meta.frameworkId === fwId);
      if (!cat) continue;
      const ws = buildFrameworkWorksheet({
        catalog: cat,
        tenantId,
        tenantName: tenantInfo.displayName,
        environmentProfile: profile,
        runs: recentRuns,
        decisions: allDecisions.filter((d) => d.frameworkId === fwId),
        policyFindings,
        now: now(),
      });
      for (const item of ws.items) {
        if (item.effectiveStatus === "in-place" || item.effectiveStatus === "inherited") {
          passing.add(`${fwId}::${item.id}`);
        }
      }
    }
    return passing;
  }

  async function handleListTemplates(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, POLICIES_PERMISSIONS.read);
    const items = options.templates().map(stripTemplateBody);
    return { status: 200, body: { items } };
  }

  async function handleListPolicies(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, POLICIES_PERMISSIONS.read);
    const tenantId = requireParam(ctx, "tenantId");
    requireScopeAccess(caller, tenantId, options.canAccessScope);

    const [docs, versionCounts, tenantInfo] = await Promise.all([
      options.store.listPolicies(tenantId),
      options.store.countVersionsByDoc(tenantId),
      resolveTenantInfo(tenantId),
    ]);
    const { views, summary } = enrichPolicyViews(docs, versionCounts, now());
    const body: PoliciesLibraryView = {
      tenantId,
      tenantName: tenantInfo.displayName,
      summary,
      documents: views,
    };
    return { status: 200, body };
  }

  async function handleCreatePolicy(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, POLICIES_PERMISSIONS.write);
    const tenantId = requireParam(ctx, "tenantId");
    requireScopeAccess(caller, tenantId, options.canAccessScope);

    const body = bodyRecord(ctx);
    const templateId = typeof body["templateId"] === "string" && body["templateId"].trim() ? body["templateId"].trim() : null;
    const securityOfficer = typeof body["securityOfficer"] === "string" && body["securityOfficer"].trim() ? body["securityOfficer"].trim() : null;
    const owner = typeof body["owner"] === "string" && body["owner"].trim() ? body["owner"].trim() : securityOfficer;

    const [profile, tenantInfo] = await Promise.all([
      options.getEnvironmentProfile(tenantId),
      resolveTenantInfo(tenantId),
    ]);

    let title = typeof body["title"] === "string" ? body["title"].trim() : "";
    let category = typeof body["category"] === "string" && body["category"].trim() ? body["category"].trim() : "Governance";
    let markdown = typeof body["body"] === "string" ? body["body"] : "";
    let checkIds: string[] = Array.isArray(body["checkIds"])
      ? body["checkIds"].filter((x): x is string => typeof x === "string" && x.trim() !== "")
      : [];
    let controls: PolicyControlLink[] = [];
    let reviewDays = 365;

    if (templateId) {
      const tpl = options.templates().find((t) => t.id === templateId);
      if (!tpl) throw new AppError(POLICY_NOT_FOUND, `unknown policy template '${templateId}'`, 404);
      const vars = buildDefaultPolicyVariables({
        tenantName: tenantInfo.displayName,
        tenantDomain: tenantInfo.defaultDomain,
        environmentProfile: profile,
        securityOfficer,
        effectiveDate: now().slice(0, 10),
        reviewCadenceDays: tpl.reviewCadenceDays,
      });
      if (!title) title = tpl.title;
      category = tpl.category;
      if (!markdown) markdown = substitutePolicyVariables(tpl.body, vars);
      if (checkIds.length === 0) checkIds = [...tpl.checkIds];
      controls = controlsFromTemplate(tpl);
      reviewDays = tpl.reviewCadenceDays;
    }

    if (Array.isArray(body["controls"])) {
      controls = (body["controls"] as unknown[])
        .filter((c): c is Record<string, unknown> => typeof c === "object" && c !== null)
        .map((c) => ({ frameworkId: String(c["frameworkId"] ?? "").trim(), controlId: String(c["controlId"] ?? "").trim() }))
        .filter((c) => c.frameworkId && c.controlId);
    }

    if (!title) throw invalid("title", "title is required");

    const nextReviewDate =
      typeof body["nextReviewDate"] === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body["nextReviewDate"])
        ? body["nextReviewDate"]
        : addDaysIsoDate(now().slice(0, 10), reviewDays);

    const created = await options.store.createPolicy({
      tenantId,
      templateId,
      title,
      category,
      owner,
      body: markdown,
      nextReviewDate,
      checkIds,
      controls,
      actor: caller.userId ?? "system",
      timestamp: now(),
    });
    return { status: 201, body: created };
  }

  async function handleGenerateSet(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, POLICIES_PERMISSIONS.write);
    const tenantId = requireParam(ctx, "tenantId");
    requireScopeAccess(caller, tenantId, options.canAccessScope);

    const body = ctx.body ? bodyRecord(ctx) : {};
    const securityOfficer =
      typeof body["securityOfficer"] === "string" && body["securityOfficer"].trim()
        ? body["securityOfficer"].trim()
        : null;
    const requestedIds = Array.isArray(body["templateIds"])
      ? new Set(body["templateIds"].filter((x): x is string => typeof x === "string"))
      : null;

    const [existingDocs, profile, tenantInfo] = await Promise.all([
      options.store.listPolicies(tenantId),
      options.getEnvironmentProfile(tenantId),
      resolveTenantInfo(tenantId),
    ]);
    const existingTemplateIds = new Set(existingDocs.map((d) => d.templateId).filter(Boolean));
    const templates = options.templates().filter((t) => !requestedIds || requestedIds.has(t.id));

    const created: PolicyDocumentRecord[] = [];
    let skipped = 0;
    const today = now().slice(0, 10);

    for (const tpl of templates) {
      if (existingTemplateIds.has(tpl.id)) {
        skipped++;
        continue;
      }
      const vars = buildDefaultPolicyVariables({
        tenantName: tenantInfo.displayName,
        tenantDomain: tenantInfo.defaultDomain,
        environmentProfile: profile,
        securityOfficer,
        effectiveDate: today,
        reviewCadenceDays: tpl.reviewCadenceDays,
      });
      created.push(
        await options.store.createPolicy({
          tenantId,
          templateId: tpl.id,
          title: tpl.title,
          category: tpl.category,
          owner: securityOfficer,
          body: substitutePolicyVariables(tpl.body, vars),
          nextReviewDate: addDaysIsoDate(today, tpl.reviewCadenceDays),
          checkIds: tpl.checkIds,
          controls: controlsFromTemplate(tpl),
          actor: caller.userId ?? "system",
          timestamp: now(),
        }),
      );
    }

    return {
      status: 201,
      body: { createdCount: created.length, skippedCount: skipped, items: created },
    };
  }

  async function handleGetPolicy(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, POLICIES_PERMISSIONS.read);
    const tenantId = requireParam(ctx, "tenantId");
    const docId = requireParam(ctx, "docId");
    requireScopeAccess(caller, tenantId, options.canAccessScope);

    const doc = await options.store.getPolicy(tenantId, docId);
    if (!doc) throw new AppError(POLICY_NOT_FOUND, `policy '${docId}' not found`, 404);
    const versions = await options.store.listVersions(docId);
    const { views } = enrichPolicyViews([doc], new Map([[docId, versions.length]]), now());
    const detail: PolicyDocumentDetailView = { ...views[0]!, versions };
    return { status: 200, body: detail };
  }

  async function handleUpdatePolicy(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, POLICIES_PERMISSIONS.write);
    const tenantId = requireParam(ctx, "tenantId");
    const docId = requireParam(ctx, "docId");
    requireScopeAccess(caller, tenantId, options.canAccessScope);

    const body = bodyRecord(ctx);
    let state: PolicyState | undefined;
    if (body["state"] !== undefined) {
      if (!isPolicyState(body["state"])) throw invalid("state", "invalid policy state");
      if (body["state"] === "published") {
        throw invalid("state", "use POST /publish with approvedBy and approvedAt to publish a policy");
      }
      state = body["state"];
    }

    const updated = await options.store.updatePolicy({
      tenantId,
      docId,
      title: typeof body["title"] === "string" ? body["title"].trim() : undefined,
      category: typeof body["category"] === "string" ? body["category"].trim() : undefined,
      state,
      owner: body["owner"] === undefined ? undefined : body["owner"] === null ? null : String(body["owner"]).trim() || null,
      body: typeof body["body"] === "string" ? body["body"] : undefined,
      nextReviewDate:
        body["nextReviewDate"] === undefined
          ? undefined
          : body["nextReviewDate"] === null
            ? null
            : String(body["nextReviewDate"]).trim() || null,
      controls: Array.isArray(body["controls"])
        ? (body["controls"] as unknown[])
            .filter((c): c is Record<string, unknown> => typeof c === "object" && c !== null)
            .map((c) => ({
              frameworkId: String(c["frameworkId"] ?? "").trim(),
              controlId: String(c["controlId"] ?? "").trim(),
            }))
            .filter((c) => c.frameworkId && c.controlId)
        : undefined,
      actor: caller.userId ?? "system",
      timestamp: now(),
    });
    if (!updated) throw new AppError(POLICY_NOT_FOUND, `policy '${docId}' not found`, 404);
    return { status: 200, body: updated };
  }

  async function handlePublishPolicy(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, POLICIES_PERMISSIONS.write);
    const tenantId = requireParam(ctx, "tenantId");
    const docId = requireParam(ctx, "docId");
    requireScopeAccess(caller, tenantId, options.canAccessScope);

    const existing = await options.store.getPolicy(tenantId, docId);
    if (!existing) throw new AppError(POLICY_NOT_FOUND, `policy '${docId}' not found`, 404);

    const body = bodyRecord(ctx);
    const approvedBy = typeof body["approvedBy"] === "string" ? body["approvedBy"].trim() : "";
    if (!approvedBy) throw invalid("approvedBy", "approvedBy (named approver) is required to publish a policy");

    const approvedAt =
      typeof body["approvedAt"] === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body["approvedAt"].trim())
        ? body["approvedAt"].trim()
        : now().slice(0, 10);

    const nextReviewDate =
      typeof body["nextReviewDate"] === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body["nextReviewDate"].trim())
        ? body["nextReviewDate"].trim()
        : addDaysIsoDate(approvedAt, 365);

    const approvalNotes =
      typeof body["approvalNotes"] === "string" && body["approvalNotes"].trim()
        ? body["approvalNotes"].trim().slice(0, 2000)
        : null;

    let approvalEvidenceArtifactId =
      typeof body["approvalEvidenceArtifactId"] === "string" && body["approvalEvidenceArtifactId"].trim()
        ? body["approvalEvidenceArtifactId"].trim().slice(0, 200)
        : null;

    // Optional inline signed-approval PDF/email attachment uploaded by the operator during publish.
    const rawApprovalFile = body["approvalEvidenceFile"];
    if (
      rawApprovalFile &&
      typeof rawApprovalFile === "object" &&
      !Array.isArray(rawApprovalFile) &&
      options.evidenceStore &&
      options.evidenceBlobs
    ) {
      const fileObj = rawApprovalFile as Record<string, unknown>;
      const filename = typeof fileObj["filename"] === "string" ? fileObj["filename"].trim() : "";
      const mediaType =
        typeof fileObj["mediaType"] === "string" && fileObj["mediaType"].trim()
          ? fileObj["mediaType"].trim()
          : "application/pdf";
      const contentBase64 = typeof fileObj["contentBase64"] === "string" ? fileObj["contentBase64"].trim() : "";
      if (filename && contentBase64) {
        const approvalBytes = Buffer.from(contentBase64, "base64");
        if (approvalBytes.byteLength === 0 || approvalBytes.byteLength > 10 * 1024 * 1024) {
          throw invalid("approvalEvidenceFile", "signed approval attachment must be between 1 byte and 10 MB");
        }
        const storedApproval = await options.evidenceBlobs.putBlob(tenantId, approvalBytes);
        const approvalLinks: EvidenceLinkInput[] = existing.controls.map((c) => ({
          frameworkId: c.frameworkId,
          controlId: c.controlId,
          checkId: existing.checkIds[0] ?? null,
          findingId: docId,
        }));
        const approvalArtifact = await options.evidenceStore.createArtifact({
          tenantId,
          filename: filename.replace(/[/\\]/g, "_").slice(0, 180),
          title: `${existing.title} — Client Approval (${approvedBy}, ${approvedAt})`,
          description:
            approvalNotes ??
            `Operator-recorded client approval for ${existing.title} v${existing.currentVersion + 1} by ${approvedBy} on ${approvedAt}.`,
          sha256: storedApproval.sha256,
          mediaType,
          sizeBytes: storedApproval.sizeBytes,
          source: "policy",
          sourceRef: docId,
          collectedAt: now(),
          collectedBy: caller.userId ?? "system",
          storageRef: storedApproval.storageRef,
          links: approvalLinks,
        });
        approvalEvidenceArtifactId = approvalArtifact.id;
      }
    }

    const bytes = Buffer.from(existing.body, "utf8");
    const sha256 = sha256Hex(bytes);

    // Archive immutable published version into the Evidence Locker when configured.
    let evidenceArtifactId: string | null = null;
    if (options.evidenceStore && options.evidenceBlobs) {
      const stored = await options.evidenceBlobs.putBlob(tenantId, bytes);
      const links: EvidenceLinkInput[] = existing.controls.map((c) => ({
        frameworkId: c.frameworkId,
        controlId: c.controlId,
        checkId: existing.checkIds[0] ?? null,
        findingId: docId,
      }));
      const artifact = await options.evidenceStore.createArtifact({
        tenantId,
        filename: `${safeSlug(existing.title)}-v${existing.currentVersion + 1}.md`,
        title: `${existing.title} (v${existing.currentVersion + 1} Published)`,
        description: `Approved by ${approvedBy} on ${approvedAt}${approvalNotes ? ` (${approvalNotes})` : ""}; next review ${nextReviewDate}.`,
        sha256: stored.sha256,
        mediaType: "text/markdown",
        sizeBytes: stored.sizeBytes,
        source: "policy",
        sourceRef: docId,
        collectedAt: now(),
        collectedBy: caller.userId ?? "system",
        storageRef: stored.storageRef,
        links,
      });
      evidenceArtifactId = artifact.id;
    }

    const result = await options.store.publishPolicy({
      tenantId,
      docId,
      approvedBy,
      approvedAt,
      nextReviewDate,
      sha256,
      evidenceArtifactId,
      approvalEvidenceArtifactId,
      approvalNotes,
      approvedRecordedBy: caller.userId ?? "system",
      actor: caller.userId ?? "system",
      timestamp: now(),
    });
    if (!result) throw new AppError(POLICY_NOT_FOUND, `policy '${docId}' not found`, 404);
    return { status: 200, body: result };
  }

  async function handleExportPolicy(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, POLICIES_PERMISSIONS.read);
    const tenantId = requireParam(ctx, "tenantId");
    const docId = requireParam(ctx, "docId");
    requireScopeAccess(caller, tenantId, options.canAccessScope);

    const doc = await options.store.getPolicy(tenantId, docId);
    if (!doc) throw new AppError(POLICY_NOT_FOUND, `policy '${docId}' not found`, 404);
    const tenantInfo = await resolveTenantInfo(tenantId);
    const format = (ctx.query?.get("format") ?? "docx").toLowerCase();
    const slug = safeSlug(doc.title);

    if (format === "md") {
      return {
        status: 200,
        raw: doc.body,
        contentType: "text/markdown; charset=utf-8",
        headers: {
          "Content-Disposition": `attachment; filename="${slug}.md"`,
        },
      };
    }

    const blocks = buildPolicyDocBlocks(doc, tenantInfo.displayName);
    if (format === "html") {
      return {
        status: 200,
        raw: renderBlocksHtml(blocks, doc.title),
        contentType: "text/html; charset=utf-8",
        headers: {
          "Content-Disposition": `attachment; filename="${slug}.html"`,
        },
      };
    }
    if (format === "docx") {
      return {
        status: 200,
        raw: renderBlocksDocx(blocks, { title: doc.title, created: now() }),
        contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        headers: {
          "Content-Disposition": `attachment; filename="${slug}.docx"`,
        },
      };
    }
    throw invalid("format", "format must be docx, html, or md");
  }

  // --- POA&M ---

  async function buildPoamView(tenantId: string, caller?: Caller): Promise<PoamLibraryView> {
    const [items, tenantInfo] = await Promise.all([
      options.store.listPoamItems(tenantId),
      resolveTenantInfo(tenantId),
    ]);
    const activeFrameworks = items.filter((i) => i.state !== "closed").map((i) => i.frameworkId);
    const passingKeys = await computePassingControlKeys(tenantId, activeFrameworks, caller);
    const { views, summary } = enrichPoamViews(items, passingKeys, now());
    return {
      tenantId,
      tenantName: tenantInfo.displayName,
      summary,
      items: views,
    };
  }

  async function handleListPoam(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, POLICIES_PERMISSIONS.read);
    const tenantId = requireParam(ctx, "tenantId");
    requireScopeAccess(caller, tenantId, options.canAccessScope);
    return { status: 200, body: await buildPoamView(tenantId, caller) };
  }

  async function handleCreatePoam(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, POLICIES_PERMISSIONS.write);
    const tenantId = requireParam(ctx, "tenantId");
    requireScopeAccess(caller, tenantId, options.canAccessScope);

    const body = bodyRecord(ctx);
    const frameworkId = typeof body["frameworkId"] === "string" ? body["frameworkId"].trim() : "";
    const controlId = typeof body["controlId"] === "string" ? body["controlId"].trim() : "";
    const weakness = typeof body["weakness"] === "string" ? body["weakness"].trim() : "";
    if (!frameworkId) throw invalid("frameworkId", "frameworkId is required");
    if (!controlId) throw invalid("controlId", "controlId is required");
    if (!weakness) throw invalid("weakness", "weakness description is required");

    const rawSev = body["severity"] ?? "medium";
    if (!isPoamSeverity(rawSev)) throw invalid("severity", "severity must be critical, high, medium, or low");

    const milestones = Array.isArray(body["milestones"])
      ? (body["milestones"] as unknown[])
          .filter((m): m is Record<string, unknown> => typeof m === "object" && m !== null)
          .map((m) => ({
            description: String(m["description"] ?? "").trim(),
            dueDate: typeof m["dueDate"] === "string" && m["dueDate"].trim() ? m["dueDate"].trim() : null,
          }))
          .filter((m) => m.description)
      : [];

    const created = await options.store.createPoamItem({
      tenantId,
      frameworkId,
      controlId,
      controlTitle: typeof body["controlTitle"] === "string" ? body["controlTitle"].trim() : controlId,
      weakness,
      remediationPlan: typeof body["remediationPlan"] === "string" ? body["remediationPlan"].trim() : "",
      severity: rawSev,
      owner: typeof body["owner"] === "string" && body["owner"].trim() ? body["owner"].trim() : null,
      dueDate: typeof body["dueDate"] === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body["dueDate"]) ? body["dueDate"] : null,
      remediationPlanId: typeof body["remediationPlanId"] === "string" ? body["remediationPlanId"].trim() || null : null,
      milestones,
      actor: caller.userId ?? "system",
      timestamp: now(),
    });
    return { status: 201, body: created };
  }

  async function handleProposePoam(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, POLICIES_PERMISSIONS.write);
    const tenantId = requireParam(ctx, "tenantId");
    requireScopeAccess(caller, tenantId, options.canAccessScope);

    const body = bodyRecord(ctx);
    const frameworkId = typeof body["frameworkId"] === "string" ? body["frameworkId"].trim() : "cis-controls-v8";
    const catalog = options.catalogs().find((c) => c.meta.frameworkId === frameworkId);
    if (!catalog) throw new AppError(POAM_NOT_FOUND, `unknown framework '${frameworkId}'`, 404);

    const defaultDueDate =
      typeof body["dueDate"] === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body["dueDate"])
        ? body["dueDate"]
        : addDaysIsoDate(now().slice(0, 10), 60);
    const defaultOwner = typeof body["owner"] === "string" && body["owner"].trim() ? body["owner"].trim() : null;

    const [profile, listedRuns, decisions, existingPoam, policies, tenantInfo] = await Promise.all([
      options.getEnvironmentProfile(tenantId),
      options.runs.listRuns(tenantId, caller),
      options.decisions.listDecisions(tenantId, frameworkId),
      options.store.listPoamItems(tenantId),
      options.store.listPolicies(tenantId),
      resolveTenantInfo(tenantId),
    ]);
    const recentRuns = await Promise.all(
      listedRuns.slice(0, 10).map(async (run) => ({
        run,
        findings: await options.runs.listFindings(tenantId, run.id, caller),
      })),
    );
    const ws = buildFrameworkWorksheet({
      catalog,
      tenantId,
      tenantName: tenantInfo.displayName,
      environmentProfile: profile,
      runs: recentRuns,
      decisions,
      policyFindings: publishedPolicyFindings(policies, now()),
      now: now(),
    });

    const candidates = proposePoamFromWorksheet(ws, existingPoam);
    const created: PoamItemRecord[] = [];
    for (const c of candidates) {
      created.push(
        await options.store.createPoamItem({
          tenantId,
          frameworkId: c.frameworkId,
          controlId: c.controlId,
          controlTitle: c.controlTitle,
          weakness: c.weakness,
          remediationPlan: c.remediationPlan,
          severity: c.severity,
          owner: defaultOwner,
          dueDate: defaultDueDate,
          actor: caller.userId ?? "system",
          timestamp: now(),
        }),
      );
    }
    return { status: 201, body: { createdCount: created.length, items: created } };
  }

  async function handleUpdatePoam(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, POLICIES_PERMISSIONS.write);
    const tenantId = requireParam(ctx, "tenantId");
    const itemId = requireParam(ctx, "itemId");
    requireScopeAccess(caller, tenantId, options.canAccessScope);

    const body = bodyRecord(ctx);
    let state: PoamState | undefined;
    if (body["state"] !== undefined) {
      if (!isPoamState(body["state"])) throw invalid("state", "invalid POA&M state");
      state = body["state"];
    }
    let severity: PoamSeverity | undefined;
    if (body["severity"] !== undefined) {
      if (!isPoamSeverity(body["severity"])) throw invalid("severity", "invalid POA&M severity");
      severity = body["severity"];
    }

    const milestones = Array.isArray(body["milestones"])
      ? (body["milestones"] as unknown[])
          .filter((m): m is Record<string, unknown> => typeof m === "object" && m !== null)
          .map((m) => ({
            id: typeof m["id"] === "string" && m["id"].trim() ? m["id"].trim() : undefined,
            description: String(m["description"] ?? "").trim(),
            dueDate: typeof m["dueDate"] === "string" && m["dueDate"].trim() ? m["dueDate"].trim() : null,
            doneAt: typeof m["doneAt"] === "string" && m["doneAt"].trim() ? m["doneAt"].trim() : null,
          }))
          .filter((m) => m.description)
      : undefined;

    const updated = await options.store.updatePoamItem({
      tenantId,
      itemId,
      weakness: typeof body["weakness"] === "string" ? body["weakness"].trim() : undefined,
      remediationPlan: typeof body["remediationPlan"] === "string" ? body["remediationPlan"].trim() : undefined,
      severity,
      state,
      owner: body["owner"] === undefined ? undefined : body["owner"] === null ? null : String(body["owner"]).trim() || null,
      dueDate: body["dueDate"] === undefined ? undefined : body["dueDate"] === null ? null : String(body["dueDate"]).trim() || null,
      remediationPlanId:
        body["remediationPlanId"] === undefined
          ? undefined
          : body["remediationPlanId"] === null
            ? null
            : String(body["remediationPlanId"]).trim() || null,
      evidenceArtifactId:
        body["evidenceArtifactId"] === undefined
          ? undefined
          : body["evidenceArtifactId"] === null
            ? null
            : String(body["evidenceArtifactId"]).trim() || null,
      milestones,
      actor: caller.userId ?? "system",
      timestamp: now(),
    });
    if (!updated) throw new AppError(POAM_NOT_FOUND, `POA&M item '${itemId}' not found`, 404);
    return { status: 200, body: updated };
  }

  async function handleExportPoam(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, POLICIES_PERMISSIONS.read);
    const tenantId = requireParam(ctx, "tenantId");
    requireScopeAccess(caller, tenantId, options.canAccessScope);

    const view = await buildPoamView(tenantId, caller);
    const format = (ctx.query?.get("format") ?? "docx").toLowerCase();
    const slug = safeSlug(`${view.tenantName ?? tenantId}-poam`);

    if (format === "csv") {
      return {
        status: 200,
        raw: renderPoamCsv(view),
        contentType: "text/csv; charset=utf-8",
        headers: {
          "Content-Disposition": `attachment; filename="${slug}.csv"`,
        },
      };
    }

    const blocks = buildPoamDocBlocks(view);
    if (format === "html") {
      return {
        status: 200,
        raw: renderBlocksHtml(blocks, "Plan of Action and Milestones (POA&M)"),
        contentType: "text/html; charset=utf-8",
        headers: {
          "Content-Disposition": `attachment; filename="${slug}.html"`,
        },
      };
    }
    if (format === "docx") {
      return {
        status: 200,
        raw: renderBlocksDocx(blocks, { title: "Plan of Action and Milestones (POA&M)", created: now() }),
        contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        headers: {
          "Content-Disposition": `attachment; filename="${slug}.docx"`,
        },
      };
    }
    throw invalid("format", "format must be docx, html, or csv");
  }

  return [
    { method: "GET", path: POLICY_TEMPLATES_PATH, handler: handleListTemplates },
    { method: "GET", path: POLICIES_LIST_PATH, handler: handleListPolicies },
    { method: "POST", path: POLICIES_LIST_PATH, handler: handleCreatePolicy },
    { method: "POST", path: POLICIES_GENERATE_SET_PATH, handler: handleGenerateSet },
    { method: "GET", path: POLICY_EXPORT_PATH, handler: handleExportPolicy },
    { method: "POST", path: POLICY_PUBLISH_PATH, handler: handlePublishPolicy },
    { method: "GET", path: POLICY_ITEM_PATH, handler: handleGetPolicy },
    { method: "PUT", path: POLICY_ITEM_PATH, handler: handleUpdatePolicy },
    { method: "GET", path: POAM_LIST_PATH, handler: handleListPoam },
    { method: "POST", path: POAM_LIST_PATH, handler: handleCreatePoam },
    { method: "POST", path: POAM_PROPOSE_PATH, handler: handleProposePoam },
    { method: "GET", path: POAM_EXPORT_PATH, handler: handleExportPoam },
    { method: "PUT", path: POAM_ITEM_PATH, handler: handleUpdatePoam },
  ];
}

const errorResponse = { content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } };
const tenantParam = { name: "tenantId", in: "path", required: true, schema: { type: "string" } };
const docParam = { name: "docId", in: "path", required: true, schema: { type: "string" } };
const itemParam = { name: "itemId", in: "path", required: true, schema: { type: "string" } };

/** OpenAPI fragment (paths omit /v1); permission registry derives route permissions from it. */
export const POLICIES_POAM_OPENAPI = {
  "/policy-templates": {
    get: {
      tags: ["Policies & POA&M"],
      operationId: "listPolicyTemplates",
      summary: "List the 20 original MSP policy templates with variable & framework mappings.",
      permission: POLICIES_PERMISSIONS.read,
      security: [{ bearerAuth: [] }],
      responses: { "200": { description: "Policy template catalog." } },
    },
  },
  "/tenants/{tenantId}/policies": {
    get: {
      tags: ["Policies & POA&M"],
      operationId: "listTenantPolicies",
      summary: "List a tenant's security policy documents with review freshness and coverage stats.",
      permission: POLICIES_PERMISSIONS.read,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam],
      responses: { "200": { description: "Tenant policy register." } },
    },
    post: {
      tags: ["Policies & POA&M"],
      operationId: "createTenantPolicy",
      summary: "Create a tenant policy draft from a template (with variable substitution) or custom Markdown.",
      permission: POLICIES_PERMISSIONS.write,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam],
      responses: { "201": { description: "Created draft policy." }, "400": { description: "Invalid field.", ...errorResponse } },
    },
  },
  "/tenants/{tenantId}/policies/generate-set": {
    post: {
      tags: ["Policies & POA&M"],
      operationId: "generateTenantPolicySet",
      summary: "Generate a tenant's full starter policy set from templates with client variables filled.",
      permission: POLICIES_PERMISSIONS.write,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam],
      responses: { "201": { description: "Generated policy drafts." } },
    },
  },
  "/tenants/{tenantId}/policies/{docId}": {
    get: {
      tags: ["Policies & POA&M"],
      operationId: "getTenantPolicy",
      summary: "Get one tenant policy document with its immutable published version history.",
      permission: POLICIES_PERMISSIONS.read,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam, docParam],
      responses: { "200": { description: "Policy detail." }, "404": { description: "Not found.", ...errorResponse } },
    },
    put: {
      tags: ["Policies & POA&M"],
      operationId: "updateTenantPolicy",
      summary: "Edit a policy draft's body, owner, review date, state, or framework control mappings.",
      permission: POLICIES_PERMISSIONS.write,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam, docParam],
      responses: { "200": { description: "Updated policy." }, "404": { description: "Not found.", ...errorResponse } },
    },
  },
  "/tenants/{tenantId}/policies/{docId}/publish": {
    post: {
      tags: ["Policies & POA&M"],
      operationId: "publishTenantPolicy",
      summary: "Approve and publish an immutable SHA-256-hashed policy version, archiving to Evidence Locker and feeding EPIC-042.",
      permission: POLICIES_PERMISSIONS.write,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam, docParam],
      responses: { "200": { description: "Published policy and version." }, "400": { description: "Missing approver.", ...errorResponse } },
    },
  },
  "/tenants/{tenantId}/policies/{docId}/export": {
    get: {
      tags: ["Policies & POA&M"],
      operationId: "exportTenantPolicy",
      summary: "Export a policy document as Word (.docx), HTML, or Markdown.",
      permission: POLICIES_PERMISSIONS.read,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam, docParam],
      responses: { "200": { description: "Exported document." } },
    },
  },
  "/tenants/{tenantId}/poam": {
    get: {
      tags: ["Policies & POA&M"],
      operationId: "listTenantPoam",
      summary: "List a tenant's POA&M items, milestones, overdue counts, and automated closure suggestions.",
      permission: POLICIES_PERMISSIONS.read,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam],
      responses: { "200": { description: "POA&M register." } },
    },
    post: {
      tags: ["Policies & POA&M"],
      operationId: "createTenantPoamItem",
      summary: "Create a POA&M item for a control weakness.",
      permission: POLICIES_PERMISSIONS.write,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam],
      responses: { "201": { description: "Created POA&M item." } },
    },
  },
  "/tenants/{tenantId}/poam/propose": {
    post: {
      tags: ["Policies & POA&M"],
      operationId: "proposeTenantPoamItems",
      summary: "Automatically open POA&M items for failing/partial controls in a compliance framework.",
      permission: POLICIES_PERMISSIONS.write,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam],
      responses: { "201": { description: "Proposed POA&M items created." } },
    },
  },
  "/tenants/{tenantId}/poam/export": {
    get: {
      tags: ["Policies & POA&M"],
      operationId: "exportTenantPoam",
      summary: "Export the tenant's POA&M register as Word (.docx), HTML, or CSV.",
      permission: POLICIES_PERMISSIONS.read,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam],
      responses: { "200": { description: "Exported POA&M document." } },
    },
  },
  "/tenants/{tenantId}/poam/{itemId}": {
    put: {
      tags: ["Policies & POA&M"],
      operationId: "updateTenantPoamItem",
      summary: "Update a POA&M item's status, owner, due date, milestones, or close with evidence.",
      permission: POLICIES_PERMISSIONS.write,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam, itemParam],
      responses: { "200": { description: "Updated POA&M item." }, "404": { description: "Not found.", ...errorResponse } },
    },
  },
} as const;
