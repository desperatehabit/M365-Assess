// Purview change history and status API (EPIC-030 SPEC §5, §8; T-0999).
//
// A Purview change is answered 202 `pending` and applied later by its write job. These
// routes let the UI follow a change to its outcome (`applied`, `failed`, `dry_run`) and
// list the history: the CompliancePolicyChange rows with their status, job id and the
// worker's reason when it failed. Reads only; gated on Purview.Compliance.Read + scope.
import { AppError, ErrorCodes } from "../errors.js";
import { requireTenantInScope, type Caller } from "../rbac/authorize.js";
import type { RequestContext, Route, RouteResponse } from "../server.js";
import {
  PURVIEW_AREAS,
  type CompliancePolicyChange,
  type PurviewArea,
  type PurviewComplianceRepository,
} from "../repository/purview-compliance.js";

export const PURVIEW_CHANGES_PATH = "/v1/tenants/:tenantId/purview/changes";
export const PURVIEW_CHANGE_ITEM_PATH = "/v1/tenants/:tenantId/purview/changes/:changeId";

export const PURVIEW_CHANGES_READ_PERMISSION = "Purview.Compliance.Read";
export const PURVIEW_CHANGE_NOT_FOUND = "purview.change_not_found";

const CHANGE_RESPONSES = {
  "401": { description: "Authentication required." },
  "403": { description: "The caller lacks Purview.Compliance.Read or the tenant is out of scope." },
} as const;

export const PURVIEW_CHANGES_OPENAPI = {
  paths: {
    "/tenants/{tenantId}/purview/changes": {
      get: {
        operationId: "listPurviewChanges",
        summary: "List Purview change history with each change's status (pending, applied, failed, dry_run)",
        permission: PURVIEW_CHANGES_READ_PERMISSION,
        security: [{ bearerAuth: [] }],
        parameters: [
          { name: "tenantId", in: "path", required: true, schema: { type: "string" } },
          { name: "area", in: "query", required: false, schema: { type: "string" } },
          { name: "policyId", in: "query", required: false, schema: { type: "string" } },
        ],
        responses: {
          "200": { description: "The change history, newest first." },
          "400": { description: "Unknown area." },
          ...CHANGE_RESPONSES,
        },
      },
    },
    "/tenants/{tenantId}/purview/changes/{changeId}": {
      get: {
        operationId: "getPurviewChange",
        summary: "Read one Purview change and its write job outcome",
        permission: PURVIEW_CHANGES_READ_PERMISSION,
        security: [{ bearerAuth: [] }],
        parameters: [
          { name: "tenantId", in: "path", required: true, schema: { type: "string" } },
          { name: "changeId", in: "path", required: true, schema: { type: "string" } },
        ],
        responses: {
          "200": { description: "The change with its status, job id and the worker's reason when it failed." },
          ...CHANGE_RESPONSES,
          "404": { description: "Change not found." },
        },
      },
    },
  },
} as const;

export interface PurviewChangesCaller extends Caller {
  readonly userId?: string;
}

export interface PurviewChangesRouteOptions {
  readonly repository: Pick<PurviewComplianceRepository, "getPolicyChange" | "listPolicyChanges">;
  readonly resolveCaller: (ctx: RequestContext) => PurviewChangesCaller | undefined;
  readonly authorize?: (caller: PurviewChangesCaller, permission: string) => void | Promise<void>;
}

function requireCaller(options: PurviewChangesRouteOptions, ctx: RequestContext): PurviewChangesCaller {
  const caller = options.resolveCaller(ctx);
  if (caller === undefined) {
    throw new AppError("request.unauthenticated", "authentication required", 401);
  }
  return caller;
}

async function requireRead(options: PurviewChangesRouteOptions, caller: PurviewChangesCaller): Promise<void> {
  if (options.authorize) {
    await options.authorize(caller, PURVIEW_CHANGES_READ_PERMISSION);
    return;
  }
  const permissions = caller.permissions ?? [];
  if (!permissions.includes(PURVIEW_CHANGES_READ_PERMISSION) && !permissions.includes("*")) {
    throw new AppError(ErrorCodes.forbidden, "forbidden: missing Purview.Compliance.Read", 403);
  }
}

function requireParam(ctx: RequestContext, name: string): string {
  const value = ctx.params[name];
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new AppError(ErrorCodes.validationFailed, `${name} is required`, 400, [{ field: name, reason: "required" }]);
  }
  return value.trim();
}

function json(body: unknown): RouteResponse {
  return { status: 200, headers: { "content-type": "application/json" }, body };
}

export function createPurviewChangesRoutes(options: PurviewChangesRouteOptions): Route[] {
  async function handleList(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    const tenantId = requireParam(ctx, "tenantId");
    requireTenantInScope(caller, tenantId);
    await requireRead(options, caller);

    const area = ctx.query.get("area");
    if (area !== null && area !== "" && !(PURVIEW_AREAS as readonly string[]).includes(area)) {
      throw new AppError(ErrorCodes.validationFailed, `area must be one of ${PURVIEW_AREAS.join(", ")}`, 400, [
        { field: "area", reason: "invalid" },
      ]);
    }
    const policyId = ctx.query.get("policyId");
    const items: CompliancePolicyChange[] = await options.repository.listPolicyChanges(tenantId, {
      ...(area ? { area: area as PurviewArea } : {}),
      ...(policyId ? { policyId } : {}),
    });
    // Newest first for the history view.
    return json({ tenantId, items: [...items].reverse(), totalCount: items.length });
  }

  async function handleGet(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    const tenantId = requireParam(ctx, "tenantId");
    const changeId = requireParam(ctx, "changeId");
    requireTenantInScope(caller, tenantId);
    await requireRead(options, caller);

    const change = await options.repository.getPolicyChange(tenantId, changeId);
    if (!change) {
      throw new AppError(PURVIEW_CHANGE_NOT_FOUND, `Purview change ${changeId} not found`, 404);
    }
    return json({ tenantId, change });
  }

  return [
    { method: "GET", path: PURVIEW_CHANGES_PATH, handler: handleList },
    { method: "GET", path: PURVIEW_CHANGE_ITEM_PATH, handler: handleGet },
  ];
}
