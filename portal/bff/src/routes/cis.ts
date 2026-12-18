// CIS Microsoft 365 benchmark worksheet routes (T-0990): every recommendation with
// the assessment's result, the decision a person recorded, and the report.
//
//   GET    /v1/tenants/:tenantId/cis                                       worksheet view
//   PUT    /v1/tenants/:tenantId/cis/recommendations/:recommendationId     record a decision
//   DELETE /v1/tenants/:tenantId/cis/recommendations/:recommendationId     clear a decision
//   PUT    /v1/tenants/:tenantId/cis/baseline                              choose the run to compare against
//   GET    /v1/tenants/:tenantId/cis/report?format=docx|html|csv           the report
//
// Reads require Compliance.Cis.Read and writes Compliance.Cis.ReadWrite, both
// intersected with the caller's tenant scope. The assessment's results are read
// from the tenant's runs every time and never stored with the decisions
// (domain/cis-benchmark/merge.ts).
import {
  cisDecisionNeedsJustification,
  isCisDecision,
  type CisCheckContext,
  type CisDecisionRecord,
  type CisRecommendation,
  type CisRunRef,
  type CisWorksheetView,
} from "@m365-assess/contracts/cis";
import { baseCheckId, buildCisWorksheet, type CisFindingInput, type CisRunFindings } from "../domain/cis-benchmark/merge.js";
import { buildCisReportBlocks, cisReportTitle, renderCisCsv, renderCisEvidenceJson } from "../domain/cis-benchmark/report.js";
import { renderBlocksDocx } from "../domain/ssp/document-docx.js";
import { renderBlocksHtml } from "../domain/ssp/document-html.js";
import { AppError, ErrorCodes } from "../errors.js";
import { requireTenantInScope, type Caller } from "../rbac/authorize.js";
import type { RequestContext, Route, RouteResponse } from "../server.js";

export const CIS_PATH = "/v1/tenants/:tenantId/cis";
export const CIS_RECOMMENDATIONS_BULK_PATH = "/v1/tenants/:tenantId/cis/recommendations";
export const CIS_RECOMMENDATION_PATH = "/v1/tenants/:tenantId/cis/recommendations/:recommendationId";
export const CIS_BASELINE_PATH = "/v1/tenants/:tenantId/cis/baseline";
export const CIS_REPORT_PATH = "/v1/tenants/:tenantId/cis/report";

export const CIS_PERMISSIONS = {
  read: "Compliance.Cis.Read",
  write: "Compliance.Cis.ReadWrite",
} as const;

export const CIS_UNAUTHENTICATED = "request.unauthenticated";
export const CIS_RECOMMENDATION_NOT_FOUND = "cis.recommendation_not_found";
export const CIS_RUN_NOT_FOUND = "cis.run_not_found";

const MAX_JUSTIFICATION = 4_000;
const MAX_EVIDENCE_ITEMS = 50;
const MAX_EVIDENCE_LENGTH = 500;
const MAX_OWNER = 200;
const MAX_BULK_RECOMMENDATIONS = 500;
/** How many runs back the worksheet looks for a check's latest result. */
export const CIS_MAX_RUNS_READ = 20;

export interface CisStore {
  listDecisions(tenantId: string): Promise<readonly CisDecisionRecord[]>;
  upsertDecision(decision: CisDecisionRecord): Promise<CisDecisionRecord>;
  deleteDecision(tenantId: string, recommendationId: string, actor: string): Promise<boolean>;
  getBaselineRunId(tenantId: string): Promise<string | null>;
  setBaselineRunId(tenantId: string, runId: string | null, actor: string): Promise<void>;
}

export interface CisRunSource {
  /**
   * The tenant's finished runs that hold results, newest first. Client-aware sources
   * (compliance routes keyed by a Client ID) use `caller` to read only the linked
   * tenants the caller may see (T-0998); tenant-only sources ignore it.
   */
  listRuns(tenantId: string, caller?: Caller): Promise<readonly CisRunRef[]>;
  listFindings(tenantId: string, runId: string, caller?: Caller): Promise<readonly CisFindingInput[]>;
}

export interface CisRouteOptions {
  readonly store: CisStore;
  readonly runs: CisRunSource;
  readonly catalog: () => readonly CisRecommendation[];
  readonly checkContext?: (checkId: string) => CisCheckContext | undefined;
  readonly tenantName?: (tenantId: string) => Promise<string | null>;
  readonly resolveCaller: (ctx: RequestContext) => Caller | undefined;
  readonly authorize?: (caller: Caller, permission: string) => void | Promise<void>;
  readonly now?: () => string;
}

function requireCaller(options: CisRouteOptions, ctx: RequestContext): Caller {
  const caller = options.resolveCaller(ctx);
  if (!caller) throw new AppError(CIS_UNAUTHENTICATED, "authentication required", 401);
  return caller;
}

