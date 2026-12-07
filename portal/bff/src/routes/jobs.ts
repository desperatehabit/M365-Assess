// Live background job queue status & cancellation routes for the global
// floating queue tray (GET /v1/jobs, POST /v1/jobs/:jobId/cancel).
//
// Reads from the in-memory JobQueue snapshot (running, waiting, recently finished)
// and filters strictly to the caller's tenant scope. Enriches each job with the
// tenant display name and human-readable remediation check IDs so operators can
// see exactly what is running or queued from anywhere in the portal.

import { AppError, ErrorCodes } from "../errors.js";
import type { JobQueueItemSnapshot, JobQueueSnapshot } from "../jobs/queue.js";
import { requireTenantInScope, type Caller } from "../rbac/authorize.js";
import type { RequestContext, Route, RouteResponse } from "../server.js";

export const JOBS_LIST_PATH = "/v1/jobs";
export const JOBS_CANCEL_PATH = "/v1/jobs/:jobId/cancel";

export const JOBS_PERMISSIONS = {
  read: "Tenant.Runs.Read",
  write: "Tenant.Runs.ReadWrite",
} as const;

export const JOBS_UNAUTHENTICATED = "request.unauthenticated";

export interface JobQueueReader {
  snapshot(): JobQueueSnapshot;
  cancel(jobId: string): Promise<boolean>;
}

export interface JobRouteOptions {
  readonly queue: JobQueueReader;
  readonly tenantName?: (tenantId: string) => Promise<string | null>;
  /** Resolves human-readable check IDs for a remediation plan's actionIds. */
  readonly listPlanActionChecks?: (planId: string) => Promise<ReadonlyMap<string, string>>;
  /** Resolves per-action error messages for failed remediation jobs. */
  readonly listPlanActionErrors?: (planId: string) => Promise<ReadonlyMap<string, string | null>>;
  readonly resolveCaller: (ctx: RequestContext) => Caller | undefined;
  readonly authorize?: (caller: Caller, permission: string) => void | Promise<void>;
}

export interface EnrichedJobView {
  readonly jobId: string;
  readonly jobType: string;
  readonly tenantId: string;
  readonly tenantName: string | null;
  readonly runId: string;
  readonly state: JobQueueItemSnapshot["state"];
  readonly label: string;
  readonly detail: string | null;
  readonly checks: readonly string[];
  readonly sections: readonly string[];
  readonly dryRun: boolean;
  readonly createdAt: string;
  readonly startedAt: string | null;
  readonly finishedAt: string | null;
  readonly error: string | null;
}

function inScope(caller: Caller, tenantId: string): boolean {
  if (caller.tenantScope.all) return true;
  return caller.tenantScope.tenantIds.includes(tenantId);
}

function baseCheck(check: string): string {
  return check.replace(/\.\d+$/, "");
}

function summarizeChecks(checks: readonly string[]): string {
  if (checks.length === 0) return "";
  if (checks.length <= 2) return checks.join(", ");
  return `${checks.slice(0, 2).join(", ")} +${checks.length - 2} more`;
}

function buildLabel(item: JobQueueItemSnapshot, checks: readonly string[]): { label: string; detail: string | null } {
  if (item.jobType === "remediation") {
    const checkSummary = summarizeChecks(checks);
    if (item.operation === "apply") {
      if (item.dryRun) {
        return {
          label: checkSummary ? `Dry run · ${checkSummary}` : "Remediation dry run",
          detail: item.reason,
        };
      }
      return {
        label: checkSummary
          ? `Apply fix · ${checkSummary}`
          : item.actionIds.length > 0
            ? `Apply ${item.actionIds.length} fix${item.actionIds.length === 1 ? "" : "es"}`
            : "Apply remediation",
        detail: item.reason,
      };
    }
    if (item.operation === "plan") {
      return { label: "Sync remediation plan", detail: null };
    }
    if (item.operation === "verify") {
      const check = checks[0] ?? (item.check ? baseCheck(item.check) : null);
      return { label: check ? `Verify · ${check}` : "Verify remediation", detail: null };
    }
    return { label: "Remediation job", detail: null };
  }
  if (item.jobType === "assessment") {
    return {
      label: item.sections.length > 0 ? `Assessment · ${item.sections.join(", ")}` : "Full assessment",
      detail: null,
    };
  }
  if (item.jobType === "report") return { label: "Generate report", detail: null };
  if (item.jobType === "drift") return { label: "Drift check", detail: null };
  if (item.jobType === "standards") return { label: "Standards check", detail: null };
  if (item.jobType === "baseline") return { label: "Baseline capture", detail: null };
  return { label: item.jobType, detail: null };
}

