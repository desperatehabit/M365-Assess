// Per-tenant remediation inputs (T-0983).
//
//   GET /v1/tenants/{id}/remediation-inputs         the tenant's stored values
//   PUT /v1/tenants/{id}/remediation-inputs         set one value, or clear it with null
//   GET /v1/remediation/plans/{planId}/inputs       per action: the inputs it takes, the
//                                                   value each will get, and what is missing
//
// A value is stored for one check, or for "*": every check in the tenant that
// takes an input of that name. These routes only store and resolve values. The
// apply route sends them to the worker; nothing here writes to a tenant. Values
// are identifiers and addresses, not secrets, and are returned as stored.

import { AppError, ErrorCodes } from "../errors.js";
import { requirePermission, requireTenantInScope, type Caller } from "../rbac/authorize.js";
import type { Permission } from "../rbac/roles.js";
import type { RequestContext, Route, RouteResponse } from "../server.js";
import {
  RemediationInputError,
  actionParameters,
  parseRemediationInputWrite,
  resolveActionInputs,
  type RemediationInputValue,
  type StoredRemediationInput,
} from "../domain/remediation/inputs.js";
import {
  pickerKindForParameter,
  type RemediationContextCatalog,
} from "../domain/remediation/context.js";
import {
  REMEDIATION_PERMISSIONS,
  REMEDIATION_PLAN_NOT_FOUND,
  REMEDIATION_UNAUTHENTICATED,
  type RemediationPlanStore,
} from "./remediation.js";

export const REMEDIATION_INPUTS_PATH = "/v1/tenants/:id/remediation-inputs";
export const REMEDIATION_PLAN_INPUTS_PATH = "/v1/remediation/plans/:planId/inputs";

export const REMEDIATION_INPUT_PERMISSIONS = {
  read: REMEDIATION_PERMISSIONS.read,
  write: REMEDIATION_PERMISSIONS.plan,
} as const;

export const REMEDIATION_INPUT_TENANT_NOT_FOUND = "tenant.not_found";

export interface RemediationInputStore {
  listInputs(tenantId: string): Promise<readonly StoredRemediationInput[]>;
  setInput(
    tenantId: string,
    input: { check: string; name: string; value: RemediationInputValue },
    actor: string,
  ): Promise<StoredRemediationInput>;
  clearInput(tenantId: string, check: string, name: string, actor: string): Promise<boolean>;
}

export interface RemediationInputCaller extends Caller {
  readonly userId?: string;
}

export interface RemediationInputRouteOptions {
  readonly inputs: RemediationInputStore;
  readonly plans: Pick<RemediationPlanStore, "getRemediationPlan" | "listRemediationActions">;
  /** Whether the tenant exists. A missing or deleted tenant is a 404, not an empty list. */
  readonly tenantExists: (tenantId: string) => Promise<boolean>;
  readonly resolveCaller: (ctx: RequestContext) => RemediationInputCaller | undefined;
  readonly authorize?: (caller: Caller, permission: string) => void | Promise<void>;
  /** Optional control and parameter context catalog (T-0992). */
  readonly catalog?: RemediationContextCatalog;
}

function requireCaller(options: RemediationInputRouteOptions, ctx: RequestContext): RemediationInputCaller {
  const caller = options.resolveCaller(ctx);
  if (caller === undefined) {
    throw new AppError(REMEDIATION_UNAUTHENTICATED, "authentication required", 401);
  }
  return caller;
}

async function ensureAuthorized(
  options: RemediationInputRouteOptions,
  caller: Caller,
  permission: string,
): Promise<void> {
  if (options.authorize) {
    await options.authorize(caller, permission);
    return;
  }
  requirePermission(caller, permission as Permission);
}

function tenantIdOf(ctx: RequestContext): string {
  const raw = ctx.params["id"] ?? ctx.params["tenantId"];
  if (typeof raw !== "string" || raw.trim() === "") {
    throw new AppError(ErrorCodes.validationFailed, "tenant id is required", 400);
  }
  return raw.trim();
}

function bodyRecord(value: unknown): Record<string, unknown> {
  let parsed = value;
  if (typeof value === "string") {
    try {
      parsed = JSON.parse(value);
    } catch {
      throw new AppError(ErrorCodes.validationFailed, "Request body is not valid JSON", 400, [
        { field: "body", reason: "invalid_json" },
      ]);
    }
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new AppError(ErrorCodes.validationFailed, "Request body must be a JSON object", 400, [
      { field: "body", reason: "invalid" },
    ]);
  }
  return parsed as Record<string, unknown>;
}

