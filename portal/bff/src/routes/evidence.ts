// Immutable Evidence Locker routes (MASTER_PLAN Phase 5, EPIC-043):
//
//   GET  /v1/tenants/:tenantId/evidence                      evidence library (filterable)
//   POST /v1/tenants/:tenantId/evidence                      manual artifact upload (content-addressed)
//   POST /v1/tenants/:tenantId/evidence/collect              capture structured snapshots from latest runs
//   GET  /v1/tenants/:tenantId/evidence/policy               freshness interval policies
//   PUT  /v1/tenants/:tenantId/evidence/policy               set per-control / per-framework / tenant interval
//   POST /v1/tenants/:tenantId/evidence/exports              build offline-verifiable auditor ZIP package
//   GET  /v1/tenants/:tenantId/evidence/exports/:exportId    download verified auditor ZIP package
//   GET  /v1/tenants/:tenantId/evidence/:artifactId          metadata or SHA-256-verified download (?download=1)
//
// Deliberately exposes no DELETE endpoint: artifacts are immutable; retention is handled by cleanup policy.
import {
  DEFAULT_EVIDENCE_INTERVAL_DAYS,
  DEFAULT_EVIDENCE_RETENTION_DAYS,
  MAX_EVIDENCE_RETENTION_DAYS,
  MIN_EVIDENCE_RETENTION_DAYS,
  isEvidenceSource,
  type EvidenceArtifactRecord,
  type EvidenceExportRecord,
  type EvidenceLibraryView,
  type EvidenceLinkInput,
  type EvidencePolicyRecord,
  type EvidenceSource,
} from "@m365-assess/contracts/evidence";
import type { CisRunSource } from "./cis.js";
import { captureRunEvidence, type EvidenceCaptureStore } from "../domain/evidence/capture.js";
import { buildAuditorExportPackage } from "../domain/evidence/export.js";
import { enrichArtifactsWithFreshness, summarizeEvidenceLibrary } from "../domain/evidence/freshness.js";
import { EvidenceIntegrityError, type EvidenceBlobStore } from "../domain/evidence/storage.js";
import type { LoadedFrameworkCatalog } from "../domain/frameworks/catalog.js";
import { AppError, ErrorCodes } from "../errors.js";
import { requireScopeAccess, type Caller, type ScopeAccessCheck } from "../rbac/authorize.js";
import type { RequestContext, Route, RouteResponse } from "../server.js";

export const EVIDENCE_LIBRARY_PATH = "/v1/tenants/:tenantId/evidence";
export const EVIDENCE_COLLECT_PATH = "/v1/tenants/:tenantId/evidence/collect";
export const EVIDENCE_POLICY_PATH = "/v1/tenants/:tenantId/evidence/policy";
export const EVIDENCE_EXPORTS_PATH = "/v1/tenants/:tenantId/evidence/exports";
export const EVIDENCE_EXPORT_DOWNLOAD_PATH = "/v1/tenants/:tenantId/evidence/exports/:exportId";
export const EVIDENCE_ARTIFACT_PATH = "/v1/tenants/:tenantId/evidence/:artifactId";

export const EVIDENCE_PERMISSIONS = {
  read: "Compliance.Evidence.Read",
  write: "Compliance.Evidence.ReadWrite",
} as const;

export const EVIDENCE_UNAUTHENTICATED = "request.unauthenticated";
export const EVIDENCE_NOT_FOUND = "evidence.not_found";
export const EVIDENCE_INTEGRITY_FAILED = "evidence.integrity_failed";

const MAX_UPLOAD_BYTES = 15 * 1024 * 1024; // 15 MiB
const MAX_TITLE_LENGTH = 300;
const MAX_DESCRIPTION_LENGTH = 4_000;
const MAX_FILENAME_LENGTH = 240;
const MAX_LINKS_PER_UPLOAD = 100;
const MAX_COLLECT_RUNS = 5;

