// Per-tenant remediation allowlist (T-0987).
//
//   GET /v1/tenants/{id}/remediation-allowlist   the checks that may be applied to the tenant
//   PUT /v1/tenants/{id}/remediation-allowlist   replace that list
//
// The list is opt-in: a tenant with no entries has nothing allowed, so nothing is
// applied to a customer unless someone chose it for that customer. Being on the
// list is necessary, not sufficient: the check must also be validated and pass
// every other gate, which the workers decide. The plan and apply routes send the
// list with each job; nothing here writes to a tenant.
//
// Changing the list decides what may be changed in a customer's tenant, so it
// needs the same permission as applying: `Remediation.Apply`.

import { AppError, ErrorCodes } from "../errors.js";
import { requirePermission, requireTenantInScope, type Caller } from "../rbac/authorize.js";
import type { Permission } from "../rbac/roles.js";
import type { RequestContext, Route, RouteResponse } from "../server.js";
import { registryCheck } from "../domain/remediation/inputs.js";
import { REMEDIATION_PERMISSIONS, REMEDIATION_UNAUTHENTICATED } from "./remediation.js";

export const REMEDIATION_ALLOWLIST_PATH = "/v1/tenants/:id/remediation-allowlist";

export const REMEDIATION_ALLOWLIST_PERMISSIONS = {
  read: REMEDIATION_PERMISSIONS.read,
  write: REMEDIATION_PERMISSIONS.apply,
} as const;

export const REMEDIATION_ALLOWLIST_INVALID = "remediation.allowlist_invalid";
export const REMEDIATION_ALLOWLIST_TENANT_NOT_FOUND = "tenant.not_found";

export const MAX_ALLOWLIST_LENGTH = 1000;

const CHECK_PATTERN = /^[A-Z][A-Z0-9]*(-[A-Z0-9]+)+-\d{3}$/;

export interface AllowedCheck {
  readonly check: string;
  readonly addedBy: string;
  readonly addedAt: string;
}

export interface RemediationAllowlistStore {
  listAllowed(tenantId: string): Promise<readonly AllowedCheck[]>;
  replaceAllowed(tenantId: string, checks: readonly string[], actor: string): Promise<readonly AllowedCheck[]>;
}

export interface RemediationAllowlistRouteOptions {
  readonly allowlist: RemediationAllowlistStore;
  /** Whether the tenant exists. A missing or deleted tenant is a 404, not an empty list. */
  readonly tenantExists: (tenantId: string) => Promise<boolean>;
  readonly resolveCaller: (ctx: RequestContext) => (Caller & { readonly userId?: string }) | undefined;
  readonly authorize?: (caller: Caller, permission: string) => void | Promise<void>;
}

/**
 * Validates the list sent to PUT. Findings carry a sub-numbered check
 * ("CA-MFA-ALL-001.1"); the list holds the registry check, without repeats.
 */