export function createJobRoutes(options: JobRouteOptions): Route[] {
  function requireCaller(ctx: RequestContext): Caller {
    const caller = options.resolveCaller(ctx);
    if (!caller) throw new AppError(JOBS_UNAUTHENTICATED, "authentication required", 401);
    return caller;
  }

  async function authorize(caller: Caller, permission: string): Promise<void> {
    if (options.authorize) {
      await options.authorize(caller, permission);
      return;
    }
    const permissions = caller.permissions ?? [];
    if (!permissions.includes(permission) && !permissions.includes("*")) {
      throw new AppError(ErrorCodes.forbidden, `forbidden: missing ${permission}`, 403);
    }
  }

  async function handleList(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(ctx);
    await authorize(caller, JOBS_PERMISSIONS.read);

    const filterTenantId = ctx.query.get("tenantId")?.trim() || null;
    if (filterTenantId) {
      requireTenantInScope(caller, filterTenantId);
    }

    const snap = options.queue.snapshot();
    const keep = (item: JobQueueItemSnapshot): boolean => {
      if (!inScope(caller, item.tenantId)) return false;
      if (filterTenantId && item.tenantId !== filterTenantId) return false;
      return true;
    };

    const activeRaw = snap.active.filter(keep);
    const queuedRaw = snap.queued.filter(keep);
    const recentRaw = snap.recent.filter(keep);
    const allRaw = [...activeRaw, ...queuedRaw, ...recentRaw];

    // Memoize tenant names and plan action check lookups per request.
    const tenantNames = new Map<string, string | null>();
    if (options.tenantName) {
      const uniqueTenants = [...new Set(allRaw.map((item) => item.tenantId))];
      await Promise.all(
        uniqueTenants.map(async (tid) => {
          try {
            tenantNames.set(tid, await options.tenantName!(tid));
          } catch {
            tenantNames.set(tid, null);
          }
        }),
      );
    }

    const planActionMaps = new Map<string, ReadonlyMap<string, string>>();
    const planErrorMaps = new Map<string, ReadonlyMap<string, string | null>>();
    if (options.listPlanActionChecks || options.listPlanActionErrors) {
      const planIds = [
        ...new Set(
          allRaw
            .filter((item) => item.jobType === "remediation" && item.planId && item.actionIds.length > 0)
            .map((item) => item.planId!),
        ),
      ];
      await Promise.all(
        planIds.map(async (pid) => {
          if (options.listPlanActionChecks) {
            try {
              planActionMaps.set(pid, await options.listPlanActionChecks(pid));
            } catch {
              planActionMaps.set(pid, new Map());
            }
          }
          if (options.listPlanActionErrors) {
            try {
              planErrorMaps.set(pid, await options.listPlanActionErrors(pid));
            } catch {
              planErrorMaps.set(pid, new Map());
            }
          }
        }),
      );
    }

    const enrich = (item: JobQueueItemSnapshot): EnrichedJobView => {
      const checksSet = new Set<string>();
      const actionErrors: string[] = [];
      if (item.planId && item.actionIds.length > 0) {
        const actionMap = planActionMaps.get(item.planId);
        const errorMap = item.state === "failed" ? planErrorMaps.get(item.planId) : undefined;
        for (const aid of item.actionIds) {
          const check = actionMap?.get(aid);
          if (check) checksSet.add(baseCheck(check));
          const err = errorMap?.get(aid);
          if (err && err.trim().length > 0) {
            actionErrors.push(check ? `${baseCheck(check)}: ${err.trim()}` : err.trim());
          }
        }
      }
      if (checksSet.size === 0 && item.check) {
        checksSet.add(baseCheck(item.check));
      }
      const checks = [...checksSet];
      const { label, detail } = buildLabel(item, checks);
      const isGenericRemediationError =
        !item.error ||
        /^Worker exited with code\b/i.test(item.error) ||
        /^one or more remediation actions failed$/i.test(item.error.trim());
      const resolvedError =
        item.state === "failed" && actionErrors.length > 0 && isGenericRemediationError
          ? actionErrors.join(" | ")
          : item.error;
      return {
        jobId: item.jobId,
        jobType: item.jobType,
        tenantId: item.tenantId,
        tenantName: tenantNames.get(item.tenantId) ?? null,
        runId: item.runId,
        state: item.state,
        label,
        detail,
        checks,
        sections: item.sections,
        dryRun: item.dryRun,
        createdAt: item.createdAt,
        startedAt: item.startedAt,
        finishedAt: item.finishedAt,
        error: resolvedError,
      };
    };

    const active = activeRaw.map(enrich);
    const queued = queuedRaw.map(enrich);
    const recent = recentRaw.map(enrich);

    return {
      status: 200,
      body: {
        poolSize: snap.poolSize,
        activeCount: active.length,
        queuedCount: queued.length,
        active,
        queued,
        recent,
      },
      headers: { "Cache-Control": "no-store" },
    };
  }

  async function handleCancel(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(ctx);
    await authorize(caller, JOBS_PERMISSIONS.write);

    const jobId = ctx.params["jobId"];
    if (!jobId) {
      throw new AppError(ErrorCodes.validationFailed, "missing route parameter 'jobId'", 400);
    }

    const snap = options.queue.snapshot();
    const match = [...snap.active, ...snap.queued].find((item) => item.jobId === jobId);
    if (!match) {
      throw new AppError(ErrorCodes.notFound, `active or queued job ${jobId} not found`, 404);
    }
    requireTenantInScope(caller, match.tenantId);

    const cancelled = await options.queue.cancel(jobId);
    if (!cancelled) {
      throw new AppError(ErrorCodes.notFound, `active or queued job ${jobId} not found`, 404);
    }
    return { status: 200, body: { jobId, cancelled: true } };
  }

  return [
    { method: "GET", path: JOBS_LIST_PATH, handler: handleList },
    { method: "POST", path: JOBS_CANCEL_PATH, handler: handleCancel },
  ];
}

const errorResponse = { content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } };

export const JOBS_OPENAPI = {
  "/v1/jobs": {
    get: {
      tags: ["Jobs"],
      operationId: "listActiveJobs",
      summary: "List running, queued, and recently finished background jobs within the caller's tenant scope.",
      permission: JOBS_PERMISSIONS.read,
      security: [{ bearerAuth: [] }],
      parameters: [{ name: "tenantId", in: "query", required: false, schema: { type: "string" } }],
      responses: {
        "200": { description: "Queue snapshot." },
        "403": { description: "Missing permission or tenant out of scope.", ...errorResponse },
      },
    },
  },
  "/v1/jobs/{jobId}/cancel": {
    post: {
      tags: ["Jobs"],
      operationId: "cancelQueuedJob",
      summary: "Cancel a running or queued background job.",
      permission: JOBS_PERMISSIONS.write,
      security: [{ bearerAuth: [] }],
      parameters: [{ name: "jobId", in: "path", required: true, schema: { type: "string" } }],
      responses: {
        "200": { description: "Job cancelled." },
        "403": { description: "Missing permission or tenant out of scope.", ...errorResponse },
        "404": { description: "Job not found or already finished.", ...errorResponse },
      },
    },
  },
} as const;