export interface EvidenceStore extends EvidenceCaptureStore {
  getArtifact(tenantId: string, artifactId: string): Promise<EvidenceArtifactRecord | undefined>;
  listArtifacts(
    tenantId: string,
    filter?: { frameworkId?: string; controlId?: string; source?: string },
  ): Promise<readonly EvidenceArtifactRecord[]>;
  listPolicies(tenantId: string): Promise<readonly EvidencePolicyRecord[]>;
  upsertPolicy(input: {
    tenantId: string;
    frameworkId: string;
    controlId: string;
    intervalDays: number;
    retentionDays?: number;
    actor: string;
    updatedAt?: string;
  }): Promise<EvidencePolicyRecord>;
  createExport(input: {
    id?: string;
    tenantId: string;
    frameworkId: string;
    periodStart: string | null;
    periodEnd: string | null;
    includeSuperseded: boolean;
    artifactCount: number;
    sha256: string;
    sizeBytes: number;
    storageRef: string;
    createdBy: string;
    createdAt?: string;
  }): Promise<EvidenceExportRecord>;
  getExport(tenantId: string, exportId: string): Promise<EvidenceExportRecord | undefined>;
  listExports(tenantId: string): Promise<readonly EvidenceExportRecord[]>;
}

export interface EvidenceRouteOptions {
  /** Client-aware scope guard (T-0998): accepts a Client ID the caller reaches via any of its tenants. */
  readonly canAccessScope?: ScopeAccessCheck;
  readonly store: EvidenceStore;
  readonly blobs: EvidenceBlobStore;
  readonly runs: CisRunSource;
  readonly catalogs: () => readonly LoadedFrameworkCatalog[];
  readonly tenantName?: (tenantId: string) => Promise<string | null>;
  readonly resolveCaller: (ctx: RequestContext) => Caller | undefined;
  readonly authorize?: (caller: Caller, permission: string) => void | Promise<void>;
  readonly now?: () => string;
}

function requireCaller(options: EvidenceRouteOptions, ctx: RequestContext): Caller {
  const caller = options.resolveCaller(ctx);
  if (!caller) throw new AppError(EVIDENCE_UNAUTHENTICATED, "authentication required", 401);
  return caller;
}

async function authorize(options: EvidenceRouteOptions, caller: Caller, permission: string): Promise<void> {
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

function safeDownloadFilename(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 180) || "evidence.bin";
}

