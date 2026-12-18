// CMMC Level 2 System Security Plan routes: the customer questionnaire and the
// generated SSP document.
//
//   GET    /v1/tenants/:tenantId/ssp                         questionnaire view
//   PUT    /v1/tenants/:tenantId/ssp/profile                 save the system profile
//   PUT    /v1/tenants/:tenantId/ssp/practices               bulk update or clear practice answers
//   PUT    /v1/tenants/:tenantId/ssp/practices/:practiceId   save one practice answer
//   DELETE /v1/tenants/:tenantId/ssp/practices/:practiceId   clear one practice answer
//   GET    /v1/tenants/:tenantId/ssp/document?format=docx|html   the SSP document
//
// Reads require Compliance.Ssp.Read and writes Compliance.Ssp.ReadWrite, both
// intersected with the caller's tenant scope. The view merges the tenant's
// latest assessment findings with the recorded answers (domain/ssp/merge.ts);
// automated evidence is read live and never stored with the answers.
import type { CisCheckContext, CisRunRef } from "@m365-assess/contracts/cis";
import {
  getSspObjective,
  getSspPractice,
  isSspImplementationStatus,
  isSspObjectiveStatus,
  isSspResponsibility,
  type SspDocumentView,
  type SspObjectiveResponse,
  type SspPracticeResponse,
  type SspSystemProfile,
} from "@m365-assess/contracts/ssp";
import { renderSspDocx } from "../domain/ssp/document-docx.js";
import { renderSspHtml } from "../domain/ssp/document-html.js";
import { baseCheckId, buildSspView, type SspFindingInput, type SspRunFindings } from "../domain/ssp/merge.js";
import { AppError, ErrorCodes } from "../errors.js";
import { requireScopeAccess, type Caller, type ScopeAccessCheck } from "../rbac/authorize.js";
import type { RequestContext, Route, RouteResponse } from "../server.js";

export const SSP_PATH = "/v1/tenants/:tenantId/ssp";
export const SSP_PROFILE_PATH = "/v1/tenants/:tenantId/ssp/profile";
export const SSP_PRACTICES_BULK_PATH = "/v1/tenants/:tenantId/ssp/practices";
export const SSP_PRACTICE_PATH = "/v1/tenants/:tenantId/ssp/practices/:practiceId";
export const SSP_OBJECTIVES_BULK_PATH = "/v1/tenants/:tenantId/ssp/objectives";
export const SSP_OBJECTIVE_PATH = "/v1/tenants/:tenantId/ssp/objectives/:objectiveId";
export const SSP_DOCUMENT_PATH = "/v1/tenants/:tenantId/ssp/document";

export const SSP_MAX_RUNS_READ = 20;
const MAX_BULK_PRACTICES = 200;
const MAX_BULK_OBJECTIVES = 320;

/**
 * Catalog framework ID the SSP rolls up (src/M365-Assess/controls/frameworks/cmmc.json).
 * Client Hub per-framework tenant scopes are saved under the same ID (T-0998).
 */
export const SSP_FRAMEWORK_ID = "cmmc";

export const SSP_PERMISSIONS = {
  read: "Compliance.Ssp.Read",
  write: "Compliance.Ssp.ReadWrite",
} as const;

export const SSP_UNAUTHENTICATED = "request.unauthenticated";
export const SSP_PRACTICE_NOT_FOUND = "ssp.practice_not_found";
export const SSP_OBJECTIVE_NOT_FOUND = "ssp.objective_not_found";

const MAX_TEXT = 20_000;
const MAX_EVIDENCE_ITEMS = 50;
const MAX_EVIDENCE_LENGTH = 1_000;
const PROFILE_FIELDS = [
  "organizationName",
  "systemName",
  "systemOwner",
  "securityContact",
  "description",
  "boundary",
  "environment",
  "interconnections",
  "cuiCategories",
] as const;