async function authorize(options: CisRouteOptions, caller: Caller, permission: string): Promise<void> {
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

function text(record: Record<string, unknown>, field: string, max: number): string {
  const value = record[field];
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") throw invalid(field, `${field} must be a string`);
  if (value.length > max) throw invalid(field, `${field} must be at most ${max} characters`);
  return value.trim();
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

function parseReviewDate(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(value))) {
    throw invalid("reviewDate", "reviewDate must be a date (YYYY-MM-DD) or null");
  }
  return value;
}

function actorOf(caller: Caller): string {
  return caller.userId ?? "unknown";
}

export function createCisRoutes(options: CisRouteOptions): Route[] {
  const now = options.now ?? (() => new Date().toISOString());

  async function scopedTenant(ctx: RequestContext, permission: string): Promise<{ caller: Caller; tenantId: string }> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, permission);
    const tenantId = requireParam(ctx, "tenantId");
    requireTenantInScope(caller, tenantId);
    return { caller, tenantId };
  }

  async function loadView(tenantId: string): Promise<CisWorksheetView> {
    const catalog = options.catalog();
    const [runs, decisions, chosen, tenantName] = await Promise.all([
      options.runs.listRuns(tenantId),
      options.store.listDecisions(tenantId),
      options.store.getBaselineRunId(tenantId),
      options.tenantName ? options.tenantName(tenantId) : Promise.resolve(null),
    ]);

    // The baseline is the chosen run when it still exists, else the oldest run.
    const chosenIndex = chosen ? runs.findIndex((run) => run.id === chosen) : -1;
    const baselineIndex = chosenIndex >= 0 ? chosenIndex : runs.length - 1;
    const baselineRun = baselineIndex >= 0 ? runs[baselineIndex]! : null;

    // Current results: the newest result each check has, looking no further back
    // than the baseline, and stopping once every check has one.
    const waiting = new Set(catalog.flatMap((recommendation) => recommendation.checkIds));
    const current: CisRunFindings[] = [];
    for (const run of runs.slice(0, baselineIndex + 1).slice(0, CIS_MAX_RUNS_READ)) {
      if (waiting.size === 0) break;
      const findings = await options.runs.listFindings(tenantId, run.id);
      current.push({ run, findings });
      for (const finding of findings) waiting.delete(baseCheckId(finding.checkId));
    }

    let baseline: CisRunFindings | null = null;
    if (baselineRun) {
      baseline =
        current.find((entry) => entry.run.id === baselineRun.id) ??
        { run: baselineRun, findings: await options.runs.listFindings(tenantId, baselineRun.id) };
    }

    return buildCisWorksheet({
      tenantId,
      tenantName,
      catalog,
      runs,
      current,
      baseline,
      baselineIsDefault: chosenIndex < 0,
      decisions,
      ...(options.checkContext ? { checkContext: options.checkContext } : {}),
      now,
    });
  }

  function requireRecommendation(ctx: RequestContext): string {
    const recommendationId = requireParam(ctx, "recommendationId");
    if (!options.catalog().some((recommendation) => recommendation.id === recommendationId)) {
      throw new AppError(CIS_RECOMMENDATION_NOT_FOUND, `${recommendationId} is not a recommendation of this benchmark`, 404);
    }
    return recommendationId;
  }

  return [
    {
      method: "GET",
      path: CIS_PATH,
      handler: async (ctx): Promise<RouteResponse> => {
        const { tenantId } = await scopedTenant(ctx, CIS_PERMISSIONS.read);
        return { status: 200, body: await loadView(tenantId), headers: { "Cache-Control": "no-store" } };
      },
    },
    {
      method: "PUT",
      path: CIS_RECOMMENDATIONS_BULK_PATH,
      handler: async (ctx): Promise<RouteResponse> => {
        const { caller, tenantId } = await scopedTenant(ctx, CIS_PERMISSIONS.write);
        const body = bodyRecord(ctx);
        const rawIds = body["recommendationIds"];
        if (!Array.isArray(rawIds) || rawIds.length === 0) {
          throw invalid("recommendationIds", "recommendationIds must be a non-empty array of recommendation ids");
        }
        if (rawIds.length > MAX_BULK_RECOMMENDATIONS) {
          throw invalid("recommendationIds", `recommendationIds holds at most ${MAX_BULK_RECOMMENDATIONS} items`);
        }
        const catalogIds = new Set(options.catalog().map((recommendation) => recommendation.id));
        const recommendationIds: string[] = [];
        for (const [index, rawId] of rawIds.entries()) {
          if (typeof rawId !== "string" || rawId.trim() === "") {
            throw invalid(`recommendationIds[${index}]`, "each recommendationId must be a non-empty string");
          }
          const id = rawId.trim();
          if (!catalogIds.has(id)) {
            throw new AppError(CIS_RECOMMENDATION_NOT_FOUND, `${id} is not a recommendation of this benchmark`, 404);
          }
          if (!recommendationIds.includes(id)) recommendationIds.push(id);
        }

        const actor = actorOf(caller);
        const decision = body["decision"];
        if (decision === null) {
          let cleared = 0;
          for (const recommendationId of recommendationIds) {
            if (await options.store.deleteDecision(tenantId, recommendationId, actor)) cleared += 1;
          }
          return { status: 200, body: { count: recommendationIds.length, cleared, decisions: [] } };
        }

        if (!isCisDecision(decision)) {
          throw invalid("decision", "decision must be implemented, not-implemented, accepted-risk, not-applicable, or null to clear");
        }
        const justification = text(body, "justification", MAX_JUSTIFICATION);
        if (cisDecisionNeedsJustification(decision) && justification === "") {
          throw invalid("justification", `a ${decision} decision needs the reason written down`);
        }
        const owner = text(body, "owner", MAX_OWNER);
        const evidence = parseEvidence(body["evidence"]);
        const reviewDate = parseReviewDate(body["reviewDate"]);
        const timestamp = now();

        const decisions: CisDecisionRecord[] = [];
        for (const recommendationId of recommendationIds) {
          decisions.push(
            await options.store.upsertDecision({
              tenantId,
              recommendationId,
              decision,
              justification,
              evidence,
              owner: owner === "" ? null : owner,
              reviewDate,
              updatedBy: actor,
              updatedAt: timestamp,
            }),
          );
        }
        return { status: 200, body: { count: decisions.length, decisions } };
      },
    },
    {
      method: "PUT",
      path: CIS_RECOMMENDATION_PATH,
      handler: async (ctx): Promise<RouteResponse> => {
        const { caller, tenantId } = await scopedTenant(ctx, CIS_PERMISSIONS.write);
        const recommendationId = requireRecommendation(ctx);
        const body = bodyRecord(ctx);
        const decision = body["decision"];
        if (!isCisDecision(decision)) {
          throw invalid("decision", "decision is required: implemented, not-implemented, accepted-risk, or not-applicable");
        }
        const justification = text(body, "justification", MAX_JUSTIFICATION);
        if (cisDecisionNeedsJustification(decision) && justification === "") {
          throw invalid("justification", `a ${decision} decision needs the reason written down`);
        }
        const owner = text(body, "owner", MAX_OWNER);
        const saved = await options.store.upsertDecision({
          tenantId,
          recommendationId,
          decision,
          justification,
          evidence: parseEvidence(body["evidence"]),
          owner: owner === "" ? null : owner,
          reviewDate: parseReviewDate(body["reviewDate"]),
          updatedBy: actorOf(caller),
          updatedAt: now(),
        });
        return { status: 200, body: { decision: saved } };
      },
    },
    {
      method: "DELETE",
      path: CIS_RECOMMENDATION_PATH,
      handler: async (ctx): Promise<RouteResponse> => {
        const { caller, tenantId } = await scopedTenant(ctx, CIS_PERMISSIONS.write);
        const recommendationId = requireRecommendation(ctx);
        const removed = await options.store.deleteDecision(tenantId, recommendationId, actorOf(caller));
        return {
          status: removed ? 204 : 404,
          ...(removed ? {} : { body: { error: { code: ErrorCodes.notFound, message: "no decision recorded for this recommendation" } } }),
        };
      },
    },
    {
      method: "PUT",
      path: CIS_BASELINE_PATH,
      handler: async (ctx): Promise<RouteResponse> => {
        const { caller, tenantId } = await scopedTenant(ctx, CIS_PERMISSIONS.write);
        const runId = bodyRecord(ctx)["runId"];
        if (runId !== null && (typeof runId !== "string" || runId === "")) {
          throw invalid("runId", "runId must be a run id, or null to use the oldest run");
        }
        if (runId !== null && !(await options.runs.listRuns(tenantId)).some((run) => run.id === runId)) {
          throw new AppError(CIS_RUN_NOT_FOUND, `run ${runId} is not a finished run of this tenant`, 404);
        }
        await options.store.setBaselineRunId(tenantId, runId, actorOf(caller));
        return { status: 200, body: { baselineRunId: runId } };
      },
    },
    {
      method: "GET",
      path: CIS_REPORT_PATH,
      handler: async (ctx): Promise<RouteResponse> => {
        const { tenantId } = await scopedTenant(ctx, CIS_PERMISSIONS.read);
        const format = ctx.query.get("format") ?? "docx";
        if (format !== "docx" && format !== "html" && format !== "csv" && format !== "json") {
          throw invalid("format", "format must be docx, html, csv or json");
        }
        const view = await loadView(tenantId);
        const name = `CIS-Report-${tenantId}-${view.generatedAt.slice(0, 10)}`;
        if (format === "json") {
          const evidenceName = `CIS-Evidence-${tenantId}-${view.generatedAt.slice(0, 10)}`;
          return {
            status: 200,
            raw: renderCisEvidenceJson(view),
            contentType: "application/json; charset=utf-8",
            headers: { "Content-Disposition": `attachment; filename="${evidenceName}.json"` },
          };
        }
        if (format === "csv") {
          return {
            status: 200,
            raw: renderCisCsv(view),
            contentType: "text/csv; charset=utf-8",
            headers: { "Content-Disposition": `attachment; filename="${name}.csv"` },
          };
        }
        const blocks = buildCisReportBlocks(view);
        if (format === "html") {
          return {
            status: 200,
            raw: renderBlocksHtml(blocks, cisReportTitle(view)),
            contentType: "text/html; charset=utf-8",
            headers: { "Content-Disposition": `inline; filename="${name}.html"` },
          };
        }
        return {
          status: 200,
          raw: renderBlocksDocx(blocks, { title: cisReportTitle(view), created: view.generatedAt }),
          contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          headers: { "Content-Disposition": `attachment; filename="${name}.docx"` },
        };
      },
    },
  ];
}