export function createEvidenceRoutes(options: EvidenceRouteOptions): Route[] {
  const now = options.now ?? (() => new Date().toISOString());

  async function handleList(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, EVIDENCE_PERMISSIONS.read);
    const tenantId = requireParam(ctx, "tenantId");
    requireScopeAccess(caller, tenantId, options.canAccessScope);

    const frameworkId = ctx.query?.get("frameworkId")?.trim() || undefined;
    const controlId = ctx.query?.get("controlId")?.trim() || undefined;
    const source = ctx.query?.get("source")?.trim() || undefined;
    const freshnessFilter = ctx.query?.get("freshness")?.trim() || undefined;

    const [rawArtifacts, policies, exportsList, tenantName] = await Promise.all([
      options.store.listArtifacts(tenantId, { frameworkId, controlId, source }),
      options.store.listPolicies(tenantId),
      options.store.listExports(tenantId),
      options.tenantName ? options.tenantName(tenantId) : Promise.resolve(null),
    ]);

    const enrichedAll = enrichArtifactsWithFreshness(rawArtifacts, policies, now());
    const artifacts = freshnessFilter
      ? enrichedAll.filter((a) => a.freshness === freshnessFilter)
      : enrichedAll;
    const tenantPolicy = policies.find((p) => p.frameworkId === "*" && p.controlId === "*");

    const body: EvidenceLibraryView = {
      tenantId,
      tenantName,
      defaultIntervalDays: tenantPolicy?.intervalDays ?? DEFAULT_EVIDENCE_INTERVAL_DAYS,
      defaultRetentionDays: tenantPolicy?.retentionDays ?? DEFAULT_EVIDENCE_RETENTION_DAYS,
      summary: summarizeEvidenceLibrary(enrichedAll),
      artifacts,
      policies,
      exports: exportsList,
    };
    return { status: 200, body };
  }

  async function handleUpload(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, EVIDENCE_PERMISSIONS.write);
    const tenantId = requireParam(ctx, "tenantId");
    requireScopeAccess(caller, tenantId, options.canAccessScope);

    const body = bodyRecord(ctx);
    const filename = typeof body["filename"] === "string" ? body["filename"].trim() : "";
    if (!filename || filename.length > MAX_FILENAME_LENGTH) {
      throw invalid("filename", `filename must be 1–${MAX_FILENAME_LENGTH} characters`);
    }

    const title = typeof body["title"] === "string" ? body["title"].trim() : filename;
    if (!title || title.length > MAX_TITLE_LENGTH) {
      throw invalid("title", `title must be 1–${MAX_TITLE_LENGTH} characters`);
    }

    const description = typeof body["description"] === "string" ? body["description"].trim() : "";
    if (description.length > MAX_DESCRIPTION_LENGTH) {
      throw invalid("description", `description must be <= ${MAX_DESCRIPTION_LENGTH} characters`);
    }

    const mediaType =
      typeof body["mediaType"] === "string" && body["mediaType"].trim()
        ? body["mediaType"].trim()
        : "application/octet-stream";

    const rawSource = body["source"] ?? "manual-upload";
    if (!isEvidenceSource(rawSource)) {
      throw invalid("source", "invalid evidence source");
    }

    let bytes: Buffer;
    if (typeof body["contentBase64"] === "string") {
      bytes = Buffer.from(body["contentBase64"], "base64");
    } else if (typeof body["contentText"] === "string") {
      bytes = Buffer.from(body["contentText"], "utf8");
    } else {
      throw invalid("contentBase64", "provide either contentBase64 or contentText");
    }

    if (bytes.length === 0) {
      throw invalid("contentBase64", "evidence artifact content cannot be empty");
    }
    if (bytes.length > MAX_UPLOAD_BYTES) {
      throw invalid("contentBase64", `artifact exceeds maximum size of ${MAX_UPLOAD_BYTES} bytes`);
    }

    const rawLinks = body["links"] ?? [];
    if (!Array.isArray(rawLinks) || rawLinks.length > MAX_LINKS_PER_UPLOAD) {
      throw invalid("links", `links must be an array of up to ${MAX_LINKS_PER_UPLOAD} items`);
    }
    const links: EvidenceLinkInput[] = rawLinks.map((item) => {
      if (typeof item !== "object" || item === null || Array.isArray(item)) {
        throw invalid("links", "each link must be an object with frameworkId and controlId");
      }
      const rec = item as Record<string, unknown>;
      const fw = typeof rec["frameworkId"] === "string" ? rec["frameworkId"].trim() : "";
      const cid = typeof rec["controlId"] === "string" ? rec["controlId"].trim() : "";
      if (!fw || !cid) throw invalid("links", "each link requires frameworkId and controlId");
      return {
        frameworkId: fw,
        controlId: cid,
        checkId: typeof rec["checkId"] === "string" && rec["checkId"].trim() ? rec["checkId"].trim() : null,
        findingId: typeof rec["findingId"] === "string" && rec["findingId"].trim() ? rec["findingId"].trim() : null,
      };
    });

    const stored = await options.blobs.putBlob(tenantId, bytes);
    const created = await options.store.createArtifact({
      tenantId,
      filename,
      title,
      description,
      sha256: stored.sha256,
      mediaType,
      sizeBytes: stored.sizeBytes,
      source: rawSource as EvidenceSource,
      sourceRef: typeof body["sourceRef"] === "string" && body["sourceRef"].trim() ? body["sourceRef"].trim() : null,
      collectedAt: now(),
      collectedBy: caller.userId ?? "system",
      storageRef: stored.storageRef,
      links,
    });

    const policies = await options.store.listPolicies(tenantId);
    const [view] = enrichArtifactsWithFreshness([created], policies, now());
    return { status: 201, body: view };
  }

  async function handleGetArtifact(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, EVIDENCE_PERMISSIONS.read);
    const tenantId = requireParam(ctx, "tenantId");
    const artifactId = requireParam(ctx, "artifactId");
    requireScopeAccess(caller, tenantId, options.canAccessScope);

    const artifact = await options.store.getArtifact(tenantId, artifactId);
    if (!artifact) {
      throw new AppError(EVIDENCE_NOT_FOUND, `evidence artifact '${artifactId}' not found`, 404);
    }

    const download = ctx.query?.get("download") === "1" || ctx.query?.get("download") === "true";
    if (download) {
      try {
        const bytes = await options.blobs.readVerifiedBlob(artifact.storageRef, artifact.sha256);
        return {
          status: 200,
          raw: bytes,
          contentType: artifact.mediaType,
          headers: {
            "Content-Disposition": `attachment; filename="${safeDownloadFilename(artifact.filename)}"`,
            "X-Evidence-Sha256": artifact.sha256,
          },
        };
      } catch (err) {
        if (err instanceof EvidenceIntegrityError) {
          throw new AppError(EVIDENCE_INTEGRITY_FAILED, err.message, 500);
        }
        throw err;
      }
    }

    const policies = await options.store.listPolicies(tenantId);
    const [view] = enrichArtifactsWithFreshness([artifact], policies, now());
    return { status: 200, body: view };
  }

  async function handleCollectNow(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, EVIDENCE_PERMISSIONS.write);
    const tenantId = requireParam(ctx, "tenantId");
    requireScopeAccess(caller, tenantId, options.canAccessScope);

    const runs = (await options.runs.listRuns(tenantId, caller)).slice(0, MAX_COLLECT_RUNS);
    const catalogs = options.catalogs();
    let createdCount = 0;
    let deduplicatedCount = 0;
    let linkedControlsCount = 0;

    for (const run of runs) {
      const findings = await options.runs.listFindings(tenantId, run.id, caller);
      if (findings.length === 0) continue;
      const summary = await captureRunEvidence({
        tenantId,
        runId: run.id,
        finishedAt: run.finishedAt ?? now(),
        findings,
        catalogs,
        store: options.store,
        blobs: options.blobs,
        collectedBy: caller.userId ?? "system",
        source: "scheduled-collect",
      });
      createdCount += summary.createdCount;
      deduplicatedCount += summary.deduplicatedCount;
      linkedControlsCount = Math.max(linkedControlsCount, summary.linkedControlsCount);
    }

    return {
      status: 200,
      body: {
        runsProcessed: runs.length,
        createdCount,
        deduplicatedCount,
        linkedControlsCount,
      },
    };
  }

  async function handleGetPolicy(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, EVIDENCE_PERMISSIONS.read);
    const tenantId = requireParam(ctx, "tenantId");
    requireScopeAccess(caller, tenantId, options.canAccessScope);

    const policies = await options.store.listPolicies(tenantId);
    const tenantPolicy = policies.find((p) => p.frameworkId === "*" && p.controlId === "*");
    return {
      status: 200,
      body: {
        defaultIntervalDays: DEFAULT_EVIDENCE_INTERVAL_DAYS,
        defaultRetentionDays: tenantPolicy?.retentionDays ?? DEFAULT_EVIDENCE_RETENTION_DAYS,
        items: policies,
      },
    };
  }

  async function handlePutPolicy(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, EVIDENCE_PERMISSIONS.write);
    const tenantId = requireParam(ctx, "tenantId");
    requireScopeAccess(caller, tenantId, options.canAccessScope);

    const body = bodyRecord(ctx);
    const frameworkId = typeof body["frameworkId"] === "string" && body["frameworkId"].trim() ? body["frameworkId"].trim() : "*";
    const controlId = typeof body["controlId"] === "string" && body["controlId"].trim() ? body["controlId"].trim() : "*";
    const intervalDays = body["intervalDays"];
    if (
      typeof intervalDays !== "number" ||
      !Number.isInteger(intervalDays) ||
      intervalDays < 1 ||
      intervalDays > 3650
    ) {
      throw invalid("intervalDays", "intervalDays must be an integer between 1 and 3650");
    }

    let retentionDays: number | undefined;
    if (body["retentionDays"] !== undefined) {
      const rawRet = body["retentionDays"];
      if (
        typeof rawRet !== "number" ||
        !Number.isInteger(rawRet) ||
        rawRet < MIN_EVIDENCE_RETENTION_DAYS ||
        rawRet > MAX_EVIDENCE_RETENTION_DAYS
      ) {
        throw invalid(
          "retentionDays",
          `retentionDays must be an integer between ${MIN_EVIDENCE_RETENTION_DAYS} (1 year) and ${MAX_EVIDENCE_RETENTION_DAYS} (10 years)`,
        );
      }
      retentionDays = rawRet;
    }

    const saved = await options.store.upsertPolicy({
      tenantId,
      frameworkId,
      controlId,
      intervalDays,
      ...(retentionDays !== undefined ? { retentionDays } : {}),
      actor: caller.userId ?? "system",
      updatedAt: now(),
    });
    return { status: 200, body: saved };
  }

  async function handleCreateExport(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, EVIDENCE_PERMISSIONS.write);
    const tenantId = requireParam(ctx, "tenantId");
    requireScopeAccess(caller, tenantId, options.canAccessScope);

    const body = bodyRecord(ctx);
    const frameworkId = typeof body["frameworkId"] === "string" ? body["frameworkId"].trim() : "";
    if (!frameworkId) throw invalid("frameworkId", "frameworkId is required");

    const catalog = options.catalogs().find((c) => c.meta.frameworkId === frameworkId);
    if (!catalog) {
      throw new AppError(EVIDENCE_NOT_FOUND, `unknown compliance framework '${frameworkId}'`, 404);
    }

    const periodStart =
      typeof body["periodStart"] === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body["periodStart"].trim())
        ? body["periodStart"].trim()
        : null;
    const periodEnd =
      typeof body["periodEnd"] === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body["periodEnd"].trim())
        ? body["periodEnd"].trim()
        : null;
    const includeSuperseded = Boolean(body["includeSuperseded"]);

    const [rawArtifacts, policies, tenantName] = await Promise.all([
      options.store.listArtifacts(tenantId, { frameworkId }),
      options.store.listPolicies(tenantId),
      options.tenantName ? options.tenantName(tenantId) : Promise.resolve(null),
    ]);
    const enriched = enrichArtifactsWithFreshness(rawArtifacts, policies, now());

    let built;
    try {
      built = await buildAuditorExportPackage({
        tenantId,
        tenantName,
        frameworkId,
        frameworkLabel: catalog.meta.label,
        periodStart,
        periodEnd,
        includeSuperseded,
        artifacts: enriched,
        blobs: options.blobs,
        createdBy: caller.userId ?? "system",
        createdAt: now(),
      });
    } catch (err) {
      if (err instanceof EvidenceIntegrityError) {
        throw new AppError(EVIDENCE_INTEGRITY_FAILED, err.message, 500);
      }
      throw err;
    }

    const persisted = await options.store.createExport(built.record);
    return { status: 201, body: persisted };
  }

  async function handleDownloadExport(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, EVIDENCE_PERMISSIONS.read);
    const tenantId = requireParam(ctx, "tenantId");
    const exportId = requireParam(ctx, "exportId");
    requireScopeAccess(caller, tenantId, options.canAccessScope);

    const record = await options.store.getExport(tenantId, exportId);
    if (!record) {
      throw new AppError(EVIDENCE_NOT_FOUND, `evidence export '${exportId}' not found`, 404);
    }

    try {
      const zipBytes = await options.blobs.readVerifiedExport(record.storageRef, record.sha256);
      return {
        status: 200,
        raw: zipBytes,
        contentType: "application/zip",
        headers: {
          "Content-Disposition": `attachment; filename="evidence-${safeDownloadFilename(record.frameworkId)}-${record.id.slice(0, 8)}.zip"`,
          "X-Evidence-Sha256": record.sha256,
        },
      };
    } catch (err) {
      if (err instanceof EvidenceIntegrityError) {
        throw new AppError(EVIDENCE_INTEGRITY_FAILED, err.message, 500);
      }
      throw err;
    }
  }

  return [
    { method: "GET", path: EVIDENCE_LIBRARY_PATH, handler: handleList },
    { method: "POST", path: EVIDENCE_LIBRARY_PATH, handler: handleUpload },
    { method: "POST", path: EVIDENCE_COLLECT_PATH, handler: handleCollectNow },
    { method: "GET", path: EVIDENCE_POLICY_PATH, handler: handleGetPolicy },
    { method: "PUT", path: EVIDENCE_POLICY_PATH, handler: handlePutPolicy },
    { method: "POST", path: EVIDENCE_EXPORTS_PATH, handler: handleCreateExport },
    { method: "GET", path: EVIDENCE_EXPORT_DOWNLOAD_PATH, handler: handleDownloadExport },
    { method: "GET", path: EVIDENCE_ARTIFACT_PATH, handler: handleGetArtifact },
  ];
}