function actorOf(caller: RemediationInputCaller): string {
  return caller.userId ?? "system";
}

export function createRemediationInputRoutes(options: RemediationInputRouteOptions): Route[] {
  async function requireTenant(caller: Caller, tenantId: string): Promise<void> {
    requireTenantInScope(caller, tenantId);
    if (!(await options.tenantExists(tenantId))) {
      throw new AppError(REMEDIATION_INPUT_TENANT_NOT_FOUND, `tenant ${tenantId} was not found`, 404);
    }
  }

  async function handleList(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await ensureAuthorized(options, caller, REMEDIATION_INPUT_PERMISSIONS.read);
    const tenantId = tenantIdOf(ctx);
    await requireTenant(caller, tenantId);
    const items = await options.inputs.listInputs(tenantId);
    return { status: 200, body: { tenantId, items } };
  }

  async function handlePut(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await ensureAuthorized(options, caller, REMEDIATION_INPUT_PERMISSIONS.write);
    const tenantId = tenantIdOf(ctx);
    await requireTenant(caller, tenantId);

    let write;
    try {
      write = parseRemediationInputWrite(bodyRecord(ctx.body));
    } catch (error) {
      if (error instanceof RemediationInputError) {
        throw new AppError(error.code, error.message, 400, [{ field: error.field, reason: "invalid" }]);
      }
      throw error;
    }

    if (write.value === null) {
      const cleared = await options.inputs.clearInput(tenantId, write.check, write.name, actorOf(caller));
      return { status: 200, body: { tenantId, check: write.check, name: write.name, value: null, cleared } };
    }
    const saved = await options.inputs.setInput(
      tenantId,
      { check: write.check, name: write.name, value: write.value },
      actorOf(caller),
    );
    return { status: 200, body: { tenantId, ...saved } };
  }

  async function handlePlanInputs(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await ensureAuthorized(options, caller, REMEDIATION_INPUT_PERMISSIONS.read);
    const planId = ctx.params["planId"];
    if (typeof planId !== "string" || planId === "") {
      throw new AppError(ErrorCodes.validationFailed, "plan id is required", 400);
    }
    const plan = await options.plans.getRemediationPlan(planId);
    if (!plan) {
      throw new AppError(REMEDIATION_PLAN_NOT_FOUND, `Remediation plan ${planId} not found`, 404);
    }
    requireTenantInScope(caller, plan.tenantId);

    const [actions, stored] = await Promise.all([
      options.plans.listRemediationActions(planId),
      options.inputs.listInputs(plan.tenantId),
    ]);
    // Only actions that take an input are listed; most take none.
    const resolved = actions
      .filter((action) => actionParameters(action.result).length > 0)
      .map((action) => {
        const base = resolveActionInputs(action, stored);
        const entry = options.catalog?.get(action.check);
        const enrichedInputs = base.inputs.map((input) => ({
          ...input,
          description: entry?.parameterDescriptions[input.name] ?? null,
          picker: pickerKindForParameter(input.name),
        }));
        return {
          ...base,
          inputs: enrichedInputs,
          ...(entry ? { checkInfo: entry.checkInfo } : {}),
        };
      });
    return {
      status: 200,
      body: {
        planId,
        tenantId: plan.tenantId,
        actions: resolved,
        missingCount: resolved.filter((action) => action.missing.length > 0 || action.missingOneOf.length > 0).length,
      },
      headers: { "Cache-Control": "no-store" },
    };
  }

  return [
    { method: "GET", path: REMEDIATION_INPUTS_PATH, handler: handleList },
    { method: "PUT", path: REMEDIATION_INPUTS_PATH, handler: handlePut },
    { method: "GET", path: REMEDIATION_PLAN_INPUTS_PATH, handler: handlePlanInputs },
  ];
}

const inputValueSchema = {
  description: "A string, a number, true or false, or a list of strings. Null when no value is stored.",
  oneOf: [
    { type: "string" },
    { type: "number" },
    { type: "boolean" },
    { type: "array", items: { type: "string" } },
    { type: "null" },
  ],
};