const errorResponse = { content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } };
const tenantParam = { name: "tenantId", in: "path", required: true, schema: { type: "string" } };
const recommendationParam = { name: "recommendationId", in: "path", required: true, schema: { type: "string" } };

/** OpenAPI fragment; the permission registry derives the route permissions from it. */
export const CIS_OPENAPI = {
  "/v1/tenants/{tenantId}/cis": {
    get: {
      tags: ["CIS"],
      operationId: "getCisWorksheet",
      summary: "CIS Microsoft 365 benchmark worksheet: every recommendation with the assessment's result and any recorded decision.",
      permission: CIS_PERMISSIONS.read,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam],
      responses: { "200": { description: "Worksheet view." }, "403": { description: "Missing permission or tenant out of scope.", ...errorResponse } },
    },
  },
  "/v1/tenants/{tenantId}/cis/recommendations": {
    put: {
      tags: ["CIS"],
      operationId: "putCisDecisionsBulk",
      summary: "Record or clear the same decision across multiple recommendations in one request.",
      permission: CIS_PERMISSIONS.write,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam],
      responses: {
        "200": { description: "Saved or cleared decisions." },
        "400": { description: "Invalid field.", ...errorResponse },
        "404": { description: "Unknown recommendation.", ...errorResponse },
      },
    },
  },
  "/v1/tenants/{tenantId}/cis/recommendations/{recommendationId}": {
    put: {
      tags: ["CIS"],
      operationId: "putCisDecision",
      summary: "Record a decision for one recommendation: implemented by hand, not implemented, accepted risk, or not applicable.",
      permission: CIS_PERMISSIONS.write,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam, recommendationParam],
      responses: { "200": { description: "Saved decision." }, "400": { description: "Invalid field.", ...errorResponse }, "404": { description: "Unknown recommendation.", ...errorResponse } },
    },
    delete: {
      tags: ["CIS"],
      operationId: "deleteCisDecision",
      summary: "Clear the recorded decision for one recommendation (the assessment's result applies again).",
      permission: CIS_PERMISSIONS.write,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam, recommendationParam],
      responses: { "204": { description: "Cleared." }, "404": { description: "No decision recorded.", ...errorResponse } },
    },
  },
  "/v1/tenants/{tenantId}/cis/baseline": {
    put: {
      tags: ["CIS"],
      operationId: "putCisBaseline",
      summary: "Choose the run the worksheet compares against, or null for the tenant's oldest run.",
      permission: CIS_PERMISSIONS.write,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam],
      responses: { "200": { description: "Saved." }, "400": { description: "Invalid field.", ...errorResponse }, "404": { description: "Unknown run.", ...errorResponse } },
    },
  },
  "/v1/tenants/{tenantId}/cis/report": {
    get: {
      tags: ["CIS"],
      operationId: "getCisReport",
      summary: "Generate the CIS report as a Word document (format=docx, default), HTML (format=html), CSV (format=csv), or structured evidence bundle (format=json).",
      permission: CIS_PERMISSIONS.read,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam, { name: "format", in: "query", required: false, schema: { type: "string", enum: ["docx", "html", "csv", "json"] } }],
      responses: { "200": { description: "The report." }, "400": { description: "Unknown format.", ...errorResponse } },
    },
  },
} as const;