export interface SspStore {
  getProfile(tenantId: string): Promise<SspSystemProfile | undefined>;
  upsertProfile(profile: SspSystemProfile): Promise<SspSystemProfile>;
  listPracticeResponses(tenantId: string): Promise<readonly SspPracticeResponse[]>;
  upsertPracticeResponse(response: SspPracticeResponse): Promise<SspPracticeResponse>;
  deletePracticeResponse(tenantId: string, practiceId: string, actor: string): Promise<boolean>;
  listObjectiveResponses?(tenantId: string, practiceId?: string): Promise<readonly SspObjectiveResponse[]>;
  upsertObjectiveResponse?(response: SspObjectiveResponse): Promise<SspObjectiveResponse>;
  deleteObjectiveResponse?(tenantId: string, objectiveId: string, actor: string): Promise<boolean>;
}

export interface SspFindingsSource {
  latestRunId(tenantId: string, caller?: Caller): Promise<string | null>;
  listFindings(tenantId: string, runId: string, caller?: Caller): Promise<readonly SspFindingInput[]>;
}

export interface SspRunSource {
  /** Finished runs that hold results, newest first; `caller` limits a Client to the tenants they may see. */
  listRuns(tenantId: string, caller?: Caller): Promise<readonly CisRunRef[]>;
  listFindings(tenantId: string, runId: string, caller?: Caller): Promise<readonly SspFindingInput[]>;
}

export interface SspRouteOptions {
  /** Client-aware scope guard (T-0998): accepts a Client ID the caller reaches via any of its tenants. */
  readonly canAccessScope?: ScopeAccessCheck;
  readonly store: SspStore;
  readonly findings: SspFindingsSource;
  /** Optional multi-run source so partial section re-assessments do not blank other practices. */
  readonly runs?: SspRunSource;
  readonly practiceChecks: () => ReadonlyMap<string, readonly string[]>;
  readonly checkContext?: (checkId: string) => CisCheckContext | undefined;
  readonly tenantName?: (tenantId: string) => Promise<string | null>;
  readonly resolveCaller: (ctx: RequestContext) => Caller | undefined;
  readonly authorize?: (caller: Caller, permission: string) => void | Promise<void>;
  readonly now?: () => string;
}

function requireCaller(options: SspRouteOptions, ctx: RequestContext): Caller {
  const caller = options.resolveCaller(ctx);
  if (!caller) throw new AppError(SSP_UNAUTHENTICATED, "authentication required", 401);
  return caller;
}

async function authorize(options: SspRouteOptions, caller: Caller, permission: string): Promise<void> {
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
  return value;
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

function optionalText(record: Record<string, unknown>, field: string): string {
  const value = record[field];
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") throw invalid(field, `${field} must be a string`);
  if (value.length > MAX_TEXT) throw invalid(field, `${field} must be at most ${MAX_TEXT} characters`);
  return value;
}

function nullableText(record: Record<string, unknown>, field: string, max = 500): string | null {
  const value = record[field];
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") throw invalid(field, `${field} must be a string or null`);
  if (value.length > max) throw invalid(field, `${field} must be at most ${max} characters`);
  return value;
}

function parseEvidence(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw invalid("evidence", "evidence must be an array of strings");
  if (value.length > MAX_EVIDENCE_ITEMS) throw invalid("evidence", `evidence holds at most ${MAX_EVIDENCE_ITEMS} items`);
  return value.map((item, index) => {
    if (typeof item !== "string" || item.trim() === "") throw invalid(`evidence[${index}]`, "each evidence item must be a non-empty string");
    if (item.length > MAX_EVIDENCE_LENGTH) throw invalid(`evidence[${index}]`, `evidence items are at most ${MAX_EVIDENCE_LENGTH} characters`);
    return item.trim();
  });
}

function parsePlannedCompletion(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(value))) {
    throw invalid("plannedCompletion", "plannedCompletion must be a date (YYYY-MM-DD) or null");
  }
  return value;
}

function actorOf(caller: Caller): string {
  return caller.userId ?? "unknown";
}