export const REMEDIATION_INPUTS_OPENAPI = {
  paths: {
    "/v1/tenants/{id}/remediation-inputs": {
      get: {
        operationId: "listTenantRemediationInputs",
        summary: "List the values a tenant has stored for remediation inputs",
        permission: REMEDIATION_INPUT_PERMISSIONS.read,
        security: [{ bearerAuth: [] }],
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        responses: {
          "200": {
            description: "The tenant's stored inputs.",
            content: {
              "application/json": { schema: { $ref: "#/components/schemas/RemediationInputList" } },
            },
          },
          "401": { description: "Authentication required." },
          "403": { description: "Permission missing, or tenant outside caller scope." },
          "404": { description: "Tenant not found." },
        },
      },
      put: {
        operationId: "setTenantRemediationInput",
        summary: "Set one remediation input for a tenant, or clear it by sending a null value",
        permission: REMEDIATION_INPUT_PERMISSIONS.write,
        security: [{ bearerAuth: [] }],
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        requestBody: {
          required: true,
          content: {
            "application/json": { schema: { $ref: "#/components/schemas/RemediationInputWrite" } },
          },
        },
        responses: {
          "200": {
            description: "The stored input, or the cleared key with a null value.",
            content: {
              "application/json": { schema: { $ref: "#/components/schemas/RemediationInput" } },
            },
          },
          "400": { description: "The check, name or value is not valid." },
          "401": { description: "Authentication required." },
          "403": { description: "Permission missing, or tenant outside caller scope." },
          "404": { description: "Tenant not found." },
        },
      },
    },
    "/v1/remediation/plans/{planId}/inputs": {
      get: {
        operationId: "getRemediationPlanInputs",
        summary: "For each action in a plan that takes inputs: the value each will get and what is missing",
        permission: REMEDIATION_INPUT_PERMISSIONS.read,
        security: [{ bearerAuth: [] }],
        parameters: [{ name: "planId", in: "path", required: true, schema: { type: "string" } }],
        responses: {
          "200": {
            description: "Resolved inputs per action.",
            content: {
              "application/json": { schema: { $ref: "#/components/schemas/RemediationPlanInputs" } },
            },
          },
          "401": { description: "Authentication required." },
          "403": { description: "Permission missing, or tenant outside caller scope." },
          "404": { description: "Plan not found." },
        },
      },
    },
  },
  schemas: {
    RemediationInput: {
      type: "object",
      required: ["tenantId", "check", "name"],
      properties: {
        tenantId: { type: "string" },
        check: { type: "string", description: "The check the value is for, or \"*\" for every check in the tenant." },
        name: { type: "string" },
        value: inputValueSchema,
        updatedBy: { type: "string" },
        updatedAt: { type: "string", format: "date-time" },
        cleared: { type: "boolean" },
      },
    },
    RemediationInputWrite: {
      type: "object",
      required: ["check", "name", "value"],
      properties: {
        check: { type: "string" },
        name: { type: "string" },
        value: inputValueSchema,
      },
    },
    RemediationInputList: {
      type: "object",
      required: ["tenantId", "items"],
      properties: {
        tenantId: { type: "string" },
        items: { type: "array", items: { $ref: "#/components/schemas/RemediationInput" } },
      },
    },
    RemediationResolvedInput: {
      type: "object",
      required: ["name", "type", "mandatory", "sets", "validValues"],
      properties: {
        name: { type: "string" },
        type: { type: "string" },
        mandatory: { type: "boolean", description: "Required on every run." },
        sets: {
          type: "array",
          items: { type: "string" },
          description: "Alternatives this input belongs to; the action needs exactly one alternative supplied.",
        },
        validValues: { type: "array", items: { type: "string" } },
        value: inputValueSchema,
        source: { type: ["string", "null"], enum: ["check", "tenant", null] },
      },
    },
    RemediationPlanInputs: {
      type: "object",
      required: ["planId", "tenantId", "actions", "missingCount"],
      properties: {
        planId: { type: "string" },
        tenantId: { type: "string" },
        missingCount: { type: "integer", description: "Actions that cannot run until an input is set." },
        actions: {
          type: "array",
          items: {
            type: "object",
            required: ["actionId", "check", "inputs", "missing", "missingOneOf"],
            properties: {
              actionId: { type: "string" },
              check: { type: "string" },
              inputs: { type: "array", items: { $ref: "#/components/schemas/RemediationResolvedInput" } },
              missing: { type: "array", items: { type: "string" } },
              missingOneOf: {
                type: "array",
                items: { type: "string" },
                description: "Alternative inputs, none of which is set; setting any one lets the action run.",
              },
            },
          },
        },
      },
    },
  },
} as const;