const errorResponse = { content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } };
const tenantParam = { name: "tenantId", in: "path", required: true, schema: { type: "string" } };
const artifactParam = { name: "artifactId", in: "path", required: true, schema: { type: "string" } };
const exportParam = { name: "exportId", in: "path", required: true, schema: { type: "string" } };

/** OpenAPI fragment (paths omit /v1); permission registry derives route permissions from it. */
export const EVIDENCE_OPENAPI = {
  "/tenants/{tenantId}/evidence": {
    get: {
      tags: ["Evidence Locker"],
      operationId: "listTenantEvidence",
      summary: "List immutable evidence artifacts, freshness status, policies, and auditor exports for a tenant.",
      permission: EVIDENCE_PERMISSIONS.read,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam],
      responses: {
        "200": { description: "Evidence library view." },
        "403": { description: "Missing permission or tenant out of scope.", ...errorResponse },
      },
    },
    post: {
      tags: ["Evidence Locker"],
      operationId: "uploadTenantEvidence",
      summary: "Upload an immutable, SHA-256-hashed evidence artifact linked to one or more compliance controls.",
      permission: EVIDENCE_PERMISSIONS.write,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam],
      responses: {
        "201": { description: "Stored evidence artifact." },
        "400": { description: "Invalid field or oversized file.", ...errorResponse },
      },
    },
  },
  "/tenants/{tenantId}/evidence/collect": {
    post: {
      tags: ["Evidence Locker"],
      operationId: "collectTenantEvidenceNow",
      summary: "Capture immutable configuration evidence snapshots from the tenant's recent assessment runs.",
      permission: EVIDENCE_PERMISSIONS.write,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam],
      responses: {
        "200": { description: "Collection summary." },
      },
    },
  },
  "/tenants/{tenantId}/evidence/policy": {
    get: {
      tags: ["Evidence Locker"],
      operationId: "getTenantEvidencePolicies",
      summary: "Get evidence freshness interval policies for a tenant.",
      permission: EVIDENCE_PERMISSIONS.read,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam],
      responses: {
        "200": { description: "Evidence freshness policies." },
      },
    },
    put: {
      tags: ["Evidence Locker"],
      operationId: "putTenantEvidencePolicy",
      summary: "Set a tenant-wide, framework-wide, or per-control evidence freshness interval in days.",
      permission: EVIDENCE_PERMISSIONS.write,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam],
      responses: {
        "200": { description: "Saved freshness policy." },
        "400": { description: "Invalid interval.", ...errorResponse },
      },
    },
  },
  "/tenants/{tenantId}/evidence/exports": {
    post: {
      tags: ["Evidence Locker"],
      operationId: "createTenantEvidenceExport",
      summary: "Build an offline-verifiable Auditor Evidence Package ZIP with manifest.json, index.csv, and hashed artifacts.",
      permission: EVIDENCE_PERMISSIONS.write,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam],
      responses: {
        "201": { description: "Created auditor export record." },
        "400": { description: "Invalid export request.", ...errorResponse },
      },
    },
  },
  "/tenants/{tenantId}/evidence/exports/{exportId}": {
    get: {
      tags: ["Evidence Locker"],
      operationId: "downloadTenantEvidenceExport",
      summary: "Download a SHA-256-verified Auditor Evidence Package ZIP.",
      permission: EVIDENCE_PERMISSIONS.read,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam, exportParam],
      responses: {
        "200": { description: "ZIP package bytes." },
        "404": { description: "Export not found.", ...errorResponse },
      },
    },
  },
  "/tenants/{tenantId}/evidence/{artifactId}": {
    get: {
      tags: ["Evidence Locker"],
      operationId: "getTenantEvidenceArtifact",
      summary: "Get metadata for one evidence artifact, or download SHA-256-verified bytes with ?download=1.",
      permission: EVIDENCE_PERMISSIONS.read,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam, artifactParam],
      responses: {
        "200": { description: "Artifact metadata or verified file bytes." },
        "404": { description: "Artifact not found.", ...errorResponse },
      },
    },
  },
} as const;