export function createSspRoutes(options: SspRouteOptions): Route[] {
  const now = options.now ?? (() => new Date().toISOString());

  async function scopedTenant(ctx: RequestContext, permission: string): Promise<{ caller: Caller; tenantId: string }> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, permission);
    const tenantId = requireParam(ctx, "tenantId");
    requireScopeAccess(caller, tenantId, options.canAccessScope);
    return { caller, tenantId };
  }

  async function loadView(tenantId: string, caller?: Caller): Promise<SspDocumentView> {
    const practiceChecks = options.practiceChecks();
    const [responses, objectiveResponses, profile, tenantName] = await Promise.all([
      options.store.listPracticeResponses(tenantId),
      options.store.listObjectiveResponses ? options.store.listObjectiveResponses(tenantId) : Promise.resolve([]),
      options.store.getProfile(tenantId),
      options.tenantName ? options.tenantName(tenantId) : Promise.resolve(null),
    ]);

    if (options.runs) {
      const runs = await options.runs.listRuns(tenantId, caller);
      const waiting = new Set<string>();
      for (const checks of practiceChecks.values()) {
        for (const checkId of checks) waiting.add(checkId);
      }
      const current: SspRunFindings[] = [];
      for (const run of runs.slice(0, SSP_MAX_RUNS_READ)) {
        if (waiting.size === 0) break;
        const runFindings = await options.runs.listFindings(tenantId, run.id, caller);
        current.push({ run, findings: runFindings });
        for (const finding of runFindings) waiting.delete(baseCheckId(finding.checkId));
      }
      return buildSspView({
        tenantId,
        tenantName,
        practiceChecks,
        findings: [],
        runId: runs[0]?.id ?? null,
        current,
        runs,
        responses,
        objectiveResponses,
        profile: profile ?? null,
        ...(options.checkContext ? { checkContext: options.checkContext } : {}),
        now,
      });
    }

    const runId = await options.findings.latestRunId(tenantId, caller);
    const findings = runId ? await options.findings.listFindings(tenantId, runId, caller) : [];
    return buildSspView({
      tenantId,
      tenantName,
      practiceChecks,
      findings,
      runId,
      responses,
      objectiveResponses,
      profile: profile ?? null,
      ...(options.checkContext ? { checkContext: options.checkContext } : {}),
      now,
    });
  }

  function requirePractice(ctx: RequestContext): string {
    const practiceId = requireParam(ctx, "practiceId");
    if (!getSspPractice(practiceId)) {
      throw new AppError(SSP_PRACTICE_NOT_FOUND, `practice ${practiceId} is not a CMMC Level 2 practice`, 404);
    }
    return practiceId;
  }

  function requireObjective(ctx: RequestContext): { objectiveId: string; practiceId: string } {
    const objectiveId = decodeURIComponent(requireParam(ctx, "objectiveId"));
    const meta = getSspObjective(objectiveId);
    if (!meta) {
      throw new AppError(
        SSP_OBJECTIVE_NOT_FOUND,
        `objective ${objectiveId} is not a NIST SP 800-171A assessment objective`,
        404,
      );
    }
    return { objectiveId: meta.id, practiceId: meta.practiceId };
  }

  return [
    {
      method: "GET",
      path: SSP_PATH,
      handler: async (ctx): Promise<RouteResponse> => {
        const { tenantId, caller } = await scopedTenant(ctx, SSP_PERMISSIONS.read);
        return { status: 200, body: await loadView(tenantId, caller), headers: { "Cache-Control": "no-store" } };
      },
    },
    {
      method: "PUT",
      path: SSP_PRACTICES_BULK_PATH,
      handler: async (ctx): Promise<RouteResponse> => {
        const { caller, tenantId } = await scopedTenant(ctx, SSP_PERMISSIONS.write);
        const body = bodyRecord(ctx);
        const rawIds = body["practiceIds"];
        if (!Array.isArray(rawIds) || rawIds.length === 0) {
          throw invalid("practiceIds", "practiceIds must be a non-empty array of practice ids");
        }
        if (rawIds.length > MAX_BULK_PRACTICES) {
          throw invalid("practiceIds", `practiceIds holds at most ${MAX_BULK_PRACTICES} items`);
        }
        const practiceIds: string[] = [];
        for (const [index, rawId] of rawIds.entries()) {
          if (typeof rawId !== "string" || rawId.trim() === "") {
            throw invalid(`practiceIds[${index}]`, "each practiceId must be a non-empty string");
          }
          const id = rawId.trim();
          if (!getSspPractice(id)) {
            throw new AppError(SSP_PRACTICE_NOT_FOUND, `practice ${id} is not a CMMC Level 2 practice`, 404);
          }
          if (!practiceIds.includes(id)) practiceIds.push(id);
        }

        const actor = actorOf(caller);
        const rawStatus = body["implementationStatus"];
        if (rawStatus === null) {
          let cleared = 0;
          for (const practiceId of practiceIds) {
            if (await options.store.deletePracticeResponse(tenantId, practiceId, actor)) cleared += 1;
          }
          return { status: 200, body: { updated: 0, cleared } };
        }

        if (!isSspImplementationStatus(rawStatus)) {
          throw invalid("implementationStatus", "implementationStatus must be a known status or null to clear");
        }
        const rawResp = body["responsibility"];
        if (rawResp !== undefined && rawResp !== null && !isSspResponsibility(rawResp)) {
          throw invalid("responsibility", "responsibility must be customer, shared, or inherited");
        }
        const hasNarrative = body["narrative"] !== undefined;
        const narrativeInput = hasNarrative ? optionalText(body, "narrative") : undefined;
        const hasEvidence = body["evidence"] !== undefined;
        const evidenceInput = hasEvidence ? parseEvidence(body["evidence"]) : undefined;
        const hasOwner = body["owner"] !== undefined;
        const ownerInput = hasOwner ? nullableText(body, "owner") : undefined;
        const hasPlanned = body["plannedCompletion"] !== undefined;
        const plannedInput = hasPlanned ? parsePlannedCompletion(body["plannedCompletion"]) : undefined;

        const existingMap = new Map(
          (await options.store.listPracticeResponses(tenantId)).map((entry) => [entry.practiceId, entry]),
        );
        const updatedAt = now();
        for (const practiceId of practiceIds) {
          const existing = existingMap.get(practiceId);
          const practice = getSspPractice(practiceId)!;
          const responsibility =
            rawResp !== undefined && rawResp !== null
              ? rawResp
              : existing?.responsibility ?? practice.defaultResponsibility ?? "customer";
          await options.store.upsertPracticeResponse({
            tenantId,
            practiceId,
            implementationStatus: rawStatus,
            responsibility,
            narrative: narrativeInput !== undefined ? narrativeInput : existing?.narrative ?? "",
            evidence: evidenceInput !== undefined ? evidenceInput : existing ? [...existing.evidence] : [],
            owner: ownerInput !== undefined ? ownerInput : existing?.owner ?? null,
            plannedCompletion: plannedInput !== undefined ? plannedInput : existing?.plannedCompletion ?? null,
            updatedBy: actor,
            updatedAt,
          });
        }
        return { status: 200, body: { updated: practiceIds.length, cleared: 0 } };
      },
    },
    {
      method: "PUT",
      path: SSP_PROFILE_PATH,
      handler: async (ctx): Promise<RouteResponse> => {
        const { caller, tenantId } = await scopedTenant(ctx, SSP_PERMISSIONS.write);
        const body = bodyRecord(ctx);
        const fields = Object.fromEntries(PROFILE_FIELDS.map((field) => [field, optionalText(body, field)])) as Record<
          (typeof PROFILE_FIELDS)[number],
          string
        >;
        const profile = await options.store.upsertProfile({
          tenantId,
          ...fields,
          updatedBy: actorOf(caller),
          updatedAt: now(),
        });
        return { status: 200, body: { profile } };
      },
    },
    {
      method: "PUT",
      path: SSP_PRACTICE_PATH,
      handler: async (ctx): Promise<RouteResponse> => {
        const { caller, tenantId } = await scopedTenant(ctx, SSP_PERMISSIONS.write);
        const practiceId = requirePractice(ctx);
        const body = bodyRecord(ctx);
        if (!isSspImplementationStatus(body["implementationStatus"])) {
          throw invalid("implementationStatus", "implementationStatus is required and must be a known status");
        }
        if (!isSspResponsibility(body["responsibility"])) {
          throw invalid("responsibility", "responsibility is required: customer, shared, or inherited");
        }
        const response = await options.store.upsertPracticeResponse({
          tenantId,
          practiceId,
          implementationStatus: body["implementationStatus"],
          responsibility: body["responsibility"],
          narrative: optionalText(body, "narrative"),
          evidence: parseEvidence(body["evidence"]),
          owner: nullableText(body, "owner"),
          plannedCompletion: parsePlannedCompletion(body["plannedCompletion"]),
          updatedBy: actorOf(caller),
          updatedAt: now(),
        });
        return { status: 200, body: { response } };
      },
    },
    {
      method: "DELETE",
      path: SSP_PRACTICE_PATH,
      handler: async (ctx): Promise<RouteResponse> => {
        const { caller, tenantId } = await scopedTenant(ctx, SSP_PERMISSIONS.write);
        const practiceId = requirePractice(ctx);
        const removed = await options.store.deletePracticeResponse(tenantId, practiceId, actorOf(caller));
        return { status: removed ? 204 : 404, ...(removed ? {} : { body: { error: { code: ErrorCodes.notFound, message: "no answer recorded for this practice" } } }) };
      },
    },
    {
      method: "PUT",
      path: SSP_OBJECTIVES_BULK_PATH,
      handler: async (ctx): Promise<RouteResponse> => {
        const { caller, tenantId } = await scopedTenant(ctx, SSP_PERMISSIONS.write);
        if (!options.store.upsertObjectiveResponse || !options.store.deleteObjectiveResponse) {
          throw new AppError("server.not_implemented", "objective response store not configured", 501);
        }
        const body = bodyRecord(ctx);
        const rawIds = body["objectiveIds"];
        if (!Array.isArray(rawIds) || rawIds.length === 0) {
          throw invalid("objectiveIds", "objectiveIds must be a non-empty array of NIST SP 800-171A objective IDs");
        }
        if (rawIds.length > MAX_BULK_OBJECTIVES) {
          throw invalid("objectiveIds", `objectiveIds holds at most ${MAX_BULK_OBJECTIVES} items`);
        }
        const targets: { objectiveId: string; practiceId: string }[] = [];
        const seen = new Set<string>();
        for (const [index, rawId] of rawIds.entries()) {
          if (typeof rawId !== "string" || rawId.trim() === "") {
            throw invalid(`objectiveIds[${index}]`, "each objectiveId must be a non-empty string");
          }
          const id = rawId.trim();
          const meta = getSspObjective(id);
          if (!meta) {
            throw new AppError(
              SSP_OBJECTIVE_NOT_FOUND,
              `objective ${id} is not a NIST SP 800-171A assessment objective`,
              404,
            );
          }
          if (!seen.has(meta.id)) {
            seen.add(meta.id);
            targets.push({ objectiveId: meta.id, practiceId: meta.practiceId });
          }
        }

        const actor = actorOf(caller);
        const rawStatus = body["status"];
        if (rawStatus === null) {
          let cleared = 0;
          for (const target of targets) {
            if (await options.store.deleteObjectiveResponse(tenantId, target.objectiveId, actor)) cleared += 1;
          }
          return { status: 200, body: { updated: 0, cleared } };
        }
        if (!isSspObjectiveStatus(rawStatus)) {
          throw invalid("status", "status must be met, not-met, not-applicable, not-assessed, or null to clear");
        }
        const hasNotes = body["notes"] !== undefined;
        const notesInput = hasNotes ? optionalText(body, "notes") : undefined;
        const hasEvidence = body["evidence"] !== undefined;
        const evidenceInput = hasEvidence ? parseEvidence(body["evidence"]) : undefined;
        const existingMap = new Map(
          (options.store.listObjectiveResponses ? await options.store.listObjectiveResponses(tenantId) : []).map(
            (entry) => [entry.objectiveId, entry],
          ),
        );
        const updatedAt = now();
        for (const target of targets) {
          const existing = existingMap.get(target.objectiveId);
          await options.store.upsertObjectiveResponse({
            tenantId,
            objectiveId: target.objectiveId,
            practiceId: target.practiceId,
            status: rawStatus,
            notes: notesInput !== undefined ? notesInput : existing?.notes ?? "",
            evidence: evidenceInput !== undefined ? evidenceInput : existing ? [...existing.evidence] : [],
            assessedBy: actor,
            assessedAt: updatedAt,
            updatedBy: actor,
            updatedAt,
          });
        }
        return { status: 200, body: { updated: targets.length, cleared: 0 } };
      },
    },
    {
      method: "PUT",
      path: SSP_OBJECTIVE_PATH,
      handler: async (ctx): Promise<RouteResponse> => {
        const { caller, tenantId } = await scopedTenant(ctx, SSP_PERMISSIONS.write);
        if (!options.store.upsertObjectiveResponse) {
          throw new AppError("server.not_implemented", "objective response store not configured", 501);
        }
        const { objectiveId, practiceId } = requireObjective(ctx);
        const body = bodyRecord(ctx);
        if (!isSspObjectiveStatus(body["status"])) {
          throw invalid("status", "status is required: met, not-met, not-applicable, or not-assessed");
        }
        const actor = actorOf(caller);
        const timestamp = now();
        const response = await options.store.upsertObjectiveResponse({
          tenantId,
          objectiveId,
          practiceId,
          status: body["status"],
          notes: optionalText(body, "notes"),
          evidence: parseEvidence(body["evidence"]),
          assessedBy: nullableText(body, "assessedBy") ?? actor,
          assessedAt: nullableText(body, "assessedAt") ?? timestamp,
          updatedBy: actor,
          updatedAt: timestamp,
        });
        return { status: 200, body: { response } };
      },
    },
    {
      method: "DELETE",
      path: SSP_OBJECTIVE_PATH,
      handler: async (ctx): Promise<RouteResponse> => {
        const { caller, tenantId } = await scopedTenant(ctx, SSP_PERMISSIONS.write);
        if (!options.store.deleteObjectiveResponse) {
          throw new AppError("server.not_implemented", "objective response store not configured", 501);
        }
        const { objectiveId } = requireObjective(ctx);
        const removed = await options.store.deleteObjectiveResponse(tenantId, objectiveId, actorOf(caller));
        return {
          status: removed ? 204 : 404,
          ...(removed
            ? {}
            : { body: { error: { code: ErrorCodes.notFound, message: "no answer recorded for this objective" } } }),
        };
      },
    },
    {
      method: "GET",
      path: SSP_DOCUMENT_PATH,
      handler: async (ctx): Promise<RouteResponse> => {
        const { tenantId, caller } = await scopedTenant(ctx, SSP_PERMISSIONS.read);
        const format = ctx.query.get("format") ?? "docx";
        if (format !== "docx" && format !== "html") throw invalid("format", "format must be docx or html");
        const view = await loadView(tenantId, caller);
        const stamp = view.generatedAt.slice(0, 10);
        if (format === "html") {
          return {
            status: 200,
            raw: renderSspHtml(view),
            contentType: "text/html; charset=utf-8",
            headers: { "Content-Disposition": `inline; filename="SSP-${tenantId}-${stamp}.html"` },
          };
        }
        return {
          status: 200,
          raw: renderSspDocx(view),
          contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          headers: { "Content-Disposition": `attachment; filename="SSP-${tenantId}-${stamp}.docx"` },
        };
      },
    },
  ];
}