export function parseAllowlistBody(body: Record<string, unknown>): string[] {
  const raw = body["checks"];
  if (!Array.isArray(raw)) {
    throw new AppError(REMEDIATION_ALLOWLIST_INVALID, "Field 'checks' must be a list of checks", 400, [
      { field: "checks", reason: "invalid" },
    ]);
  }
  if (raw.length > MAX_ALLOWLIST_LENGTH) {
    throw new AppError(REMEDIATION_ALLOWLIST_INVALID, `Field 'checks' must have at most ${MAX_ALLOWLIST_LENGTH} items`, 400, [
      { field: "checks", reason: "too_long" },
    ]);
  }
  const checks: string[] = [];
  for (const item of raw) {
    const check = typeof item === "string" ? registryCheck(item.trim()) : "";
    if (!CHECK_PATTERN.test(check)) {
      throw new AppError(REMEDIATION_ALLOWLIST_INVALID, `Field 'checks' has an item that is not a check: ${String(item)}`, 400, [
        { field: "checks", reason: "invalid" },
      ]);
    }
    if (!checks.includes(check)) checks.push(check);
  }
  return checks.sort();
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

export function createRemediationAllowlistRoutes(options: RemediationAllowlistRouteOptions): Route[] {
  async function ensureAuthorized(caller: Caller, permission: string): Promise<void> {
    if (options.authorize) {
      await options.authorize(caller, permission);
      return;
    }
    requirePermission(caller, permission as Permission);
  }

  async function prepare(ctx: RequestContext, permission: string): Promise<{ tenantId: string; actor: string }> {
    const caller = options.resolveCaller(ctx);
    if (caller === undefined) {
      throw new AppError(REMEDIATION_UNAUTHENTICATED, "authentication required", 401);
    }
    await ensureAuthorized(caller, permission);
    const raw = ctx.params["id"] ?? ctx.params["tenantId"];
    if (typeof raw !== "string" || raw.trim() === "") {
      throw new AppError(ErrorCodes.validationFailed, "tenant id is required", 400);
    }
    const tenantId = raw.trim();
    requireTenantInScope(caller, tenantId);
    if (!(await options.tenantExists(tenantId))) {
      throw new AppError(REMEDIATION_ALLOWLIST_TENANT_NOT_FOUND, `tenant ${tenantId} was not found`, 404);
    }
    return { tenantId, actor: caller.userId ?? "system" };
  }

  async function handleGet(ctx: RequestContext): Promise<RouteResponse> {
    const { tenantId } = await prepare(ctx, REMEDIATION_ALLOWLIST_PERMISSIONS.read);
    return {
      status: 200,
      body: { tenantId, checks: await options.allowlist.listAllowed(tenantId) },
      headers: { "Cache-Control": "no-store" },
    };
  }

  async function handlePut(ctx: RequestContext): Promise<RouteResponse> {
    const { tenantId, actor } = await prepare(ctx, REMEDIATION_ALLOWLIST_PERMISSIONS.write);
    const checks = parseAllowlistBody(bodyRecord((ctx as RequestContext & { body?: unknown }).body));
    return { status: 200, body: { tenantId, checks: await options.allowlist.replaceAllowed(tenantId, checks, actor) } };
  }

  return [
    { method: "GET", path: REMEDIATION_ALLOWLIST_PATH, handler: handleGet },
    { method: "PUT", path: REMEDIATION_ALLOWLIST_PATH, handler: handlePut },
  ];
}

export const REMEDIATION_ALLOWLIST_OPENAPI = {
  paths: {
    "/v1/tenants/{id}/remediation-allowlist": {
      get: {
        operationId: "getTenantRemediationAllowlist",
        summary: "List the checks whose remediation may be applied to a tenant",
        permission: REMEDIATION_ALLOWLIST_PERMISSIONS.read,
        security: [{ bearerAuth: [] }],
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        responses: {
          "200": {
            description: "The tenant's allowlist. Empty means nothing may be applied.",
            content: {
              "application/json": { schema: { $ref: "#/components/schemas/RemediationAllowlist" } },
            },
          },
          "401": { description: "Authentication required." },
          "403": { description: "Permission missing, or tenant outside caller scope." },
          "404": { description: "Tenant not found." },
        },
      },
      put: {
        operationId: "setTenantRemediationAllowlist",
        summary: "Replace the list of checks whose remediation may be applied to a tenant",
        permission: REMEDIATION_ALLOWLIST_PERMISSIONS.write,
        security: [{ bearerAuth: [] }],
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["checks"],
                properties: { checks: { type: "array", items: { type: "string" } } },
              },
            },
          },
        },
        responses: {
          "200": {
            description: "The list as stored.",
            content: {
              "application/json": { schema: { $ref: "#/components/schemas/RemediationAllowlist" } },
            },
          },
          "400": { description: "The list is not valid." },
          "401": { description: "Authentication required." },
          "403": { description: "Permission missing, or tenant outside caller scope." },
          "404": { description: "Tenant not found." },
        },
      },
    },
  },
  schemas: {
    RemediationAllowlist: {
      type: "object",
      required: ["tenantId", "checks"],
      properties: {
        tenantId: { type: "string" },
        checks: {
          type: "array",
          items: {
            type: "object",
            required: ["check", "addedBy", "addedAt"],
            properties: {
              check: { type: "string" },
              addedBy: { type: "string" },
              addedAt: { type: "string", format: "date-time" },
            },
          },
        },
      },
    },
  },
} as const;