const errorResponse = { content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } };
const tenantParam = { name: "tenantId", in: "path", required: true, schema: { type: "string" } };
const practiceParam = { name: "practiceId", in: "path", required: true, schema: { type: "string" } };
const objectiveParam = { name: "objectiveId", in: "path", required: true, schema: { type: "string" } };

/** OpenAPI fragment; the permission registry derives the route permissions from it. */
export const SSP_OPENAPI = {
  "/v1/tenants/{tenantId}/ssp": {
    get: {
      tags: ["SSP"],
      operationId: "getSsp",
      summary: "CMMC Level 2 SSP questionnaire: every practice with automated evidence and recorded answers.",
      permission: SSP_PERMISSIONS.read,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam],
      responses: { "200": { description: "SSP view." }, "403": { description: "Missing permission or tenant out of scope.", ...errorResponse } },
    },
  },
  "/v1/tenants/{tenantId}/ssp/profile": {
    put: {
      tags: ["SSP"],
      operationId: "putSspProfile",
      summary: "Save the SSP system profile (boundary, environment, contacts).",
      permission: SSP_PERMISSIONS.write,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam],
      responses: { "200": { description: "Saved profile." }, "400": { description: "Invalid field.", ...errorResponse } },
    },
  },
  "/v1/tenants/{tenantId}/ssp/practices": {
    put: {
      tags: ["SSP"],
      operationId: "putSspPracticesBulk",
      summary: "Bulk save or clear questionnaire answers for multiple CMMC practices.",
      permission: SSP_PERMISSIONS.write,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam],
      responses: { "200": { description: "Bulk result." }, "400": { description: "Invalid field.", ...errorResponse }, "404": { description: "Unknown practice.", ...errorResponse } },
    },
  },
  "/v1/tenants/{tenantId}/ssp/practices/{practiceId}": {
    put: {
      tags: ["SSP"],
      operationId: "putSspPractice",
      summary: "Save the questionnaire answer for one practice.",
      permission: SSP_PERMISSIONS.write,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam, practiceParam],
      responses: { "200": { description: "Saved answer." }, "400": { description: "Invalid field.", ...errorResponse }, "404": { description: "Unknown practice.", ...errorResponse } },
    },
    delete: {
      tags: ["SSP"],
      operationId: "deleteSspPractice",
      summary: "Clear the recorded answer for one practice (automated evidence applies again).",
      permission: SSP_PERMISSIONS.write,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam, practiceParam],
      responses: { "204": { description: "Cleared." }, "404": { description: "No answer recorded.", ...errorResponse } },
    },
  },
  "/v1/tenants/{tenantId}/ssp/objectives": {
    put: {
      tags: ["SSP"],
      operationId: "putSspObjectivesBulk",
      summary: "Bulk save or clear NIST SP 800-171A assessment objective responses.",
      permission: SSP_PERMISSIONS.write,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam],
      responses: { "200": { description: "Bulk objective result." }, "400": { description: "Invalid field.", ...errorResponse }, "404": { description: "Unknown objective.", ...errorResponse } },
    },
  },
  "/v1/tenants/{tenantId}/ssp/objectives/{objectiveId}": {
    put: {
      tags: ["SSP"],
      operationId: "putSspObjective",
      summary: "Save the assessment status, notes, and evidence for one NIST SP 800-171A objective.",
      permission: SSP_PERMISSIONS.write,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam, objectiveParam],
      responses: { "200": { description: "Saved objective answer." }, "400": { description: "Invalid field.", ...errorResponse }, "404": { description: "Unknown objective.", ...errorResponse } },
    },
    delete: {
      tags: ["SSP"],
      operationId: "deleteSspObjective",
      summary: "Clear the recorded response for one NIST SP 800-171A objective.",
      permission: SSP_PERMISSIONS.write,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam, objectiveParam],
      responses: { "204": { description: "Cleared." }, "404": { description: "No answer recorded.", ...errorResponse } },
    },
  },
  "/v1/tenants/{tenantId}/ssp/document": {
    get: {
      tags: ["SSP"],
      operationId: "getSspDocument",
      summary: "Generate the SSP as a Word document (format=docx, default) or HTML (format=html).",
      permission: SSP_PERMISSIONS.read,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam, { name: "format", in: "query", required: false, schema: { type: "string", enum: ["docx", "html"] } }],
      responses: { "200": { description: "The SSP document." }, "400": { description: "Unknown format.", ...errorResponse } },
    },
  },
} as const;
